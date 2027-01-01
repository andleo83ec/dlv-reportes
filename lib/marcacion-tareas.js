// Tareas automáticas de la marcación. Las corre el Worker solo, cada 10 minutos (wrangler.toml → [triggers]).
//   · mantiene despierto el servicio de rostros en horas de trabajo y avisa si deja de responder
//   · avisa al residente quién no ha marcado la salida media hora después de su hora de salida
//   · cierra las salidas olvidadas con la hora del horario y las deja «por revisar»
//   · a las 20:00 manda el resumen del día de cada obra
import { faltaConfig, sb, fechaEc, minutosEc, aMin, hayRostros, rostros, leerHorarios, resolverDia, avisar } from "./marcacion.js";
import { usaQr } from "./marcacion-qr.js";
import { clavesVapid, enviarUno } from "../functions/api/push.js";

const origen = (env) => env.ORIGEN || "https://dlv-plataforma.aleon-181.workers.dev";
async function enviarPush(env, subs, aviso) {
  if (!subs.length || !env.FOTOS) return;
  const claves = await clavesVapid(env);
  await Promise.all(subs.map((s) => enviarUno(claves, origen(env), s, aviso).catch(() => 0)));
}
const notificar = (env, obraId, aviso) => avisar(env, obraId, aviso, (subs, a) => enviarPush(env, subs, a));
const hhmm = (min) => String(Math.floor(min / 60)).padStart(2, "0") + ":" + String(min % 60).padStart(2, "0");
const lista = (nombres) => (nombres.length > 6 ? nombres.slice(0, 6).join(", ") + " y " + (nombres.length - 6) + " más" : nombres.join(", "));

// Todo lo del día: marcaciones válidas por trabajador, con su horario
export async function datosDia(env, fecha) {
  const [m, t, o, tu] = await Promise.all([
    sb(env, `marcaciones?fecha=eq.${fecha}&estado=neq.anulada&select=id,trabajador_id,obra_id,tipo,momento,estado,atraso_min,auto&order=momento.asc&limit=5000`),
    sb(env, "trabajadores?activo=is.true&select=id,nombres,obra_id,horario_id&limit=5000"),
    sb(env, "obras?activa=is.true&select=id,nombre"),
    sb(env, `turnos?fecha=eq.${fecha}&select=trabajador_id,horario_id,e,s,alm,libre&limit=5000`),
  ]);
  const marcas = (m.ok && m.data) || [], trabs = (t.ok && t.data) || [], obras = (o.ok && o.data) || [];
  const turnos = Object.fromEntries(((tu.ok && tu.data) || []).map((x) => [x.trabajador_id, x]));
  const hs = await leerHorarios(env, [...trabs.map((x) => x.horario_id), ...Object.values(turnos).map((x) => x.horario_id)]);
  const porT = {};
  for (const x of marcas) (porT[x.trabajador_id] = porT[x.trabajador_id] || []).push(x);
  const dia = (tr) => resolverDia(hs, tr.horario_id, turnos[tr.id], fecha);     // { d: {e,s}|null, tolerancia } | null
  return { fecha, marcas, trabs, obras, porT, dia, nombreObra: (id) => (obras.find((x) => x.id === id) || {}).nombre || "Obra" };
}
// Trabajadores cuya última marcación del día es una entrada
function abiertas(D) {
  const out = [];
  for (const tr of D.trabs) {
    const l = D.porT[tr.id]; if (!l || !l.length) continue;
    const u = l[l.length - 1]; if (u.tipo !== "entrada") continue;
    const r = D.dia(tr), sal = r && r.d ? aMin(r.d.s) : null;
    out.push({ tr, entrada: u, entMin: minutosEc(u.momento), sal });
  }
  return out;
}

// 1. Servicio de rostros: lo despierta (el plan gratis de Render se duerme) y avisa si lleva dos revisiones sin responder
export async function vigilarRostros(env) {
  if (!hayRostros(env)) return "sin configurar";
  // si todas las obras marcan con QR, el servicio de rostros no hace falta
  const o = await sb(env, "obras?activa=is.true&select=*");
  if (o.ok && o.data && o.data.length && o.data.every(usaQr)) return "no se usa";
  const s = await rostros(env, "/salud", null, 50000), ok = !!(s && s.ok);
  const KEY = "_sistema/rostros.json";
  let est = { fallos: 0, avisado: false };
  try { const g = await env.FOTOS.get(KEY); if (g) est = { ...est, ...(await g.json()) }; } catch (_) {}
  const antes = JSON.stringify(est);
  if (ok) {
    if (est.avisado) await notificar(env, null, { titulo: "Servicio de rostros activo otra vez", cuerpo: "Las selfies vuelven a compararse con el rostro registrado.", url: "/marcacion?tab=enlaces" });
    est = { fallos: 0, avisado: false };
  } else {
    est.fallos++;
    if (est.fallos >= 2 && !est.avisado) {
      est.avisado = true;
      await notificar(env, null, { titulo: "El servicio de rostros no responde", cuerpo: "Las marcaciones se están guardando sin comparar el rostro. Revisa el servicio en Render.", url: "/marcacion?tab=enlaces" });
    }
  }
  est.t = new Date().toISOString(); est.ok = ok;
  if (JSON.stringify({ fallos: est.fallos, avisado: est.avisado }) !== JSON.stringify(JSON.parse(antes)) || !ok) await env.FOTOS.put(KEY, JSON.stringify(est));
  return ok ? "activo" : "no responde";
}

// 2. Media hora después de la hora de salida: quién sigue sin marcarla (una sola vez por trabajador)
export async function avisarSinSalida(env, D, min) {
  const porObra = {};
  for (const a of abiertas(D)) if (a.sal !== null && a.sal > a.entMin && min >= a.sal + 30 && min < a.sal + 60) (porObra[a.entrada.obra_id] = porObra[a.entrada.obra_id] || []).push(a.tr.nombres);
  for (const [obraId, nombres] of Object.entries(porObra))
    await notificar(env, obraId, { titulo: "Sin marcar salida · " + D.nombreObra(obraId), cuerpo: lista(nombres), url: "/marcacion?obra=" + obraId });
  return Object.values(porObra).reduce((s, l) => s + l.length, 0);
}

// 3. Salidas olvidadas: se cierran con la hora del horario (o 8 horas después de la entrada si no hay horario) y quedan por revisar
export async function cerrarOlvidadas(env, D, min) {
  const filas = [];
  for (const a of abiertas(D)) {
    const vence = a.sal !== null ? min >= Math.max(a.sal, a.entMin) + 180 : min - a.entMin >= 12 * 60;
    if (!vence && min < 23 * 60 + 30) continue;
    let salMin, nota;
    if (a.sal !== null && a.sal > a.entMin) { salMin = a.sal; nota = "Hora de salida de su horario (" + hhmm(a.sal) + ")"; }
    else if (a.sal !== null) { salMin = a.entMin + 1; nota = "Entró después de su hora de salida: sin horas"; }
    else { salMin = Math.min(a.entMin + 8 * 60, min, 23 * 60 + 59); nota = "Sin horario: 8 horas después de la entrada"; }
    filas.push({ trabajador_id: a.tr.id, obra_id: a.entrada.obra_id, tipo: "salida", momento: new Date(D.fecha + "T" + hhmm(salMin) + ":00-05:00").toISOString(), fecha: D.fecha,
      modo: "manual", estado: "revisar", motivo: "Salida automática: no marcó la salida", nota, auto: true, creado_por: null });
  }
  if (!filas.length) return 0;
  const r = await sb(env, "marcaciones", { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify(filas) });
  if (!r.ok) return 0;
  for (const f of r.data || []) { D.marcas.push(f); (D.porT[f.trabajador_id] = D.porT[f.trabajador_id] || []).push(f); }
  return filas.length;
}

// 4. Resumen del día de cada obra con movimiento
export async function resumenDiario(env, D) {
  const desde = fechaEc(new Date(Date.now() - 7 * 86400000));
  const rec = await sb(env, `marcaciones?fecha=gte.${desde}&select=obra_id&limit=5000`);
  const usan = new Set(((rec.ok && rec.data) || []).map((x) => x.obra_id));
  let n = 0;
  for (const o of D.obras) {
    const ms = D.marcas.filter((x) => x.obra_id === o.id);
    const faltan = D.trabs.filter((tr) => tr.obra_id === o.id && !D.porT[tr.id] && (() => { const r = D.dia(tr); return !!(r && r.d); })()).map((tr) => tr.nombres);
    if (!ms.length && !(faltan.length && usan.has(o.id))) continue;
    const presentes = new Set(ms.map((x) => x.trabajador_id)).size, atrasos = ms.filter((x) => x.atraso_min).length, autos = ms.filter((x) => x.auto).length, rev = ms.filter((x) => x.estado === "revisar").length;
    const p = [presentes + (presentes === 1 ? " presente" : " presentes")];
    if (atrasos) p.push(atrasos + (atrasos === 1 ? " atraso" : " atrasos"));
    if (faltan.length) p.push((faltan.length === 1 ? "faltó " : "faltaron ") + lista(faltan));
    if (autos) p.push(autos + (autos === 1 ? " salida olvidada" : " salidas olvidadas"));
    if (rev) p.push(rev + " por revisar");
    await notificar(env, o.id, { titulo: "Marcación de hoy · " + o.nombre, cuerpo: p.join(" · "), url: "/marcacion?obra=" + o.id + (rev ? "&tab=revisar" : "") });
    n++;
  }
  return n;
}

export async function tareas(env, ahora = new Date()) {
  if (faltaConfig(env)) return { error: "sin configurar" };
  const min = minutosEc(ahora), tramo = Math.floor(min / 10) * 10, out = {};
  if (min >= 5 * 60 + 30 && min < 20 * 60) out.rostros = await vigilarRostros(env);
  if (tramo % 30 === 0 && min >= 6 * 60) {
    const D = await datosDia(env, fechaEc(ahora));
    out.sinSalida = await avisarSinSalida(env, D, tramo);
    if (min >= 18 * 60) out.cerradas = await cerrarOlvidadas(env, D, min);
    if (tramo === 20 * 60) out.resumenes = await resumenDiario(env, D);
  }
  return out;
}

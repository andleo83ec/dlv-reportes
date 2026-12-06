// /api/maq — registro de maquinaria SIN usuario: el permiso es el enlace (como la marcación).
// El enlace (maq_enlaces.token) vale para UN subcontrato de UNA obra. Lo crea el administrador o el residente
// en Maquinaria → Enlaces y lo manda por WhatsApp al bodeguero o a quien controla los volquetes.
//
// Todas las llamadas llevan el encabezado  X-Maq-Token: <enlace>
//   GET  /api/maq?fecha=AAAA-MM-DD            -> obra, subcontratista, máquinas, volquetes, rubros y lo registrado ese día con el enlace
//   POST /api/maq?accion=foto                 cuerpo: JPEG            -> { key }
//   POST /api/maq?accion=placa|hoja           { key }                 -> lectura de Claude
//   POST /api/maq?accion=viaje                { id, placa, m3, item_id, fecha, foto_key?, lat?, lng? }
//   POST /api/maq?accion=horas                { id, equipo_id, fecha, horas, foto_key?, nota? }
//   POST /api/maq?accion=quitar               { tabla: "viaje"|"horas", id }   (solo lo registrado con este enlace, dentro de 24 h)
// Las horas sin foto de la hoja firmada quedan "por confirmar" hasta que el administrador las aprueba en la plataforma.
import { TOKEN, UUID, err, json, sb, fechaEc } from "../../lib/marcacion.js";
import { PROMPTS, preguntar, b64 } from "./maquinaria.js";

const DIAS_ATRAS = 7;
const MAX_FOTO = 6 * 1024 * 1024;
const normPlaca = (p) => { const s = String(p || "").toUpperCase().replace(/[^A-Z0-9]/g, ""); const m = s.match(/^([A-Z]{3})(\d{3,4})$/); return m ? m[1] + "-" + m[2] : String(p || "").toUpperCase().trim().slice(0, 12); };
const sinGuion = (p) => String(p || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const num = (v) => { const n = Number(String(v ?? "").replace(",", ".")); return Number.isFinite(n) ? n : NaN; };

async function contexto(request, env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) return { res: err(500, "Falta el secreto SUPABASE_SERVICE_KEY en Cloudflare.") };
  const token = (request.headers.get("X-Maq-Token") || "").trim().toLowerCase();
  if (!TOKEN.test(token)) return { res: err(404, "Este enlace no es válido. Pide uno nuevo al residente de la obra.") };
  const e = await sb(env, `maq_enlaces?token=eq.${token}&select=id,nombre,rol,activo,obra_id,subcontrato_id`);
  const en = e.ok && e.data && e.data[0];
  if (!en) return { res: err(404, "Este enlace no es válido o fue renovado. Pide uno nuevo al residente de la obra.") };
  if (!en.activo) return { res: err(403, "Este enlace está desactivado. Habla con el residente de la obra.") };
  const [o, s] = await Promise.all([
    sb(env, `obras?id=eq.${en.obra_id}&select=id,nombre,activa`),
    sb(env, `subcontratos?id=eq.${en.subcontrato_id}&select=id,numero,contratista,alcance,items`),
  ]);
  const obra = o.ok && o.data && o.data[0], sub = s.ok && s.data && s.data[0];
  if (!obra || !sub) return { res: err(404, "La obra o el subcontrato ya no existen.") };
  if (obra.activa === false) return { res: err(403, "La obra está cerrada.") };
  return { ctx: { en, obra, sub } };
}
const fechaOk = (f) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f || "")) return false;
  const hoy = fechaEc(), min = fechaEc(new Date(Date.now() - DIAS_ATRAS * 864e5));
  return f <= hoy && f >= min;
};
const listas = async (env, subId) => {
  const [e, v] = await Promise.all([
    sb(env, `maq_equipos?subcontrato_id=eq.${subId}&activo=is.true&select=id,nombre,alias&order=orden.asc,nombre.asc`),
    sb(env, `maq_volquetes?subcontrato_id=eq.${subId}&activo=is.true&select=id,placa,capacidad&order=placa.asc`),
  ]);
  return { equipos: (e.ok && e.data) || [], volquetes: (v.ok && v.data) || [] };
};

export async function onRequestGet({ request, env, waitUntil }) {
  const { ctx, res } = await contexto(request, env);
  if (res) return res;
  const { en, obra, sub } = ctx, url = new URL(request.url);
  const fecha = fechaOk(url.searchParams.get("fecha")) ? url.searchParams.get("fecha") : fechaEc();
  const [{ equipos, volquetes }, vi, ho] = await Promise.all([
    listas(env, sub.id),
    sb(env, `maq_viajes?enlace_id=eq.${en.id}&fecha=eq.${fecha}&select=id,placa,m3,item_id,hora,foto_key&order=hora.desc`),
    sb(env, `maq_horas?subcontrato_id=eq.${sub.id}&fecha=eq.${fecha}&select=id,equipo_id,horas,foto_key,confirmado,enlace_id,registrado_por,creado`),
  ]);
  const p = waitUntil || ((x) => x);
  p(sb(env, `maq_enlaces?id=eq.${en.id}`, { method: "PATCH", body: JSON.stringify({ usado: new Date().toISOString() }) }));
  const rubros = (sub.items || []).filter((i) => /m3|m³/i.test(i.unidad || "")).map((i) => ({ id: i.id, descripcion: i.descripcion }));
  return json({
    hoy: fechaEc(), fecha, dias_atras: DIAS_ATRAS,
    enlace: { nombre: en.nombre, rol: en.rol },
    obra: { nombre: obra.nombre }, sub: { numero: sub.numero, contratista: sub.contratista, alcance: sub.alcance || "" },
    equipos, volquetes, rubros,
    viajes: (vi.ok && vi.data) || [],
    // horas del día de cada máquina (de cualquiera) para no duplicar; "mia" marca las que registró este enlace
    horas: ((ho.ok && ho.data) || []).map((h) => ({ id: h.id, equipo_id: h.equipo_id, horas: h.horas, foto: !!h.foto_key, confirmado: h.confirmado, mia: h.enlace_id === en.id, por: h.registrado_por || "", creado: h.creado })),
  });
}

export async function onRequestPost({ request, env }) {
  const { ctx, res } = await contexto(request, env);
  if (res) return res;
  const { en, obra, sub } = ctx, accion = new URL(request.url).searchParams.get("accion") || "";
  const por = en.nombre + (en.rol ? " (" + en.rol + ")" : "");
  try {
    if (accion === "foto") {
      if (!env.FOTOS) return err(500, "Falta el vínculo FOTOS al bucket R2.");
      if ((request.headers.get("Content-Type") || "").split(";")[0] !== "image/jpeg") return err(415, "Envía la foto en JPEG");
      const buf = await request.arrayBuffer();
      if (!buf.byteLength || buf.byteLength > MAX_FOTO) return err(413, "La foto pesa demasiado");
      const d = new Date(), key = `obras/${obra.id}/${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${crypto.randomUUID()}.jpg`;
      await env.FOTOS.put(key, buf, { httpMetadata: { contentType: "image/jpeg" } });
      return json({ key });
    }
    const q = await request.json().catch(() => ({}));
    const keyOk = (k) => !k || (typeof k === "string" && k.startsWith(`obras/${obra.id}/`) && !k.includes(".."));

    if (accion === "placa" || accion === "hoja") {
      if (!env.ANTHROPIC_API_KEY) return err(503, "La lectura automática no está configurada; escribe los datos a mano.");
      if (!q.key || !keyOk(q.key)) return err(400, "Foto inválida");
      const obj = await env.FOTOS.get(q.key);
      if (!obj) return err(404, "Foto no encontrada");
      const { equipos, volquetes } = await listas(env, sub.id);
      const datos = { placas: volquetes.map((v) => v.placa), equipos: equipos.map((e) => e.nombre + (e.alias ? " (" + e.alias + ")" : "")) };
      return json(await preguntar(env, { type: "image", source: { type: "base64", media_type: "image/jpeg", data: b64(await obj.arrayBuffer()) } }, PROMPTS[accion](datos)));
    }

    if (accion === "viaje") {
      const id = String(q.id || ""), placa = normPlaca(q.placa), m3 = num(q.m3), fecha = String(q.fecha || "");
      if (!UUID.test(id)) return err(400, "Registro inválido");
      if (!sinGuion(placa)) return err(400, "Falta la placa");
      if (!(m3 > 0 && m3 <= 40)) return err(400, "Los m³ del viaje no son válidos");
      if (!fechaOk(fecha)) return err(400, `Solo se registran viajes de hoy o de los últimos ${DIAS_ATRAS} días`);
      if (!(sub.items || []).some((i) => i.id === q.item_id)) return err(400, "Elige de qué rubro es el viaje");
      if (!keyOk(q.foto_key)) return err(400, "Foto inválida");
      const { volquetes } = await listas(env, sub.id), vq = volquetes.find((v) => sinGuion(v.placa) === sinGuion(placa));
      const lat = num(q.lat), lng = num(q.lng);
      const fila = { id, subcontrato_id: sub.id, obra_id: obra.id, volquete_id: vq ? vq.id : null, placa: vq ? vq.placa : placa, item_id: q.item_id, fecha, m3,
        hora: fecha === fechaEc() ? new Date().toISOString() : new Date(fecha + "T17:00:00Z").toISOString(),
        foto_key: q.foto_key || null, leido_ia: !!q.foto_key, lat: Number.isFinite(lat) ? lat : null, lng: Number.isFinite(lng) ? lng : null,
        enlace_id: en.id, registrado_por: por, creado_por: null };
      const r = await sb(env, "maq_viajes?on_conflict=id", { method: "POST", headers: { Prefer: "resolution=ignore-duplicates,return=representation" }, body: JSON.stringify(fila) });
      if (!r.ok) return err(500, "No se pudo guardar el viaje: " + ((r.data && r.data.message) || r.status));
      return json({ ok: true, viaje: { id, placa: fila.placa, m3, item_id: fila.item_id, hora: fila.hora, foto_key: fila.foto_key }, registrada: !!vq });
    }

    if (accion === "horas") {
      const id = String(q.id || ""), h = num(q.horas), fecha = String(q.fecha || ""), foto = q.foto_key || null;
      if (!UUID.test(id)) return err(400, "Registro inválido");
      if (!(h > 0 && h <= 24)) return err(400, "Las horas no son válidas");
      if (!fechaOk(fecha)) return err(400, `Solo se registran horas de hoy o de los últimos ${DIAS_ATRAS} días`);
      if (!keyOk(foto)) return err(400, "Foto inválida");
      const { equipos } = await listas(env, sub.id);
      if (!equipos.some((e) => e.id === q.equipo_id)) return err(400, "Elige la máquina");
      const nota = String(q.nota || "").trim().slice(0, 200) || null;
      const ya = await sb(env, `maq_horas?equipo_id=eq.${q.equipo_id}&fecha=eq.${fecha}&select=id,enlace_id,foto_key,confirmado,creado,horas`);
      const filas = (ya.ok && ya.data) || [];
      if (filas.some((x) => x.id === id)) return json({ ok: true, repetido: true });
      const mia = filas.find((x) => x.enlace_id === en.id && Date.now() - new Date(x.creado).getTime() < 864e5);
      const otras = filas.filter((x) => x !== mia), firme = otras.find((x) => x.confirmado || x.foto_key);
      if (firme) return err(409, `Esa máquina ya tiene ${firme.horas} h registradas ese día por la oficina. Si hay un error, avisa al residente.`);
      if (otras.length && !foto) return err(409, `Esa máquina ya tiene ${otras[0].horas} h por confirmar ese día, registradas con otro enlace.`);
      // la hoja firmada reemplaza lo que otros enlaces dejaron por confirmar
      for (const x of otras) await sb(env, `maq_horas?id=eq.${x.id}&confirmado=is.false`, { method: "DELETE" });
      const datos = { horas: h, foto_key: foto, leido_ia: !!foto, nota, confirmado: !!foto, confirmado_en: foto ? new Date().toISOString() : null, registrado_por: por };
      let r;
      if (mia) r = await sb(env, `maq_horas?id=eq.${mia.id}`, { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify(datos) });
      else r = await sb(env, "maq_horas", { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify({ id, subcontrato_id: sub.id, obra_id: obra.id, equipo_id: q.equipo_id, fecha, enlace_id: en.id, creado_por: null, ...datos }) });
      if (!r.ok) return err(500, "No se pudieron guardar las horas: " + ((r.data && r.data.message) || r.status));
      return json({ ok: true, confirmado: !!foto, reemplazo: !!mia });
    }

    if (accion === "quitar") {
      const t = q.tabla === "viaje" ? "maq_viajes" : q.tabla === "horas" ? "maq_horas" : "";
      if (!t || !UUID.test(String(q.id || ""))) return err(400, "Registro inválido");
      const desde = new Date(Date.now() - 864e5).toISOString();
      const r = await sb(env, `${t}?id=eq.${q.id}&enlace_id=eq.${en.id}&creado=gte.${desde}`, { method: "DELETE", headers: { Prefer: "return=representation" } });
      if (!r.ok) return err(500, "No se pudo quitar");
      if (!r.data || !r.data.length) return err(403, "Solo puedes quitar lo que registraste con este enlace en las últimas 24 horas.");
      return json({ ok: true });
    }
    return err(400, "Acción inválida");
  } catch (e) {
    return err(502, "No se pudo completar: " + (e.message || e));
  }
}

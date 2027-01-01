// Marcación de entrada y salida, sin iniciar sesión: el permiso es el enlace.
//   · enlace personal de un trabajador  -> marca desde su celular, con GPS
//   · enlace de quiosco de una obra     -> teléfono o tablet fijo; marca cualquier trabajador de esa obra
//
//   GET  /api/marcar                         -> a quién pertenece el enlace y qué toca marcar
//   POST /api/marcar?lat=&lng=&acc=&trabajador=<id, solo quiosco>   cuerpo: selfie JPEG -> marcación registrada
//        opcionales: id=<uuid de la marcación, para reintentar sin duplicar>
//                    tomada=<ISO, hora en que se tomó la selfie> y tipo=entrada|salida -> marcación hecha sin señal
//                    falso=1 -> el teléfono avisó que la ubicación es simulada (app Android)
//
// Las dos llamadas llevan el encabezado  X-Marca-Token: <enlace>
// Obras con marca_metodo = 'qr' (sin selfie ni rostro):
//   · la tablet recibe los códigos del QR y, de respaldo, marca con X-Marca-Pin: <PIN> (sin cuerpo)
//   · el celular que lee el QR:  GET con X-Marca-QR: <código> -> pase de 5 minutos;  POST con X-Marca-Pase: <pase>
//   · el personal móvil sigue con su enlace y GPS, sin selfie
// La hora la pone el servidor. La selfie se guarda en R2 y, si el servicio de rostros está configurado, se compara con la foto de registro.
import { err, json, faltaConfig, sb, metros, numero, base64, leerFoto, hayRostros, rostros, resolver, ultimasDeHoy, siguiente, fechaEc, UUID,
  leerHorarios, leerTurnos, resolverDia, minutosEc, aMin, avisarAtraso } from "../../lib/marcacion.js";
import { usaQr, codigosQr, obraDelQr, crearPase, obraDelPase, trabajadorDelCelular, impedimento, comprobarPin, TXT_PIN, PASO_SEG } from "../../lib/marcacion-qr.js";
import { clavesVapid, enviarUno } from "./push.js";

// Envía una notificación a una lista de celulares suscritos
export async function enviarPush(env, subs, aviso, origen) {
  if (!subs.length || !env.FOTOS) return;
  const claves = await clavesVapid(env);
  await Promise.all(subs.map((s) => enviarUno(claves, origen, s, aviso).catch(() => 0)));
}

const ESPERA_SEG = 60;            // evita la doble marcación por tocar dos veces
const DIFERIDA_SEG = 120;         // si la selfie se tomó hace más de esto, la marcación se hizo sin señal
const DIFERIDA_MAX_DIAS = 30;     // más vieja que esto no se acepta

async function contexto(request, env) {
  const falta = faltaConfig(env);
  if (falta) return { res: err(500, falta) };
  // Celular que leyó el QR: la obra sale del pase y el trabajador, de la cookie del celular
  const pase = request.headers.get("X-Marca-Pase");
  if (pase) {
    const obra = await obraDelPase(env, pase);
    if (!obra) return { res: err(410, "El código venció. Vuelve a escanear el QR de la tablet.") };
    const t = await trabajadorDelCelular(env, request);
    if (!t) return { res: err(401, "Este celular ya no está vinculado. Vuelve a escanear el QR.") };
    const no = impedimento(t, obra);
    return no ? { res: err(403, no) } : { ctx: { modo: "qr", obra, trabajadores: [t] } };
  }
  const token = (request.headers.get("X-Marca-Token") || "").trim().toLowerCase();
  const ctx = await resolver(env, token);
  if (!ctx) return { res: err(404, "Este enlace no es válido o fue renovado. Pide uno nuevo al residente de la obra.") };
  if (ctx.error) return { res: err(403, ctx.error) };
  if (!ctx.obra.activa) return { res: err(403, "La obra está cerrada.") };
  if (ctx.modo === "celular" && usaQr(ctx.obra) && !ctx.trabajadores[0].movil) return { res: err(403, "Tu obra ahora marca con el QR de la tablet: escanéalo con la cámara de tu celular.") };
  return { ctx };
}

export async function onRequestGet({ request, env }) {
  const q = request.headers.get("X-Marca-QR");
  let ctx, pase = null;
  if (q) {
    const falta = faltaConfig(env); if (falta) return err(500, falta);
    const obra = await obraDelQr(env, q);
    if (!obra) return err(410, "El código venció. Vuelve a escanear el QR de la tablet.");
    pase = await crearPase(env, obra);
    const t = await trabajadorDelCelular(env, request);
    if (!t) return json({ modo: "qr", ahora: new Date().toISOString(), obra: { nombre: obra.nombre }, pase, vinculado: false, trabajadores: [] });
    const no = impedimento(t, obra); if (no) return err(403, no);
    ctx = { modo: "qr", obra, trabajadores: [t] };
  } else {
    const c = await contexto(request, env);
    if (c.res) return c.res;
    ctx = c.ctx;
  }
  const qr = usaQr(ctx.obra);
  const uno = ctx.modo !== "quiosco" ? ctx.trabajadores[0].id : "";
  const u = await ultimasDeHoy(env, ctx.obra.id, uno);
  const hoy = fechaEc(), ts = await leerTurnos(env, hoy, ctx.trabajadores.map((t) => t.id));
  const hs = await leerHorarios(env, [...ctx.trabajadores.map((t) => t.horario_id), ...Object.values(ts).map((t) => t.horario_id)]);
  const horarioHoy = (t) => { const r = resolverDia(hs, t.horario_id, ts[t.id], hoy); return r && r.d ? { e: r.d.e, s: r.d.s } : null; };
  const ficha = (t) => ({ id: t.id, nombre: t.nombres, cargo: t.cargo || "", ultima: u[t.id] || null, siguiente: siguiente(u[t.id]), rostro: !!t.rostro_fecha, horario: horarioHoy(t) });
  const zona = (o) => ({ nombre: o.nombre, lat: o.lat, lng: o.lng, radio_m: o.radio_m });
  return json({
    modo: ctx.modo, metodo: qr ? "qr" : "rostro", ahora: new Date().toISOString(), rostros: !qr && hayRostros(env),
    ...(pase ? { pase, vinculado: true } : {}),
    ...(qr && ctx.modo === "quiosco" ? { qr: { paso: PASO_SEG, base: (env.ORIGEN || new URL(request.url).origin).replace(/\/$/, "") + "/marcar?q=", codigos: await codigosQr(env, ctx.obra) } } : {}),
    // prueba de vida: al tomarse la selfie se pide girar la cabeza (solo si hay servicio de rostros)
    vida: !qr && hayRostros(env) && ctx.obra.prueba_vida !== false,
    obra: zona(ctx.obra), otras: (ctx.otras || []).map(zona),
    trabajadores: ctx.trabajadores.map(ficha),
  });
}

export async function onRequestPost({ request, env, waitUntil }) {
  const { ctx, res } = await contexto(request, env);
  if (res) return res;
  const url = new URL(request.url);
  let trab = ctx.trabajadores[0];
  if (ctx.modo === "quiosco") {
    const id = url.searchParams.get("trabajador") || "";
    trab = UUID.test(id) ? ctx.trabajadores.find((t) => t.id === id) : null;
    if (!trab) return err(400, "Ese trabajador no pertenece a esta obra.");
  }
  const conQr = usaQr(ctx.obra);             // sin selfie ni rostro
  const foto = conQr ? null : await leerFoto(request);
  if (foto && foto.res) return foto.res;
  // Prueba de vida: el cuerpo trae dos JPEG seguidos (de frente + con la cabeza girada); corte = bytes de la primera
  let foto2 = null;
  const corte = Math.round(Number(url.searchParams.get("corte")) || 0);
  if (foto && corte > 1000 && corte < foto.bytes.length - 1000 && foto.bytes[corte] === 0xff && foto.bytes[corte + 1] === 0xd8) { foto2 = foto.bytes.subarray(corte); foto.bytes = foto.bytes.subarray(0, corte); }

  // Marcación hecha sin señal: llega después, con la hora en que se tomó la selfie (hora del teléfono)
  const idPedido = (url.searchParams.get("id") || "").toLowerCase();
  const id = UUID.test(idPedido) ? idPedido : crypto.randomUUID();
  const tomada = new Date((ctx.modo !== "qr" && url.searchParams.get("tomada")) || "");      // con el QR siempre vale la hora del servidor
  const atraso = Number.isFinite(tomada.getTime()) ? (Date.now() - tomada.getTime()) / 1000 : 0;
  if (atraso > DIFERIDA_MAX_DIAS * 86400) return err(410, "Esta marcación es demasiado antigua para registrarse.");
  const diferida = atraso > DIFERIDA_SEG, relojAdelantado = atraso < -DIFERIDA_SEG;
  const momento = diferida ? tomada : new Date();
  if (UUID.test(idPedido)) {      // reintento de una marcación que ya llegó
    const ya = await sb(env, `marcaciones?id=eq.${id}&select=tipo,momento,estado,motivo`);
    if (ya.ok && ya.data && ya.data[0]) return json({ ok: true, repetida: true, tipo: ya.data[0].tipo, momento: ya.data[0].momento, estado: ya.data[0].estado, motivos: ya.data[0].motivo ? ya.data[0].motivo.split(" · ") : [], nombre: trab.nombres });
  }

  // Tablet con PIN. Si se marcó sin señal, un PIN malo no borra la marcación: queda por revisar.
  let pinMal = "";
  if (conQr && ctx.modo === "quiosco") {
    const p = await comprobarPin(env, trab.id, request.headers.get("X-Marca-Pin") || "");
    if (p !== "ok") { if (!diferida || p === "error") return err(p === "bloqueado" ? 423 : p === "error" ? 503 : 403, TXT_PIN[p]); pinMal = p === "mal" ? "El PIN no era correcto" : "PIN sin comprobar"; }
  }

  const delDia = await sb(env, `marcaciones?trabajador_id=eq.${trab.id}&fecha=eq.${fechaEc(momento)}&estado=neq.anulada&select=tipo,momento&order=momento.asc`);
  const previas = ((delDia.ok && delDia.data) || []).filter((m) => new Date(m.momento).getTime() <= momento.getTime());
  const ult = previas[previas.length - 1] || null;
  if (ult && momento.getTime() - new Date(ult.momento).getTime() < ESPERA_SEG * 1000)
    return err(429, `Ya quedó registrada tu ${ult.tipo} hace un momento.`);
  const tipoPedido = url.searchParams.get("tipo");
  const tipo = diferida && (tipoPedido === "entrada" || tipoPedido === "salida") ? tipoPedido : siguiente(ult);
  const gpsFalso = url.searchParams.get("falso") === "1";

  // Ubicación y zona
  const pos = (k, a, b) => (conQr && ctx.modo !== "celular" ? null : numero(url.searchParams.get(k), a, b));    // con QR o PIN en la tablet no se guarda ubicación
  const lat = pos("lat", -90, 90), lng = pos("lng", -180, 180), acc = pos("acc", 0, 100000);
  const hayGps = lat !== null && lng !== null;
  // Tolerancia: el radio de la obra más la imprecisión del GPS (hasta 50 m)
  const medir = (o) => { const d = hayGps && o.lat !== null && o.lng !== null ? Math.round(metros(lat, lng, o.lat, o.lng)) : null; return { d, fuera: d !== null && d > (o.radio_m || 100) + Math.min(acc || 0, 50) }; };
  let z = medir(ctx.obra);
  // Personal móvil: si no está en su obra pero sí dentro de otra, la marcación queda en esa obra
  if (hayGps && (z.fuera || z.d === null) && ctx.otras && ctx.otras.length) {
    const cerca = ctx.otras.map((o) => ({ o, ...medir(o) })).filter((x) => x.d !== null && !x.fuera).sort((a, b) => a.d - b.d)[0];
    if (cerca) { ctx.obra = cerca.o; z = cerca; }
  }
  const dist = z.d, fuera = z.fuera;

  // Selfie a R2
  const key = !foto ? null : `obras/${ctx.obra.id}/marcaciones/${momento.getUTCFullYear()}/${String(momento.getUTCMonth() + 1).padStart(2, "0")}/${id}.jpg`;
  if (foto) await env.FOTOS.put(key, foto.bytes, { httpMetadata: { contentType: "image/jpeg" } });

  // Rostro y YOLO (si el servicio está configurado y responde)
  let rostroOk = null, score = null, personas = null, epp = null, caras = null, vida = null, respondio = false;
  if (foto && hayRostros(env)) {
    const v = trab.rostro_fecha ? await sb(env, `trabajador_rostros?trabajador_id=eq.${trab.id}&select=vector`) : null;
    const vector = v && v.ok && v.data && v.data[0] ? v.data[0].vector : null;
    const a = await rostros(env, "/analizar", { imagen: base64(foto.bytes), vector, ...(foto2 ? { imagen2: base64(foto2) } : {}) });
    if (a) {
      respondio = true;
      if (a.giro && typeof a.giro.ok === "boolean") vida = a.giro.ok;
      caras = typeof a.caras === "number" ? a.caras : null;
      personas = typeof a.personas === "number" ? a.personas : null;
      epp = a.epp && typeof a.epp === "object" ? { casco: a.epp.casco ?? null, chaleco: a.epp.chaleco ?? null } : null;
      if (vector && typeof a.score === "number") { score = Math.round(a.score * 1000) / 1000; rostroOk = !!a.coincide; }
    }
  }

  // Atraso: solo la primera entrada del día, contra el horario asignado al trabajador
  let tarde = null;
  if (tipo === "entrada" && !previas.some((m) => m.tipo === "entrada")) {
    const dia = fechaEc(momento), turno = (await leerTurnos(env, dia, [trab.id]))[trab.id];
    const r = resolverDia(await leerHorarios(env, [trab.horario_id, turno && turno.horario_id]), trab.horario_id, turno, dia);
    if (r && r.d) { const min = minutosEc(momento) - aMin(r.d.e); if (min > r.tolerancia) tarde = min; }
  }

  const motivos = [];
  if (fuera) motivos.push("Fuera de la zona de la obra");
  if (ctx.modo === "celular" && !hayGps) motivos.push("Sin ubicación");
  if (pinMal) motivos.push(pinMal);
  if (gpsFalso) motivos.push("Ubicación simulada en el teléfono");
  if (diferida) motivos.push("Marcada sin señal, con la hora del teléfono");
  if (relojAdelantado) motivos.push("El reloj del teléfono está adelantado");
  if (caras === 0) motivos.push("No se ve una cara en la selfie");
  else if (rostroOk === false) motivos.push("El rostro no coincide con el registrado");
  if (vida === false) motivos.push("No pasó la prueba de vida (no giró la cabeza)");
  else if (vida === null && respondio && !diferida && !foto2 && trab.rostro_fecha && ctx.obra.prueba_vida !== false) motivos.push("Sin prueba de vida");

  const fila = {
    id, atraso_min: tarde, ...(diferida ? { momento: momento.toISOString(), fecha: fechaEc(momento), diferida: true } : {}), recibida: new Date().toISOString(), gps_falso: gpsFalso,
    trabajador_id: trab.id, obra_id: ctx.obra.id, tipo, modo: ctx.modo, lat, lng, precision_m: acc, distancia_m: dist, fuera_zona: fuera,
    foto_key: key, rostro_ok: rostroOk, rostro_score: score, vida, personas, epp, estado: motivos.length ? "revisar" : "ok", motivo: motivos.join(" · ") || null,
  };
  const ins = await sb(env, "marcaciones", { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify(fila) });
  if (!ins.ok || !ins.data || !ins.data[0]) {
    if (key) await env.FOTOS.delete(key);
    return err(500, "No se pudo guardar la marcación. Intenta de nuevo.");
  }
  const m = ins.data[0];
  if (tarde && !diferida) {
    const hh = new Date(momento.getTime() - 5 * 3600 * 1000).toISOString().slice(11, 16);
    const tarea = avisarAtraso(env, new URL(request.url).origin, ctx.obra, trab, tarde, hh, (subs, aviso, origen) => enviarPush(env, subs, aviso, origen));
    if (waitUntil) waitUntil(tarea); else await tarea;
  }
  return json({ ok: true, tipo: m.tipo, momento: m.momento, estado: m.estado, motivos, nombre: trab.nombres, distancia_m: dist, fuera_zona: fuera, rostro_ok: rostroOk, vida, obra: ctx.obra.nombre, diferida, atraso_min: tarde });
}

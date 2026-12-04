// Marcación de entrada y salida, sin iniciar sesión: el permiso es el enlace.
//   · enlace personal de un trabajador  -> marca desde su celular, con GPS
//   · enlace de quiosco de una obra     -> teléfono o tablet fijo; marca cualquier trabajador de esa obra
//
//   GET  /api/marcar                         -> a quién pertenece el enlace y qué toca marcar
//   POST /api/marcar?lat=&lng=&acc=&trabajador=<id, solo quiosco>   cuerpo: selfie JPEG -> marcación registrada
//
// Las dos llamadas llevan el encabezado  X-Marca-Token: <enlace>
// La hora la pone el servidor. La selfie se guarda en R2 y, si el servicio de rostros está configurado, se compara con la foto de registro.
import { err, json, faltaConfig, sb, metros, numero, base64, leerFoto, hayRostros, rostros, resolver, ultimasDeHoy, siguiente, UUID } from "../../lib/marcacion.js";

const ESPERA_SEG = 60; // evita la doble marcación por tocar dos veces

async function contexto(request, env) {
  const falta = faltaConfig(env);
  if (falta) return { res: err(500, falta) };
  const token = (request.headers.get("X-Marca-Token") || "").trim().toLowerCase();
  const ctx = await resolver(env, token);
  if (!ctx) return { res: err(404, "Este enlace no es válido o fue renovado. Pide uno nuevo al residente de la obra.") };
  if (ctx.error) return { res: err(403, ctx.error) };
  if (!ctx.obra.activa) return { res: err(403, "La obra está cerrada.") };
  return { ctx };
}

export async function onRequestGet({ request, env }) {
  const { ctx, res } = await contexto(request, env);
  if (res) return res;
  const uno = ctx.modo === "celular" ? ctx.trabajadores[0].id : "";
  const u = await ultimasDeHoy(env, ctx.obra.id, uno);
  const ficha = (t) => ({ id: t.id, nombre: t.nombres, cargo: t.cargo || "", ultima: u[t.id] || null, siguiente: siguiente(u[t.id]), rostro: !!t.rostro_fecha });
  return json({
    modo: ctx.modo, ahora: new Date().toISOString(), rostros: hayRostros(env),
    obra: { nombre: ctx.obra.nombre, lat: ctx.obra.lat, lng: ctx.obra.lng, radio_m: ctx.obra.radio_m },
    trabajadores: ctx.trabajadores.map(ficha),
  });
}

export async function onRequestPost({ request, env }) {
  const { ctx, res } = await contexto(request, env);
  if (res) return res;
  const url = new URL(request.url);
  let trab = ctx.trabajadores[0];
  if (ctx.modo === "quiosco") {
    const id = url.searchParams.get("trabajador") || "";
    trab = UUID.test(id) ? ctx.trabajadores.find((t) => t.id === id) : null;
    if (!trab) return err(400, "Ese trabajador no pertenece a esta obra.");
  }
  const foto = await leerFoto(request);
  if (foto.res) return foto.res;

  const ult = (await ultimasDeHoy(env, ctx.obra.id, trab.id))[trab.id] || null;
  if (ult && Date.now() - new Date(ult.momento).getTime() < ESPERA_SEG * 1000)
    return err(429, `Ya quedó registrada tu ${ult.tipo} hace un momento.`);
  const tipo = siguiente(ult);

  // Ubicación y zona
  const lat = numero(url.searchParams.get("lat"), -90, 90), lng = numero(url.searchParams.get("lng"), -180, 180);
  const acc = numero(url.searchParams.get("acc"), 0, 100000);
  const hayGps = lat !== null && lng !== null, hayZona = ctx.obra.lat !== null && ctx.obra.lng !== null;
  const dist = hayGps && hayZona ? Math.round(metros(lat, lng, ctx.obra.lat, ctx.obra.lng)) : null;
  // Tolerancia: el radio de la obra más la imprecisión del GPS (hasta 50 m)
  const fuera = dist !== null && dist > (ctx.obra.radio_m || 100) + Math.min(acc || 0, 50);

  // Selfie a R2
  const d = new Date();
  const key = `obras/${ctx.obra.id}/marcaciones/${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${crypto.randomUUID()}.jpg`;
  await env.FOTOS.put(key, foto.bytes, { httpMetadata: { contentType: "image/jpeg" } });

  // Rostro y YOLO (si el servicio está configurado y responde)
  let rostroOk = null, score = null, personas = null, epp = null, caras = null;
  if (hayRostros(env)) {
    const v = trab.rostro_fecha ? await sb(env, `trabajador_rostros?trabajador_id=eq.${trab.id}&select=vector`) : null;
    const vector = v && v.ok && v.data && v.data[0] ? v.data[0].vector : null;
    const a = await rostros(env, "/analizar", { imagen: base64(foto.bytes), vector });
    if (a) {
      caras = typeof a.caras === "number" ? a.caras : null;
      personas = typeof a.personas === "number" ? a.personas : null;
      epp = a.epp && typeof a.epp === "object" ? { casco: a.epp.casco ?? null, chaleco: a.epp.chaleco ?? null } : null;
      if (vector && typeof a.score === "number") { score = Math.round(a.score * 1000) / 1000; rostroOk = !!a.coincide; }
    }
  }

  const motivos = [];
  if (fuera) motivos.push("Fuera de la zona de la obra");
  if (ctx.modo === "celular" && !hayGps) motivos.push("Sin ubicación");
  if (caras === 0) motivos.push("No se ve una cara en la selfie");
  else if (rostroOk === false) motivos.push("El rostro no coincide con el registrado");

  const fila = {
    trabajador_id: trab.id, obra_id: ctx.obra.id, tipo, modo: ctx.modo, lat, lng, precision_m: acc, distancia_m: dist, fuera_zona: fuera,
    foto_key: key, rostro_ok: rostroOk, rostro_score: score, personas, epp, estado: motivos.length ? "revisar" : "ok", motivo: motivos.join(" · ") || null,
  };
  const ins = await sb(env, "marcaciones", { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify(fila) });
  if (!ins.ok || !ins.data || !ins.data[0]) {
    await env.FOTOS.delete(key);
    return err(500, "No se pudo guardar la marcación. Intenta de nuevo.");
  }
  const m = ins.data[0];
  return json({ ok: true, tipo: m.tipo, momento: m.momento, estado: m.estado, motivos, nombre: trab.nombres, distancia_m: dist, fuera_zona: fuera, rostro_ok: rostroOk });
}

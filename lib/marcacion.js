// Piezas comunes de la marcación de asistencia (las usan /api/marcar y /api/marcar/rostro).
// Aquí se habla con Supabase con la clave de servicio: estas funciones corren solo en el servidor.

export const TOKEN = /^[0-9a-f]{32}$/;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_FOTO = 2 * 1024 * 1024; // la pantalla comprime la selfie a ~80 KB

export const err = (status, error) => Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
export const json = (data) => Response.json(data, { headers: { "Cache-Control": "no-store" } });

export function faltaConfig(env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) return "Falta el secreto SUPABASE_SERVICE_KEY en Cloudflare (guía: Marcación, paso 2).";
  if (!env.FOTOS) return "Falta el vínculo FOTOS al bucket R2.";
  return "";
}

// Consulta a Supabase como servidor. Devuelve { ok, status, data }.
export async function sb(env, ruta, init = {}) {
  const r = await fetch(env.SUPABASE_URL.replace(/\/$/, "") + "/rest/v1/" + ruta, {
    ...init,
    headers: { apikey: env.SUPABASE_SERVICE_KEY, Authorization: "Bearer " + env.SUPABASE_SERVICE_KEY, "Content-Type": "application/json", ...(init.headers || {}) },
  });
  let data = null;
  try { data = await r.json(); } catch (_) {}
  return { ok: r.ok, status: r.status, data };
}

// Día en hora de Ecuador (UTC-5, sin horario de verano)
export const fechaEc = (d = new Date()) => new Date(d.getTime() - 5 * 3600 * 1000).toISOString().slice(0, 10);

// Distancia en metros entre dos puntos (haversine)
export function metros(lat1, lng1, lat2, lng2) {
  const R = 6371000, k = Math.PI / 180, a = (lat2 - lat1) * k, b = (lng2 - lng1) * k;
  const h = Math.sin(a / 2) ** 2 + Math.cos(lat1 * k) * Math.cos(lat2 * k) * Math.sin(b / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function numero(v, min, max) {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
}

export function base64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

// Lee la selfie del cuerpo de la petición. Devuelve { bytes } o { res } con el error.
export async function leerFoto(request) {
  if ((request.headers.get("Content-Type") || "") !== "image/jpeg") return { res: err(415, "La foto debe ser JPEG.") };
  if (Number(request.headers.get("Content-Length") || 0) > MAX_FOTO) return { res: err(413, "La foto pesa demasiado.") };
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length < 1000 || bytes.length > MAX_FOTO) return { res: err(bytes.length ? 413 : 400, bytes.length < 1000 ? "No llegó la foto." : "La foto pesa demasiado.") };
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return { res: err(415, "La foto debe ser JPEG.") };
  return { bytes };
}

// Servicio de rostros (YOLO + comparación). Devuelve la respuesta o null si no está configurado o no contesta.
export const hayRostros = (env) => !!(env.ROSTROS_URL && env.ROSTROS_CLAVE);
export async function rostros(env, ruta, cuerpo, ms = 9000) {
  if (!hayRostros(env)) return null;
  try {
    const r = await fetch(env.ROSTROS_URL.replace(/\/$/, "") + ruta, {
      method: cuerpo ? "POST" : "GET",
      headers: { "X-Clave": env.ROSTROS_CLAVE, ...(cuerpo ? { "Content-Type": "application/json" } : {}) },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
      signal: AbortSignal.timeout(ms),
    });
    if (!r.ok) return null;
    return await r.json();
  } catch (_) { return null; }
}

// A quién pertenece un enlace: a un trabajador (celular) o a una obra (quiosco). null si no existe o está inactivo.
export async function resolver(env, token) {
  if (!TOKEN.test(token)) return null;
  const t = await sb(env, `trabajadores?marca_token=eq.${token}&select=id,nombres,cargo,obra_id,activo,rostro_fecha,horario_id,movil`);
  if (t.ok && t.data && t.data[0]) {
    const tr = t.data[0];
    if (!tr.activo) return { error: "Tu enlace está desactivado. Habla con el residente de la obra." };
    if (!tr.obra_id) return { error: "No tienes una obra asignada. Habla con el residente." };
    const o = await sb(env, `obras?id=eq.${tr.obra_id}&select=id,nombre,lat,lng,radio_m,activa,prueba_vida`);
    if (!o.ok || !o.data || !o.data[0]) return { error: "No se encontró tu obra." };
    // Personal móvil: puede marcar en cualquier otra obra activa que tenga zona
    let otras = [];
    if (tr.movil) { const x = await sb(env, `obras?activa=is.true&lat=not.is.null&lng=not.is.null&id=neq.${tr.obra_id}&select=id,nombre,lat,lng,radio_m,activa,prueba_vida`); otras = (x.ok && x.data) || []; }
    return { modo: "celular", obra: o.data[0], trabajadores: [tr], otras };
  }
  const o = await sb(env, `obras?quiosco_token=eq.${token}&select=id,nombre,lat,lng,radio_m,activa,prueba_vida`);
  if (o.ok && o.data && o.data[0]) {
    const l = await sb(env, `trabajadores?obra_id=eq.${o.data[0].id}&activo=is.true&select=id,nombres,cargo,obra_id,activo,rostro_fecha,horario_id&order=nombres.asc`);
    return { modo: "quiosco", obra: o.data[0], trabajadores: (l.ok && l.data) || [] };
  }
  return null;
}

// Última marcación válida de hoy de cada trabajador de la obra: { <trabajador_id>: { tipo, momento } }
export async function ultimasDeHoy(env, obraId, trabajadorId, fecha) {
  // de un trabajador se miran todas sus obras (el personal móvil puede entrar en una y salir en otra)
  const filtro = trabajadorId ? `trabajador_id=eq.${trabajadorId}` : `obra_id=eq.${obraId}`;
  const r = await sb(env, `marcaciones?${filtro}&fecha=eq.${fecha || fechaEc()}&estado=neq.anulada&select=trabajador_id,tipo,momento&order=momento.asc`);
  const u = {};
  for (const m of (r.ok && r.data) || []) u[m.trabajador_id] = { tipo: m.tipo, momento: m.momento };
  return u;
}
export const siguiente = (ultima) => (ultima && ultima.tipo === "entrada" ? "salida" : "entrada");

/* ---------- horarios ---------- */
// Día de la semana de una fecha AAAA-MM-DD: 1 = lunes … 7 = domingo
export const diaSemana = (fecha) => ((new Date(fecha + "T12:00:00Z").getUTCDay() + 6) % 7) + 1;
// Minutos desde la medianoche, en hora de Ecuador
export const minutosEc = (d) => { const x = new Date(new Date(d).getTime() - 5 * 3600 * 1000); return x.getUTCHours() * 60 + x.getUTCMinutes(); };
export const aMin = (hhmm) => { const m = /^(\d{1,2}):(\d{2})/.exec(hhmm || ""); return m ? +m[1] * 60 + +m[2] : null; };
// Horario que rige ese día: { e, s, alm } o null si no es laborable
export function horarioDelDia(horario, fecha) {
  const d = horario && horario.dias && horario.dias[String(diaSemana(fecha))];
  return d && aMin(d.e) !== null && aMin(d.s) !== null ? d : null;
}
// Día que rige para un trabajador: su turno de esa fecha (si lo tiene) manda sobre su horario fijo.
// Devuelve { d: { e, s, alm } | null (no laborable), tolerancia } o null si no tiene horario ni turno.
export function resolverDia(horarios, horarioId, turno, fecha) {
  const base = horarios[horarioId] || null, tol = (h) => (h && h.tolerancia_min != null ? h.tolerancia_min : 5);
  if (turno) {
    if (turno.libre) return { d: null, tolerancia: tol(base) };
    if (aMin(turno.e) !== null && aMin(turno.s) !== null) return { d: { e: turno.e, s: turno.s, alm: turno.alm || 0 }, tolerancia: tol(base) };
    const h = horarios[turno.horario_id];
    if (h) return { d: horarioDelDia(h, fecha) || Object.values(h.dias || {})[0] || null, tolerancia: tol(h) };
  }
  return base ? { d: horarioDelDia(base, fecha), tolerancia: tol(base) } : null;
}
// Turnos de una fecha: { <trabajador_id>: turno }
export async function leerTurnos(env, fecha, ids) {
  const u = [...new Set(ids.filter(Boolean))];
  if (!u.length) return {};
  const r = await sb(env, `turnos?fecha=eq.${fecha}&trabajador_id=in.(${u.join(",")})&select=trabajador_id,horario_id,e,s,alm,libre`);
  return Object.fromEntries(((r.ok && r.data) || []).map((t) => [t.trabajador_id, t]));
}
// Plantillas de horario por id (solo las que se piden)
export async function leerHorarios(env, ids) {
  const u = [...new Set(ids.filter(Boolean))];
  if (!u.length) return {};
  const r = await sb(env, `horarios?id=in.(${u.join(",")})&select=id,nombre,dias,tolerancia_min`);
  return Object.fromEntries(((r.ok && r.data) || []).map((h) => [h.id, h]));
}
// Notificación a los administradores y a los residentes de una obra (queda en la campana y llega al celular)
export async function avisar(env, obraId, aviso, enviar) {
  try {
    const [a, m] = await Promise.all([sb(env, "perfiles?rol=eq.admin&select=id"), obraId ? sb(env, `obra_miembros?obra_id=eq.${obraId}&select=user_id`) : { ok: true, data: [] }]);
    const ids = [...new Set([...((a.ok && a.data) || []).map((x) => x.id), ...((m.ok && m.data) || []).map((x) => x.user_id)])];
    if (!ids.length) return 0;
    await sb(env, "avisos", { method: "POST", body: JSON.stringify(ids.map((id) => ({ user_id: id, ...aviso, enviado: true }))) });
    const s = await sb(env, `push_suscripciones?user_id=in.(${ids.join(",")})&select=endpoint,p256dh,auth`);
    await enviar((s.ok && s.data) || [], aviso);
    return ids.length;
  } catch (_) { return 0; }
}
// Aviso de atraso a los administradores y a los residentes de la obra (notificación en el celular)
export function avisarAtraso(env, origen, obra, trab, minutos, hhmm, enviar) {
  return avisar(env, obra.id, { titulo: "Atraso: " + trab.nombres, cuerpo: `${obra.nombre} · llegó ${minutos} min tarde (${hhmm})`, url: "/marcacion" }, (subs, aviso) => enviar(subs, aviso, origen));
}

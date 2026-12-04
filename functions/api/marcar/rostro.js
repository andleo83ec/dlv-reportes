// Foto de registro de un trabajador (la que se compara con cada selfie). Solo usuarios con sesión y acceso al trabajador.
//   GET    /api/marcar/rostro                    -> estado del servicio de rostros
//   POST   /api/marcar/rostro?trabajador=<id>    cuerpo: foto JPEG -> guarda el rostro
//   DELETE /api/marcar/rostro?trabajador=<id>    -> borra el rostro y su foto
// Encabezado  Authorization: Bearer <token de Supabase>
import { err, json, faltaConfig, sb, base64, leerFoto, hayRostros, rostros, UUID } from "../../../lib/marcacion.js";

// Quién llama y, si pide un trabajador, que lo pueda ver (lo decide RLS)
async function validar(request, env, pideTrabajador) {
  const falta = faltaConfig(env);
  if (falta) return { res: err(500, falta) };
  const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return { res: err(401, "Inicia sesión") };
  const base = env.SUPABASE_URL.replace(/\/$/, ""), h = { apikey: env.SUPABASE_ANON_KEY, Authorization: "Bearer " + token };
  const u = await fetch(base + "/auth/v1/user", { headers: h });
  if (!u.ok) return { res: err(401, "Tu sesión venció. Vuelve a entrar.") };
  const usuario = await u.json();
  if (!pideTrabajador) return { usuario };
  const id = new URL(request.url).searchParams.get("trabajador") || "";
  if (!UUID.test(id)) return { res: err(400, "Trabajador inválido") };
  const r = await fetch(`${base}/rest/v1/trabajadores?select=id,obra_id,nombres&id=eq.${id}`, { headers: h });
  const filas = r.ok ? await r.json() : [];
  if (!Array.isArray(filas) || filas.length !== 1) return { res: err(403, "No tienes acceso a este trabajador.") };
  if (!filas[0].obra_id) return { res: err(400, "Asigna primero una obra al trabajador.") };
  return { usuario, trab: filas[0] };
}

export async function onRequestGet({ request, env }) {
  const v = await validar(request, env, false);
  if (v.res) return v.res;
  if (!hayRostros(env)) return json({ configurado: false, responde: false });
  const s = await rostros(env, "/salud", null, 6000);
  return json({ configurado: true, responde: !!(s && s.ok), motor: (s && s.motor) || null, yolo: !!(s && s.yolo), epp: !!(s && s.epp) });
}

export async function onRequestPost({ request, env }) {
  const v = await validar(request, env, true);
  if (v.res) return v.res;
  if (!hayRostros(env)) return err(503, "El servicio de rostros no está configurado todavía (guía: Marcación, paso 5).");
  const foto = await leerFoto(request);
  if (foto.res) return foto.res;
  const a = await rostros(env, "/analizar", { imagen: base64(foto.bytes) }, 15000);
  if (!a) return err(502, "El servicio de rostros no responde. Intenta en un momento.");
  if (a.caras === 0 || !Array.isArray(a.vector)) return err(422, "No se ve una cara clara. Toma la foto de frente, sin casco ni gafas, con buena luz.");
  if (a.caras > 1) return err(422, "Hay más de una cara en la foto. Debe salir solo el trabajador.");

  const key = `obras/${v.trab.obra_id}/rostros/${v.trab.id}.jpg`;
  await env.FOTOS.put(key, foto.bytes, { httpMetadata: { contentType: "image/jpeg" } });
  const ahora = new Date().toISOString();
  const g = await sb(env, "trabajador_rostros?on_conflict=trabajador_id", {
    method: "POST", headers: { Prefer: "resolution=merge-duplicates" },
    body: JSON.stringify({ trabajador_id: v.trab.id, vector: a.vector, motor: a.motor || null, foto_key: key, creado_por: v.usuario.id, creado: ahora }),
  });
  if (!g.ok) return err(500, "No se pudo guardar el rostro. ¿Ejecutaste supabase/marcacion.sql?");
  await sb(env, `trabajadores?id=eq.${v.trab.id}`, { method: "PATCH", body: JSON.stringify({ rostro_fecha: ahora }) });
  return json({ ok: true, rostro_fecha: ahora });
}

export async function onRequestDelete({ request, env }) {
  const v = await validar(request, env, true);
  if (v.res) return v.res;
  const r = await sb(env, `trabajador_rostros?trabajador_id=eq.${v.trab.id}&select=foto_key`);
  const key = r.ok && r.data && r.data[0] ? r.data[0].foto_key : null;
  const d = await sb(env, `trabajador_rostros?trabajador_id=eq.${v.trab.id}`, { method: "DELETE" });
  if (!d.ok) return err(500, "No se pudo borrar el rostro.");
  if (key) await env.FOTOS.delete(key);
  await sb(env, `trabajadores?id=eq.${v.trab.id}`, { method: "PATCH", body: JSON.stringify({ rostro_fecha: null }) });
  return json({ ok: true });
}

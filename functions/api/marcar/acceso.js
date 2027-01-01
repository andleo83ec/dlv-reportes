// PIN y celular vinculado de los trabajadores. Solo usuarios con sesión y acceso a cada trabajador (lo decide RLS).
//   GET    /api/marcar/acceso?obra=<id>          -> { <trabajador>: { pin: bool, celular: fecha | null } }
//   POST   /api/marcar/acceso                    cuerpo { trabajadores: [ids] } -> crea PIN nuevos; se muestran una sola vez
//   DELETE /api/marcar/acceso?trabajador=<id>    -> libera el celular vinculado
// Encabezado  Authorization: Bearer <token de Supabase>
import { err, json, faltaConfig, sb, UUID } from "../../../lib/marcacion.js";
import { crearPin } from "../../../lib/marcacion-qr.js";

const FALTA_SQL = "Falta activar el QR y el PIN: ejecuta supabase/marcacion_qr.sql en Supabase.";
async function validar(request, env, filtro) {
  const falta = faltaConfig(env);
  if (falta) return { res: err(500, falta) };
  const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return { res: err(401, "Inicia sesión") };
  const base = env.SUPABASE_URL.replace(/\/$/, ""), h = { apikey: env.SUPABASE_ANON_KEY, Authorization: "Bearer " + token };
  const u = await fetch(base + "/auth/v1/user", { headers: h });
  if (!u.ok) return { res: err(401, "Tu sesión venció. Vuelve a entrar.") };
  const r = await fetch(`${base}/rest/v1/trabajadores?select=id&${filtro}`, { headers: h });
  const filas = r.ok ? await r.json() : [];
  return { usuario: await u.json(), ids: Array.isArray(filas) ? filas.map((t) => t.id) : [] };
}

export async function onRequestGet({ request, env }) {
  const obra = new URL(request.url).searchParams.get("obra") || "";
  if (!UUID.test(obra)) return err(400, "Obra inválida");
  const v = await validar(request, env, `obra_id=eq.${obra}`);
  if (v.res) return v.res;
  if (!v.ids.length) return json({});
  const en = `trabajador_id=in.(${v.ids.join(",")})`;
  const [p, e] = await Promise.all([sb(env, `marcacion_pines?${en}&select=trabajador_id`), sb(env, `marcacion_equipos?${en}&select=trabajador_id,vinculado`)]);
  if (!p.ok || !e.ok) return err(503, FALTA_SQL);
  const pin = new Set(p.data.map((x) => x.trabajador_id)), cel = Object.fromEntries(e.data.map((x) => [x.trabajador_id, x.vinculado]));
  return json(Object.fromEntries(v.ids.map((id) => [id, { pin: pin.has(id), celular: cel[id] || null }])));
}

export async function onRequestPost({ request, env }) {
  let c = {}; try { c = (await request.json()) || {}; } catch (_) {}
  const ids = [...new Set(Array.isArray(c.trabajadores) ? c.trabajadores : [])];
  if (!ids.length || ids.length > 40 || !ids.every((x) => typeof x === "string" && UUID.test(x))) return err(400, "Elige entre 1 y 40 trabajadores.");
  const v = await validar(request, env, `id=in.(${ids.join(",")})`);
  if (v.res) return v.res;
  if (v.ids.length !== ids.length) return err(403, "No tienes acceso a alguno de esos trabajadores.");
  const pines = [];
  for (const id of v.ids) { const pin = await crearPin(env, id, v.usuario.id); if (pin) pines.push({ id, pin }); }
  return pines.length ? json({ pines }) : err(503, FALTA_SQL);
}

export async function onRequestDelete({ request, env }) {
  const id = new URL(request.url).searchParams.get("trabajador") || "";
  if (!UUID.test(id)) return err(400, "Trabajador inválido");
  const v = await validar(request, env, `id=eq.${id}`);
  if (v.res) return v.res;
  if (!v.ids.length) return err(403, "No tienes acceso a este trabajador.");
  const d = await sb(env, `marcacion_equipos?trabajador_id=eq.${id}`, { method: "DELETE" });
  return d.ok ? json({ ok: true }) : err(500, "No se pudo liberar el celular.");
}

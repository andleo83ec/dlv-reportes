// /api/usuarios — administración de usuarios de la plataforma. Solo administradores.
//   GET                          -> { usuarios: [{ id, email, nombre, rol, obras: [obra_id], ultimo, bloqueado }], obras: [{ id, nombre }] }
//   POST ?accion=crear           { email, nombre, rol, clave, obras: [] }
//   POST ?accion=editar          { id, nombre, rol, obras: [] }
//   POST ?accion=clave           { id, clave }          (clave nueva; el usuario la cambia después en «Mi clave»)
//   POST ?accion=bloquear        { id, bloqueado }      (no borra nada: solo impide entrar)
// Las cuentas se crean con la clave de servicio de Supabase (secreto SUPABASE_SERVICE_KEY); la clave nunca se guarda aquí.
import { UUID, err, json, sb } from "../../lib/marcacion.js";

const ROLES = ["admin", "residente", "externo"];
const admin = (env, ruta, init = {}) =>
  fetch(`${env.SUPABASE_URL}/auth/v1/admin/${ruta}`, { ...init, headers: { apikey: env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`, "Content-Type": "application/json", ...(init.headers || {}) } })
    .then(async (r) => ({ ok: r.ok, status: r.status, data: await r.json().catch(() => null) }));

async function quien(request, env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) return { res: err(500, "Falta el secreto SUPABASE_SERVICE_KEY en Cloudflare.") };
  const tk = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!tk) return { res: err(401, "Inicia sesión.") };
  const u = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, { headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: `Bearer ${tk}` } });
  const me = u.ok ? await u.json().catch(() => null) : null;
  if (!me || !me.id) return { res: err(401, "La sesión venció. Vuelve a entrar.") };
  const p = await sb(env, `perfiles?id=eq.${me.id}&select=rol`);
  if (!(p.ok && p.data && p.data[0] && p.data[0].rol === "admin")) return { res: err(403, "Solo un administrador puede manejar usuarios.") };
  return { yo: me.id };
}
const claveOk = (c) => typeof c === "string" && c.length >= 8 && c.length <= 72;
const mensaje = (r) => { const m = (r.data && (r.data.msg || r.data.message || r.data.error_description || r.data.error)) || ""; return /already|registered|exists/i.test(m) ? "Ya existe un usuario con ese correo." : /password/i.test(m) ? "La clave no es válida: usa al menos 8 caracteres." : m || "Supabase respondió " + r.status; };

async function ponerObras(env, id, obras) {
  const l = [...new Set((Array.isArray(obras) ? obras : []).filter((o) => UUID.test(String(o))))];
  await sb(env, `obra_miembros?user_id=eq.${id}`, { method: "DELETE" });
  if (l.length) await sb(env, "obra_miembros", { method: "POST", body: JSON.stringify(l.map((obra_id) => ({ obra_id, user_id: id }))) });
}

export async function onRequestGet({ request, env }) {
  const { res } = await quien(request, env);
  if (res) return res;
  const [us, pf, mi, ob] = await Promise.all([admin(env, "users?per_page=200"), sb(env, "perfiles?select=id,nombre,rol"), sb(env, "obra_miembros?select=obra_id,user_id"), sb(env, "obras?select=id,nombre,activa&order=nombre.asc")]);
  if (!us.ok) return err(502, "No se pudo leer la lista de usuarios.");
  const perfiles = Object.fromEntries(((pf.ok && pf.data) || []).map((p) => [p.id, p]));
  const hoy = Date.now();
  return json({
    usuarios: ((us.data && us.data.users) || []).map((u) => ({ id: u.id, email: u.email, nombre: (perfiles[u.id] || {}).nombre || "", rol: (perfiles[u.id] || {}).rol || "residente",
      obras: ((mi.ok && mi.data) || []).filter((m) => m.user_id === u.id).map((m) => m.obra_id), ultimo: u.last_sign_in_at || null, bloqueado: !!(u.banned_until && new Date(u.banned_until).getTime() > hoy) }))
      .sort((a, b) => (a.nombre || a.email).localeCompare(b.nombre || b.email)),
    obras: ((ob.ok && ob.data) || []).filter((o) => o.activa !== false).map((o) => ({ id: o.id, nombre: o.nombre })),
  });
}

export async function onRequestPost({ request, env }) {
  const { res, yo } = await quien(request, env);
  if (res) return res;
  const accion = new URL(request.url).searchParams.get("accion") || "", q = await request.json().catch(() => ({}));
  const nombre = String(q.nombre || "").trim().slice(0, 80), rol = ROLES.includes(q.rol) ? q.rol : "residente";
  if (accion === "crear") {
    const email = String(q.email || "").trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return err(400, "Escribe un correo válido.");
    if (!nombre) return err(400, "Escribe el nombre de la persona.");
    if (!claveOk(q.clave)) return err(400, "La clave debe tener al menos 8 caracteres.");
    const r = await admin(env, "users", { method: "POST", body: JSON.stringify({ email, password: q.clave, email_confirm: true, user_metadata: { nombre } }) });
    if (!r.ok || !r.data || !r.data.id) return err(400, mensaje(r));
    const id = r.data.id;
    // el perfil lo crea un disparador al nacer el usuario; aquí se completa (o se crea si el disparador no existe)
    await sb(env, "perfiles?on_conflict=id", { method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: JSON.stringify({ id, email, nombre, rol }) });
    await ponerObras(env, id, q.obras);
    return json({ ok: true, id });
  }
  const id = String(q.id || "");
  if (!UUID.test(id)) return err(400, "Usuario inválido.");
  if (accion === "editar") {
    if (!nombre) return err(400, "Escribe el nombre de la persona.");
    if (id === yo && rol !== "admin") return err(400, "No puedes quitarte a ti mismo el rol de administrador.");
    const r = await sb(env, `perfiles?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ nombre, rol }) });
    if (!r.ok) return err(500, "No se pudo guardar.");
    await ponerObras(env, id, q.obras);
    return json({ ok: true });
  }
  if (accion === "clave") {
    if (!claveOk(q.clave)) return err(400, "La clave debe tener al menos 8 caracteres.");
    const r = await admin(env, `users/${id}`, { method: "PUT", body: JSON.stringify({ password: q.clave }) });
    return r.ok ? json({ ok: true }) : err(400, mensaje(r));
  }
  if (accion === "bloquear") {
    if (id === yo) return err(400, "No puedes bloquear tu propio usuario.");
    const r = await admin(env, `users/${id}`, { method: "PUT", body: JSON.stringify({ ban_duration: q.bloqueado ? "876000h" : "none" }) });
    return r.ok ? json({ ok: true }) : err(400, mensaje(r));
  }
  return err(400, "Acción inválida");
}

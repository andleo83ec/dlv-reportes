// DLV Plataforma — usuarios (solo administradores): crear cuentas, dar obras, cambiar rol, poner clave nueva y bloquear.
// El administrador escribe una clave inicial y se la entrega a la persona; ella la cambia después en Inicio → «Mi clave».
(function () {
"use strict";
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
let sb = null, token = "", yo = "", lista = [], obras = [], abierto = "", nuevo = false, confirma = "", toastT = 0;
const ROLES = [["residente", "Residente", "Ve y registra en las obras que tenga asignadas"], ["admin", "Administrador", "Ve todo, aprueba y configura"], ["externo", "Externo", "Arquitecto o calculista: solo planos y documentos de sus obras"]];
const rolTxt = (r) => (ROLES.find((x) => x[0] === r) || [r, r])[1];
function toast(m) { const t = $("#toast"); t.textContent = m; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 4200); }
const fFecha = (d) => (d ? new Date(d).toLocaleDateString("es-EC", { timeZone: "America/Guayaquil", day: "numeric", month: "short", year: "numeric" }) : "");

async function api(metodo, accion, cuerpo) {
  const { data: { session } } = await sb.auth.getSession(); token = session ? session.access_token : "";
  const r = await fetch("/api/usuarios" + (accion ? "?accion=" + accion : ""), { method: metodo, headers: { Authorization: "Bearer " + token, ...(cuerpo ? { "Content-Type": "application/json" } : {}) }, body: cuerpo ? JSON.stringify(cuerpo) : undefined, cache: "no-store" });
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new Error((d && d.error) || "No se pudo completar.");
  return d;
}
async function cargar() {
  try { const d = await api("GET"); lista = d.usuarios; obras = d.obras; render(); }
  catch (e) { $("#main").innerHTML = `<div class="empty"><b>${esc(e.message)}</b></div>`; }
}
const chkObras = (pre, sel) => (obras.length ? `<div class="u-obras">${obras.map((o) => `<label><input type="checkbox" data-obra="${esc(o.id)}"${sel.includes(o.id) ? " checked" : ""}> ${esc(o.nombre)}</label>`).join("")}</div>` : `<span class="u-nota">Todavía no hay obras creadas.</span>`);
const selRol = (id, v) => `<select id="${id}">${ROLES.map(([k, t, d]) => `<option value="${k}"${k === v ? " selected" : ""}>${t} — ${d}</option>`).join("")}</select>`;
const campoClave = (id) => `<div class="u-clave"><input id="${id}" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" minlength="8" placeholder="Mínimo 8 caracteres"><button class="btn sm" type="button" data-gen="${id}">Sugerir</button></div>`;

function render() {
  const m = $("#main");
  m.innerHTML = `
  <section class="caja"><h2>Usuarios de la plataforma (${lista.length})</h2>
    <p class="txt">Cada persona entra con su correo y su clave. Tú escribes la clave inicial y se la entregas; después la cambia en <b>Inicio → Mi clave</b>. Los trabajadores que solo marcan asistencia no necesitan usuario: usan su enlace.</p>
    <div class="acts"><button class="btn sm primary" type="button" data-act="nuevo">${nuevo ? "Cancelar" : "Agregar usuario"}</button></div>
    ${nuevo ? `<form class="u-form" id="fNuevo" autocomplete="off">
      <label class="fld"><span>Nombre</span><input id="nNombre" required maxlength="80" placeholder="Nombre y apellido"></label>
      <label class="fld"><span>Correo (con este entra)</span><input id="nEmail" type="email" required autocapitalize="off" placeholder="persona@correo.com"></label>
      <label class="fld"><span>Función</span>${selRol("nRol", "residente")}</label>
      <div class="fld"><span>Obras que puede ver</span>${chkObras("n", [])}<span class="u-nota">El administrador ve todas aunque no se marquen.</span></div>
      <div class="fld"><span>Clave inicial</span>${campoClave("nClave")}</div>
      <div class="acts"><button class="btn primary" type="submit">Crear usuario</button></div></form>` : ""}
  </section>
  ${lista.map((u) => { const ab = abierto === u.id, nomObras = u.obras.map((id) => (obras.find((o) => o.id === id) || {}).nombre).filter(Boolean);
    return `<article class="pers${u.bloqueado ? " off" : ""}" data-u="${esc(u.id)}"><div class="pcab"><div><b>${esc(u.nombre || u.email)}</b><small>${esc(u.email)}</small></div><span class="chip ${u.rol === "admin" ? "ok" : ""}">${esc(rolTxt(u.rol))}</span></div>
    <div class="chips">${u.bloqueado ? `<span class="chip mal">Bloqueado</span>` : ""}<span class="chip">${u.ultimo ? "Entró " + fFecha(u.ultimo) : "Nunca ha entrado"}</span>${u.rol === "admin" ? `<span class="chip">Todas las obras</span>` : nomObras.length ? nomObras.map((n) => `<span class="chip">${esc(n)}</span>`).join("") : `<span class="chip av">Sin obras asignadas</span>`}${u.id === yo ? `<span class="chip ok">Tú</span>` : ""}</div>
    <div class="acts"><button class="btn sm" type="button" data-abrir="${esc(u.id)}">${ab ? "Cerrar" : "Editar"}</button></div>
    ${ab ? `<div class="u-form">
      <label class="fld"><span>Nombre</span><input id="eNombre" maxlength="80" value="${esc(u.nombre)}"></label>
      <label class="fld"><span>Función</span>${selRol("eRol", u.rol)}</label>
      <div class="fld"><span>Obras que puede ver</span>${chkObras("e", u.obras)}</div>
      <div class="acts"><button class="btn sm primary" type="button" data-act="guardar">Guardar cambios</button></div>
      <div class="fld"><span>Poner una clave nueva (si la olvidó)</span>${campoClave("eClave")}</div>
      <div class="acts"><button class="btn sm" type="button" data-act="clave">Cambiar clave</button>
        ${u.id === yo ? "" : `<button class="btn sm ${u.bloqueado ? "" : "danger"}" type="button" data-act="bloquear">${u.bloqueado ? "Desbloquear" : confirma === "b" + u.id ? "Confirmar: bloquear" : "Bloquear"}</button>`}</div>
      <span class="u-nota">Bloquear impide que entre; no borra nada de lo que registró.</span></div>` : ""}</article>`; }).join("")}`;
}
const marcadas = (raiz) => [...raiz.querySelectorAll("[data-obra]:checked")].map((c) => c.dataset.obra);
// clave fácil de dictar: sin letras ni números que se confunden
function sugerir() { const a = "abcdefghjkmnpqrstuvwxyz", n = "23456789", r = new Uint32Array(10); crypto.getRandomValues(r); let s = ""; for (let i = 0; i < 10; i++) s += i === 4 ? "-" : i % 3 === 2 ? n[r[i] % n.length] : a[r[i] % a.length]; return s[0].toUpperCase() + s.slice(1); }

document.addEventListener("submit", async (e) => {
  if (e.target.id !== "fNuevo") return; e.preventDefault();
  const b = e.target.querySelector('[type="submit"]'), clave = $("#nClave").value;
  if (clave.length < 8) return toast("La clave debe tener al menos 8 caracteres.");
  b.disabled = true;
  try {
    await api("POST", "crear", { nombre: $("#nNombre").value, email: $("#nEmail").value, rol: $("#nRol").value, clave, obras: marcadas(e.target) });
    nuevo = false; toast("Usuario creado. Entrégale su correo y su clave."); await cargar();
  } catch (x) { toast(x.message); b.disabled = false; }
});
document.addEventListener("click", async (e) => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.gen) { $("#" + b.dataset.gen).value = sugerir(); return; }
  if (b.dataset.abrir) { abierto = abierto === b.dataset.abrir ? "" : b.dataset.abrir; confirma = ""; return render(); }
  const a = b.dataset.act; if (!a) return;
  if (a === "nuevo") { nuevo = !nuevo; abierto = ""; return render(); }
  const art = b.closest("[data-u]"), u = lista.find((x) => x.id === (art && art.dataset.u)); if (!u) return;
  try {
    if (a === "guardar") { b.disabled = true; await api("POST", "editar", { id: u.id, nombre: $("#eNombre").value, rol: $("#eRol").value, obras: marcadas(art) }); toast("Cambios guardados"); abierto = ""; return cargar(); }
    if (a === "clave") { const c = $("#eClave").value; if (c.length < 8) return toast("La clave debe tener al menos 8 caracteres."); b.disabled = true; await api("POST", "clave", { id: u.id, clave: c }); toast("Clave cambiada. Entrégasela a " + (u.nombre || u.email) + "."); $("#eClave").value = ""; b.disabled = false; return; }
    if (a === "bloquear") { if (!u.bloqueado && confirma !== "b" + u.id) { confirma = "b" + u.id; return render(); } b.disabled = true; await api("POST", "bloquear", { id: u.id, bloqueado: !u.bloqueado }); confirma = ""; toast(u.bloqueado ? "Usuario desbloqueado" : "Usuario bloqueado"); return cargar(); }
  } catch (x) { toast(x.message); b.disabled = false; }
});

(async () => {
  try {
    const cfg = await (await fetch("/api/config")).json();
    sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
  } catch (_) { $("#main").innerHTML = `<div class="empty"><b>Falta configurar la plataforma.</b></div>`; return; }
  const { data: { session } } = await sb.auth.getSession();
  if (!session) { $("#main").innerHTML = `<div class="empty"><b>Inicia sesión.</b><span><a href="/">Ir al inicio</a></span></div>`; return; }
  yo = session.user.id;
  const { data: pf } = await sb.from("perfiles").select("nombre,rol").eq("id", yo).maybeSingle();
  $("#quien").textContent = (pf && pf.nombre) || session.user.email;
  if (!pf || pf.rol !== "admin") { $("#main").innerHTML = `<div class="empty"><b>Solo un administrador puede manejar usuarios.</b></div>`; return; }
  cargar();
})();
})();

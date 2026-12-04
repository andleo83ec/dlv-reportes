// DLV Plataforma — pantalla pública de marcación (sin iniciar sesión; el permiso es el enlace).
//   /marcar#<enlace personal>   el trabajador marca desde su celular, con GPS y selfie
//   /marcar#<enlace de quiosco> teléfono o tablet fijo en la obra: cada trabajador toca su nombre y se toma la selfie
// La hora, la zona y la comparación del rostro las decide el servidor (/api/marcar).
(function () {
"use strict";
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const hora = (d) => new Date(d).toLocaleTimeString("es-EC", { timeZone: "America/Guayaquil", hour: "2-digit", minute: "2-digit", hour12: false });
const ini = (n) => String(n || "?").trim().split(/\s+/).slice(0, 2).map((w) => w.charAt(0).toUpperCase()).join("");
const metros = (n) => (n >= 1000 ? (n / 1000).toFixed(1).replace(".", ",") + " km" : Math.round(n) + " m");
function dist(a, b, c, d) { const R = 6371000, k = Math.PI / 180, x = (c - a) * k, y = (d - b) * k, h = Math.sin(x / 2) ** 2 + Math.cos(a * k) * Math.cos(c * k) * Math.sin(y / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); }

let token = "", ctx = null, desfase = 0, error = "", busca = "";
let gps = { estado: "buscando", lat: null, lng: null, acc: null, t: 0 };   // buscando | ok | negado | sin
let elegido = null;        // trabajador que va a marcar
let hoja = null;           // { tipo: "confirmar" | "enviando" | "listo" | "fallo", ... }
let pendiente = null;      // { blob, trabajador, url } selfie tomada que aún no llega al servidor

/* ---------- enlace ---------- */
function leerToken() {
  const t = (location.hash.replace(/^#/, "") || new URLSearchParams(location.search).get("t") || "").trim().toLowerCase();
  if (/^[0-9a-f]{32}$/.test(t)) { try { localStorage.setItem("dlv-marca", t); } catch (_) {} return t; }
  try { const g = localStorage.getItem("dlv-marca") || ""; if (/^[0-9a-f]{32}$/.test(g)) return g; } catch (_) {}
  return "";
}

/* ---------- servidor ---------- */
async function api(metodo, query, cuerpo) {
  const ctl = new AbortController(), reloj = setTimeout(() => ctl.abort(), 30000);
  try {
    const r = await fetch("/api/marcar" + (query || ""), { method: metodo, headers: { "X-Marca-Token": token, ...(cuerpo ? { "Content-Type": "image/jpeg" } : {}) }, body: cuerpo, signal: ctl.signal, cache: "no-store" });
    let d = null; try { d = await r.json(); } catch (_) {}
    if (!r.ok) throw Object.assign(new Error((d && d.error) || "El servidor no respondió bien."), { status: r.status });
    return d;
  } catch (e) {
    if (e.status) throw e;
    throw Object.assign(new Error("Sin conexión. Revisa la señal e intenta de nuevo."), { red: true });
  } finally { clearTimeout(reloj); }
}
async function cargar() {
  try {
    const d = await api("GET");
    ctx = d; error = ""; desfase = new Date(d.ahora).getTime() - Date.now();
    $("#obra").textContent = d.obra.nombre;
    if (d.modo === "celular") elegido = d.trabajadores[0];
  } catch (e) { if (!ctx) error = e.message; }
  render();
}

/* ---------- ubicación ---------- */
function iniciarGps() {
  if (!navigator.geolocation) { gps.estado = "sin"; return; }
  navigator.geolocation.watchPosition(
    (p) => { gps = { estado: "ok", lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy, t: Date.now() }; if (!hoja) render(); },
    (e) => { if (gps.estado !== "ok" || Date.now() - gps.t > 120000) { gps.estado = e.code === 1 ? "negado" : "sin"; if (!hoja) render(); } },
    { enableHighAccuracy: true, maximumAge: 15000, timeout: 20000 }
  );
}
const gpsFresco = () => gps.estado === "ok" && Date.now() - gps.t < 120000;
function htmlGps() {
  const o = ctx.obra;
  if (gpsFresco()) {
    if (o.lat === null || o.lng === null) return `<span class="pastilla ok">Ubicación leída</span>`;
    const d = dist(gps.lat, gps.lng, o.lat, o.lng), fuera = d > (o.radio_m || 100) + Math.min(gps.acc || 0, 50);
    return `<span class="pastilla ${fuera ? "mal" : "ok"}">${fuera ? "Fuera de la zona" : "En la obra"}</span><span class="sub">${metros(d)} del centro · precisión ${metros(gps.acc || 0)}</span>`;
  }
  if (gps.estado === "negado") return `<span class="pastilla mal">Ubicación bloqueada</span>`;
  if (gps.estado === "sin") return `<span class="pastilla av">Sin señal de GPS</span>`;
  return `<span class="pastilla">Buscando tu ubicación…</span>`;
}

/* ---------- pantallas ---------- */
function vCelular() {
  const t = ctx.trabajadores[0], u = t.ultima;
  let aviso = "";
  if (gps.estado === "negado") aviso = `<p class="aviso mal">El teléfono no deja leer tu ubicación. Actívala para este sitio en los ajustes del navegador. Si marcas así, queda para revisión.</p>`;
  else if (!gpsFresco()) aviso = `<p class="aviso">Sal a un lugar abierto y espera unos segundos. Si marcas sin ubicación, queda para revisión.</p>`;
  return `
  <div class="tarjeta">
    <h1>${esc(t.nombre)}</h1>
    <p class="sub">${esc(t.cargo)}${t.cargo ? " · " : ""}${esc(ctx.obra.nombre)}</p>
    <div class="fila"><span class="pastilla ${u && u.tipo === "entrada" ? "ok" : ""}">${u ? (u.tipo === "entrada" ? "En obra desde las " : "Saliste a las ") + hora(u.momento) : "Hoy no has marcado"}</span></div>
  </div>
  <div class="tarjeta"><span class="etq">Ubicación</span><div class="fila">${htmlGps()}</div>${aviso}</div>
  <label for="cam" class="btn pri" id="btnSelfie">Tomar selfie y marcar ${t.siguiente}</label>
  <p class="legal">Al marcar, DLV Construcciones registra tu foto, tu ubicación y la hora para el control de asistencia.</p>`;
}
function vQuiosco() {
  const q = busca.trim().toLowerCase();
  const lista = ctx.trabajadores.filter((t) => !q || t.nombre.toLowerCase().includes(q));
  if (!ctx.trabajadores.length) return `<p class="vacio">Esta obra no tiene trabajadores activos. Agrégalos en Personal.</p>`;
  return `
  <div class="tarjeta"><h2>Toca tu nombre para marcar</h2>
    ${ctx.trabajadores.length > 8 ? `<input class="buscar" id="buscar" type="search" placeholder="Buscar por nombre" value="${esc(busca)}" autocomplete="off">` : ""}</div>
  <div class="grilla" id="grilla">${htmlGrilla(lista)}</div>
  <p class="legal">Al marcar, DLV Construcciones registra tu foto y la hora para el control de asistencia.</p>`;
}
function htmlGrilla(lista) {
  return lista.map((t) => { const u = t.ultima, dentro = u && u.tipo === "entrada";
    return `<button type="button" class="persona" data-trab="${esc(t.id)}"><span class="ini">${esc(ini(t.nombre))}</span><b>${esc(t.nombre)}</b><span class="sub">${esc(t.cargo)}</span><span class="pastilla ${dentro ? "ok" : ""}">${u ? (dentro ? "En obra · " : "Salió · ") + hora(u.momento) : "Sin marcar"}</span></button>`;
  }).join("") || `<p class="vacio">Nadie con ese nombre.</p>`;
}
function vHoja() {
  const el = $("#hoja");
  if (!hoja) { el.hidden = true; el.innerHTML = ""; return; }
  let h = "";
  if (hoja.tipo === "confirmar") {
    const t = elegido;
    h = `<h2>${esc(t.nombre)}</h2><p class="sub">${esc(t.cargo)}</p><p class="grande">Vas a marcar tu ${t.siguiente}</p>
      <label for="cam" class="btn pri">Tomar selfie y marcar ${t.siguiente}</label><button type="button" class="btn" data-act="cerrar">No soy yo</button>`;
  } else if (hoja.tipo === "enviando") {
    h = `<p class="grande">Registrando tu marcación…</p><p class="sub">No cierres esta pantalla.</p>`;
  } else if (hoja.tipo === "listo") {
    const r = hoja.r, rev = r.estado === "revisar";
    h = `${hoja.url ? `<img src="${hoja.url}" alt="Tu selfie">` : ""}<span class="signo ${rev ? "av" : ""}" aria-hidden="true">${rev ? "!" : "✓"}</span>
      <p class="hora">${hora(r.momento)}</p><p class="grande">${r.tipo === "entrada" ? "Entrada" : "Salida"} registrada</p><p class="sub">${esc(r.nombre)}</p>
      ${rev ? `<p class="aviso" style="text-align:left">Queda para revisión del residente: ${esc(r.motivos.join(" · ").toLowerCase())}.</p>` : ""}
      <button type="button" class="btn pri" data-act="cerrar">Listo</button>`;
  } else if (hoja.tipo === "fallo") {
    h = `<p class="grande">No se registró</p><p>${esc(hoja.msg)}</p>
      ${pendiente ? `<button type="button" class="btn pri" data-act="reintentar">Reintentar con la misma foto</button>` : ""}<button type="button" class="btn" data-act="cerrar">Cerrar</button>`;
  }
  el.innerHTML = `<div class="dentro${hoja.tipo === "listo" ? " resultado" : ""}" role="dialog" aria-modal="true">${h}</div>`;
  el.hidden = false;
}
function render() {
  const m = $("#main");
  if (!token) m.innerHTML = `<div class="tarjeta"><h2>Falta tu enlace</h2><p>Abre esta página desde el enlace que te envió el residente de la obra por WhatsApp.</p></div>`;
  else if (error) m.innerHTML = `<div class="tarjeta"><h2>No se pudo abrir</h2><p>${esc(error)}</p><button type="button" class="btn" data-act="recargar">Intentar de nuevo</button></div>`;
  else if (!ctx) m.innerHTML = `<p class="vacio">Abriendo tu enlace…</p>`;
  else if (!$("#buscar") || document.activeElement !== $("#buscar")) m.innerHTML = ctx.modo === "celular" ? vCelular() : vQuiosco();
  else $("#grilla").innerHTML = htmlGrilla(ctx.trabajadores.filter((t) => t.nombre.toLowerCase().includes(busca.trim().toLowerCase())));
  vHoja();
}

/* ---------- selfie y envío ---------- */
function reducir(file) {
  return new Promise((ok, no) => {
    const u = URL.createObjectURL(file), im = new Image();
    im.onload = () => {
      try {
        const k = Math.min(1, 720 / Math.max(im.width, im.height)), c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(im.width * k)); c.height = Math.max(1, Math.round(im.height * k));
        c.getContext("2d").drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(u);
        c.toBlob((b) => (b ? ok(b) : no(new Error("foto"))), "image/jpeg", 0.72);
      } catch (e) { no(e); }
    };
    im.onerror = () => { URL.revokeObjectURL(u); no(new Error("foto")); };
    im.src = u;
  });
}
let tCierre;
async function enviar() {
  if (!pendiente) return;
  const p = pendiente, q = new URLSearchParams();
  if (ctx.modo === "quiosco") q.set("trabajador", p.trabajador.id);
  if (gpsFresco()) { q.set("lat", gps.lat.toFixed(6)); q.set("lng", gps.lng.toFixed(6)); q.set("acc", String(Math.round(gps.acc || 0))); }
  hoja = { tipo: "enviando" }; render();
  try {
    const r = await api("POST", "?" + q.toString(), p.blob);
    pendiente = null;
    const h = hoja = { tipo: "listo", r, url: p.url };
    await cargar();
    clearTimeout(tCierre);
    if (ctx.modo === "quiosco") tCierre = setTimeout(() => { if (hoja === h) cerrar(); }, 7000);
  } catch (e) {
    if (!e.red) { pendiente = null; }               // el servidor lo rechazó: reintentar con la misma foto no sirve
    hoja = { tipo: "fallo", msg: e.message }; render();
  }
}
function cerrar() {
  if (hoja && hoja.url) URL.revokeObjectURL(hoja.url);
  if (pendiente && pendiente.url) URL.revokeObjectURL(pendiente.url);
  hoja = null; pendiente = null; busca = "";
  if (ctx && ctx.modo === "quiosco") elegido = null;
  render();
}
$("#cam").addEventListener("change", async (e) => {
  const f = e.target.files && e.target.files[0]; e.target.value = "";
  if (!f || !elegido || !ctx) return;
  hoja = { tipo: "enviando" }; render();
  try { const blob = await reducir(f); pendiente = { blob, trabajador: elegido, url: URL.createObjectURL(blob) }; }
  catch (_) { hoja = { tipo: "fallo", msg: "No se pudo leer la foto. Intenta de nuevo." }; return render(); }
  enviar();
});

document.addEventListener("click", (e) => {
  if (e.target.id === "hoja" && hoja && hoja.tipo !== "enviando") return cerrar();
  const b = e.target.closest("[data-trab],[data-act]"); if (!b) return;
  if (b.dataset.trab) { elegido = ctx.trabajadores.find((t) => t.id === b.dataset.trab) || null; if (elegido) { hoja = { tipo: "confirmar" }; render(); } return; }
  if (b.dataset.act === "cerrar") return cerrar();
  if (b.dataset.act === "reintentar") return enviar();
  if (b.dataset.act === "recargar") { error = ""; render(); return cargar(); }
});
document.addEventListener("input", (e) => { if (e.target.id === "buscar") { busca = e.target.value; render(); } });

function reloj() { $("#reloj").textContent = hora(Date.now() + desfase); }
token = leerToken();
reloj(); setInterval(reloj, 15000);
render();
if (token) {
  iniciarGps(); cargar();
  setInterval(() => { if (!hoja && document.visibilityState === "visible") cargar(); }, 60000);   // el quiosco se mantiene al día
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && !hoja) cargar(); });
}
})();

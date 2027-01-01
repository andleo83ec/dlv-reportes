// DLV Plataforma — pantalla pública de marcación (sin iniciar sesión; el permiso es el enlace).
//   /marcar#<enlace personal>   el trabajador marca desde su celular, con GPS y selfie
//   /marcar?q=<código>          QR de la tablet, leído con la cámara: el trabajador marca desde su celular, sin selfie ni ubicación
//   /marcar#<enlace de quiosco> teléfono o tablet fijo en la obra: cada trabajador toca su nombre y se toma la selfie
// La hora, la zona y la comparación del rostro las decide el servidor (/api/marcar).
// Sin señal: la selfie, la hora y la ubicación se guardan en el teléfono y se envían solas al volver la conexión.
// Esta misma pantalla corre dentro de la app Android «Marcar DLV» (carpeta app-marcar/), que le añade
// cámara en vivo, pantalla fijada para el quiosco y aviso de ubicación simulada.
(function () {
"use strict";
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const hora = (d) => new Date(d).toLocaleTimeString("es-EC", { timeZone: "America/Guayaquil", hour: "2-digit", minute: "2-digit", hour12: false });
const ini = (n) => String(n || "?").trim().split(/\s+/).slice(0, 2).map((w) => w.charAt(0).toUpperCase()).join("");
const metros = (n) => (n >= 1000 ? (n / 1000).toFixed(1).replace(".", ",") + " km" : Math.round(n) + " m");
function dist(a, b, c, d) { const R = 6371000, k = Math.PI / 180, x = (c - a) * k, y = (d - b) * k, h = Math.sin(x / 2) ** 2 + Math.cos(a * k) * Math.cos(c * k) * Math.sin(y / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); }
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (+c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (+c / 4)))).toString(16)));
const guarda = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (_) { return null; } };
const VER = (document.currentScript && new URL(document.currentScript.src).searchParams.get("v")) || "";
const APK = "https://github.com/andleo83ec/dlv-reportes/releases/download/marcar-android-ultima/MarcarDLV.apk";

// App Android (Capacitor): funciones que la web sola no tiene
const cap = window.Capacitor, nativo = !!(cap && cap.isNativePlatform && cap.isNativePlatform());
const plug = (n) => (nativo && cap.Plugins && cap.Plugins[n]) || null;
const esAndroid = /Android/i.test(navigator.userAgent);

let token = "", ctx = null, desfase = 0, error = "", busca = "", sinRed = false;
let gps = { estado: "buscando", lat: null, lng: null, acc: null, t: 0 };   // buscando | ok | negado | sin
let elegido = null;        // trabajador que va a marcar
let hoja = null;           // { tipo: "confirmar" | "camara" | "enviando" | "listo" | "fallo", ... }
let pendiente = null;      // selfie tomada que aún no llega al servidor ni a la cola
let cola = [];             // marcaciones guardadas en el teléfono, a la espera de señal
let qr = "", pase = "", vence = 0;      // celular que leyó el QR de la tablet
const modoQr = () => !!(qr || pase);
const sinSelfie = () => !!(ctx && ctx.metodo === "qr");
let verLista = false, tLista = 0, pin = "";      // tablet con QR: lista de nombres para marcar con PIN
let sinVivo = false, flujo = null, fijada = false, enviandoCola = false;

/* ---------- enlace ---------- */
const sacaToken = (txt) => { const m = String(txt || "").toLowerCase().match(/(?:^|[^0-9a-f])([0-9a-f]{32})(?![0-9a-f])/); return m ? m[1] : ""; };
function leerToken() {
  const t = sacaToken(location.hash) || sacaToken(new URLSearchParams(location.search).get("t"));
  if (t) { guarda("dlv-marca", t); return t; }
  return sacaToken(guarda("dlv-marca"));
}
function usarToken(t) {
  if (!t || t === token) return;
  token = t; guarda("dlv-marca", t); guarda("dlv-marca-ctx", null);
  ctx = null; error = ""; elegido = null; hoja = null;
  try { history.replaceState(null, "", "/marcar#" + t); } catch (_) {}
  render(); cargar();
}

/* ---------- servidor ---------- */
async function api(metodo, query, cuerpo, ms, extra) {
  const ctl = new AbortController(), reloj = setTimeout(() => ctl.abort(), ms || 25000);
  try {
    const r = await fetch("/api/marcar" + (query || ""), { method: metodo, headers: { ...(pase ? { "X-Marca-Pase": pase } : qr ? { "X-Marca-QR": qr } : { "X-Marca-Token": token }), ...(extra || {}), ...(cuerpo ? { "Content-Type": "image/jpeg" } : {}) }, body: cuerpo, signal: ctl.signal, cache: "no-store" });
    let d = null; try { d = await r.json(); } catch (_) {}
    if (!r.ok) throw Object.assign(new Error((d && d.error) || "El servidor no respondió bien."), { status: r.status });
    return d;
  } catch (e) {
    if (e.status) throw e;
    throw Object.assign(new Error("Sin conexión. Revisa la señal e intenta de nuevo."), { red: true });
  } finally { clearTimeout(reloj); }
}
// Aplica sobre la lista del servidor las marcaciones que siguen guardadas en el teléfono
function aplicarCola() {
  if (!ctx) return;
  for (const it of cola) {
    if (it.token !== token) continue;
    const t = ctx.trabajadores.find((x) => x.id === it.trabajador.id);
    if (t && (!t.ultima || new Date(t.ultima.momento) < new Date(it.tomada))) { t.ultima = { tipo: it.tipo, momento: it.tomada, pendiente: true }; t.siguiente = it.tipo === "entrada" ? "salida" : "entrada"; }
  }
  if (ctx.modo !== "quiosco") elegido = ctx.trabajadores[0];
}
async function cargar() {
  if (modoQr()) return cargarQr();
  try {
    const d = await api("GET", "", null, 12000);
    ctx = d; error = ""; sinRed = false; desfase = new Date(d.ahora).getTime() - Date.now();
    guarda("dlv-marca-ctx", JSON.stringify({ token, desfase, ctx: d }));
  } catch (e) {
    if (e.red) {
      sinRed = true;
      if (!ctx) { try { const g = JSON.parse(guarda("dlv-marca-ctx") || "null"); if (g && g.token === token) { ctx = g.ctx; desfase = g.desfase || 0; } } catch (_) {} }
      if (!ctx) error = "Sin conexión. La primera vez este teléfono necesita internet para abrir el enlace.";
    } else { ctx = null; error = e.message; }
  }
  if (ctx) { $("#obra").textContent = ctx.obra.nombre; aplicarCola(); }
  render();
  if (ctx && !(ctx.modo === "quiosco" && sinSelfie())) iniciarGps();      // la tablet con QR no pide ubicación
  if (ctx && ctx.qr) pantallaEncendida();
  if (!sinRed) sincronizar();
}
// Celular que leyó el QR: con el código pide un pase de 5 minutos y ya no vuelve a usar el código
async function cargarQr() {
  try {
    const d = await api("GET", "", null, 15000);
    ctx = d; error = ""; desfase = new Date(d.ahora).getTime() - Date.now();
    if (d.pase) { pase = d.pase; qr = ""; vence = Date.now() + 290000; }
    $("#obra").textContent = d.obra.nombre; aplicarCola();
  } catch (e) {
    if (e.red && !(ctx && ctx.vinculado !== false)) error = "Sin conexión. Revisa tus datos móviles y vuelve a escanear, o marca con tu PIN en la tablet.";
    else if (!e.red) { qr = ""; pase = ""; ctx = null; error = e.message; }
  }
  render();
}
async function vincularCelular() {
  const cedula = $("#vCed").value.trim(), clave = $("#vPin").value.trim(), m = $("#vMsg"), b = $('[data-act="vincular"]');
  if (!cedula || !/^\d{4}$/.test(clave)) { m.textContent = "Escribe tu cédula y los 4 números de tu PIN."; return; }
  b.disabled = true; m.textContent = "";
  try {
    const r = await fetch("/api/marcar/vincular", { method: "POST", headers: { "Content-Type": "application/json", "X-Marca-Pase": pase }, body: JSON.stringify({ cedula, pin: clave }) });
    const d = await r.json().catch(() => ({}));
    if (r.ok) return cargarQr();
    if (r.status === 410) { pase = ""; ctx = null; error = d.error; return render(); }
    m.textContent = d.error || "No se pudo vincular. Intenta de nuevo.";
  } catch (_) { m.textContent = "Sin conexión. Revisa la señal e intenta de nuevo."; }
  b.disabled = false;
}

/* ---------- cola sin señal (IndexedDB) ---------- */
let bd = null;
function abrirBd() {
  return new Promise((ok) => {
    try {
      const r = indexedDB.open("dlv-marcar", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("cola", { keyPath: "id" });
      r.onsuccess = () => ok(r.result); r.onerror = () => ok(null); r.onblocked = () => ok(null);
    } catch (_) { ok(null); }
  });
}
function tx(modo, fn) {
  return new Promise((ok, no) => {
    if (!bd) return no(new Error("sin almacenamiento"));
    const t = bd.transaction("cola", modo), s = t.objectStore("cola"), r = fn(s);
    t.oncomplete = () => ok(r && r.result); t.onerror = t.onabort = () => no(t.error || new Error("almacenamiento"));
  });
}
async function leerCola() { try { cola = ((await tx("readonly", (s) => s.getAll())) || []).sort((a, b) => (a.tomada < b.tomada ? -1 : 1)); } catch (_) { cola = []; } }
function consulta(it) {
  const q = new URLSearchParams({ id: it.id, tomada: it.tomada, tipo: it.tipo });
  if (it.modo === "quiosco") q.set("trabajador", it.trabajador.id);
  if (it.lat !== null && it.lat !== undefined) { q.set("lat", it.lat.toFixed(6)); q.set("lng", it.lng.toFixed(6)); q.set("acc", String(Math.round(it.acc || 0))); }
  if (it.falso) q.set("falso", "1");
  if (it.blob2) q.set("corte", String(it.blob.size));
  return "?" + q.toString();
}
async function sincronizar(forzar) {
  if (enviandoCola || !bd || !token) return;
  enviandoCola = true; let cambio = false;
  try {
    for (const it of cola.slice()) {
      if (it.token !== token || (it.error && !forzar)) continue;   // las rechazadas solo se reintentan a mano
      try { await api("POST", consulta(it), it.blob, 40000, it.pin ? { "X-Marca-Pin": it.pin } : null); await tx("readwrite", (s) => s.delete(it.id)); cambio = true; }
      catch (e) {
        if (e.red) break;                                        // sigue sin señal: se intenta luego
        if (e.status === 429) { await tx("readwrite", (s) => s.delete(it.id)); cambio = true; continue; }   // ya estaba registrada
        it.error = e.message; try { await tx("readwrite", (s) => s.put(it)); } catch (_) {}                 // el servidor la rechazó
      }
    }
  } finally { enviandoCola = false; }
  await leerCola();
  if (cambio && !hoja) await cargar(); else render();
}
const misPendientes = () => cola.filter((it) => it.token === token);

/* ---------- ubicación ---------- */
let vigia = null;
function iniciarGps() {
  if (vigia !== null || !navigator.geolocation) { if (!navigator.geolocation) gps.estado = "sin"; return; }
  vigia = navigator.geolocation.watchPosition(
    (p) => { gps = { estado: "ok", lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy, t: Date.now() }; if (!hoja) render(); },
    (e) => { if (gps.estado !== "ok" || Date.now() - gps.t > 120000) { gps.estado = e.code === 1 ? "negado" : "sin"; if (!hoja) render(); } },
    { enableHighAccuracy: true, maximumAge: 15000, timeout: 20000 }
  );
}
const gpsFresco = () => gps.estado === "ok" && Date.now() - gps.t < 120000;
function htmlGps() {
  const o = ctx.obra;
  if (gpsFresco()) {
    const mide = (x) => { const d = x.lat === null || x.lng === null ? null : dist(gps.lat, gps.lng, x.lat, x.lng); return { x, d, fuera: d !== null && d > (x.radio_m || 100) + Math.min(gps.acc || 0, 50) }; };
    let z = mide(o);
    // personal móvil: vale estar dentro de cualquier otra obra con zona
    if (z.fuera || z.d === null) { const c = (ctx.otras || []).map(mide).filter((y) => y.d !== null && !y.fuera).sort((a, b) => a.d - b.d)[0]; if (c) z = c; }
    if (z.d === null) return `<span class="pastilla ok">Ubicación leída</span>`;
    return `<span class="pastilla ${z.fuera ? "mal" : "ok"}">${z.fuera ? "Fuera de la zona" : z.x === o ? "En la obra" : "En " + esc(z.x.nombre)}</span><span class="sub">${metros(z.d)} del centro · precisión ${metros(gps.acc || 0)}</span>`;
  }
  if (gps.estado === "negado") return `<span class="pastilla mal">Ubicación bloqueada</span>`;
  if (gps.estado === "sin") return `<span class="pastilla av">Sin señal de GPS</span>`;
  return `<span class="pastilla">Buscando tu ubicación…</span>`;
}
// La app Android avisa si el teléfono está entregando una ubicación simulada
async function ubicacionFalsa() {
  const p = plug("Dlv"); if (!p) return false;
  try { const r = await Promise.race([p.ubicacionFalsa(), new Promise((ok) => setTimeout(() => ok(null), 1500))]); return !!(r && r.falsa); } catch (_) { return false; }
}

/* ---------- pantallas ---------- */
// Cámara en vivo: siempre en la app; en el navegador, cuando la obra pide prueba de vida (girar la cabeza)
const pideVida = () => !!(ctx && ctx.vida && elegido && elegido.rostro && !sinRed);
const conVivo = () => (nativo || pideVida()) && !sinVivo && !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
// Botón que abre la cámara: en la app, cámara en vivo dentro de la pantalla; en el navegador, la cámara del teléfono
const btnSelfie = (texto) => (sinSelfie() ? `<button type="button" class="btn pri" data-act="directo">${esc(texto.replace("Tomar selfie y marcar", "Marcar"))}</button>` : conVivo() ? `<button type="button" class="btn pri" data-act="camara">${texto}</button>` : `<label for="cam" class="btn pri">${texto}</label>`);
function htmlAvisos() {
  const p = misPendientes(), malas = p.filter((it) => it.error);
  let h = "";
  if (p.length) h += `<div class="tarjeta pend"><div class="fila"><span class="pastilla av">${p.length === 1 ? "1 marcación guardada en este teléfono" : p.length + " marcaciones guardadas en este teléfono"}</span></div>
    <p class="sub">${malas.length ? esc("El servidor no aceptó " + (malas.length === 1 ? "una" : malas.length) + ": " + malas[0].error) : "Se envían solas cuando vuelva la señal. No borres los datos de la app."}</p>
    <div class="fila"><button type="button" class="btn chico" data-act="sincronizar">Enviar ahora</button>${malas.length ? `<button type="button" class="btn chico" data-act="descartar">Descartar las rechazadas</button>` : ""}</div></div>`;
  else if (sinRed) h += `<p class="aviso">Sin conexión. Puedes marcar: se guarda en este teléfono y se envía al volver la señal.</p>`;
  return h;
}
function txtUltima(u, largo) {
  if (!u) return largo ? "Hoy no has marcado" : "Sin marcar";
  const e = u.tipo === "entrada";
  return (largo ? (e ? "En obra desde las " : "Saliste a las ") : (e ? "En obra · " : "Salió · ")) + hora(u.momento) + (u.pendiente ? " · por enviar" : "");
}
function vCelular() {
  const t = ctx.trabajadores[0], u = t.ultima;
  let aviso = "";
  if (gps.estado === "negado") aviso = `<p class="aviso mal">El teléfono no deja leer tu ubicación. Actívala para ${nativo ? "esta app" : "este sitio"} en los ajustes. Si marcas así, queda para revisión.</p>`;
  else if (!gpsFresco()) aviso = `<p class="aviso">Sal a un lugar abierto y espera unos segundos. Si marcas sin ubicación, queda para revisión.</p>`;
  return `${htmlAvisos()}
  <div class="tarjeta">
    <h1>${esc(t.nombre)}</h1>
    <p class="sub">${esc(t.cargo)}${t.cargo ? " · " : ""}${esc(ctx.obra.nombre)}</p>
    <div class="fila"><span class="pastilla ${u && u.tipo === "entrada" ? "ok" : ""}">${txtUltima(u, true)}</span>${t.horario ? `<span class="sub">Tu horario hoy: ${esc(t.horario.e)} a ${esc(t.horario.s)}</span>` : ""}</div>
  </div>
  <div class="tarjeta"><span class="etq">Ubicación</span><div class="fila">${htmlGps()}</div>${aviso}</div>
  ${btnSelfie("Tomar selfie y marcar " + t.siguiente)}
  <p class="legal">Al marcar, DLV Construcciones registra ${sinSelfie() ? "" : "tu foto, "}tu ubicación y la hora para el control de asistencia.</p>${htmlPie()}`;
}
// Celular que leyó el QR
function vQr() {
  const legal = `<p class="legal">DLV Construcciones registra tu nombre, la obra y la hora para el control de asistencia. Aquí no se toma tu foto ni tu ubicación.</p>`;
  if (ctx.vinculado === false) return `<div class="tarjeta"><h1>Vincula tu celular</h1><p class="sub">Solo la primera vez. Después bastará con escanear el código.</p>
    <label class="campo"><span>Número de cédula</span><input class="buscar" id="vCed" type="text" inputmode="numeric" autocomplete="off"></label>
    <label class="campo"><span>PIN de 4 números</span><input class="buscar" id="vPin" type="password" inputmode="numeric" maxlength="4" autocomplete="off"></label>
    <p class="aviso mal" id="vMsg" role="alert"></p>
    <button type="button" class="btn pri" data-act="vincular">Vincular y continuar</button>
    <p class="sub">El PIN te lo da el residente de la obra.</p></div>${legal}`;
  const t = ctx.trabajadores[0], u = t.ultima;
  return `<div class="tarjeta"><h1>${esc(t.nombre)}</h1><p class="sub">${esc(t.cargo)}${t.cargo ? " · " : ""}${esc(ctx.obra.nombre)}</p>
    <div class="fila"><span class="pastilla ${u && u.tipo === "entrada" ? "ok" : ""}">${txtUltima(u, true)}</span>${t.horario ? `<span class="sub">Tu horario hoy: ${esc(t.horario.e)} a ${esc(t.horario.s)}</span>` : ""}</div></div>
    <button type="button" class="btn pri" data-act="directo">Marcar ${t.siguiente}</button>${legal}`;
}
// Tablet con QR cambiante
function codigoActual() { const a = Date.now() + desfase; return ctx && ctx.qr ? ctx.qr.codigos.find((c) => c.hasta > a) || null : null; }
function vTabletQr() {
  return `${htmlAvisos()}<div class="tarjeta qrcaja"><h1>Escanea para marcar</h1><p class="sub">Abre la cámara de tu celular y apunta al código.</p>
    <div id="qr" role="img" aria-label="Código QR para marcar"></div><p class="sub" id="qrSeg"></p></div>
    <button type="button" class="btn" data-act="lista">No tengo celular: marcar con PIN</button>${htmlPie()}`;
}
let qrPintado = "";
function pintarQr() {
  const el = $("#qr"); if (!el) { qrPintado = ""; return; }
  const c = codigoActual();
  if (!c) { if (qrPintado !== "no") { el.innerHTML = `<p class="aviso">Sin internet: el código no está disponible. Marca con tu PIN.</p>`; $("#qrSeg").textContent = ""; qrPintado = "no"; } return; }
  if (qrPintado !== c.q || !el.firstChild) {
    const q = window.qrcode(0, "M"); q.addData(ctx.qr.base + c.q); q.make();
    el.innerHTML = q.createSvgTag({ cellSize: 4, margin: 16, scalable: true }); qrPintado = c.q;
  }
  $("#qrSeg").textContent = "Cambia en " + Math.max(1, Math.ceil((c.hasta - Date.now() - desfase) / 1000)) + " s";
}
// La tablet no debe apagar la pantalla mientras muestra el código
let luz = null;
async function pantallaEncendida() {
  if (luz || !navigator.wakeLock || document.visibilityState !== "visible") return;
  try { luz = await navigator.wakeLock.request("screen"); luz.addEventListener("release", () => { luz = null; }); } catch (_) {}
}
function volverAlQr() { verLista = false; busca = ""; }
function vQuiosco() {
  if (sinSelfie() && !verLista) return vTabletQr();
  const q = busca.trim().toLowerCase();
  const lista = ctx.trabajadores.filter((t) => !q || t.nombre.toLowerCase().includes(q));
  if (!ctx.trabajadores.length) return `<p class="vacio">Esta obra no tiene trabajadores activos. Agrégalos en Personal.</p>`;
  return `${htmlAvisos()}
  <div class="tarjeta"><h2>Toca tu nombre para marcar</h2>
    ${ctx.trabajadores.length > 8 ? `<input class="buscar" id="buscar" type="search" placeholder="Buscar por nombre" value="${esc(busca)}" autocomplete="off">` : ""}</div>
  <div class="grilla" id="grilla">${htmlGrilla(lista)}</div>
  <p class="legal">Al marcar, DLV Construcciones registra ${sinSelfie() ? "tu nombre" : "tu foto"} y la hora para el control de asistencia.</p>${sinSelfie() ? `<button type="button" class="btn" data-act="verQr">Volver al código QR</button>` : ""}${htmlPie()}`;
}
function htmlGrilla(lista) {
  return lista.map((t) => { const u = t.ultima, dentro = u && u.tipo === "entrada";
    return `<button type="button" class="persona" data-trab="${esc(t.id)}"><span class="ini">${esc(ini(t.nombre))}</span><b>${esc(t.nombre)}</b><span class="sub">${esc(t.cargo)}</span><span class="pastilla ${u && u.pendiente ? "av" : dentro ? "ok" : ""}">${txtUltima(u, false)}</span></button>`;
  }).join("") || `<p class="vacio">Nadie con ese nombre.</p>`;
}
// Pie: en la app, fijar la pantalla del quiosco; en el navegador de Android, pasar a la app
function htmlPie() {
  if (nativo) return ctx.modo === "quiosco" && plug("Dlv") ? `<div class="pie"><button type="button" class="btn chico" data-act="fijar">${fijada ? "Soltar la pantalla" : "Fijar esta pantalla"}</button></div>` : "";
  if (!esAndroid) return "";
  const abrir = "intent://abrir?t=" + token + "#Intent;scheme=dlvmarcar;package=ec.dlv.marcar;S.browser_fallback_url=" + encodeURIComponent(APK) + ";end";
  return `<div class="pie"><a class="btn chico" href="${esc(abrir)}">Abrir en la app Marcar DLV</a></div>`;
}
function vHoja() {
  const el = $("#hoja");
  if (!hoja) { el.hidden = true; el.innerHTML = ""; return; }
  if (hoja.tipo === "camara" && el.querySelector("video")) return;      // no se redibuja con el video encendido
  let h = "";
  if (hoja.tipo === "pin") {
    const t = elegido;
    h = `<h2>${esc(t.nombre)}</h2><p class="grande">Tu PIN para marcar la ${t.siguiente}</p><p class="puntos" aria-label="${pin.length} de 4 números">${[0, 1, 2, 3].map((i) => `<i class="${i < pin.length ? "si" : ""}"></i>`).join("")}</p>
      ${hoja.msg ? `<p class="aviso mal" role="alert">${esc(hoja.msg)}</p>` : ""}
      <div class="teclas">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button type="button" class="btn" data-tecla="${n}">${n}</button>`).join("")}<button type="button" class="btn" data-act="cerrar">Salir</button><button type="button" class="btn" data-tecla="0">0</button><button type="button" class="btn" data-tecla="x" aria-label="Borrar">⌫</button></div>`;
  } else if (hoja.tipo === "confirmar") {
    const t = elegido;
    h = `<h2>${esc(t.nombre)}</h2><p class="sub">${esc(t.cargo)}</p><p class="grande">Vas a marcar tu ${t.siguiente}</p>
      ${btnSelfie("Tomar selfie y marcar " + t.siguiente)}<button type="button" class="btn" data-act="cerrar">No soy yo</button>`;
  } else if (hoja.tipo === "camara") {
    h = `<h2>${esc(elegido.nombre)}</h2><div class="marco"><video id="vivo" autoplay playsinline muted></video><p class="guia" id="guia" hidden></p></div>
      ${pideVida() ? `<p class="sub" id="guiaTxt">Mira de frente y toca el botón. Después te pediremos <b>girar la cabeza</b> hacia un lado.</p>` : ""}
      <button type="button" class="btn pri" data-act="foto">Tomar la foto y marcar ${elegido.siguiente}</button><button type="button" class="btn" data-act="cerrar">Cancelar</button>`;
  } else if (hoja.tipo === "enviando") {
    h = `<p class="grande">Registrando tu marcación…</p><p class="sub">No cierres esta pantalla.</p>`;
  } else if (hoja.tipo === "listo") {
    const r = hoja.r, rev = r.estado === "revisar", gu = r.guardada;
    h = `${hoja.url ? `<img src="${hoja.url}" alt="Tu selfie">` : ""}<span class="signo ${rev || gu ? "av" : ""}" aria-hidden="true">${gu ? "↑" : rev ? "!" : "✓"}</span>
      <p class="hora">${hora(r.momento)}</p><p class="grande">${r.tipo === "entrada" ? "Entrada" : "Salida"} ${gu ? "guardada en el teléfono" : "registrada"}</p><p class="sub">${esc(r.nombre)}</p>
      ${gu ? `<p class="aviso" style="text-align:left">No hay señal. Se enviará sola cuando vuelva la conexión y quedará para revisión del residente.</p>` : rev ? `<p class="aviso" style="text-align:left">Queda para revisión del residente: ${esc(r.motivos.join(" · ").toLowerCase())}.</p>` : ""}
      ${r.obra && ctx && r.obra !== ctx.obra.nombre ? `<p class="sub">Registrada en ${esc(r.obra)}</p>` : ""}
      ${r.atraso_min ? `<p class="aviso" style="text-align:left">Llegaste ${r.atraso_min} min después de tu hora de entrada.</p>` : ""}
      <button type="button" class="btn pri" data-act="cerrar">Listo</button>`;
  } else if (hoja.tipo === "fallo") {
    h = `<p class="grande">No se registró</p><p>${esc(hoja.msg)}</p>
      ${pendiente ? `<button type="button" class="btn pri" data-act="reintentar">Reintentar${pendiente.blob ? " con la misma foto" : ""}</button>` : ""}<button type="button" class="btn" data-act="cerrar">Cerrar</button>`;
  }
  el.innerHTML = `<div class="dentro${hoja.tipo === "listo" ? " resultado" : ""}" role="dialog" aria-modal="true">${h}</div>`;
  el.hidden = false;
}
function render() {
  const m = $("#main");
  if (modoQr() && !error) m.innerHTML = ctx ? vQr() : `<p class="vacio">Leyendo el código…</p>`;
  else if (error && !token) m.innerHTML = `<div class="tarjeta"><h2>Marcación con QR</h2><p>${esc(error)}</p></div>`;
  else if (!token) m.innerHTML = `<div class="tarjeta"><h2>Escanea el código de la obra</h2><p>Si tu obra marca con QR, abre la cámara de tu celular y apunta a la tablet de la entrada.</p><p>Si te enviaron un enlace personal, pégalo aquí.</p>
    <input class="buscar" id="pegar" type="text" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="https://…/marcar#…"><button type="button" class="btn pri" data-act="pegar">Abrir</button></div>`;
  else if (error) m.innerHTML = `<div class="tarjeta"><h2>No se pudo abrir</h2><p>${esc(error)}</p><button type="button" class="btn" data-act="recargar">Intentar de nuevo</button><button type="button" class="btn chico" data-act="otro">Usar otro enlace</button></div>`;
  else if (!ctx) m.innerHTML = `<p class="vacio">Abriendo tu enlace…</p>`;
  else if (!$("#buscar") || document.activeElement !== $("#buscar")) m.innerHTML = ctx.modo === "celular" ? vCelular() : vQuiosco();
  else $("#grilla").innerHTML = htmlGrilla(ctx.trabajadores.filter((t) => t.nombre.toLowerCase().includes(busca.trim().toLowerCase())));
  vHoja(); pintarQr();
}

/* ---------- selfie ---------- */
function aJpeg(fuente, ancho, alto, max = 720, q = 0.72) {
  return new Promise((ok, no) => {
    try {
      const k = Math.min(1, max / Math.max(ancho, alto)), c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(ancho * k)); c.height = Math.max(1, Math.round(alto * k));
      c.getContext("2d").drawImage(fuente, 0, 0, c.width, c.height);
      c.toBlob((b) => (b ? ok(b) : no(new Error("foto"))), "image/jpeg", q);
    } catch (e) { no(e); }
  });
}
function reducir(file) {
  return new Promise((ok, no) => {
    const u = URL.createObjectURL(file), im = new Image();
    im.onload = () => { aJpeg(im, im.width, im.height).then(ok, no).finally(() => URL.revokeObjectURL(u)); };
    im.onerror = () => { URL.revokeObjectURL(u); no(new Error("foto")); };
    im.src = u;
  });
}
function apagarCamara() { if (flujo) { try { flujo.getTracks().forEach((t) => t.stop()); } catch (_) {} flujo = null; } }
async function abrirCamara() {
  if (!elegido) return;
  try {
    flujo = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 960 }, height: { ideal: 720 } }, audio: false });
    hoja = { tipo: "camara" }; render();
    const v = $("#vivo"); if (v) { v.srcObject = flujo; v.play().catch(() => {}); }
  } catch (_) {
    // sin permiso o sin cámara en vivo: se vuelve a la cámara del teléfono
    apagarCamara(); sinVivo = true; if (hoja && hoja.tipo === "camara") hoja = ctx.modo === "quiosco" ? { tipo: "confirmar" } : null; render();
  }
}
async function fotoDelVideo() {
  const v = $("#vivo");
  if (!v || !v.videoWidth) return;
  if (hoja && hoja.tomando) return;      // ya se está tomando
  if (hoja) hoja.tomando = true;
  let blob, blob2 = null;
  try { blob = await aJpeg(v, v.videoWidth, v.videoHeight); } catch (_) { apagarCamara(); hoja = { tipo: "fallo", msg: "No se pudo tomar la foto. Intenta de nuevo." }; return render(); }
  // Prueba de vida: segunda foto, un momento después, con la cabeza girada (una foto impresa no puede girar)
  if (pideVida()) {
    const g = $("#guia"), bt = document.querySelector('[data-act="foto"]'), tx = $("#guiaTxt");
    if (bt) bt.disabled = true;
    if (tx) tx.textContent = "Mantén la cabeza girada hasta que termine la cuenta.";
    for (let n = 3; n >= 1; n--) { if (g) { g.hidden = false; g.innerHTML = `Gira la cabeza hacia un lado<b>${n}</b>`; } await new Promise((ok) => setTimeout(ok, 800)); }
    if (!hoja || hoja.tipo !== "camara" || !flujo) return;      // canceló mientras tanto
    try { blob2 = await aJpeg(v, v.videoWidth, v.videoHeight, 560, 0.6); } catch (_) { blob2 = null; }
  }
  apagarCamara(); tomada(blob, blob2);
}
function tomada(blob, blob2, clave) {
  pendiente = { id: uuid(), token, modo: ctx.modo, blob, blob2: blob2 || null, trabajador: { id: elegido.id, nombre: elegido.nombre }, tipo: elegido.siguiente, tomada: new Date(Date.now() + desfase).toISOString(),
    lat: gpsFresco() ? gps.lat : null, lng: gpsFresco() ? gps.lng : null, acc: gpsFresco() ? gps.acc : null, falso: false, url: blob ? URL.createObjectURL(blob) : "", ...(clave ? { pin: clave } : {}) };
  enviar();
}

/* ---------- envío ---------- */
let tCierre;
function mostrarListo(r, url) {
  const h = hoja = { tipo: "listo", r, url };
  clearTimeout(tCierre);
  if (ctx && ctx.modo === "quiosco") tCierre = setTimeout(() => { if (hoja === h) cerrar(); }, 7000);
}
async function enviar() {
  if (!pendiente) return;
  const p = pendiente;
  hoja = { tipo: "enviando" }; vHoja();
  if (p.lat !== null && !p.falso) p.falso = await ubicacionFalsa();
  try {
    const r = await api("POST", consulta(p), p.blob2 ? new Blob([p.blob, p.blob2], { type: "image/jpeg" }) : p.blob, 25000, p.pin ? { "X-Marca-Pin": p.pin } : null);
    pendiente = null; mostrarListo(r, p.url);
    await cargar();
  } catch (e) {
    if (e.red && bd && !modoQr()) {
      // sin señal: queda en el teléfono y se envía después
      try {
        const { url, blob2, ...it } = p; await tx("readwrite", (s) => s.put(it)); await leerCola();
        pendiente = null; sinRed = true; aplicarCola();
        mostrarListo({ guardada: true, tipo: p.tipo, momento: p.tomada, nombre: p.trabajador.nombre, estado: "revisar", motivos: [] }, url);
        return render();
      } catch (_) {}
    }
    if (p.pin && (e.status === 403 || e.status === 423) && elegido) { pendiente = null; pin = ""; hoja = { tipo: "pin", msg: e.message }; return render(); }
    if (modoQr() && (e.status === 410 || e.status === 401)) { pendiente = null; hoja = null; qr = ""; pase = ""; ctx = null; error = e.message; return render(); }
    if (!e.red) pendiente = null;               // el servidor la rechazó: reintentar con la misma foto no sirve
    hoja = { tipo: "fallo", msg: e.message }; render();
  }
}
function cerrar() {
  apagarCamara();
  if (hoja && hoja.url) URL.revokeObjectURL(hoja.url);
  if (pendiente && pendiente.url) URL.revokeObjectURL(pendiente.url);
  hoja = null; pendiente = null; busca = ""; pin = ""; if (sinSelfie()) volverAlQr();
  if (ctx && ctx.modo === "quiosco") elegido = null;
  render();
}
$("#cam").addEventListener("change", async (e) => {
  const f = e.target.files && e.target.files[0]; e.target.value = "";
  if (!f || !elegido || !ctx) return;
  hoja = { tipo: "enviando" }; render();
  let blob;
  try { blob = await reducir(f); } catch (_) { hoja = { tipo: "fallo", msg: "No se pudo leer la foto. Intenta de nuevo." }; return render(); }
  tomada(blob);
});

document.addEventListener("click", async (e) => {
  if (e.target.id === "hoja" && hoja && hoja.tipo !== "enviando") return cerrar();
  tLista = Date.now();
  const b = e.target.closest("[data-trab],[data-act],[data-tecla]"); if (!b) return;
  if (b.dataset.tecla) {
    if (!hoja || hoja.tipo !== "pin") return;
    pin = b.dataset.tecla === "x" ? pin.slice(0, -1) : (pin + b.dataset.tecla).slice(0, 4); hoja.msg = "";
    if (pin.length < 4) return vHoja();
    const c = pin; pin = ""; return tomada(null, null, c);
  }
  if (b.dataset.trab) { elegido = ctx.trabajadores.find((t) => t.id === b.dataset.trab) || null; if (elegido) { pin = ""; hoja = { tipo: sinSelfie() ? "pin" : "confirmar" }; render(); } return; }
  const a = b.dataset.act;
  if (a === "cerrar") return cerrar();
  if (a === "directo") { b.disabled = true; return elegido && tomada(null); }
  if (a === "vincular") return vincularCelular();
  if (a === "lista") { verLista = true; return render(); }
  if (a === "verQr") { volverAlQr(); return render(); }
  if (a === "camara") return abrirCamara();
  if (a === "foto") return fotoDelVideo();
  if (a === "reintentar") return enviar();
  if (a === "recargar") { error = ""; render(); return cargar(); }
  if (a === "otro") { token = ""; guarda("dlv-marca", null); guarda("dlv-marca-ctx", null); ctx = null; error = ""; try { history.replaceState(null, "", "/marcar"); } catch (_) {} return render(); }
  if (a === "pegar") { const t = sacaToken($("#pegar").value); if (t) usarToken(t); else { $("#pegar").value = ""; $("#pegar").placeholder = "Ese texto no trae un enlace válido"; } return; }
  if (a === "sincronizar") { b.textContent = "Enviando…"; return sincronizar(true); }
  if (a === "descartar") { for (const it of misPendientes().filter((x) => x.error)) { try { await tx("readwrite", (s) => s.delete(it.id)); } catch (_) {} } await leerCola(); return cargar(); }
  if (a === "fijar") { const p = plug("Dlv"); if (!p) return; try { if (fijada) await p.soltar(); else await p.fijar(); fijada = !fijada; } catch (_) {} return render(); }
});
document.addEventListener("input", (e) => { if (e.target.id === "buscar") { busca = e.target.value; render(); } });
window.addEventListener("online", () => { if (token) cargar(); });
window.addEventListener("hashchange", () => usarToken(sacaToken(location.hash)));

/* ---------- arranque ---------- */
function reloj() { $("#reloj").textContent = hora(Date.now() + desfase); }
// Guarda la pantalla en el teléfono para que abra sin señal
function guardarPantalla() {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.register("/sw.js").catch(() => {});
  if (window.caches) caches.open("dlv-app-v1").then((c) => c.addAll(["/marcar", "/qr.js?v=" + VER, "/marcar.js?v=" + VER, "/marcar.css?v=" + VER])).catch(() => {});
}
// La app Android recibe el enlace cuando se abre desde «Abrir en la app»
function escucharApp() {
  const app = plug("App"); if (!app) return;
  const usar = (u) => { const t = sacaToken(u && u.url); if (t) usarToken(t); };
  try { app.getLaunchUrl().then(usar).catch(() => {}); app.addListener("appUrlOpen", usar); } catch (_) {}
}
(async () => {
  qr = (/^[0-9a-f-]{36}\.[0-9a-f]{16}$/i.exec(new URLSearchParams(location.search).get("q") || "") || [""])[0];
  if (qr) { try { history.replaceState(null, "", "/marcar"); } catch (_) {} } else token = leerToken();
  reloj(); setInterval(reloj, 15000);
  render(); guardarPantalla(); escucharApp();
  bd = await abrirBd(); await leerCola();
  setInterval(() => { if (token && !hoja && document.visibilityState === "visible") cargar(); }, 60000);   // el quiosco se mantiene al día y reintenta la cola
  document.addEventListener("visibilitychange", () => { if (token && document.visibilityState === "visible" && !hoja) cargar(); if (ctx && ctx.qr) pantallaEncendida(); });
  setInterval(() => {
    if (ctx && ctx.qr) { if (verLista && Date.now() - tLista > 45000 && (!hoja || hoja.tipo === "pin")) { cerrar(); } pintarQr(); }      // la tablet vuelve sola al código
    if (pase && Date.now() > vence && !hoja) { pase = ""; ctx = null; error = "Para volver a marcar, escanea otra vez el QR de la tablet."; render(); }
  }, 1000);
  if (qr) return cargar();
  if (!token) return render();
  cargar();
})();
})();

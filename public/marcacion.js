// DLV Plataforma — Marcación: panel del día (entradas, salidas, selfies y marcaciones por revisar),
// enlaces personales y fotos de registro de cada trabajador, zona permitida de la obra y enlace del quiosco.
// Las marcaciones las crea el servidor desde /marcar (ver functions/api/marcar.js); aquí se revisan y se pasan a la asistencia.
(function () {
"use strict";
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const TZ = "America/Guayaquil";
const ymdEc = (d) => new Date(new Date(d).getTime() - 5 * 3600000).toISOString().slice(0, 10);
const hoy = () => ymdEc(Date.now());
const sumar = (f, n) => { const d = new Date(f + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const hora = (d) => new Date(d).toLocaleTimeString("es-EC", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });
const fLarga = (f) => new Date(f + "T12:00:00-05:00").toLocaleDateString("es-EC", { timeZone: TZ, weekday: "short", day: "numeric", month: "long" });
const fCorta = (d) => new Date(d).toLocaleDateString("es-EC", { timeZone: TZ, day: "2-digit", month: "2-digit" });
const dur = (ms) => { const m = Math.round(ms / 60000); return Math.floor(m / 60) + " h " + String(m % 60).padStart(2, "0"); };
const metros = (n) => (n >= 1000 ? (n / 1000).toFixed(1).replace(".", ",") + " km" : Math.round(n) + " m");
const nuevoToken = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
let toastT;
function toast(m) { const t = $("#toast"); t.textContent = m; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 3800); }

// Regla para pasar las horas marcadas a la asistencia diaria (P / medio día)
const H_PRESENTE = 6, H_MEDIO = 2;

let sb = null, user = null, perfil = null, obras = [], obraId = "";
let trabs = [], marcas = [], sinTablas = false, tab = "dia", fecha = hoy(), servicio = null;
let confirma = "", manual = false, fotoPara = "", ocupado = "";
const fotos = {};   // key -> objectURL | "x" (falló) | "…" (bajando)
const esAdmin = () => perfil && perfil.rol === "admin";
const obra = () => obras.find((o) => o.id === obraId) || {};
const deObra = () => trabs.filter((t) => t.obra_id === obraId && t.activo).sort((a, b) => a.nombres.localeCompare(b.nombres, "es"));
const enlace = (t) => location.origin + "/marcar#" + t;
async function tokenSesion() { const { data } = await sb.auth.getSession(); return data.session ? data.session.access_token : ""; }

/* ---------- datos ---------- */
async function cargarObra() {
  trabs = []; marcas = []; sinTablas = false;
  if (obraId) {
    const [a, b] = await Promise.all([
      sb.from("trabajadores").select("id,nombres,cargo,telefono,obra_id,activo,marca_token,rostro_fecha").eq("obra_id", obraId).order("nombres"),
      sb.from("marcaciones").select("*").eq("obra_id", obraId).eq("fecha", fecha).order("momento"),
    ]);
    if (a.error || b.error) sinTablas = true; else { trabs = a.data || []; marcas = b.data || []; }
  }
  render();
}
async function cargarDia() {
  const { data, error } = await sb.from("marcaciones").select("*").eq("obra_id", obraId).eq("fecha", fecha).order("momento");
  if (!error) marcas = data || [];
  render();
}
async function cargarServicio() {
  try { const r = await fetch("/api/marcar/rostro", { headers: { Authorization: "Bearer " + (await tokenSesion()) } }); servicio = r.ok ? await r.json() : { error: (await r.json().catch(() => ({}))).error || "sin respuesta" }; }
  catch (_) { servicio = { error: "sin conexión" }; }
  if (tab === "enlaces") render();
}

/* ---------- cálculo del día ---------- */
function filas() {
  const porT = {};
  for (const m of marcas) (porT[m.trabajador_id] = porT[m.trabajador_id] || []).push(m);
  const nombres = Object.fromEntries(trabs.map((t) => [t.id, t]));
  return Object.entries(porT).map(([id, l]) => {
    let tot = 0, ent = null;
    for (const m of l) { if (m.estado === "anulada") continue; const t = new Date(m.momento).getTime(); if (m.tipo === "entrada") ent = t; else if (ent !== null) { tot += t - ent; ent = null; } }
    return { id, t: nombres[id] || { nombres: "Trabajador de otra obra", cargo: "" }, l, tot, abierta: ent !== null, rev: l.filter((m) => m.estado === "revisar").length };
  }).sort((a, b) => a.t.nombres.localeCompare(b.t.nombres, "es"));
}

/* ---------- render ---------- */
function render() {
  const m = $("#main");
  $("#top").hidden = !user;
  if (!user) { m.innerHTML = `<div class="empty"><b>Inicia sesión</b><span>Entra desde el menú de DLV.</span><a class="btn primary" href="/">Ir al menú</a></div>`; return; }
  if (!obraId) { m.innerHTML = `<div class="empty"><b>Sin obras asignadas.</b></div>`; return; }
  if (sinTablas) { m.innerHTML = `<div class="empty"><b>Falta activar el módulo de marcación.</b><span>Ejecuta <b>supabase/marcacion.sql</b> en Supabase → SQL Editor y recarga. Antes debe estar activo <b>Personal</b>.</span></div>`; return; }
  const y = window.scrollY;
  m.innerHTML = `
  <div class="segtabs tres" role="tablist">${[["dia", "Día"], ["enlaces", "Enlaces y rostros"], ["zona", "Zona y quiosco"]].map(([k, v]) => `<button type="button" role="tab" data-tab="${k}" aria-selected="${tab === k}">${v}</button>`).join("")}</div>
  ${tab === "dia" ? htmlDia() : tab === "enlaces" ? htmlEnlaces() : htmlZona()}`;
  window.scrollTo(0, y);
  if (tab === "dia") bajarFotos();
}
function chipsMarca(m) {
  const c = [`<span class="chip">${m.modo === "celular" ? "Celular" : m.modo === "quiosco" ? "Quiosco" : "Manual"}</span>`];
  if (m.distancia_m !== null && m.distancia_m !== undefined) c.push(`<span class="chip ${m.fuera_zona ? "mal" : "ok"}">${m.fuera_zona ? "Fuera de zona · " : "En zona · "}${metros(+m.distancia_m)}</span>`);
  if (m.rostro_ok === true) c.push(`<span class="chip ok">Rostro coincide</span>`);
  else if (m.rostro_ok === false) c.push(`<span class="chip mal">Rostro no coincide</span>`);
  else if (m.modo !== "manual") c.push(`<span class="chip">Rostro sin comparar</span>`);
  if (m.epp && m.epp.casco !== null && m.epp.casco !== undefined) c.push(`<span class="chip ${m.epp.casco ? "ok" : "av"}">${m.epp.casco ? "Con casco" : "Sin casco"}</span>`);
  if (m.epp && m.epp.chaleco !== null && m.epp.chaleco !== undefined) c.push(`<span class="chip ${m.epp.chaleco ? "ok" : "av"}">${m.epp.chaleco ? "Con chaleco" : "Sin chaleco"}</span>`);
  if (m.diferida) c.push(`<span class="chip av">Sin señal${m.recibida ? " · llegó " + (ymdEc(m.recibida) === m.fecha ? "" : fCorta(m.recibida) + " ") + hora(m.recibida) : ""}</span>`);
  if (m.gps_falso) c.push(`<span class="chip mal">Ubicación simulada</span>`);
  if (m.estado === "anulada") c.push(`<span class="chip mal">Anulada</span>`);
  return c.join("");
}
function htmlMarca(m) {
  const f = m.foto_key ? fotos[m.foto_key] : null;
  const th = !m.foto_key ? `<span class="th">sin foto</span>` : f && f !== "x" && f !== "…" ? `<button type="button" class="th" data-ver="${esc(m.foto_key)}" aria-label="Ver selfie"><img src="${f}" alt=""></button>` : `<span class="th" data-foto="${esc(m.foto_key)}">${f === "x" ? "—" : "…"}</span>`;
  const acc = m.estado === "revisar" ? `<button class="btn sm" type="button" data-est="ok" data-id="${m.id}">Aprobar</button><button class="btn sm danger" type="button" data-est="anulada" data-id="${m.id}">Anular</button>`
    : m.estado === "ok" ? `<button class="btn sm ghost" type="button" data-est="anulada" data-id="${m.id}">${confirma === "an" + m.id ? "¿Anular?" : "Anular"}</button>`
    : `<button class="btn sm ghost" type="button" data-est="ok" data-id="${m.id}">Restaurar</button>`;
  return `<div class="mk ${m.estado}">${th}<div class="cu">
    <div class="li"><span class="hh">${hora(m.momento)}</span><span>${m.tipo === "entrada" ? "Entrada" : "Salida"}</span></div>
    <div class="chips">${chipsMarca(m)}</div>
    ${m.estado === "revisar" && m.motivo ? `<span class="mot">Por revisar: ${esc(m.motivo)}</span>` : ""}${m.nota ? `<span class="txt">${esc(m.nota)}</span>` : ""}
    <div class="acts">${acc}</div></div></div>`;
}
function htmlDia() {
  const fs = filas(), esHoy = fecha === hoy();
  let ab = 0, rev = 0, n = 0;
  for (const f of fs) { n += f.l.filter((m) => m.estado !== "anulada").length; if (f.abierta) ab++; rev += f.rev; }
  const con = new Set(fs.map((f) => f.id)), sin = deObra().filter((t) => !con.has(t.id));
  return `
  <section class="caja">
    <div class="fechabar"><button class="btn sm" type="button" data-dia="-1" aria-label="Día anterior">‹</button>
      <label class="fld"><span>${esc(fLarga(fecha))}${esHoy ? " · hoy" : ""}</span><input type="date" id="fFecha" value="${fecha}" max="${hoy()}"></label>
      <button class="btn sm" type="button" data-dia="1" aria-label="Día siguiente"${esHoy ? " disabled" : ""}>›</button></div>
    <div class="tot3"><div><b>${ab}</b><small>${esHoy ? "En obra ahora" : "Sin marcar salida"}</small></div><div><b>${n}</b><small>Marcaciones</small></div><div class="${rev ? "alerta" : ""}"><b>${rev}</b><small>Por revisar</small></div></div>
    <div class="acts"><button class="btn sm" type="button" data-act="refrescar">Actualizar</button><button class="btn sm" type="button" data-act="manual">Agregar a mano</button>
      <button class="btn sm" type="button" data-act="asistencia"${fs.length ? "" : " disabled"}>${confirma === "asis" ? "Confirmar: pasar a asistencia" : "Pasar a asistencia"}</button>
      <button class="btn sm" type="button" data-act="csv"${fs.length ? "" : " disabled"}>Descargar CSV</button></div>
    ${confirma === "asis" ? `<p class="txt">Marca <b>presente</b> a quien tenga ${H_PRESENTE} horas o más y <b>medio día</b> a quien tenga entre ${H_MEDIO} y ${H_PRESENTE}. No cambia a quien ya tenga asistencia tomada ese día, ni toca las horas extra.</p>` : ""}
  </section>
  ${manual ? htmlManual() : ""}
  ${fs.map((f) => `<article class="pers${f.rev ? " rev" : ""}">
    <div class="pcab"><div><b>${esc(f.t.nombres)}</b><small>${esc(f.t.cargo || "")}</small></div>
      <div class="chips">${f.abierta ? (esHoy ? `<span class="chip ok">En obra</span>` : `<span class="chip mal">Falta la salida</span>`) : ""}</div><span class="horas">${f.tot ? dur(f.tot) : ""}</span></div>
    ${f.l.map(htmlMarca).join("")}</article>`).join("") || `<div class="empty"><b>Sin marcaciones este día.</b><span>Los trabajadores marcan desde el quiosco de la obra o desde su enlace personal.</span></div>`}
  ${sin.length ? `<section class="caja"><h2>Sin marcar (${sin.length})</h2><p class="txt">${sin.map((t) => esc(t.nombres)).join(" · ")}</p></section>` : ""}`;
}
function htmlManual() {
  const ahora = hora(Date.now());
  return `<section class="caja"><h2>Marcación a mano</h2><p class="txt">Para corregir un olvido. Queda identificada como manual, con tu usuario.</p>
    <div class="grid3f"><label class="fld"><span>Trabajador</span><select id="mTrab">${deObra().map((t) => `<option value="${t.id}">${esc(t.nombres)}</option>`).join("")}</select></label>
      <label class="fld"><span>Tipo</span><select id="mTipo"><option value="entrada">Entrada</option><option value="salida">Salida</option></select></label>
      <label class="fld"><span>Hora</span><input type="time" id="mHora" value="${ahora}"></label></div>
    <label class="fld"><span>Motivo</span><input type="text" id="mNota" maxlength="140" placeholder="Olvidó marcar la salida"></label>
    <div class="acts"><button class="btn primary sm" type="button" data-act="manualOk">Guardar</button><button class="btn sm ghost" type="button" data-act="manualNo">Cancelar</button></div></section>`;
}
function htmlEnlaces() {
  const l = deObra(), s = servicio;
  const est = !s ? `<span class="chip">Consultando el servicio de rostros…</span>`
    : s.error ? `<span class="chip mal">No se pudo consultar: ${esc(s.error)}</span>`
    : !s.configurado ? `<span class="chip av">Servicio de rostros sin configurar</span>`
    : !s.responde ? `<span class="chip mal">El servicio de rostros no responde</span>`
    : `<span class="chip ok">Servicio de rostros activo</span>${s.yolo ? `<span class="chip ok">YOLO activo</span>` : ""}<span class="chip ${s.epp ? "ok" : ""}">${s.epp ? "Detecta casco y chaleco" : "Sin modelo de casco y chaleco"}</span>`;
  const activo = s && s.configurado && s.responde;
  return `
  <section class="caja"><h2>Comparación de rostro</h2><div class="chips">${est}</div>
    <p class="txt">${activo ? "Toma a cada trabajador una foto de registro: de frente, sin casco ni gafas y con buena luz. Cada selfie se compara con esa foto." : "Mientras el servicio no esté activo, las marcaciones se guardan con la selfie como evidencia y sin comparar. Los pasos están en la guía (LEEME → Marcación)."}</p></section>
  <section class="caja"><h2>Trabajadores de la obra (${l.length})</h2>
    <div class="lista">${l.map((t) => `<div class="renglon"><div><b>${esc(t.nombres)}</b><span class="chips"><span class="chip ${t.rostro_fecha ? "ok" : ""}">${t.rostro_fecha ? "Rostro registrado " + fCorta(t.rostro_fecha) : "Sin foto de registro"}</span><span class="chip ${t.marca_token ? "ok" : ""}">${t.marca_token ? "Con enlace" : "Sin enlace"}</span></span></div>
      <div class="acts">
        <label for="fotoReg" class="btn sm" data-reg="${t.id}"${activo ? "" : ' aria-disabled="true" style="opacity:.5;pointer-events:none"'}>${ocupado === "r" + t.id ? "Guardando…" : t.rostro_fecha ? "Cambiar foto" : "Foto de registro"}</label>
        ${t.rostro_fecha ? `<button class="btn sm ghost" type="button" data-act="delRostro" data-id="${t.id}">${confirma === "dr" + t.id ? "¿Borrar rostro?" : "Borrar rostro"}</button>` : ""}
        ${t.marca_token ? `<button class="btn sm" type="button" data-act="copiar" data-id="${t.id}">Copiar enlace</button><a class="btn sm" target="_blank" rel="noopener" href="${esc(waUrl(t))}">WhatsApp</a><button class="btn sm ghost" type="button" data-act="renovar" data-id="${t.id}">${confirma === "rn" + t.id ? "¿Renovar? El anterior deja de servir" : "Renovar"}</button>`
          : `<button class="btn sm primary" type="button" data-act="crear" data-id="${t.id}">Crear enlace</button>`}
      </div></div>`).join("") || `<p class="txt">No hay trabajadores activos en esta obra. Agrégalos en Personal.</p>`}</div></section>`;
}
function waUrl(t) {
  let tel = String(t.telefono || "").replace(/\D/g, "");
  if (/^09\d{8}$/.test(tel)) tel = "593" + tel.slice(1); else if (!/^593\d{9}$/.test(tel)) tel = "";
  const msg = `Hola ${t.nombres.split(" ")[0]}, este es tu enlace personal para marcar la entrada y la salida en ${obra().nombre || "la obra"}. No lo compartas: ${enlace(t.marca_token)}`;
  return "https://wa.me/" + tel + "?text=" + encodeURIComponent(msg);
}
function htmlZona() {
  const o = obra(), adm = esAdmin(), hay = o.lat !== null && o.lat !== undefined && o.lng !== null && o.lng !== undefined;
  return `
  <section class="caja"><h2>Zona permitida de ${esc(o.nombre || "")}</h2>
    <p class="txt">Centro de la obra y radio. Quien marque desde su celular fuera de ese radio queda para revisión. Se suma la imprecisión del GPS, hasta 50 m.</p>
    <div class="grid2f"><label class="fld"><span>Coordenadas (latitud, longitud)</span><input type="text" id="zCoord" value="${hay ? o.lat + ", " + o.lng : ""}" placeholder="-2.8974, -79.0045"${adm ? "" : " disabled"}></label>
      <label class="fld"><span>Radio (m)</span><input type="number" id="zRadio" min="20" max="2000" value="${o.radio_m || 100}"${adm ? "" : " disabled"}></label></div>
    ${adm ? `<div class="acts"><button class="btn sm" type="button" data-act="aqui">${ocupado === "gps" ? "Leyendo ubicación…" : "Usar mi ubicación actual"}</button><button class="btn sm primary" type="button" data-act="zonaOk">Guardar zona</button>${hay ? `<a class="btn sm ghost" target="_blank" rel="noopener" href="https://www.google.com/maps?q=${o.lat},${o.lng}">Ver en el mapa</a>` : ""}</div>` : `<p class="txt">Solo el administrador cambia la zona.</p>`}
    ${hay ? "" : `<div class="alertbar"><b>Esta obra no tiene zona.</b><span>Sin zona se registra la ubicación, pero no se sabe si está dentro o fuera.</span></div>`}
  </section>
  <section class="caja"><h2>Quiosco de la obra</h2>
    <p class="txt">Un teléfono o tablet fijo en la obra. Los trabajadores tocan su nombre y se toman la selfie; no necesita usuario ni contraseña, solo este enlace.</p>
    ${o.quiosco_token ? `<div class="enlace">${esc(enlace(o.quiosco_token))}</div>
      <div class="acts"><button class="btn sm" type="button" data-act="copiarQ">Copiar enlace</button><a class="btn sm" target="_blank" rel="noopener" href="${esc(enlace(o.quiosco_token))}">Abrir</a>
      ${adm ? `<button class="btn sm ghost" type="button" data-act="renovarQ">${confirma === "rq" ? "¿Renovar? El anterior deja de servir" : "Renovar"}</button><button class="btn sm ghost" type="button" data-act="quitarQ">${confirma === "qq" ? "¿Quitar el quiosco?" : "Quitar"}</button>` : ""}</div>
      <ol class="pasos"><li>Abre el enlace en el equipo que se queda en la obra.</li><li>En el navegador elige «Agregar a pantalla de inicio».</li><li>Déjalo a cargo del residente o del bodeguero, con cargador.</li></ol>`
    : adm ? `<div class="acts"><button class="btn sm primary" type="button" data-act="crearQ">Crear enlace de quiosco</button></div>` : `<p class="txt">El administrador todavía no crea el enlace del quiosco.</p>`}
  </section>`;
}

/* ---------- selfies ---------- */
let bajando = 0;
async function bajarFotos() {
  const pend = [...new Set(marcas.map((m) => m.foto_key).filter((k) => k && !fotos[k]))];
  if (!pend.length || bajando) return;
  bajando = 1; const tk = await tokenSesion();
  const uno = async (k) => {
    fotos[k] = "…";
    try { const r = await fetch(`/api/fotos?obra=${obraId}&key=${encodeURIComponent(k)}`, { headers: { Authorization: "Bearer " + tk } }); fotos[k] = r.ok ? URL.createObjectURL(await r.blob()) : "x"; }
    catch (_) { fotos[k] = "x"; }
    const el = document.querySelector(`[data-foto="${CSS.escape(k)}"]`);
    if (el && fotos[k] !== "x") { const b = document.createElement("button"); b.type = "button"; b.className = "th"; b.dataset.ver = k; b.setAttribute("aria-label", "Ver selfie"); const im = new Image(); im.src = fotos[k]; im.alt = ""; b.appendChild(im); el.replaceWith(b); }
    else if (el) el.textContent = "—";
  };
  const cola = pend.slice(); await Promise.all([0, 1, 2, 3].map(async () => { while (cola.length) await uno(cola.shift()); }));
  bajando = 0;
}
function reducir(file, max, q) {
  return new Promise((ok, no) => {
    const u = URL.createObjectURL(file), im = new Image();
    im.onload = () => { try { const k = Math.min(1, max / Math.max(im.width, im.height)), c = document.createElement("canvas"); c.width = Math.max(1, Math.round(im.width * k)); c.height = Math.max(1, Math.round(im.height * k)); c.getContext("2d").drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(u); c.toBlob((b) => (b ? ok(b) : no(new Error("foto"))), "image/jpeg", q); } catch (e) { no(e); } };
    im.onerror = () => { URL.revokeObjectURL(u); no(new Error("foto")); };
    im.src = u;
  });
}

/* ---------- acciones ---------- */
async function ponerToken(id, valor) {
  const { error } = await sb.from("trabajadores").update({ marca_token: valor }).eq("id", id);
  if (error) return toast("No se pudo guardar el enlace: " + error.message), false;
  const t = trabs.find((x) => x.id === id); if (t) t.marca_token = valor; return true;
}
async function ponerQuiosco(valor) {
  const { error } = await sb.from("obras").update({ quiosco_token: valor }).eq("id", obraId);
  if (error) return toast("No se pudo guardar: " + error.message), false;
  obra().quiosco_token = valor; return true;
}
async function copiar(txt) { try { await navigator.clipboard.writeText(txt); toast("Enlace copiado"); } catch (_) { toast("No se pudo copiar. Mantén presionado el enlace para copiarlo."); } }
async function pasarAsistencia() {
  const { data: act } = await sb.from("asistencia").select("marcas").eq("obra_id", obraId).eq("fecha", fecha).maybeSingle();
  const m = { ...((act && act.marcas) || {}) }; let n = 0;
  for (const f of filas()) {
    if (m[f.id] && m[f.id].e) continue;
    const h = f.tot / 3600000, e = h >= H_PRESENTE ? "P" : h >= H_MEDIO ? "M" : "";
    if (!e) continue;
    m[f.id] = { e, hx: 0, cargo: f.t.cargo || "", n: f.t.nombres }; n++;
  }
  if (!n) return toast("Nada que pasar: nadie nuevo llega a " + H_MEDIO + " horas cerradas.");
  const { error } = await sb.from("asistencia").upsert({ obra_id: obraId, fecha, marcas: m, actualizado: new Date().toISOString() }, { onConflict: "obra_id,fecha" });
  toast(error ? "No se pudo pasar: " + error.message : n + (n === 1 ? " trabajador pasó" : " trabajadores pasaron") + " a la asistencia del día");
}
function csv() {
  const q = (v) => '"' + String(v ?? "").replace(/"/g, '""') + '"';
  const rows = [["Fecha", "Trabajador", "Cargo", "Tipo", "Hora", "Modo", "Distancia (m)", "Fuera de zona", "Rostro", "Estado", "Motivo", "Nota"]];
  for (const f of filas()) for (const m of f.l) rows.push([m.fecha, f.t.nombres, f.t.cargo || "", m.tipo, hora(m.momento), m.modo, m.distancia_m ?? "", m.fuera_zona ? "sí" : "no", m.rostro_ok === true ? "coincide" : m.rostro_ok === false ? "no coincide" : "sin comparar", m.estado, m.motivo || "", m.nota || ""]);
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["﻿" + rows.map((r) => r.map(q).join(",")).join("\n")], { type: "text/csv" }));
  a.download = "marcaciones-" + (obra().nombre || "obra").replace(/[^\w-]+/g, "_") + "-" + fecha + ".csv"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

document.addEventListener("change", async (e) => {
  const t = e.target;
  if (t.id === "obraSel") { obraId = t.value; try { localStorage.setItem("dlv-obra", obraId); } catch (_) {} confirma = ""; manual = false; return cargarObra(); }
  if (t.id === "fFecha") { const f = t.value || hoy(); fecha = f > hoy() ? hoy() : f; confirma = ""; return cargarDia(); }
  if (t.id === "fotoReg") {
    const f = t.files && t.files[0], id = fotoPara; t.value = ""; if (!f || !id) return;
    ocupado = "r" + id; render();
    try {
      const blob = await reducir(f, 900, 0.8);
      const r = await fetch("/api/marcar/rostro?trabajador=" + id, { method: "POST", headers: { Authorization: "Bearer " + (await tokenSesion()), "Content-Type": "image/jpeg" }, body: blob });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) toast(d.error || "No se pudo registrar el rostro.");
      else { const x = trabs.find((y) => y.id === id); if (x) x.rostro_fecha = d.rostro_fecha; toast("Rostro registrado"); }
    } catch (_) { toast("Sin conexión. Intenta de nuevo."); }
    ocupado = ""; render();
  }
});
document.addEventListener("click", async (e) => {
  if (e.target.closest("#visor")) { $("#visor").hidden = true; $("#visor").innerHTML = ""; return; }
  const reg = e.target.closest("[data-reg]"); if (reg) { fotoPara = reg.dataset.reg; return; }   // el <label> abre la cámara
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.ver) { const u = fotos[b.dataset.ver]; if (u) { $("#visor").innerHTML = `<img src="${u}" alt="Selfie de la marcación">`; $("#visor").hidden = false; } return; }
  if (b.dataset.tab) { tab = b.dataset.tab; confirma = ""; manual = false; render(); window.scrollTo(0, 0); if (tab === "enlaces" && !servicio) cargarServicio(); return; }
  if (b.dataset.dia) { const f = sumar(fecha, +b.dataset.dia); if (f > hoy()) return; fecha = f; confirma = ""; return cargarDia(); }
  const pedir = (k) => { if (confirma !== k) { confirma = k; render(); return true; } confirma = ""; return false; };
  if (b.dataset.est) {
    const id = b.dataset.id, m = marcas.find((x) => x.id === id); if (!m) return;
    if (b.dataset.est === "anulada" && m.estado === "ok" && pedir("an" + id)) return;
    const { error } = await sb.from("marcaciones").update({ estado: b.dataset.est, revisado_por: user.id, revisado: new Date().toISOString() }).eq("id", id);
    if (error) return toast("No se pudo guardar: " + error.message);
    m.estado = b.dataset.est; confirma = ""; render(); return;
  }
  const a = b.dataset.act, id = b.dataset.id;
  if (a !== "asistencia" && a !== "renovar" && a !== "delRostro" && a !== "renovarQ" && a !== "quitarQ" && confirma) confirma = "";
  if (a === "refrescar") return cargarDia();
  if (a === "manual") { manual = true; return render(); }
  if (a === "manualNo") { manual = false; return render(); }
  if (a === "manualOk") {
    const tid = $("#mTrab").value, h = $("#mHora").value;
    if (!tid || !/^\d{2}:\d{2}$/.test(h)) return toast("Elige el trabajador y la hora.");
    const momento = new Date(fecha + "T" + h + ":00-05:00");
    if (momento.getTime() > Date.now() + 60000) return toast("La hora no puede ser futura.");
    const { error } = await sb.from("marcaciones").insert({ trabajador_id: tid, obra_id: obraId, tipo: $("#mTipo").value, momento: momento.toISOString(), fecha, modo: "manual", nota: $("#mNota").value.trim() || null, estado: "ok" });
    if (error) return toast("No se pudo guardar: " + error.message);
    manual = false; toast("Marcación agregada"); return cargarDia();
  }
  if (a === "asistencia") { if (pedir("asis")) return; await pasarAsistencia(); return render(); }
  if (a === "csv") return csv();
  if (a === "crear") { if (await ponerToken(id, nuevoToken())) render(); return; }
  if (a === "renovar") { if (pedir("rn" + id)) return; if (await ponerToken(id, nuevoToken())) toast("Enlace renovado. Envíale el nuevo."); return render(); }
  if (a === "copiar") { const t = trabs.find((x) => x.id === id); return t && copiar(enlace(t.marca_token)); }
  if (a === "delRostro") {
    if (pedir("dr" + id)) return;
    const r = await fetch("/api/marcar/rostro?trabajador=" + id, { method: "DELETE", headers: { Authorization: "Bearer " + (await tokenSesion()) } }).catch(() => null);
    if (!r || !r.ok) toast("No se pudo borrar el rostro."); else { const t = trabs.find((x) => x.id === id); if (t) t.rostro_fecha = null; toast("Rostro borrado"); }
    return render();
  }
  if (a === "aqui") {
    if (!navigator.geolocation) return toast("Este equipo no tiene GPS.");
    ocupado = "gps"; render();
    navigator.geolocation.getCurrentPosition(
      (p) => { ocupado = ""; render(); $("#zCoord").value = p.coords.latitude.toFixed(6) + ", " + p.coords.longitude.toFixed(6); toast("Ubicación leída (precisión " + metros(p.coords.accuracy) + "). Revisa y guarda."); },
      () => { ocupado = ""; render(); toast("No se pudo leer la ubicación. Revisa el permiso del navegador."); },
      { enableHighAccuracy: true, timeout: 15000 });
    return;
  }
  if (a === "zonaOk") {
    const c = $("#zCoord").value.split(/[,;\s]+/).filter(Boolean).map(Number), r = Math.round(Number($("#zRadio").value));
    if (c.length !== 2 || !c.every(Number.isFinite) || Math.abs(c[0]) > 90 || Math.abs(c[1]) > 180) return toast("Escribe las coordenadas como latitud, longitud. Ejemplo: -2.8974, -79.0045");
    if (!(r >= 20 && r <= 2000)) return toast("El radio debe estar entre 20 y 2000 metros.");
    const { error } = await sb.from("obras").update({ lat: c[0], lng: c[1], radio_m: r }).eq("id", obraId);
    if (error) return toast("No se pudo guardar: " + error.message);
    Object.assign(obra(), { lat: c[0], lng: c[1], radio_m: r }); toast("Zona guardada"); return render();
  }
  if (a === "crearQ") { if (await ponerQuiosco(nuevoToken())) render(); return; }
  if (a === "renovarQ") { if (pedir("rq")) return; if (await ponerQuiosco(nuevoToken())) toast("Enlace renovado. Ábrelo de nuevo en el equipo de la obra."); return render(); }
  if (a === "quitarQ") { if (pedir("qq")) return; await ponerQuiosco(null); return render(); }
  if (a === "copiarQ") return copiar(enlace(obra().quiosco_token));
});

/* ---------- arranque ---------- */
(async () => {
  try {
    const cfg = await (await fetch("/api/config")).json();
    if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) throw new Error("config");
    sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
  } catch (_) { $("#main").innerHTML = `<div class="empty"><b>Falta configurar la plataforma.</b></div>`; return; }
  const { data: { session } } = await sb.auth.getSession();
  user = session ? session.user : null;
  if (!user) return render();
  const { data: pf } = await sb.from("perfiles").select("*").eq("id", user.id).maybeSingle();
  perfil = pf || { rol: "residente" }; $("#quien").textContent = perfil.nombre || user.email;
  const { data } = await sb.from("obras").select("*").eq("activa", true).order("nombre");
  obras = data || [];
  let saved = ""; try { saved = localStorage.getItem("dlv-obra") || ""; } catch (_) {}
  const qs = new URLSearchParams(location.search);
  obraId = (obras.find((o) => o.id === (qs.get("obra") || saved)) || obras[0] || {}).id || "";
  if (["dia", "enlaces", "zona"].includes(qs.get("tab"))) tab = qs.get("tab");
  $("#obraSel").innerHTML = obras.length ? obras.map((o) => `<option value="${esc(o.id)}"${o.id === obraId ? " selected" : ""}>${esc(o.nombre)}</option>`).join("") : `<option value="">Sin obras asignadas</option>`;
  await cargarObra();
  if (tab === "enlaces") cargarServicio();
})();
})();

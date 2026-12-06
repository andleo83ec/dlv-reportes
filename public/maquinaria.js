// DLV Plataforma — Maquinaria y volquetes (subcontratos de movimiento de tierras).
// En obra: viajes de volquete con foto de la placa (o +1 por placa), horas de máquina con foto de la hoja de trabajo
// firmada (Claude la lee) y hojas de ruta. En oficina: cuadro del período, comparación con la planilla del contratista,
// PDF de respaldo con membrete y planilla del subcontrato armada con esas cantidades.
// Datos: maq_equipos, maq_volquetes, maq_horas, maq_viajes (Supabase) · fotos en R2 vía /api/fotos · lectura en /api/maquinaria.
(function () {
"use strict";
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ymd = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
const hoy = () => ymd(new Date());
const fmtF = (f) => { if (!f) return "—"; const [y, m, d] = String(f).slice(0, 10).split("-"); return d + "/" + m + "/" + y; };
const diaS = (f) => ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"][new Date(f + "T12:00:00").getDay()];
const num = (v) => { if (typeof v === "number") return v; const n = parseFloat(String(v ?? "").replace(",", ".")); return isFinite(n) ? n : 0; };
const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const nf = (n, d = 2) => (n || 0).toLocaleString("es-EC", { minimumFractionDigits: d, maximumFractionDigits: d });
const nh = (n) => (Number.isInteger(+n) ? String(+n) : (+n).toLocaleString("es-EC", { maximumFractionDigits: 2 }));
const money = (n) => "$ " + nf(n);
const hhmm = (t) => { const d = new Date(t); return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0"); };
const normPlaca = (p) => { const s = String(p || "").toUpperCase().replace(/[^A-Z0-9]/g, ""); const m = s.match(/^([A-Z]{3})(\d{3,4})$/); return m ? m[1] + "-" + m[2] : String(p || "").toUpperCase().trim(); };
const sinGuion = (p) => String(p || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
let toastT;
function toast(m, ms) { const t = $("#toast"); t.textContent = m; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), ms || 3800); }

let sb = null, user = null, perfil = null, obras = [], obraId = "", subs = [], subId = "", plsSub = [];
let equipos = [], volquetes = [], horas = [], viajes = [], enlaces = null, cargado = false, sinTabla = false;
const ROLES = [["bodeguero", "Bodeguero"], ["residente", "Residente"], ["controlador", "Controlador de volquetes"], ["otro", "Otro"]];
let tab = "hoy", dia = hoy(), rubroViaje = "", flujo = null, ocupado = false, pend = null;
const conf = (h) => h.confirmado !== false; // las filas antiguas (sin columna) cuentan como confirmadas
const porConf = (desde = per.desde, hasta = per.hasta) => horas.filter((h) => h.fecha >= desde && h.fecha <= hasta && !conf(h) && !h._cola);
let per = { desde: "", hasta: hoy() }, comp = null;
const esAdmin = () => perfil && perfil.rol === "admin";
const obra = () => obras.find((o) => o.id === obraId) || {};
const sub = () => subs.find((s) => s.id === subId) || null;
const items = () => (sub() && sub().items) || [];
const item = (id) => items().find((i) => i.id === id) || null;
const esHora = (it) => /^h(ora|r|rs|oras)?\.?$/i.test(String(it.unidad || "").trim());
const esM3 = (it) => /m3|m³|metro/i.test(String(it.unidad || ""));
const itemsM3 = () => items().filter(esM3);
const itemsHora = () => items().filter(esHora);
const eqNombre = (id) => (equipos.find((e) => e.id === id) || {}).nombre || "Máquina";

/* ---------- datos ---------- */
async function token() { const { data: { session } } = await sb.auth.getSession(); return session?.access_token || ""; }
async function cargarObra() {
  subs = []; subId = ""; cargado = false; render();
  if (!obraId) { cargado = true; return render(); }
  const { data } = await sb.from("subcontratos").select("*").eq("obra_id", obraId).neq("estado", "anulado").order("numero");
  subs = data || [];
  let saved = ""; try { saved = localStorage.getItem("dlv-maq-sub-" + obraId) || ""; } catch (_) {}
  subId = (subs.find((s) => s.id === saved) || subs.find((s) => /maquin|tierra|volquet|desalojo|excav/i.test((s.alcance || "") + " " + (s.contratista || ""))) || subs[0] || {}).id || "";
  $("#subSel").innerHTML = subs.length ? subs.map((s) => `<option value="${esc(s.id)}"${s.id === subId ? " selected" : ""}>SC-${String(s.numero).padStart(2, "0")} · ${esc(s.contratista)}</option>`).join("") : `<option value="">Sin subcontratos en esta obra</option>`;
  await cargarSub();
}
async function cargarSub() {
  equipos = []; volquetes = []; horas = []; viajes = []; enlaces = null; plsSub = []; sinTabla = false; cargado = false; comp = null; render();
  if (!subId) { cargado = true; return render(); }
  try {
    const [e, v, h, vi, pl] = await Promise.all([
      sb.from("maq_equipos").select("*").eq("subcontrato_id", subId).order("orden").order("nombre"),
      sb.from("maq_volquetes").select("*").eq("subcontrato_id", subId).order("placa"),
      sb.from("maq_horas").select("*").eq("subcontrato_id", subId).order("fecha", { ascending: false }).limit(5000),
      sb.from("maq_viajes").select("*").eq("subcontrato_id", subId).order("hora", { ascending: false }).limit(10000),
      sb.from("subcontrato_planillas").select("id,numero,desde,hasta,estado,origen").eq("subcontrato_id", subId).order("numero"),
    ]);
    if (e.error || v.error || h.error || vi.error) throw e.error || v.error || h.error || vi.error;
    equipos = e.data || []; volquetes = v.data || []; horas = h.data || []; viajes = vi.data || []; plsSub = pl.data || [];
  } catch (_) { sinTabla = true; }
  try { const en = await sb.from("maq_enlaces").select("*").eq("subcontrato_id", subId).order("creado"); enlaces = en.error ? null : en.data || []; } catch (_) { enlaces = null; }
  const m3s = itemsM3();
  if (!m3s.some((i) => i.id === rubroViaje)) rubroViaje = (m3s.find((i) => /desalojo/i.test(i.descripcion)) || m3s[0] || {}).id || "";
  const ult = plsSub.filter((p) => p.origen === "maquinaria" && p.hasta).map((p) => p.hasta).sort().pop();
  per.desde = ult ? ymd(new Date(new Date(ult + "T12:00:00").getTime() + 864e5)) : primeraFecha() || hoy();
  per.hasta = hoy();
  cargado = true; await vaciarCola(); render();
}
const primeraFecha = () => [...horas.map((h) => h.fecha), ...viajes.map((v) => v.fecha)].sort()[0] || "";

/* ---------- registros sin señal (se guardan en el teléfono y suben al volver la señal) ---------- */
const COLA = "dlv-maq-cola";
const leerCola = () => { try { return JSON.parse(localStorage.getItem(COLA) || "[]"); } catch (_) { return []; } };
const guardarCola = (c) => { try { localStorage.setItem(COLA, JSON.stringify(c)); } catch (_) {} };
async function insertar(tabla, fila) {
  try {
    const { data, error } = await sb.from(tabla).insert(fila).select().single();
    if (error) throw error;
    return data;
  } catch (e) {
    if (!navigator.onLine || /fetch|network|Failed/i.test(e.message || "")) {
      guardarCola([...leerCola(), { tabla, fila }]);
      toast("Sin señal: quedó guardado en el teléfono y se subirá solo.");
      return { ...fila, id: "cola-" + Math.random().toString(36).slice(2), _cola: true };
    }
    throw e;
  }
}
async function vaciarCola() {
  const c = leerCola(); if (!c.length || !navigator.onLine) return;
  const quedan = [];
  for (const x of c) { const { error } = await sb.from(x.tabla).insert(x.fila); if (error) quedan.push(x); }
  guardarCola(quedan);
  if (c.length > quedan.length) {
    toast((c.length - quedan.length) + " registro(s) guardados sin señal ya se subieron.");
    const [h, vi] = await Promise.all([sb.from("maq_horas").select("*").eq("subcontrato_id", subId).order("fecha", { ascending: false }), sb.from("maq_viajes").select("*").eq("subcontrato_id", subId).order("hora", { ascending: false })]);
    horas = h.data || horas; viajes = vi.data || viajes;
  }
}
window.addEventListener("online", () => vaciarCola().then(render));

/* ---------- fotos ---------- */
const urlCache = {};
async function fotoURL(key) {
  if (urlCache[key]) return urlCache[key];
  const r = await fetch(`/api/fotos?obra=${encodeURIComponent(obraId)}&key=${encodeURIComponent(key)}`, { headers: { Authorization: "Bearer " + await token() } });
  if (!r.ok) throw new Error("foto");
  return (urlCache[key] = URL.createObjectURL(await r.blob()));
}
function pintarFotos() { for (const img of document.querySelectorAll("img[data-key]")) { if (img.src) continue; fotoURL(img.dataset.key).then((u) => { img.src = u; }).catch(() => {}); } }
async function decodificar(file) {
  try { return await createImageBitmap(file, { imageOrientation: "from-image" }); } catch (_) {}
  return await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); });
}
async function comprimir(file, lado = 1600) {
  const img = await decodificar(file);
  const w0 = img.width || img.naturalWidth, h0 = img.height || img.naturalHeight, k = Math.min(1, lado / Math.max(w0, h0));
  const c = document.createElement("canvas"); c.width = Math.round(w0 * k); c.height = Math.round(h0 * k); c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return await new Promise((r) => c.toBlob(r, "image/jpeg", lado > 1600 ? 0.9 : 0.8));
}
async function subirFoto(file, lado) {
  const blob = await comprimir(file, lado);
  const r = await fetch(`/api/fotos?obra=${encodeURIComponent(obraId)}`, { method: "POST", body: blob, headers: { "Content-Type": "image/jpeg", Authorization: "Bearer " + await token() } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "no se pudo subir la foto");
  urlCache[j.key] = URL.createObjectURL(blob);
  return j.key;
}
async function leer(accion, cuerpo, tipo) {
  const r = await fetch(`/api/maquinaria?obra=${encodeURIComponent(obraId)}&accion=${accion}`, {
    method: "POST", body: tipo ? cuerpo : JSON.stringify(cuerpo),
    headers: { "Content-Type": tipo || "application/json", Authorization: "Bearer " + await token() } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "no se pudo leer");
  return j;
}
const ubicacion = () => new Promise((res) => { if (!navigator.geolocation) return res(null); navigator.geolocation.getCurrentPosition((p) => res({ lat: p.coords.latitude, lng: p.coords.longitude }), () => res(null), { timeout: 4000, maximumAge: 120000 }); });

/* ---------- cálculos ---------- */
const enPer = (f) => f >= per.desde && f <= per.hasta;
function cuadro() {
  const q = {};
  for (const h of horas.filter((x) => enPer(x.fecha) && conf(x))) { const e = equipos.find((x) => x.id === h.equipo_id); if (e && e.item_id) q[e.item_id] = (q[e.item_id] || 0) + num(h.horas); }
  for (const v of viajes.filter((x) => enPer(x.fecha))) q[v.item_id] = (q[v.item_id] || 0) + num(v.m3);
  const lineas = items().map((it) => ({ it, cant: r2(q[it.id] || 0), total: r2((q[it.id] || 0) * num(it.precio)) }));
  const sub_ = r2(lineas.reduce((t, l) => t + l.total, 0)), ivaP = num((sub() || {}).condiciones?.iva_pct ?? 15) || 0, iva = r2(sub_ * ivaP / 100);
  return { lineas, subtotal: sub_, ivaP, iva, total: r2(sub_ + iva), q };
}
function alertas(desde = per.desde, hasta = per.hasta) {
  const out = [], vs = viajes.filter((v) => v.fecha >= desde && v.fecha <= hasta).slice().sort((a, b) => new Date(a.hora) - new Date(b.hora));
  const ultimo = {};
  for (const v of vs) {
    const k = sinGuion(v.placa), t = new Date(v.hora).getTime();
    if (ultimo[k] && t - ultimo[k] < 20 * 60000) out.push({ tipo: "rep", f: v.fecha, t: `Viaje repetido: ${v.placa} registró dos viajes con menos de 20 min (${hhmm(v.hora)}).` });
    ultimo[k] = t;
    if (!v.volquete_id) out.push({ tipo: "placa", f: v.fecha, t: `Placa no registrada: ${v.placa} (${fmtF(v.fecha)}).` });
    else { const vq = volquetes.find((x) => x.id === v.volquete_id); if (vq && num(vq.capacidad) !== num(v.m3)) out.push({ tipo: "cap", f: v.fecha, t: `${v.placa}: se registraron ${nh(v.m3)} m³ y su capacidad es ${nh(vq.capacidad)} m³ (${fmtF(v.fecha)}).` }); }
  }
  const porDia = {};
  for (const h of horas.filter((x) => x.fecha >= desde && x.fecha <= hasta)) {
    const k = h.equipo_id + h.fecha; porDia[k] = (porDia[k] || 0) + num(h.horas);
    if (!conf(h)) out.push({ tipo: "conf", f: h.fecha, t: `${eqNombre(h.equipo_id)}: ${nh(h.horas)} h el ${fmtF(h.fecha)} por confirmar (no entran a la planilla).` });
    else if (!h.foto_key && !/respaldo/i.test(h.nota || "")) out.push({ tipo: "foto", f: h.fecha, t: `${eqNombre(h.equipo_id)}: ${nh(h.horas)} h el ${fmtF(h.fecha)} sin foto de la hoja firmada.` });
  }
  for (const [k, v] of Object.entries(porDia)) if (v > 10) out.push({ tipo: "horas", f: k.slice(-10), t: `${eqNombre(k.slice(0, -10))}: ${nh(v)} h el ${fmtF(k.slice(-10))} (más de 10 h en un día).` });
  return out.sort((a, b) => (a.f < b.f ? 1 : -1));
}

/* ---------- vistas ---------- */
function render() {
  $("#top").hidden = !user;
  const main = $("#main");
  if (!user) { main.innerHTML = `<div class="empty"><b>Inicia sesión</b><br>Entra desde el menú de DLV.<br><br><a class="btn" href="/">Ir al menú</a></div>`; return; }
  if (!cargado) { main.innerHTML = `<div class="empty">Cargando…</div>`; return; }
  if (sinTabla) { main.innerHTML = `<div class="empty"><b>Falta instalar el módulo en la base de datos.</b><br>Ejecuta <code>supabase/maquinaria.sql</code> en Supabase → SQL Editor.</div>`; return; }
  if (!subs.length) { main.innerHTML = `<div class="empty"><b>Esta obra no tiene subcontratos.</b><br>Primero crea el subcontrato (con sus rubros y precios) en <a href="/subcontratos">Subcontratos</a>.</div>`; return; }
  const s = sub();
  const tabs = [["hoy", "Registrar"], ["registros", "Registros"], ["planilla", "Planilla"], ["enlaces", "Enlaces"]].concat(esAdmin() ? [["config", "Ajustes"]] : []);
  main.innerHTML = `
    <div class="listhead"><h1>${esc(s.contratista)}</h1><span class="muted">${esc(s.alcance || "Maquinaria y movimiento de tierras")}</span></div>
    <div class="segtabs" role="tablist" style="grid-template-columns:repeat(${tabs.length},minmax(0,1fr));display:grid">${tabs.map(([k, t]) => `<button type="button" role="tab" data-tab="${k}" aria-selected="${tab === k}">${t}</button>`).join("")}</div>
    ${tab === "hoy" ? vHoy() : tab === "registros" ? vRegistros() : tab === "planilla" ? vPlanilla() : tab === "enlaces" ? vEnlaces() : vConfig()}`;
  pintarFotos();
}

function faltaConfig() {
  if (equipos.length || volquetes.length) return "";
  return `<div class="alertbar"><b>Falta configurar las máquinas y volquetes.</b><span>${esAdmin() ? `Ve a <a href="#" data-tab="config">Configurar</a>: en un toque se crean las máquinas desde los rubros por hora del contrato.` : "Pídele al administrador que las configure."}</span></div>`;
}

function vHoy() {
  const vh = viajes.filter((v) => v.fecha === dia), hh = horas.filter((h) => h.fecha === dia), m3s = itemsM3();
  const m3Dia = vh.reduce((t, v) => t + num(v.m3), 0);
  return `${faltaConfig()}
  <div class="maq-dia"><label class="fld"><span>Día</span><input type="date" id="dia" value="${esc(dia)}" max="${hoy()}"></label>
    <div class="maq-res"><b>${vh.length}</b><small>viajes · ${nh(m3Dia)} m³</small></div><div class="maq-res"><b>${nh(hh.reduce((t, h) => t + num(h.horas), 0))}</b><small>horas máquina</small></div></div>
  ${flujo ? vFlujo() : `
  <div class="maq-acc">
    <button class="maq-btn" type="button" data-foto="placa"><span class="ic">📷</span><b>Viaje de volquete</b><small>Foto de la placa</small></button>
    <button class="maq-btn" type="button" data-foto="hoja"><span class="ic">📋</span><b>Hoja de trabajo</b><small>Foto de la hoja firmada (horas)</small></button>
    <button class="maq-btn" type="button" data-foto="ruta"><span class="ic">🧾</span><b>Hoja de ruta</b><small>Foto de la hoja del volquete</small></button>
  </div>`}
  ${m3s.length ? `<label class="fld maq-rubro"><span>Los viajes de hoy son de</span><select id="rubroViaje">${m3s.map((i) => `<option value="${esc(i.id)}"${i.id === rubroViaje ? " selected" : ""}>${esc(i.descripcion)} · ${money(i.precio)}/m³</option>`).join("")}</select></label>` : `<div class="warnline">El contrato no tiene rubros en m³: agrégalos en Subcontratos para registrar viajes.</div>`}
  <details class="sec" open><summary><span class="num">${volquetes.filter((v) => v.activo).length}</span><h2>Volquetes · +1 viaje sin foto</h2></summary><div class="body">
    ${volquetes.filter((v) => v.activo).map((v) => { const n = vh.filter((x) => x.volquete_id === v.id).length; return `
      <div class="maq-vq"><b class="pl">${esc(v.placa)}</b><small>${nh(v.capacidad)} m³</small><span class="cnt">${n ? n + " viaje" + (n > 1 ? "s" : "") : "—"}</span>
        <button class="btn sm primary" type="button" data-mas="${esc(v.id)}"${m3s.length ? "" : " disabled"}>+1 viaje</button></div>`; }).join("") || `<div class="muted">Sin volquetes configurados. Con la foto de la placa se registran igual.</div>`}
  </div></details>
  <details class="sec" open><summary><span class="num">${equipos.filter((e) => e.activo).length}</span><h2>Máquinas · horas del día</h2></summary><div class="body">
    ${equipos.filter((e) => e.activo).map((e) => { const t = hh.filter((x) => x.equipo_id === e.id).reduce((s, x) => s + num(x.horas), 0); return `
      <div class="maq-eq"><div><b>${esc(e.nombre)}</b><small>${t ? nh(t) + " h registradas" : "Sin horas hoy"}</small></div>
        <div class="chips">${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `<button type="button" class="chip${pend && pend.eq === e.id && pend.n === n && !pend.mas ? " on" : ""}" data-hr="${esc(e.id)}" data-n="${n}">${n}</button>`).join("")}<button type="button" class="chip${pend && pend.eq === e.id && pend.mas ? " on" : ""}" data-hr="${esc(e.id)}" data-n="0.5">+½</button></div>
        ${pend && pend.eq === e.id ? cajaConf(e, t) : ""}</div>`; }).join("") || `<div class="muted">Sin máquinas configuradas.</div>`}
    <p class="muted sm">Lo mejor es la foto de la hoja firmada: deja el respaldo y Claude lee las horas. Los botones sirven si no hay hoja, pero esas horas quedan por confirmar.</p>
  </div></details>
  ${listaDia(vh, hh)}`;
}
function listaDia(vh, hh) {
  if (!vh.length && !hh.length) return "";
  return `<details class="sec" open><summary><h2>Registrado el ${fmtF(dia)}</h2></summary><div class="body"><div class="maq-lista">
    ${vh.map((v) => `<div class="maq-it">${v.foto_key ? `<img data-key="${esc(v.foto_key)}" alt="">` : `<span class="nf">+1</span>`}<div><b>${esc(v.placa)} · ${nh(v.m3)} m³</b><small>${hhmm(v.hora)} · ${esc((item(v.item_id) || {}).descripcion || "")}${v._cola ? " · pendiente de subir" : ""}</small></div>${puedeBorrar(v) ? `<button class="lnk" type="button" data-borrar="maq_viajes" data-id="${esc(v.id)}">Quitar</button>` : ""}</div>`).join("")}
    ${hh.map((h) => `<div class="maq-it">${h.foto_key ? `<img data-key="${esc(h.foto_key)}" alt="">` : `<span class="nf">h</span>`}<div><b>${esc(eqNombre(h.equipo_id))} · ${nh(h.horas)} h</b><small>${h.foto_key ? "Con hoja firmada" : "Sin foto de hoja"}${h._cola ? " · pendiente de subir" : ""}${h.registrado_por ? " · por " + esc(h.registrado_por) : ""}${!conf(h) ? ` · <span class="porconf">Por confirmar</span>` : ""}</small></div>${!conf(h) && esAdmin() && !h._cola ? `<button class="lnk" type="button" data-confirmar="${esc(h.id)}">Confirmar</button>` : ""}${puedeBorrar(h) ? `<button class="lnk" type="button" data-borrar="maq_horas" data-id="${esc(h.id)}">Quitar</button>` : ""}</div>`).join("")}
  </div></div></details>`;
}
function cajaConf(e, t) {
  const total = pend.mas ? t + 0.5 : pend.n;
  return `<div class="maq-conf"><b>¿Registrar ${nh(total)} h de ${esc(e.nombre)} el ${diaS(dia)} ${fmtF(dia)}?</b>
    ${t && !pend.mas ? `<small>Reemplaza las ${nh(t)} h ya registradas ese día.</small>` : ""}
    <label class="fld"><span>${esAdmin() ? "Nota (opcional)" : "¿Quién confirma? (operador o residente)"}</span><input type="text" id="hNota" placeholder="${esAdmin() ? "Ej.: según parte del operador" : "Ej.: Juan Pérez, operador"}"></label>
    <small>${esAdmin() ? "Quedan confirmadas y entran a la planilla." : "Sin la hoja firmada quedan <b>por confirmar</b>: no entran a la planilla hasta que el administrador las apruebe."}</small>
    <div class="acts"><button class="btn primary" type="button" data-act="okHoras">Guardar</button><button class="btn" type="button" data-act="cancelar">Cancelar</button></div></div>`;
}
const puedeBorrar = (r) => !r._cola && (esAdmin() || (r.creado_por === user.id && Date.now() - new Date(r.creado).getTime() < 864e5));

function vFlujo() {
  const f = flujo;
  if (f.estado === "leyendo") return `<div class="maq-flujo"><img data-key="${esc(f.key || "")}" alt=""><div><b>${f.tipo === "placa" ? "Leyendo la placa…" : f.tipo === "hoja" ? "Leyendo la hoja de trabajo…" : "Leyendo la hoja de ruta…"}</b><small>Unos segundos.</small></div></div>`;
  if (f.tipo === "placa") {
    const vq = volquetes.find((v) => sinGuion(v.placa) === sinGuion(f.placa));
    return `<div class="maq-flujo"><img data-key="${esc(f.key)}" alt=""><div class="frm">
      <label class="fld"><span>Placa</span><input type="text" id="fPlaca" value="${esc(f.placa || "")}" autocapitalize="characters" placeholder="AAA-123"></label>
      <label class="fld"><span>m³ del viaje</span><input type="text" inputmode="decimal" id="fM3" value="${esc(vq ? nh(vq.capacidad) : f.m3 || "")}"></label>
      ${f.sugerida ? `<div class="warnline">Se leyó «${esc(f.leida)}»: se eligió ${esc(f.placa)}, la registrada más parecida. Confirma.</div>` : ""}
      ${vq ? `<div class="okline">Volquete registrado · ${nh(vq.capacidad)} m³${f.nota ? " · " + esc(f.nota) : ""}</div>` : f.placa ? `<div class="warnline">Esta placa no está registrada: revisa la placa y los m³.</div>` : `<div class="warnline">No se leyó la placa: elígela abajo o escríbela.</div>`}
      ${volquetes.filter((v) => v.activo).length ? `<div class="maq-pls">${volquetes.filter((v) => v.activo).map((v) => `<button type="button" class="chip${vq && vq.id === v.id ? " on" : ""}" data-elige="${esc(v.placa)}">${esc(v.placa)}</button>`).join("")}</div>` : ""}
      <div class="acts"><button class="btn primary" type="button" data-act="okPlaca">Registrar viaje</button><button class="btn" type="button" data-act="cancelar">Cancelar</button></div></div></div>`;
  }
  if (f.tipo === "hoja") {
    return `<div class="maq-flujo col"><img data-key="${esc(f.key)}" alt="" class="grande"><div class="frm">
      <label class="fld"><span>Máquina</span><select id="fEq">${equipos.map((e) => `<option value="${esc(e.id)}"${e.id === f.equipo_id ? " selected" : ""}>${esc(e.nombre)}</option>`).join("")}</select></label>
      ${f.leido ? `<small class="muted">Leído en la hoja: «${esc(f.leido)}»${f.total ? " · total escrito " + nh(f.total) + " h" : ""}</small>` : ""}
      <div class="maq-filas">${f.filas.map((r, i) => { const ya = horas.find((h) => h.equipo_id === f.equipo_id && h.fecha === r.fecha); return `
        <div class="maq-fila${r.quitar ? " off" : ""}"><input type="date" data-ff="${i}" value="${esc(r.fecha)}"><input type="text" inputmode="decimal" data-fh="${i}" value="${esc(nh(r.horas))}"><span>h</span>
          ${ya ? `<em>ya registrado: ${nh(ya.horas)} h${ya.foto_key ? " con foto" : ""}</em>` : r.firmada === false ? `<em>sin firma</em>` : ""}
          <button class="lnk" type="button" data-fq="${i}">${r.quitar ? "Incluir" : "Quitar"}</button></div>`; }).join("") || `<div class="muted">No se leyeron filas: agrégalas.</div>`}
        <button class="lnk" type="button" data-act="filaMas">+ Agregar fila</button></div>
      <div class="acts"><button class="btn primary" type="button" data-act="okHoja">Guardar horas</button><button class="btn" type="button" data-act="cancelar">Cancelar</button></div>
      <small class="muted">Si un día ya estaba registrado, se reemplaza con el valor de la hoja firmada.</small></div></div>`;
  }
  const ya = viajes.filter((v) => v.fecha === f.fecha && sinGuion(v.placa) === sinGuion(f.placa)).length;
  return `<div class="maq-flujo col"><img data-key="${esc(f.key)}" alt="" class="grande"><div class="frm">
    <div class="grid3"><label class="fld"><span>Fecha</span><input type="date" id="rFecha" value="${esc(f.fecha || dia)}"></label>
    <label class="fld"><span>Placa</span><input type="text" id="rPlaca" value="${esc(f.placa || "")}"></label>
    <label class="fld"><span>Viajes</span><input type="text" inputmode="numeric" id="rN" value="${esc(String(f.n || 1))}"></label></div>
    <label class="fld"><span>m³ por viaje</span><input type="text" inputmode="decimal" id="rM3" value="${esc(nh(f.capacidad || 14))}"></label>
    ${ya ? `<div class="warnline">Ese día ya hay ${ya} viaje(s) de ${esc(f.placa)}: se agregan solo los que falten.</div>` : ""}
    <div class="acts"><button class="btn primary" type="button" data-act="okRuta">Registrar viajes</button><button class="btn" type="button" data-act="cancelar">Cancelar</button></div></div></div>`;
}

function vRegistros() {
  const vs = viajes.filter((v) => enPer(v.fecha)), hs = horas.filter((h) => enPer(h.fecha));
  const dias = [...new Set([...vs.map((v) => v.fecha), ...hs.map((h) => h.fecha)])].sort().reverse(), al = alertas();
  return `${periodo()}
  ${al.length ? `<details class="sec" open><summary><span class="num rojo">${al.length}</span><h2>Revisar</h2></summary><div class="body"><ul class="maq-al">${al.map((a) => `<li>${esc(a.t)}</li>`).join("")}</ul>${esAdmin() && porConf().length ? `<div class="acts"><button class="btn primary" type="button" data-act="confTodas">Confirmar ${porConf().length === 1 ? "el registro pendiente" : "los " + porConf().length + " registros pendientes"}</button><span class="muted">Revisa antes que cuadren con lo que viste en obra.</span></div>` : ""}</div></details>` : `<div class="okline">Sin alertas en el período.</div>`}
  ${dias.map((f) => { const v = vs.filter((x) => x.fecha === f), h = hs.filter((x) => x.fecha === f), porPl = {};
    for (const x of v) { const k = x.placa + "|" + x.item_id; porPl[k] = porPl[k] || { placa: x.placa, item: x.item_id, n: 0, m3: 0, fotos: [] }; porPl[k].n++; porPl[k].m3 += num(x.m3); if (x.foto_key) porPl[k].fotos.push(x.foto_key); }
    return `<details class="sec"><summary><h2>${diaS(f)} ${fmtF(f)}</h2><span class="sum">${v.length} viajes · ${nh(v.reduce((t, x) => t + num(x.m3), 0))} m³ · ${nh(h.reduce((t, x) => t + num(x.horas), 0))} h</span></summary><div class="body">
      ${Object.values(porPl).map((p) => `<div class="maq-it"><span class="nf">${p.n}</span><div><b>${esc(p.placa)} · ${nh(p.m3)} m³</b><small>${esc((item(p.item) || {}).descripcion || "")}</small></div><div class="th">${p.fotos.slice(0, 3).map((k) => `<img data-key="${esc(k)}" alt="">`).join("")}</div></div>`).join("")}
      ${h.map((x) => `<div class="maq-it"><span class="nf">h</span><div><b>${esc(eqNombre(x.equipo_id))} · ${nh(x.horas)} h</b><small>${x.foto_key ? "Con hoja firmada" : "Sin foto"}${x.registrado_por ? " · por " + esc(x.registrado_por) : ""}${x.nota ? " · " + esc(x.nota) : ""}${!conf(x) ? ` · <span class="porconf">Por confirmar</span>` : ""}</small></div><div class="th">${x.foto_key ? `<img data-key="${esc(x.foto_key)}" alt="">` : ""}</div>${!conf(x) && esAdmin() && !x._cola ? `<button class="lnk" type="button" data-confirmar="${esc(x.id)}">Confirmar</button>` : ""}${puedeBorrar(x) ? `<button class="lnk" type="button" data-borrar="maq_horas" data-id="${esc(x.id)}">Quitar</button>` : ""}</div>`).join("")}
      ${esAdmin() ? `<details class="maq-det"><summary>Ver viajes uno por uno</summary>${v.map((x) => `<div class="maq-it">${x.foto_key ? `<img data-key="${esc(x.foto_key)}" alt="">` : `<span class="nf">+1</span>`}<div><b>${esc(x.placa)} · ${hhmm(x.hora)}</b><small>${nh(x.m3)} m³${x.lat ? " · con ubicación" : ""}${x.registrado_por ? " · por " + esc(x.registrado_por) : ""}</small></div><button class="lnk" type="button" data-borrar="maq_viajes" data-id="${esc(x.id)}">Quitar</button></div>`).join("")}</details>` : ""}
    </div></details>`; }).join("") || `<div class="empty">Sin registros en el período.</div>`}`;
}
function periodo() {
  return `<div class="maq-per"><label class="fld"><span>Desde</span><input type="date" id="pDesde" value="${esc(per.desde)}"></label><label class="fld"><span>Hasta</span><input type="date" id="pHasta" value="${esc(per.hasta)}"></label></div>`;
}

function vPlanilla() {
  const c = cuadro(), s = sub(), al = alertas();
  const filas = c.lineas.filter((l) => l.cant || (comp && comp.match[l.it.id]));
  return `${periodo()}
  <details class="sec" open><summary><h2>Cuadro del período</h2><span class="sum">${money(c.total)}</span></summary><div class="body">
    <div class="cmpwrap"><table class="cmp maq-tb"><thead><tr><th>Rubro</th><th>Und</th><th>Registrado</th><th>P. unit.</th><th>Total</th>${comp ? "<th>Contratista</th><th>Diferencia</th>" : ""}</tr></thead><tbody>
      ${filas.map((l) => { const k = comp && comp.match[l.it.id], dif = k ? r2(num(k.cantidad) - l.cant) : 0, difP = k ? r2(num(k.precio) - num(l.it.precio)) : 0; return `<tr>
        <td>${esc(l.it.descripcion)}</td><td>${esc(l.it.unidad)}</td><td>${nh(l.cant)}</td><td>${money(num(l.it.precio))}</td><td>${money(l.total)}</td>
        ${comp ? `<td>${k ? nh(k.cantidad) + (difP ? ` <small>a ${money(k.precio)}</small>` : "") : "—"}</td><td class="${dif || difP ? "mal" : "bien"}">${k ? (dif ? (dif > 0 ? "+" : "") + nh(dif) + " " + esc(l.it.unidad) + (difP ? " · precio" : "") : difP ? "precio " + (difP > 0 ? "+" : "") + money(difP) : "Cuadra") : "No cobra"}</td>` : ""}</tr>`; }).join("") || `<tr><td colspan="${comp ? 7 : 5}" class="muted">Sin cantidades en el período.</td></tr>`}
      ${comp ? comp.sobrantes.map((x) => `<tr class="mal"><td>${esc(x.descripcion)}</td><td>${esc(x.unidad || "")}</td><td>—</td><td>${money(num(x.precio))}</td><td>—</td><td>${nh(x.cantidad)}</td><td class="mal">No está en el contrato</td></tr>`).join("") : ""}
    </tbody><tfoot>
      <tr><td colspan="4">Subtotal</td><td>${money(c.subtotal)}</td>${comp ? `<td>${money(comp.subtotal)}</td><td class="${Math.abs(comp.subtotal - c.subtotal) > 0.5 ? "mal" : "bien"}">${money(r2(comp.subtotal - c.subtotal))}</td>` : ""}</tr>
      <tr><td colspan="4">IVA ${nh(c.ivaP)} %</td><td>${money(c.iva)}</td>${comp ? `<td>${money(comp.iva)}</td><td></td>` : ""}</tr>
      <tr><td colspan="4"><b>Total</b></td><td><b>${money(c.total)}</b></td>${comp ? `<td><b>${money(comp.total)}</b></td><td class="${Math.abs(comp.total - c.total) > 0.5 ? "mal" : "bien"}"><b>${money(r2(comp.total - c.total))}</b></td>` : ""}</tr>
    </tfoot></table></div>
    ${porConf().length ? `<div class="warnline">${nh(porConf().reduce((t, h) => t + num(h.horas), 0))} h por confirmar no están en el cuadro. ${esAdmin() ? "Confírmalas en Registros si son correctas." : "Las confirma el administrador."}</div>` : ""}
    ${al.length ? `<div class="warnline">${al.length} alerta(s) en el período: revísalas en Registros antes de aprobar.</div>` : ""}
  </div></details>
  <details class="sec" open><summary><h2>Comparar con la planilla del contratista</h2></summary><div class="body">
    <p class="muted">Sube su planilla o factura (PDF o foto). Claude la lee y la compara línea por línea con lo registrado en obra.</p>
    <div class="acts"><button class="btn" type="button" data-act="subirPl"${ocupado ? " disabled" : ""}>${ocupado ? "Leyendo…" : comp ? "Subir otra planilla" : "Subir planilla del contratista"}</button>${comp ? `<span class="muted">${esc(comp.contratista || "")} ${comp.periodo ? "· " + esc(comp.periodo) : ""}</span>` : ""}</div>
  </div></details>
  <div class="acts maq-fin"><button class="btn" type="button" data-act="pdf">PDF de respaldo</button>
    ${esAdmin() ? `<button class="btn primary" type="button" data-act="crearPl"${c.subtotal ? "" : " disabled"}>Crear planilla del subcontrato</button>` : ""}</div>
  <p class="muted sm">La planilla se crea en borrador en <a href="/subcontratos">Subcontratos</a> con estas cantidades; ahí se aplican anticipo, retenciones y se aprueba para Control de costos.</p>`;
}

const enlaceUrl = (t) => location.origin + "/maq#" + t;
const nuevoToken = () => (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()) + Date.now()).replace(/[^0-9a-f]/gi, "").toLowerCase().padEnd(32, "0").slice(0, 32);
function waEnlace(e) {
  const s = sub(), msg = `Hola ${e.nombre.split(" ")[0]}, este es tu enlace para registrar los viajes de volquete y las horas de máquina de ${s.contratista} en ${obra().nombre || "la obra"}. No necesitas usuario ni contraseña. Ábrelo y elige «Agregar a pantalla de inicio» para tenerlo como app. No lo compartas: ${enlaceUrl(e.token)}`;
  return "https://wa.me/?text=" + encodeURIComponent(msg);
}
function vEnlaces() {
  if (enlaces === null) return `<div class="empty"><b>Falta instalar los enlaces en la base de datos.</b><br>Ejecuta <code>supabase/maquinaria_enlaces.sql</code> en Supabase → SQL Editor.</div>`;
  const rol = (r) => (ROLES.find((x) => x[0] === r) || [r, r])[1];
  return `<details class="sec" open><summary><span class="num">${enlaces.filter((e) => e.activo).length}</span><h2>Enlaces para registrar sin usuario</h2></summary><div class="body">
    <p class="muted">Como en la marcación: quien tenga el enlace registra los viajes de volquete y las horas de máquina de este subcontrato desde su celular, sin usuario ni contraseña. Se instala como app con «Agregar a pantalla de inicio». Las horas que entren sin la hoja firmada quedan por confirmar.</p>
    ${enlaces.map((e) => `<div class="maq-enl${e.activo ? "" : " off"}"><div><b>${esc(e.nombre)}</b><small>${esc(rol(e.rol))}${e.usado ? " · usado " + fmtF(String(e.usado).slice(0, 10)) : " · sin usar todavía"}${e.activo ? "" : " · desactivado"}</small></div>
      <div class="acts">${e.activo ? `<button class="btn sm" type="button" data-enl="copiar" data-id="${esc(e.id)}">Copiar</button><a class="btn sm" target="_blank" rel="noopener" href="${esc(waEnlace(e))}">WhatsApp</a><button class="btn sm" type="button" data-enl="renovar" data-id="${esc(e.id)}">Renovar</button><button class="lnk" type="button" data-enl="apagar" data-id="${esc(e.id)}">Desactivar</button>`
        : `<button class="btn sm" type="button" data-enl="prender" data-id="${esc(e.id)}">Activar</button>${esAdmin() ? `<button class="lnk" type="button" data-enl="borrar" data-id="${esc(e.id)}">Quitar</button>` : ""}`}</div></div>`).join("") || `<div class="muted">Todavía no hay enlaces.</div>`}
    <div class="maq-cfg v"><input type="text" id="enNombre" placeholder="Nombre (ej. Pedro Guamán)"><select id="enRol">${ROLES.map(([k, t]) => `<option value="${k}">${t}</option>`).join("")}</select><button class="btn sm primary" type="button" data-act="enCrear">Crear enlace</button></div>
    <p class="muted sm">Renovar cambia el enlace: el anterior deja de servir. Usa Desactivar cuando la persona ya no esté en la obra.</p>
  </div></details>`;
}
function vConfig() {
  const s = sub(), hrs = itemsHora();
  return `<details class="sec" open><summary><span class="num">${equipos.length}</span><h2>Máquinas</h2></summary><div class="body">
    ${equipos.map((e) => `<div class="maq-cfg"><input type="text" data-e="${esc(e.id)}" data-k="nombre" value="${esc(e.nombre)}" placeholder="Nombre">
      <input type="text" data-e="${esc(e.id)}" data-k="alias" value="${esc(e.alias || "")}" placeholder="Como aparece en la hoja (ej. Retro 140)">
      <select data-e="${esc(e.id)}" data-k="item_id"><option value="">— rubro por hora —</option>${hrs.map((i) => `<option value="${esc(i.id)}"${i.id === e.item_id ? " selected" : ""}>${esc(i.descripcion)} · ${money(i.precio)}/h</option>`).join("")}</select>
      <button class="lnk" type="button" data-del="maq_equipos" data-id="${esc(e.id)}">Quitar</button></div>`).join("")}
    <div class="acts"><button class="btn sm" type="button" data-act="eqNuevo">+ Máquina</button>${hrs.length ? `<button class="btn sm hivis" type="button" data-act="eqDesdeRubros">Crear desde los rubros por hora (${hrs.length})</button>` : ""}</div>
    ${!hrs.length ? `<div class="warnline">El contrato no tiene rubros con unidad «hora». Agrégalos en Subcontratos (ej. «Servicio de retroexcavadora», hora, $25).</div>` : ""}
  </div></details>
  <details class="sec" open><summary><span class="num">${volquetes.length}</span><h2>Volquetes</h2></summary><div class="body">
    ${volquetes.map((v) => `<div class="maq-cfg v"><input type="text" data-v="${esc(v.id)}" data-k="placa" value="${esc(v.placa)}"><input type="text" inputmode="decimal" data-v="${esc(v.id)}" data-k="capacidad" value="${esc(nh(v.capacidad))}"><span>m³</span>
      <button class="lnk" type="button" data-del="maq_volquetes" data-id="${esc(v.id)}">Quitar</button></div>`).join("")}
    <div class="maq-cfg v"><input type="text" id="nvPlaca" placeholder="Placa (AAA-123)" autocapitalize="characters"><input type="text" inputmode="decimal" id="nvCap" value="14"><span>m³</span><button class="btn sm" type="button" data-act="vqNuevo">Agregar</button></div>
    <p class="muted sm">Las placas nuevas que se fotografíen en obra quedan marcadas para revisar; agrégalas aquí con su capacidad.</p>
  </div></details>
  <details class="sec"><summary><h2>Rubros del contrato</h2><span class="sum">SC-${String(s.numero).padStart(2, "0")}</span></summary><div class="body">
    ${items().map((i) => `<div class="mini"><div><span>${esc(i.descripcion)}</span><b>${esc(i.unidad || "")} · ${money(num(i.precio))}</b></div></div>`).join("") || `<div class="muted">Sin rubros.</div>`}
    <p class="muted sm">Los rubros y precios se editan en <a href="/subcontratos">Subcontratos</a>.</p>
  </div></details>`;
}

/* ---------- acciones ---------- */
async function tomarFoto(tipo) {
  if (!navigator.onLine) return toast("Sin señal: usa los botones +1 viaje u horas; la foto necesita internet para leerse.");
  const inp = $("#cam"); inp.value = "";
  inp.onchange = async () => {
    const file = inp.files && inp.files[0]; if (!file) return;
    flujo = { tipo, estado: "leyendo" }; render();
    try {
      const key = await subirFoto(file, tipo === "placa" ? 2400 : 1600); flujo.key = key; render();
      const pos = tipo === "placa" ? ubicacion() : null;
      if (tipo === "placa") {
        const r = await leer("placa", { key, placas: volquetes.filter((v) => v.activo).map((v) => v.placa) }).catch(() => ({}));
        const leida = r.placa ? normPlaca(r.placa) : "", reg = (r.registrada && volquetes.find((v) => sinGuion(v.placa) === sinGuion(r.registrada))) || parecida(leida);
        flujo = { tipo, key, leida, placa: reg ? reg.placa : leida, sugerida: !!reg && sinGuion(reg.placa) !== sinGuion(leida), nota: r.nota || "", pos: await pos, estado: "ok" };
      } else if (tipo === "hoja") {
        const r = await leer("hoja", { key, equipos: equipos.map((e) => e.nombre + (e.alias ? " (" + e.alias + ")" : "")) });
        const eq = buscarEquipo(r.equipo);
        flujo = { tipo, key, leido: r.equipo || "", total: num(r.total_hoja), equipo_id: (eq || equipos[0] || {}).id, estado: "ok",
          filas: (r.filas || []).filter((x) => x && x.fecha && num(x.horas) > 0).map((x) => ({ fecha: String(x.fecha).slice(0, 10), horas: num(x.horas), firmada: x.firmada })) };
      } else {
        const r = await leer("ruta", { key });
        const vq = volquetes.find((v) => sinGuion(v.placa) === sinGuion(r.placa));
        flujo = { tipo, key, fecha: r.fecha ? String(r.fecha).slice(0, 10) : dia, placa: normPlaca(r.placa || ""), capacidad: vq ? num(vq.capacidad) : num(r.capacidad) || 14, n: (r.viajes || []).length || 1, estado: "ok" };
      }
    } catch (e) { toast("No se pudo leer la foto: " + e.message); flujo = flujo && flujo.key ? { ...flujo, estado: "ok", filas: flujo.filas || [], placa: flujo.placa || "" } : null; }
    render();
  };
  inp.click();
}
// Placa registrada más parecida a lo leído (tolera 1-2 caracteres y las confusiones típicas 0/O, 1/I, 8/B…)
function parecida(leida) {
  const eq = { O: "0", D: "0", Q: "0", I: "1", L: "1", B: "8", S: "5", Z: "2", G: "6" };
  const canon = (p) => sinGuion(p).split("").map((c) => eq[c] || c).join("");
  const dist = (a, b) => { const m = a.length, n = b.length, d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]); for (let j = 1; j <= n; j++) d[0][j] = j;
    for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[m][n]; };
  if (!leida) return null;
  let mejor = null, md = 9;
  for (const v of volquetes.filter((x) => x.activo)) { const dd = Math.min(dist(canon(v.placa), canon(leida)), dist(sinGuion(v.placa), sinGuion(leida))); if (dd < md) { md = dd; mejor = v; } }
  return md <= 2 ? mejor : null;
}
function buscarEquipo(texto) {
  const t = String(texto || "").toLowerCase(); if (!t) return null;
  const toks = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[^\w\s]/g, " ").split(/\s+/).filter((w) => w.length > 1);
  const tt = toks(t); let mejor = null, pts = 0;
  for (const e of equipos) { const ws = new Set([...toks(e.nombre), ...toks(e.alias)]); const p = tt.filter((w) => ws.has(w)).length; if (p > pts) { pts = p; mejor = e; } }
  return mejor;
}
async function guardarViaje({ placa, m3, item_id, fecha, foto_key, pos, n = 1 }) {
  const vq = volquetes.find((v) => sinGuion(v.placa) === sinGuion(placa)), s = sub();
  const base = { subcontrato_id: s.id, obra_id: obraId, volquete_id: vq ? vq.id : null, placa: normPlaca(placa), item_id, fecha, m3: num(m3), foto_key: foto_key || null, lat: pos ? pos.lat : null, lng: pos ? pos.lng : null, leido_ia: !!foto_key, creado_por: user.id };
  for (let i = 0; i < n; i++) {
    const hora = fecha === hoy() ? new Date().toISOString() : new Date(fecha + "T12:00:00").toISOString();
    const r = await insertar("maq_viajes", { ...base, hora });
    viajes.unshift({ ...r, creado: r.creado || new Date().toISOString() });
  }
}
async function guardarHoras(equipo_id, fecha, h, foto_key, nota) {
  const s = sub(), ya = horas.filter((x) => x.equipo_id === equipo_id && x.fecha === fecha);
  if (foto_key && ya.length) { for (const x of ya) await sb.from("maq_horas").delete().eq("id", x.id); horas = horas.filter((x) => !ya.includes(x)); }
  const r = await insertar("maq_horas", { subcontrato_id: s.id, obra_id: obraId, equipo_id, fecha, horas: num(h), foto_key: foto_key || null, leido_ia: !!foto_key, nota: nota || null, confirmado: !!foto_key || esAdmin(), creado_por: user.id });
  horas.unshift({ ...r, creado: r.creado || new Date().toISOString() });
}

document.addEventListener("click", async (ev) => {
  const b = ev.target.closest("button, a[data-tab]"); if (!b) return;
  if (b.dataset.tab) { ev.preventDefault(); tab = b.dataset.tab; flujo = null; return render(); }
  if (b.dataset.foto) return tomarFoto(b.dataset.foto);
  try {
    if (b.dataset.mas) {
      const vq = volquetes.find((v) => v.id === b.dataset.mas); b.disabled = true;
      await guardarViaje({ placa: vq.placa, m3: vq.capacidad, item_id: rubroViaje, fecha: dia, pos: dia === hoy() ? await ubicacion() : null });
      toast(`Viaje registrado: ${vq.placa} · ${nh(vq.capacidad)} m³`); return render();
    }
    if (b.dataset.hr) {
      const e = equipos.find((x) => x.id === b.dataset.hr), n = num(b.dataset.n), mas = b.dataset.n === "0.5";
      const ya = horas.filter((x) => x.equipo_id === e.id && x.fecha === dia);
      if (ya.length && ya[0].foto_key) return toast("Ese día ya tiene la hoja firmada; corrige desde Registros.");
      pend = { eq: e.id, n, mas }; return render();
    }
    if (b.dataset.enl) {
      const e = enlaces.find((x) => x.id === b.dataset.id), k = b.dataset.enl;
      if (k === "copiar") { try { await navigator.clipboard.writeText(enlaceUrl(e.token)); toast("Enlace copiado"); } catch (_) { prompt("Copia el enlace:", enlaceUrl(e.token)); } return; }
      if (k === "borrar") { if (!confirm(`¿Quitar el enlace de ${e.nombre}? Lo que registró se conserva.`)) return; const { error } = await sb.from("maq_enlaces").delete().eq("id", e.id); if (error) throw error; enlaces = enlaces.filter((x) => x !== e); return render(); }
      if (k === "renovar" && !confirm(`¿Renovar el enlace de ${e.nombre}? El anterior deja de servir y hay que mandarle el nuevo.`)) return;
      const cambio = k === "renovar" ? { token: nuevoToken() } : { activo: k === "prender" };
      const { data, error } = await sb.from("maq_enlaces").update(cambio).eq("id", e.id).select().single(); if (error) throw error;
      Object.assign(e, data); toast(k === "renovar" ? "Enlace renovado: mándale el nuevo." : k === "prender" ? "Enlace activado." : "Enlace desactivado."); return render();
    }
    if (b.dataset.confirmar) {
      const { data, error } = await sb.from("maq_horas").update({ confirmado: true }).eq("id", b.dataset.confirmar).select().single(); if (error) throw error;
      const i = horas.findIndex((x) => x.id === b.dataset.confirmar); if (i >= 0) horas[i] = { ...horas[i], ...data };
      toast("Horas confirmadas: entran a la planilla."); return render();
    }
    if (b.dataset.borrar) {
      if (!confirm("¿Quitar este registro?")) return;
      const { error } = await sb.from(b.dataset.borrar).delete().eq("id", b.dataset.id); if (error) throw error;
      if (b.dataset.borrar === "maq_viajes") viajes = viajes.filter((x) => x.id !== b.dataset.id); else horas = horas.filter((x) => x.id !== b.dataset.id);
      return render();
    }
    if (b.dataset.del) {
      if (!confirm("¿Quitar? Los registros ya hechos se conservan.")) return;
      const t = b.dataset.del;
      if (t === "maq_equipos" && horas.some((h) => h.equipo_id === b.dataset.id)) { const { error } = await sb.from(t).update({ activo: false }).eq("id", b.dataset.id); if (error) throw error; equipos.find((e) => e.id === b.dataset.id).activo = false; }
      else { const { error } = await sb.from(t).delete().eq("id", b.dataset.id); if (error) throw error; if (t === "maq_equipos") equipos = equipos.filter((x) => x.id !== b.dataset.id); else volquetes = volquetes.filter((x) => x.id !== b.dataset.id); }
      return render();
    }
    if (b.dataset.elige) { flujo.placa = b.dataset.elige; flujo.sugerida = false; return render(); }
    if (b.dataset.fq) { const r = flujo.filas[+b.dataset.fq]; r.quitar = !r.quitar; return render(); }
    const a = b.dataset.act; if (!a) return;
    if (a === "cancelar") { flujo = null; pend = null; return render(); }
    if (a === "okHoras") {
      const e = equipos.find((x) => x.id === pend.eq), ya = horas.filter((x) => x.equipo_id === e.id && x.fecha === dia), nota = ($("#hNota").value || "").trim();
      const total = pend.mas ? ya.reduce((t, x) => t + num(x.horas), 0) + 0.5 : pend.n;
      if (!esAdmin() && !nota) return toast("Escribe quién confirma las horas (operador o residente).");
      b.disabled = true;
      if (ya.length) {
        const cambio = { horas: total }; if (nota) cambio.nota = nota; cambio.confirmado = esAdmin();
        const { data, error } = await sb.from("maq_horas").update(cambio).eq("id", ya[0].id).select().single(); if (error) throw error;
        Object.assign(ya[0], data);
        for (const x of ya.slice(1)) { await sb.from("maq_horas").delete().eq("id", x.id); horas = horas.filter((h) => h !== x); }
      } else await guardarHoras(e.id, dia, total, null, nota);
      pend = null;
      toast(`${e.nombre}: ${nh(total)} h el ${fmtF(dia)}${esAdmin() ? " · confirmadas" : " · quedan por confirmar"}`); return render();
    }
    if (a === "enCrear") {
      const nombre = $("#enNombre").value.trim(); if (!nombre) return toast("Escribe el nombre de la persona.");
      const s = sub(); b.disabled = true;
      const { data, error } = await sb.from("maq_enlaces").insert({ subcontrato_id: s.id, obra_id: obraId, nombre, rol: $("#enRol").value, token: nuevoToken(), activo: true }).select().single(); if (error) throw error;
      enlaces.push(data); toast("Enlace creado: mándalo por WhatsApp."); return render();
    }
    if (a === "confTodas") {
      const ids = porConf().map((h) => h.id);
      if (!confirm(`¿Confirmar ${ids.length} registro(s) de horas? Entrarán a la planilla.`)) return;
      b.disabled = true;
      const { data, error } = await sb.from("maq_horas").update({ confirmado: true }).in("id", ids).select(); if (error) throw error;
      for (const d of data || []) { const i = horas.findIndex((x) => x.id === d.id); if (i >= 0) horas[i] = { ...horas[i], ...d }; }
      toast(`${(data || []).length} registro(s) confirmados.`); return render();
    }
    if (a === "okPlaca") {
      const placa = $("#fPlaca").value.trim(), m3 = num($("#fM3").value);
      if (!placa) return toast("Escribe la placa."); if (!m3) return toast("Indica los m³ del viaje."); if (!rubroViaje) return toast("Elige de qué rubro es el viaje.");
      await guardarViaje({ placa, m3, item_id: rubroViaje, fecha: dia, foto_key: flujo.key, pos: flujo.pos });
      toast(`Viaje registrado: ${normPlaca(placa)} · ${nh(m3)} m³`); flujo = null; return render();
    }
    if (a === "filaMas") { flujo.filas.push({ fecha: dia, horas: 0 }); return render(); }
    if (a === "okHoja") {
      const eq = $("#fEq").value, filas = flujo.filas.filter((r) => !r.quitar && r.fecha && num(r.horas) > 0);
      if (!eq) return toast("Elige la máquina."); if (!filas.length) return toast("No hay filas con horas.");
      b.disabled = true;
      for (const r of filas) await guardarHoras(eq, r.fecha, r.horas, flujo.key);
      toast(`${filas.length} día(s) guardados · ${nh(filas.reduce((t, r) => t + num(r.horas), 0))} h de ${eqNombre(eq)}`); flujo = null; return render();
    }
    if (a === "okRuta") {
      const fecha = $("#rFecha").value, placa = $("#rPlaca").value.trim(), n = Math.max(1, Math.round(num($("#rN").value))), m3 = num($("#rM3").value);
      if (!fecha || !placa || !m3) return toast("Completa fecha, placa y m³."); if (!rubroViaje) return toast("Elige de qué rubro son los viajes.");
      const ya = viajes.filter((v) => v.fecha === fecha && sinGuion(v.placa) === sinGuion(placa)).length, faltan = Math.max(0, n - ya);
      if (!faltan) { toast(`Ya estaban registrados los ${n} viaje(s) de ese día.`); flujo = null; return render(); }
      b.disabled = true; await guardarViaje({ placa, m3, item_id: rubroViaje, fecha, foto_key: flujo.key, n: faltan });
      toast(`${faltan} viaje(s) registrados · ${nh(faltan * m3)} m³`); flujo = null; return render();
    }
    if (a === "eqNuevo" || a === "eqDesdeRubros") {
      const nuevos = a === "eqNuevo" ? [{ nombre: "Máquina nueva", item_id: (itemsHora()[0] || {}).id || null }]
        : itemsHora().filter((i) => !equipos.some((e) => e.item_id === i.id)).map((i) => ({ nombre: i.descripcion.replace(/^servicio( de)?\s+/i, "").replace(/^\w/, (c) => c.toUpperCase()), item_id: i.id }));
      if (!nuevos.length) return toast("Todos los rubros por hora ya tienen máquina.");
      const { data, error } = await sb.from("maq_equipos").insert(nuevos.map((x, i) => ({ ...x, subcontrato_id: subId, obra_id: obraId, orden: equipos.length + i }))).select(); if (error) throw error;
      equipos.push(...data); return render();
    }
    if (a === "vqNuevo") {
      const placa = normPlaca($("#nvPlaca").value), cap = num($("#nvCap").value);
      if (!placa || !cap) return toast("Escribe la placa y la capacidad.");
      const { data, error } = await sb.from("maq_volquetes").insert({ subcontrato_id: subId, obra_id: obraId, placa, capacidad: cap }).select().single(); if (error) throw error;
      volquetes.push(data); volquetes.sort((x, y) => x.placa.localeCompare(y.placa));
      // los viajes ya registrados con esa placa quedan ligados al volquete
      const sueltos = viajes.filter((v) => !v.volquete_id && sinGuion(v.placa) === sinGuion(placa));
      if (sueltos.length) { await sb.from("maq_viajes").update({ volquete_id: data.id }).in("id", sueltos.map((v) => v.id)); sueltos.forEach((v) => (v.volquete_id = data.id)); }
      return render();
    }
    if (a === "subirPl") { const inp = $("#archivoPl"); inp.value = ""; inp.onchange = () => leerPlanilla(inp.files && inp.files[0]); inp.click(); return; }
    if (a === "pdf") { b.disabled = true; try { await pdf(); } finally { b.disabled = false; } return; }
    if (a === "crearPl") return crearPlanilla(b);
  } catch (e) { toast("No se pudo guardar: " + (e.message || e)); render(); }
});
document.addEventListener("change", async (ev) => {
  const t = ev.target;
  if (t.id === "obraSel") { obraId = t.value; try { localStorage.setItem("dlv-obra", obraId); } catch (_) {} return cargarObra(); }
  if (t.id === "subSel") { subId = t.value; try { localStorage.setItem("dlv-maq-sub-" + obraId, subId); } catch (_) {} return cargarSub(); }
  if (t.id === "dia") { dia = t.value || hoy(); flujo = null; return render(); }
  if (t.id === "rubroViaje") { rubroViaje = t.value; return; }
  if (t.id === "pDesde" || t.id === "pHasta") { per[t.id === "pDesde" ? "desde" : "hasta"] = t.value; return render(); }
  if (t.id === "fEq") { flujo.equipo_id = t.value; return render(); }
  if (t.id === "fPlaca" && flujo) { flujo.placa = normPlaca(t.value); flujo.sugerida = false; return render(); }
  if (t.dataset.ff != null) { flujo.filas[+t.dataset.ff].fecha = t.value; return render(); }
  if (t.dataset.fh != null) { flujo.filas[+t.dataset.fh].horas = num(t.value); return; }
  try {
    if (t.dataset.e) { const v = t.dataset.k === "item_id" ? t.value || null : t.value.trim(); const { error } = await sb.from("maq_equipos").update({ [t.dataset.k]: v }).eq("id", t.dataset.e); if (error) throw error; equipos.find((e) => e.id === t.dataset.e)[t.dataset.k] = v; toast("Guardado"); }
    if (t.dataset.v) { const v = t.dataset.k === "capacidad" ? num(t.value) : normPlaca(t.value); const { error } = await sb.from("maq_volquetes").update({ [t.dataset.k]: v }).eq("id", t.dataset.v); if (error) throw error; volquetes.find((x) => x.id === t.dataset.v)[t.dataset.k] = v; toast("Guardado"); }
  } catch (e) { toast("No se pudo guardar: " + e.message); }
});

/* ---------- comparación con la planilla del contratista ---------- */
async function leerPlanilla(file) {
  if (!file) return;
  ocupado = true; render();
  try {
    const r = await leer("planilla", file, file.type === "application/pdf" ? "application/pdf" : "image/jpeg");
    const toks = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w\s]/g, " ").split(/\s+/).filter((w) => w.length > 2 && !["servicio", "material", "medido", "volquete", "del", "con", "los", "las"].includes(w));
    const match = {}, usadas = new Set();
    for (const it of items()) {
      const ti = new Set(toks(it.descripcion)); let mejor = -1, pts = 0;
      (r.lineas || []).forEach((l, i) => { if (usadas.has(i)) return; const p = toks(l.descripcion).filter((w) => ti.has(w)).length; if (p > pts) { pts = p; mejor = i; } });
      if (mejor >= 0 && pts >= 2) { match[it.id] = r.lineas[mejor]; usadas.add(mejor); }
    }
    const sobrantes = (r.lineas || []).filter((l, i) => !usadas.has(i) && num(l.total) > 0);
    comp = { ...r, match, sobrantes, subtotal: num(r.subtotal), iva: num(r.iva), total: num(r.total) };
    toast("Planilla del contratista leída: revisa las diferencias.");
  } catch (e) { toast("No se pudo leer la planilla: " + e.message); }
  ocupado = false; render();
}

/* ---------- planilla del subcontrato ---------- */
async function crearPlanilla(b) {
  const c = cuadro(), s = sub();
  if (!confirm(`Crear la planilla del ${fmtF(per.desde)} al ${fmtF(per.hasta)} por ${money(c.subtotal)} + IVA en Subcontratos (borrador)?`)) return;
  b.disabled = true;
  try {
    const { data: pls } = await sb.from("subcontrato_planillas").select("numero").eq("subcontrato_id", s.id);
    const numero = (pls || []).reduce((m, p) => Math.max(m, p.numero), 0) + 1, cantidades = {};
    for (const l of c.lineas) if (l.cant) cantidades[l.it.id] = String(l.cant);
    const { error } = await sb.from("subcontrato_planillas").insert({ subcontrato_id: s.id, obra_id: obraId, numero, fecha: hoy(), desde: per.desde, hasta: per.hasta, estado: "borrador", cantidades, config: { nota: "Armada desde Maquinaria y volquetes con los registros de obra." }, origen: "maquinaria", comparacion: comp ? { contratista: comp.contratista, subtotal: comp.subtotal, iva: comp.iva, total: comp.total, lineas: comp.lineas } : null });
    if (error) throw error;
    toast(`Planilla N.° ${numero} creada en Subcontratos.`, 5000);
    setTimeout(() => { location.href = "/subcontratos"; }, 1200);
  } catch (e) { toast("No se pudo crear: " + e.message); b.disabled = false; }
}

/* ---------- PDF de respaldo (membrete corporativo) ---------- */
async function pdf() {
  if (!window.jspdf) return toast("No se pudo cargar el generador de PDF.");
  if (window.Membrete) await window.Membrete.cargando;
  const doc = new window.jspdf.jsPDF({ unit: "mm", format: "a4" }), s = sub(), o = obra(), c = cuadro(), M = 12, W = 186;
  let pagina = 1, y = 0;
  const fit = (x, w) => { x = String(x ?? ""); while (x && doc.getTextWidth(x) > w) x = x.slice(0, -2) + "…"; return x; };
  const header = () => { y = Membrete.encabezado(doc, { titulo: "RESPALDO DE MAQUINARIA Y VOLQUETES", sub: (o.nombre || "") + " · " + s.contratista, meta: [["PERÍODO", fmtF(per.desde) + " – " + fmtF(per.hasta)], ["SUBCONTRATO", "SC-" + String(s.numero).padStart(2, "0")]], pagina, izq: M, der: M + W }); };
  const nueva = () => { doc.addPage(); pagina++; header(); };
  const need = (h) => { if (y + h > Membrete.fin(doc)) nueva(); };
  const bar = (t) => { need(12); doc.setFillColor(77, 77, 77); doc.rect(M, y, W, 5.5, "F"); doc.setFont("helvetica", "bold"); doc.setFontSize(7.4); doc.setTextColor(255, 255, 255); doc.text(t, M + 2, y + 3.8); y += 7; };
  const tabla = (cols, filas, opt = {}) => {
    const head = () => { let x = M; doc.setFillColor(236, 235, 231); doc.rect(M, y, W, 5.5, "F"); doc.setFont("helvetica", "bold"); doc.setFontSize(6.4); doc.setTextColor(77, 77, 77);
      for (const [h, w, al] of cols) { doc.text(h, al === "r" ? x + w - 1.2 : x + 1.2, y + 3.8, { align: al === "r" ? "right" : "left" }); x += w; } y += 5.5; };
    head();
    for (const f of filas) {
      if (y + 5 > Membrete.fin(doc)) { nueva(); head(); }
      let x = M; doc.setFont("helvetica", f.b ? "bold" : "normal"); doc.setFontSize(7); doc.setTextColor(60, 60, 60);
      cols.forEach(([, w, al], i) => { const v = f.v[i]; if (v != null && v !== "") doc.text(fit(v, w - 2.4), al === "r" ? x + w - 1.2 : x + 1.2, y + 3.6, { align: al === "r" ? "right" : "left" }); x += w; });
      doc.setDrawColor(201, 199, 191); doc.setLineWidth(0.15); doc.line(M, y + 5, M + W, y + 5); y += 5;
    }
    y += 3;
  };
  header();
  bar("1. CUADRO DEL PERÍODO");
  tabla([["RUBRO", 92, "l"], ["UND", 14, "l"], ["CANTIDAD", 24, "r"], ["P. UNIT.", 26, "r"], ["TOTAL", 30, "r"]],
    c.lineas.filter((l) => l.cant).map((l) => ({ v: [l.it.descripcion, l.it.unidad, nh(l.cant), money(num(l.it.precio)), money(l.total)] }))
      .concat([{ v: ["Subtotal", "", "", "", money(c.subtotal)], b: true }, { v: ["IVA " + nh(c.ivaP) + " %", "", "", "", money(c.iva)] }, { v: ["TOTAL", "", "", "", money(c.total)], b: true }]));
  if (comp) {
    bar("2. COMPARACIÓN CON LA PLANILLA DEL CONTRATISTA");
    tabla([["RUBRO", 78, "l"], ["REGISTRADO DLV", 34, "r"], ["CONTRATISTA", 34, "r"], ["DIFERENCIA", 40, "r"]],
      c.lineas.filter((l) => l.cant || comp.match[l.it.id]).map((l) => { const k = comp.match[l.it.id], d = k ? r2(num(k.cantidad) - l.cant) : null; return { v: [l.it.descripcion, nh(l.cant) + " " + l.it.unidad, k ? nh(k.cantidad) : "—", k ? (d ? (d > 0 ? "+" : "") + nh(d) : "Cuadra") : "No cobra"] }; })
        .concat(comp.sobrantes.map((x) => ({ v: [x.descripcion, "—", nh(x.cantidad), "No está en el contrato"] })))
        .concat([{ v: ["Total con IVA", money(c.total), money(comp.total), money(r2(comp.total - c.total))], b: true }]));
  }
  bar((comp ? "3" : "2") + ". HORAS DE MÁQUINA POR DÍA");
  const hs = horas.filter((h) => enPer(h.fecha) && conf(h)).slice().sort((a, b) => (a.fecha < b.fecha ? -1 : 1));
  tabla([["FECHA", 26, "l"], ["MÁQUINA", 96, "l"], ["HORAS", 24, "r"], ["RESPALDO", 40, "l"]], hs.map((h) => ({ v: [diaS(h.fecha) + " " + fmtF(h.fecha), eqNombre(h.equipo_id), nh(h.horas), h.foto_key ? "Hoja firmada (foto)" : "Sin foto"] })));
  bar((comp ? "4" : "3") + ". VIAJES DE VOLQUETE POR DÍA");
  const vs = viajes.filter((v) => enPer(v.fecha)), g = {};
  for (const v of vs) { const k = v.fecha + "|" + v.placa + "|" + v.item_id; g[k] = g[k] || { f: v.fecha, p: v.placa, it: v.item_id, n: 0, m3: 0, fotos: 0 }; g[k].n++; g[k].m3 += num(v.m3); if (v.foto_key) g[k].fotos++; }
  tabla([["FECHA", 26, "l"], ["PLACA", 22, "l"], ["RUBRO", 80, "l"], ["VIAJES", 16, "r"], ["M³", 18, "r"], ["FOTOS", 24, "r"]],
    Object.values(g).sort((a, b) => (a.f < b.f ? -1 : 1)).map((x) => ({ v: [diaS(x.f) + " " + fmtF(x.f), x.p, (item(x.it) || {}).descripcion || "", String(x.n), nh(x.m3), x.fotos + " de " + x.n] })));
  const al = alertas();
  if (al.length) { bar("OBSERVACIONES"); doc.setFont("helvetica", "normal"); doc.setFontSize(7); doc.setTextColor(60, 60, 60); for (const a of al) { const ls = doc.splitTextToSize("• " + a.t, W); need(ls.length * 3.4 + 1); doc.text(ls, M, y + 2.5); y += ls.length * 3.4 + 0.6; } y += 3; }
  // firmas
  need(30); const fy = Math.max(y + 4, Membrete.fin(doc) - 26), fw = (W - 16) / 3;
  [["RESIDENTE DE OBRA - DLV", o.residente], ["SUBCONTRATISTA", s.contratista], ["GERENTE DE PROYECTO - DLV", "Ing. Andrés León V."]].forEach(([t, n], i) => {
    const x = M + i * (fw + 8); doc.setFillColor(77, 77, 77); doc.rect(x, fy, fw, 4, "F"); doc.setFont("helvetica", "bold"); doc.setFontSize(6.2); doc.setTextColor(255, 255, 255); doc.text(t, x + fw / 2, fy + 2.8, { align: "center" });
    doc.setDrawColor(150, 150, 150); doc.rect(x, fy + 4, fw, 20); doc.setFont("helvetica", "normal"); doc.setFontSize(6.6); doc.setTextColor(60, 60, 60); doc.text(fit(n || "Nombre / firma", fw - 4), x + 2, fy + 22);
  });
  // anexo de fotos (hojas firmadas y placas)
  const fotos = [...hs.filter((h) => h.foto_key).map((h) => ({ k: h.foto_key, t: fmtF(h.fecha) + " · " + eqNombre(h.equipo_id) + " · hoja de trabajo" })),
    ...vs.filter((v) => v.foto_key).map((v) => ({ k: v.foto_key, t: fmtF(v.fecha) + " · " + v.placa + " · " + hhmm(v.hora) }))];
  const vistos = new Set(), unicas = fotos.filter((f) => !vistos.has(f.k) && vistos.add(f.k));
  if (unicas.length) {
    toast("Agregando " + unicas.length + " fotos al respaldo…", 6000);
    nueva(); bar("ANEXO · FOTOS DE RESPALDO");
    const gap = 4, fw2 = (W - gap * 2) / 3, fh = 46;
    let col = 0;
    for (const f of unicas) {
      if (col === 0) need(fh + 8);
      const x = M + col * (fw2 + gap);
      try {
        const u = await fotoURL(f.k), img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = u; });
        const k = Math.min(fw2 / img.width, fh / img.height), w = img.width * k, h = img.height * k;
        const cv = document.createElement("canvas"), sc = Math.min(1, 700 / Math.max(img.width, img.height)); cv.width = img.width * sc; cv.height = img.height * sc; cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
        doc.addImage(cv.toDataURL("image/jpeg", 0.7), "JPEG", x + (fw2 - w) / 2, y + (fh - h) / 2, w, h);
      } catch (_) { doc.setDrawColor(201, 199, 191); doc.rect(x, y, fw2, fh); }
      doc.setFont("helvetica", "normal"); doc.setFontSize(6); doc.setTextColor(90, 90, 90); doc.text(fit(f.t, fw2), x, y + fh + 3);
      col = (col + 1) % 3; if (col === 0) y += fh + 8;
    }
  }
  const nombre = `Respaldo maquinaria ${s.contratista} ${per.desde} a ${per.hasta}.pdf`.replace(/[\\/:*?"<>|]/g, "");
  const blob = doc.output("blob"), file = new File([blob], nombre, { type: "application/pdf" });
  if (navigator.canShare && navigator.canShare({ files: [file] })) navigator.share({ files: [file], title: nombre }).catch((e) => { if (e.name !== "AbortError") doc.save(nombre); });
  else doc.save(nombre);
}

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
  const qs = new URLSearchParams(location.search), want = qs.get("obra") || saved;
  obraId = (obras.find((o) => o.id === want) || obras[0] || {}).id || "";
  $("#obraSel").innerHTML = obras.length ? obras.map((o) => `<option value="${esc(o.id)}"${o.id === obraId ? " selected" : ""}>${esc(o.nombre)}</option>`).join("") : `<option value="">Sin obras asignadas</option>`;
  await cargarObra();
})();
})();

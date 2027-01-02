// DLV Plataforma — Control de hormigón: metrado teórico por elemento y componente (modelo Tekla), registro de fundidas en obra
// (volumen de guías, planta, asentamiento, probetas, fotos), resultados de ensayos a 7 y 28 días, comparación y informe.
// Datos en Supabase (hormigon_items, hormigon_registros) y fotos en R2 vía /api/fotos.
(function () {
"use strict";
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ymd = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
const hoy = () => ymd(new Date());
const fmtF = (f) => { if (!f) return "—"; const [y, m, d] = String(f).slice(0, 10).split("-"); return d + "/" + m + "/" + y; };
const num = (v) => { if (typeof v === "number") return v; const n = parseFloat(String(v ?? "").replace(",", ".")); return isFinite(n) ? n : 0; };
const m3 = (n, d = 2) => (n || 0).toLocaleString("es-EC", { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (n) => (n || 0).toLocaleString("es-EC", { maximumFractionDigits: 0 }) + " %";
const pctS = (n) => (n > 0 ? "+" : "") + (n || 0).toLocaleString("es-EC", { maximumFractionDigits: 1 }) + " %";
const nf = (n) => (Number.isInteger(+n) ? String(+n) : (+n).toLocaleString("es-EC", { maximumFractionDigits: 2 }));
const dias = (f) => Math.floor((new Date(hoy()) - new Date(String(f).slice(0, 10))) / 864e5);
let toastT;
function toast(m) { const t = $("#toast"); t.textContent = m; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 3600); }

const NIVELES = ["CIM", "VSM", "S3", "S2", "MURO", "N-6.48", "N-3.24", "RAMPA", "S1", "N+0.00", "PB", "N+4.50", "P1", "N+7.74", "P2", "N+10.98", "P3", "N+14.22",
  "P4", "N+17.46", "P5", "N+20.70", "P6", "N+23.94", "P7", "N+27.09", "P8", "CUB"];
const NOM_NIVEL = { CIM: "Cimentación", VSM: "Viga soporte de muro", MURO: "Muro", S3: "Sótano 3", S2: "Sótano 2", S1: "Sótano 1", PB: "Planta baja", RAMPA: "Rampa", CUB: "Cubierta" };
const nomNivel = (n) => NOM_NIVEL[n] || (/^P\d+$/.test(n) ? "Piso " + n.slice(1) : /^N[+-]/.test(n) ? "Losa " + n : n);
const ordNivel = (n) => { const i = NIVELES.indexOf(n); return i >= 0 ? i : 99; };
const TOL = 0.05, MIN7 = 0.65, CASI = 0.97, MAX_FOTOS = 4;

let sb = null, user = null, perfil = null, obras = [], obraId = "";
let items = [], regs = {}, cargado = false, sinTabla = false;
let vista = "lista", elSel = "", filtro = { grupo: "", tipo: "", q: "" };
let form = null, ens = null, abiertos = {}, histAb = {}, imp = null, ocupado = false;
let borr = null, borrados = null;   // borrado en curso { id, motivo } y bitácora (solo administrador)
let conj = null;   // fundida conjunta: { sel: Set(item_id), fund: "", q: "" }
const esAdmin = () => perfil && perfil.rol === "admin";
const obra = () => obras.find((o) => o.id === obraId) || {};

/* ---------- datos ---------- */
async function token() { const { data: { session } } = await sb.auth.getSession(); return session?.access_token || ""; }
async function fetchAll(build) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().range(from, from + 999);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return out;
}
const nat = (a, b) => String(a).localeCompare(String(b), "es", { numeric: true });
async function cargarObra() {
  items = []; regs = {}; cargado = false; sinTabla = false; form = null; ens = null; borr = null; borrados = null; elSel = vista === "ficha" ? elSel : "";
  render();
  if (!obraId) { cargado = true; return render(); }
  try {
    items = await fetchAll(() => sb.from("hormigon_items").select("*").eq("obra_id", obraId).order("elemento").order("orden").order("id"));
    const rs = await fetchAll(() => sb.from("hormigon_registros").select("*").eq("obra_id", obraId).order("creado", { ascending: false }).order("id"));
    for (const r of rs) (regs[r.item_id] = regs[r.item_id] || []).push(r);
    items.sort((a, b) => nat(a.elemento, b.elemento) || a.orden - b.orden || nat(a.componente, b.componente));
  } catch (e) { sinTabla = true; }
  if (elSel && !items.some((i) => i.elemento === elSel)) { elSel = ""; vista = "lista"; }
  cargado = true; render();
}

/* ---------- cálculos ---------- */
function estado(it) {
  const rs = regs[it.id] || [], t = num(it.volumen);
  const vc = rs.reduce((s, r) => s + num(r.volumen), 0);
  if (!rs.length) return { est: "PENDIENTE", vc: 0, alertas: [], rs, r: null };
  const est = vc >= CASI * t ? "FUNDIDO" : "PARCIAL", alertas = [], fc = num(it.fc);
  if (t > 0 && vc > t * (1 + TOL)) alertas.push("Sobreconsumo " + pctS((vc / t - 1) * 100));
  for (const r of rs) {
    if (r.fc7 != null && num(r.fc7) < MIN7 * fc) alertas.push("f'c 7 d bajo (" + nf(r.fc7) + " < " + nf(Math.round(MIN7 * fc)) + ")");
    if (r.fc28 != null && num(r.fc28) < fc) alertas.push("f'c 28 d bajo (" + nf(r.fc28) + " < " + fc + ")");
  }
  if (fc >= 210 && vc > 0 && !rs.some((r) => r.probetas)) alertas.push("Sin probetas");
  return { est, vc, alertas, rs, r: rs[0] };
}
function resumen(lista) {
  let vt = 0, vc = 0, vf = 0, vtReg = 0, pend = 0, par = 0, fun = 0, al = 0;
  for (const it of lista) { const e = estado(it), t = num(it.volumen); vt += t; vc += e.vc; al += e.alertas.length ? 1 : 0;
    if (e.est === "PENDIENTE") pend++; else { vtReg += t; if (e.est === "PARCIAL") par++; else { fun++; vf += t; } } }
  return { vt, vc, p: vt ? vf / vt * 100 : 0, desp: vtReg ? (vc / vtReg - 1) * 100 : null, pend, par, fun, al, n: lista.length };
}
const filtrados = () => items.filter((it) => (!filtro.grupo || it.grupo === filtro.grupo) && (!filtro.tipo || it.tipo === filtro.tipo) &&
  (!filtro.q || (it.elemento + " " + (it.eje || "") + " " + it.componente + " " + (it.fundida || "")).toLowerCase().includes(filtro.q.toLowerCase())));
const uniq = (a) => [...new Set(a.filter(Boolean))].sort(nat);
const pillEst = (e) => `<span class="ar-est ${e === "FUNDIDO" ? "completo" : e === "PARCIAL" ? "incompleto" : "pendiente"}">${e === "PENDIENTE" ? "Pendiente" : e === "FUNDIDO" ? "Fundido" : "Parcial"}</span>`;
// Una fundida conjunta (o del elemento completo) se guarda como un registro por componente, insertados juntos:
// comparten la marca en la observación y la hora de creación. Eso los agrupa en un "lote".
const MARCA = /Fundida (conjunta|del elemento): [^·]*/;
const loteKey = (r) => (MARCA.test(r.observacion || "") ? "L|" + r.creado + "|" + (r.creado_por || "") : r.id);
const todosRegs = () => Object.values(regs).flat();
function lote(r) { const k = loteKey(r); return k === r.id ? [r] : todosRegs().filter((x) => loteKey(x) === k); }
const obsUser = (o) => String(o || "").replace(MARCA, "").replace(/\s*·\s*$/, "").replace(/^\s*·\s*/, "").trim();
const obsMarca = (o) => (String(o || "").match(MARCA) || [""])[0].trim();
const itemDe = (r) => items.find((i) => i.id === r.item_id) || {};
function descLote(rs) {
  if (rs.length === 1) { const it = itemDe(rs[0]); return { el: it.elemento || "", comp: it.componente || "", it }; }
  const els = uniq(rs.map((r) => itemDe(r).elemento));
  return { el: rs.length + " componentes", comp: els.slice(0, 4).join(", ") + (els.length > 4 ? "…" : ""), it: itemDe(rs[0]) };
}
function porEnsayar() {
  const out = [], vistos = new Set();
  for (const r of todosRegs()) {
    const k = loteKey(r); if (vistos.has(k) || !r.probetas) continue; vistos.add(k);
    const rs = lote(r), d = dias(r.fecha);
    if (rs.some((x) => x.fc7 == null) && d >= 7) out.push({ r, rs, edad: 7, d });
    if (rs.some((x) => x.fc28 == null) && d >= 28) out.push({ r, rs, edad: 28, d });
  }
  return out.sort((a, b) => b.d - a.d);
}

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
async function comprimir(file) {
  const img = await decodificar(file);
  const w0 = img.width || img.naturalWidth, h0 = img.height || img.naturalHeight;
  const k = Math.min(1, 1400 / Math.max(w0, h0)), w = Math.round(w0 * k), h = Math.round(h0 * k);
  const c = document.createElement("canvas"); c.width = w; c.height = h; c.getContext("2d").drawImage(img, 0, 0, w, h);
  return { blob: await new Promise((r) => c.toBlob(r, "image/jpeg", 0.78)), w, h };
}
async function subirFotos(files) {
  for (const file of files) {
    if (!form) return;
    if (form.fotos.length >= MAX_FOTOS) { toast("Máximo " + MAX_FOTOS + " fotos por registro."); break; }
    form.subiendo = (form.subiendo || 0) + 1; render();
    try {
      const { blob, w, h } = await comprimir(file);
      const r = await fetch(`/api/fotos?obra=${encodeURIComponent(obraId)}`, { method: "POST", body: blob, headers: { "Content-Type": "image/jpeg", Authorization: "Bearer " + await token() } });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "error del servidor");
      urlCache[j.key] = URL.createObjectURL(blob);
      if (form) form.fotos.push({ key: j.key, w, h });
    } catch (err) { toast("No se pudo subir la foto: " + err.message); }
    finally { if (form) form.subiendo--; render(); }
  }
}

/* ---------- render ---------- */
function render() {
  const m = $("#main");
  $("#top").hidden = !user;
  $("#dock").hidden = !(user && cargado && !sinTabla && items.length);
  $("#btnVolver").hidden = vista !== "ficha" && vista !== "conjunta";
  $("#estado").textContent = ocupado ? "Guardando…" : "";
  if (!user) { m.innerHTML = `<div class="empty"><b>Inicia sesión</b><span>Entra desde el menú de DLV.</span><a class="btn primary" href="/">Ir al menú</a></div>`; return; }
  if (!obraId) { m.innerHTML = `<div class="empty"><b>Sin obras asignadas.</b></div>`; return; }
  if (!cargado) { m.innerHTML = `<div class="empty">Cargando…</div>`; return; }
  if (sinTabla) { m.innerHTML = `<div class="empty"><b>Falta activar el control de hormigón.</b><span>Ejecuta <b>supabase/hormigon.sql</b> en Supabase → SQL Editor y recarga.</span></div>`; return; }
  if (vista === "ficha" && elSel) m.innerHTML = vistaFicha();
  else if (vista === "conjunta" && conj) m.innerHTML = vistaConjunta();
  else {
    const pe = items.length ? porEnsayar().length : 0;
    const tabs = `<div class="segtabs" role="tablist">
      <button type="button" role="tab" data-vista="lista" aria-selected="${vista === "lista"}">Elementos</button>
      <button type="button" role="tab" data-vista="fundidas" aria-selected="${vista === "fundidas"}">Fundidas</button>
      <button type="button" role="tab" data-vista="ensayos" aria-selected="${vista === "ensayos"}">Ensayos${pe ? " (" + pe + ")" : ""}</button>
      ${esAdmin() ? `<button type="button" role="tab" data-vista="importar" aria-selected="${vista === "importar"}">Importar base</button>` : ""}</div>`;
    m.innerHTML = tabs + (vista === "importar" && esAdmin() ? vistaImportar() : !items.length ? vacio() : vista === "fundidas" ? vistaFundidas() + borradosHTML() : vista === "ensayos" ? vistaEnsayos() : vistaLista());
  }
  pintarFotos();
}
function vacio() {
  return `<div class="empty"><b>Esta obra todavía no tiene base de hormigón.</b><span>${esAdmin() ? "Carga el Excel de control (hoja «Control») en la pestaña Importar base." : "Pide al administrador que cargue la base de hormigón de la obra."}</span></div>`;
}
function kpis(s) {
  return `<div class="ar-kpis"><div><small>m³ teórico</small><b>${m3(s.vt, 1)}</b></div><div><small>m³ colocado</small><b>${m3(s.vc, 1)}</b></div>
    <div><small>Avance</small><b>${pct(s.p)}</b></div><div><small>Desperdicio</small><b class="${s.desp != null && s.desp > TOL * 100 ? "rojo" : ""}">${s.desp == null ? "—" : pctS(s.desp)}</b></div><div><small>Alertas</small><b class="${s.al ? "rojo" : ""}">${s.al}</b></div></div>
    <div class="meter big"><i style="width:${Math.min(100, s.p).toFixed(1)}%"></i></div>`;
}
function filtrosHTML() {
  const grupos = uniq(items.map((i) => i.grupo)), tipos = uniq(items.filter((i) => !filtro.grupo || i.grupo === filtro.grupo).map((i) => i.tipo));
  return `<div class="ar-filtros">
    ${grupos.length > 1 ? `<label class="fld"><span>Grupo</span><select data-f="grupo"><option value="">Todos</option>${grupos.map((g) => `<option${g === filtro.grupo ? " selected" : ""}>${esc(g)}</option>`).join("")}</select></label>` : ""}
    <label class="fld"><span>Tipo</span><select data-f="tipo"><option value="">Todos</option>${tipos.map((g) => `<option${g === filtro.tipo ? " selected" : ""}>${esc(g)}</option>`).join("")}</select></label>
    <label class="fld"><span>Buscar</span><input type="search" data-f="q" value="${esc(filtro.q)}" placeholder="Elemento, eje o componente"></label></div>`;
}
function vistaLista() {
  const lista = filtrados(), els = new Map();
  for (const it of lista) { if (!els.has(it.elemento)) els.set(it.elemento, []); els.get(it.elemento).push(it); }
  const GO = { "Cimentación": 0, Muros: 1, Columnas: 2, Losas: 3 };
  const cards = [...els.entries()].sort((a, b) => (GO[a[1][0].grupo] ?? 9) - (GO[b[1][0].grupo] ?? 9) || Math.min(...a[1].map((i) => i.orden)) - Math.min(...b[1].map((i) => i.orden)) || nat(a[0], b[0])).map(([el, its]) => {
    const s = resumen(its), it0 = its[0];
    return `<button type="button" class="ar-card" data-el="${esc(el)}">
      <span class="ar-h"><b>${esc(el)}</b><span class="pill">${esc(it0.tipo || "")}</span></span>
      <span class="ar-sub">${it0.eje && it0.eje !== "—" ? "Eje " + esc(it0.eje) + " · " : ""}${esc(it0.grupo)} · ${m3(s.vt)} m³</span>
      <span class="meter"><i style="width:${Math.min(100, s.p).toFixed(1)}%"></i></span>
      <span class="ar-sub">${pct(s.p)} · ${s.fun} de ${s.n} fundidos${s.desp != null ? " · " + pctS(s.desp) : ""}${s.al ? ` · <b class="rojo">${s.al} alerta${s.al > 1 ? "s" : ""}</b>` : ""}</span></button>`;
  }).join("");
  return kpis(resumen(lista)) + filtrosHTML() + `<button class="btn sm primary ar-conj" type="button" data-conj="1">Fundida de varios elementos</button><div class="ar-grid">${cards || `<div class="empty">Ningún elemento coincide con el filtro.</div>`}</div>`;
}
function vistaFicha() {
  const its = items.filter((i) => i.elemento === elSel), it0 = its[0] || {}, s = resumen(its);
  const niveles = uniq(its.map((i) => i.nivel)).sort((a, b) => ordNivel(a) - ordNivel(b) || (its.find((i) => i.nivel === a).orden - its.find((i) => i.nivel === b).orden));
  const pend = its.filter((i) => estado(i).est === "PENDIENTE");
  const secs = niveles.map((nv) => {
    const ni = its.filter((i) => i.nivel === nv), sn = resumen(ni), key = elSel + "|" + nv;
    const open = key in abiertos ? abiertos[key] : (sn.pend > 0 || sn.al > 0 || sn.par > 0);
    return `<details class="sec" data-niv="${esc(key)}"${open ? " open" : ""}><summary><span class="num">${sn.fun}/${sn.n}</span><h2>${esc(nomNivel(nv))}</h2><span class="sum">${m3(sn.vc)} / ${m3(sn.vt)} m³</span></summary><div class="body">
      <div class="ar-items">${ni.map(filaItem).join("")}</div></div></details>`;
  }).join("");
  const grupoForm = form && form.grupo === elSel ? formHTML(null, pend) : "";
  return `<div class="ar-fh"><div><h1 class="ar-t">${esc(elSel)}</h1><span class="ar-sub">${esc(it0.tipo || "—")}${it0.eje && it0.eje !== "—" ? " · eje " + esc(it0.eje) : ""} · ${esc(it0.grupo || "")}</span></div>
      <a class="btn sm" href="/planos?obra=${encodeURIComponent(obraId)}&elemento=${encodeURIComponent(elSel)}">Plano y armado</a></div>
    ${kpis(s)}
    ${pend.length > 1 ? (grupoForm ? `<div class="ar-it">${grupoForm}</div>` : `<button class="btn sm" type="button" data-grupo="1">Registrar fundida del elemento (${pend.length} componentes pendientes)</button>`) : ""}
    <span class="code">Volumen colocado = suma de las guías de esa fundida. Las probetas se registran con su código; los resultados a 7 y 28 días se agregan después con «Ensayos».</span>${secs}`;
}
function filaItem(it) {
  const e = estado(it), hs = e.rs;
  const f = form && form.item === it.id ? formHTML(it) : "";
  return `<div class="ar-it ${e.est === "FUNDIDO" ? "completo" : e.est === "PARCIAL" ? "incompleto" : ""}${e.alertas.length ? " exceso" : ""}">
    <div class="ar-row"><b class="ar-mk">${esc(it.componente)}</b><span class="ar-d">f'c ${it.fc} · ${esc(it.dimensiones || "")}</span>
      <span class="ar-q">${e.vc ? m3(e.vc) + " / " : ""}${m3(it.volumen)} m³</span>${pillEst(e.est)}</div>
    ${e.r ? `<span class="ar-sub">Último: ${fmtF(e.r.fecha)}${e.r.guias ? " · guías " + esc(e.r.guias) : ""}${e.r.asentamiento != null ? " · asent. " + nf(e.r.asentamiento) + " cm" : ""}${e.r.probetas ? " · probetas " + esc(e.r.probetas) : ""}${e.r.responsable ? " · " + esc(e.r.responsable) : ""}</span>` : ""}
    ${e.alertas.length ? `<span class="ar-al">${e.alertas.map(esc).join(" · ")}</span>` : ""}
    ${e.r && e.r.fotos && e.r.fotos.length ? `<div class="ar-fotos">${e.r.fotos.map((p) => `<img data-key="${esc(p.key)}" alt="Foto ${esc(it.componente)}">`).join("")}</div>` : ""}
    <div class="ar-acc">${f ? "" : `<button class="btn sm primary" type="button" data-reg="${it.id}">${hs.length ? "Agregar fundida" : "Registrar fundida"}</button>`}
      ${hs.length ? `<button class="btn sm ghost" type="button" data-hist="${it.id}">${histAb[it.id] ? "Ocultar" : "Fundidas y ensayos (" + hs.length + ")"}</button>` : ""}</div>
    ${histAb[it.id] ? `<div class="ar-hist">${hs.map((h) => `<div><b>${fmtF(h.fecha)}</b> ${m3(h.volumen)} m³${h.proveedor ? " · " + esc(h.proveedor) : ""}${h.guias ? " · guías " + esc(h.guias) : ""}${h.asentamiento != null ? " · asent. " + nf(h.asentamiento) + " cm" : ""}${h.probetas ? " · probetas " + esc(h.probetas) : ""}
        · 7 d: <b>${h.fc7 != null ? nf(h.fc7) : "—"}</b> · 28 d: <b>${h.fc28 != null ? nf(h.fc28) : "—"}</b>${h.observacion ? " · " + esc(h.observacion) : ""}
        ${lote(h).length > 1 ? ` · <i>fundida conjunta de ${lote(h).length} componentes (${m3(lote(h).reduce((a, x) => a + num(x.volumen), 0))} m³)</i>` : ""}
        ${puedeEnsayar(h) ? `<div class="ar-acc"><button class="btn sm ghost" type="button" data-ens="${h.id}">Resultados de probetas</button>${esAdmin() ? `<button class="btn sm ghost" type="button" data-edit="${h.id}">Editar</button>
          ${borr && borr.id === h.id ? "" : `<button class="btn sm ghost rojo" type="button" data-delreg="${h.id}">${lote(h).length > 1 ? "Borrar fundida (" + lote(h).length + ")" : "Borrar"}</button>`}` : ""}</div>` : ""}
        ${borr && borr.id === h.id ? borrarHTML(h) : ""}
        ${ens && ens.id === h.id ? edHTML() : ""}</div>`).join("")}</div>` : ""}
    ${f}</div>`;
}
// Editar y borrar: solo administrador. Quien registró la fundida puede completar los resultados que falten.
const puedeEnsayar = (h) => esAdmin() || (h.creado_por === user.id && (h.fc7 == null || h.fc28 == null));
function borrarHTML(h) {
  const n = lote(h).length;
  return `<div class="ar-form ar-borrar"><label class="fld"><span>Motivo del borrado (obligatorio)</span><input type="text" data-bmot="1" maxlength="300" value="${esc(borr.motivo)}" placeholder="Ej.: avance de prueba"></label>
    ${n > 1 ? `<span class="ar-sub">Se borra la fundida completa (${n} componentes). Para sacar solo uno, usa Editar → Quitar este componente.</span>` : ""}
    <div class="ar-acc"><button class="btn sm ghost" type="button" data-bcancel="1">Cancelar</button><span class="sp"></span><button class="btn sm ghost rojo" type="button" data-bok="1"${ocupado ? " disabled" : ""}>${n > 1 ? "Borrar fundida (" + n + ")" : "Borrar registro"}</button></div></div>`;
}
function borradosHTML() {
  if (!esAdmin()) return "";
  if (!borrados) { cargarBorrados(); return ""; }
  if (!borrados.length) return "";
  return `<section class="obracard"><h3 class="h3n">Registros borrados</h3><div class="tblw"><table class="cmp ar-tb"><thead><tr><th>Elemento</th><th>Nivel</th><th>Componente</th><th>m³</th><th>Fecha fundida</th><th>Borrado</th><th>Por</th><th>Motivo</th></tr></thead><tbody>
    ${borrados.map((b) => `<tr><td>${esc(b.elemento)}</td><td>${esc(b.nivel)}</td><td>${esc(b.componente)}</td><td>${m3(b.registro.volumen)}</td><td>${fmtF(b.registro.fecha)}</td><td>${fmtF(ymd(new Date(b.borrado)))}</td><td>${esc(b.borrado_nom)}</td><td>${esc(b.motivo)}</td></tr>`).join("")}
    </tbody></table></div><span class="code">Solo lo ve el administrador. Se muestran los últimos 100.</span></section>`;
}
async function cargarBorrados() {
  const o = obraId; borrados = [];
  const { data } = await sb.from("hormigon_borrados").select("*").eq("obra_id", o).order("borrado", { ascending: false }).limit(100);
  if (o !== obraId || !data) return;
  borrados = data; if (data.length && vista === "fundidas") render();
}
function edHTML() {
  const rs = ens.ids.map((id) => todosRegs().find((r) => r.id === id)).filter(Boolean), fcs = uniq(rs.map((r) => String(itemDe(r).fc)));
  const fc = Math.min(...fcs.map(Number)), n = rs.length;
  const nota = n > 1 ? `<span class="ar-sub"><b>Se aplica a toda la fundida conjunta: ${n} componentes.</b>${ens.modo === "edit" ? " Si cambias el volumen total, se reparte en la misma proporción que tenía." : ""}${fcs.length > 1 ? " Incluye f'c " + fcs.join(" y ") + "." : ""}</span>` : "";
  const ensayos = `<label class="fld"><span>f'c a 7 días (kg/cm²) · mínimo ${Math.round(MIN7 * fc)}</span><input type="number" inputmode="decimal" step="1" data-ef="fc7" value="${esc(ens.fc7)}"${!esAdmin() && rs.some((x) => x.fc7 != null) ? " readonly" : ""}></label>
    <label class="fld"><span>f'c a 28 días (kg/cm²) · requerido ${fc}</span><input type="number" inputmode="decimal" step="1" data-ef="fc28" value="${esc(ens.fc28)}"${!esAdmin() && rs.some((x) => x.fc28 != null) ? " readonly" : ""}></label>`;
  if (ens.modo === "ens") return `<div class="ar-form">${nota}<span class="ar-sub">Promedio de las probetas${ens.probetas ? " " + esc(ens.probetas) : ""}.</span><div class="grid2">${ensayos}</div>
    <div class="ar-acc"><span class="sp"></span><button class="btn sm ghost" type="button" data-enscancel="1">Cancelar</button><button class="btn sm primary" type="button" data-ensguardar="1">Guardar resultados</button></div></div>`;
  return `<div class="ar-form">${nota}<div class="grid2">
    <label class="fld"><span>Fecha</span><input type="date" data-ef="fecha" value="${esc(ens.fecha)}"></label>
    <label class="fld"><span>${n > 1 ? "Volumen total de la fundida (m³)" : "Volumen colocado (m³)"}</span><input type="number" inputmode="decimal" min="0" step="0.01" data-ef="volumen" value="${esc(ens.volumen)}"></label>
    <label class="fld"><span>Guías / mixers</span><input type="text" data-ef="guias" value="${esc(ens.guias)}"></label>
    <label class="fld"><span>Planta / proveedor</span><input type="text" data-ef="proveedor" value="${esc(ens.proveedor)}"></label>
    <label class="fld"><span>Asentamiento (cm)</span><input type="number" inputmode="decimal" step="0.5" data-ef="asentamiento" value="${esc(ens.asentamiento)}"></label>
    <label class="fld"><span>Probetas (códigos)</span><input type="text" data-ef="probetas" value="${esc(ens.probetas)}"></label>
    <label class="fld"><span>Responsable</span><input type="text" data-ef="responsable" value="${esc(ens.responsable)}"></label>
    <label class="fld"><span>Observación</span><input type="text" data-ef="observacion" value="${esc(ens.observacion)}"></label>${ensayos}</div>
    <div class="ar-acc">${n > 1 ? `<button class="btn sm ghost" type="button" data-quitar="${ens.id}">Quitar este componente de la fundida</button>` : ""}<span class="sp"></span>
      <button class="btn sm ghost" type="button" data-enscancel="1">Cancelar</button><button class="btn sm primary" type="button" data-ensguardar="1">Guardar cambios</button></div></div>`;
}
function formHTML(it, grupo) {
  const tv = it ? num(it.volumen) - estado(it).vc : grupo.reduce((s, i) => s + num(i.volumen), 0);
  return `<div class="ar-form">
    ${grupo && !form.conj ? `<span class="ar-sub"><b>Fundida del elemento:</b> el volumen se reparte en proporción al teórico entre ${grupo.map((i) => esc(i.componente)).join(", ")}.</span>` : ""}
    <div class="grid2"><label class="fld"><span>Fecha</span><input type="date" data-ff="fecha" value="${esc(form.fecha)}"></label>
      <label class="fld"><span>Volumen colocado (m³, teórico ${m3(Math.max(0, tv))})</span><input type="number" inputmode="decimal" min="0" step="0.01" data-ff="volumen" value="${esc(form.volumen)}"></label>
      <label class="fld"><span>Guías / mixers</span><input type="text" data-ff="guias" value="${esc(form.guias)}" placeholder="Ej.: 1021, 1022, 1023"></label>
      <label class="fld"><span>Planta / proveedor</span><input type="text" data-ff="proveedor" value="${esc(form.proveedor)}"></label>
      <label class="fld"><span>Asentamiento (cm)</span><input type="number" inputmode="decimal" step="0.5" data-ff="asentamiento" value="${esc(form.asentamiento)}"></label>
      <label class="fld"><span>Probetas (códigos)</span><input type="text" data-ff="probetas" value="${esc(form.probetas)}" placeholder="Ej.: ${esc((it ? it.elemento : form.conj ? "F-" + hoy().slice(5) : elSel) + "-1/2/3")}"></label>
      <label class="fld"><span>Responsable</span><input type="text" data-ff="responsable" value="${esc(form.responsable)}"></label>
      <label class="fld"><span>Observación</span><input type="text" data-ff="observacion" value="${esc(form.observacion)}" placeholder="Ej.: vibrado completo, curado con agua"></label></div>
    <div class="ar-fotos">${form.fotos.map((p, i) => `<span class="ar-ft"><img data-key="${esc(p.key)}" alt="Foto"><button class="x" type="button" data-delfoto="${i}" aria-label="Quitar foto">×</button></span>`).join("")}
      ${form.subiendo ? `<span class="ar-sub">Subiendo foto…</span>` : ""}</div>
    <div class="ar-acc"><label class="btn sm"><input type="file" accept="image/*" capture="environment" multiple data-fotos="1" hidden>Agregar fotos</label>
      <span class="sp"></span><button class="btn sm ghost" type="button" data-cancel="1">Cancelar</button><button class="btn sm primary" type="button" data-guardar="1"${form.subiendo ? " disabled" : ""}>Guardar</button></div></div>`;
}
const fundKey = (it) => it.fundida || nomNivel(it.nivel);
function abrirConjunta(fund) {
  conj = { sel: new Set(), fund: fund || "", q: "", from: vista };
  if (fund) for (const it of items) if (fundKey(it) === fund && estado(it).est === "PENDIENTE") conj.sel.add(it.id);
  form = nuevoForm({ conj: true }); ens = null; vista = "conjunta"; render(); window.scrollTo(0, 0);
}
function vistaConjunta() {
  const funds = uniq(items.map(fundKey));
  const vis = items.filter((it) => estado(it).est !== "FUNDIDO" && (!conj.fund || fundKey(it) === conj.fund) &&
    (!conj.q || (it.elemento + " " + (it.eje || "") + " " + it.componente + " " + it.nivel).toLowerCase().includes(conj.q.toLowerCase())));
  const sel = items.filter((i) => conj.sel.has(i.id)), vt = sel.reduce((s, i) => s + Math.max(0, num(i.volumen) - estado(i).vc), 0);
  const grupos = new Map(); for (const it of vis) { const k = fundKey(it); if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(it); }
  const lista = [...grupos.entries()].sort((a, b) => nat(a[0], b[0])).map(([k, its]) => {
    its.sort((a, b) => nat(a.elemento, b.elemento) || a.orden - b.orden);
    const todos = its.every((i) => conj.sel.has(i.id));
    return `<div class="cj-g"><div class="cj-gh"><b>${esc(k)}</b><button class="btn sm ghost" type="button" data-cjall="${esc(k)}">${todos ? "Quitar todos" : "Marcar todos"}</button></div>
      ${its.map((it) => { const e = estado(it), rest = num(it.volumen) - e.vc; return `<label class="cj-it${conj.sel.has(it.id) ? " on" : ""}"><input type="checkbox" data-cj="${it.id}"${conj.sel.has(it.id) ? " checked" : ""}>
        <span><b>${esc(it.elemento)}</b> · ${esc(it.componente)}${it.nivel && !/^N[+-]|RAMPA/.test(it.nivel) ? " · " + esc(it.nivel) : ""}</span><span class="cj-v">${m3(rest)} m³${e.est === "PARCIAL" ? " (resta)" : ""}</span></label>`; }).join("")}</div>`;
  }).join("");
  return `<div class="ar-fh"><div><h1 class="ar-t">Fundida de varios elementos</h1><span class="ar-sub">Marca lo que se funde hoy. El volumen de las guías se reparte en proporción al teórico de cada componente.</span></div></div>
    <div class="ar-filtros"><label class="fld"><span>Fundida</span><select data-cjf="fund"><option value="">Todas</option>${funds.map((f) => `<option${f === conj.fund ? " selected" : ""}>${esc(f)}</option>`).join("")}</select></label>
      <label class="fld"><span>Buscar</span><input type="search" data-cjf="q" value="${esc(conj.q)}" placeholder="Elemento, eje o nivel"></label></div>
    <div class="cj-lista">${lista || `<div class="empty">No hay componentes pendientes con ese filtro.</div>`}</div>
    <div class="ar-it cj-res"><div class="ar-row"><b class="ar-mk">${sel.length} componente${sel.length === 1 ? "" : "s"} · ${new Set(sel.map((i) => i.elemento)).size} elemento${new Set(sel.map((i) => i.elemento)).size === 1 ? "" : "s"}</b>
      <span class="ar-q">${m3(vt)} m³ teóricos</span>${sel.length ? `<button class="btn sm ghost" type="button" data-cjnone="1">Limpiar</button>` : ""}</div>
      ${uniq(sel.map((i) => String(i.fc))).length > 1 ? `<span class="ar-al">Atención: hay componentes con distinto f'c (${uniq(sel.map((i) => String(i.fc))).join(", ")}).</span>` : ""}
      ${sel.length ? formHTML(null, sel) : ""}</div>`;
}
function vistaFundidas() {
  const lista = filtrados(), fu = new Map();
  for (const it of lista) { const k = it.fundida || nomNivel(it.nivel); if (!fu.has(k)) fu.set(k, []); fu.get(k).push(it); }
  const filas = [...fu.entries()].sort((a, b) => nat(a[0], b[0]));
  const porGrupo = new Map(); for (const it of lista) { if (!porGrupo.has(it.grupo)) porGrupo.set(it.grupo, []); porGrupo.get(it.grupo).push(it); }
  return kpis(resumen(lista)) + filtrosHTML() + `
    <section class="obracard"><h3 class="h3n">Programa de fundidas</h3><div class="tblw"><table class="cmp ar-tb"><thead><tr><th>Fundida</th><th>f'c</th><th>Compon.</th><th>m³ teórico</th><th>m³ colocado</th><th>Avance</th><th>Desperdicio</th><th>Pend.</th><th>Alertas</th><th></th></tr></thead><tbody>
      ${filas.map(([k, its]) => { const s = resumen(its); return `<tr><td>${esc(k)}</td><td>${uniq(its.map((i) => String(i.fc))).join(", ")}</td><td>${s.n}</td><td>${m3(s.vt)}</td><td>${m3(s.vc)}</td>
        <td style="--p:${Math.min(100, s.p).toFixed(0)}%" class="mx">${pct(s.p)}</td><td class="${s.desp != null && s.desp > TOL * 100 ? "rojo" : ""}">${s.desp == null ? "—" : pctS(s.desp)}</td><td>${s.pend}</td><td class="${s.al ? "rojo" : ""}">${s.al}</td><td>${s.pend ? `<button class="btn sm ghost" type="button" data-conj="1" data-fund="${esc(k)}">Registrar</button>` : ""}</td></tr>`; }).join("")}
    </tbody></table></div><span class="code">Avance = m³ teóricos de componentes fundidos / m³ teóricos. Desperdicio = colocado / teórico de lo ya registrado.</span></section>
    <section class="obracard"><h3 class="h3n">Por grupo</h3><div class="tblw"><table class="cmp ar-tb"><thead><tr><th>Grupo</th><th>Elementos</th><th>m³ teórico</th><th>m³ colocado</th><th>Avance</th><th>Alertas</th></tr></thead><tbody>
      ${[...porGrupo.entries()].map(([g, its]) => { const s = resumen(its); return `<tr><td>${esc(g)}</td><td>${new Set(its.map((i) => i.elemento)).size}</td><td>${m3(s.vt)}</td><td>${m3(s.vc)}</td><td>${pct(s.p)}</td><td class="${s.al ? "rojo" : ""}">${s.al}</td></tr>`; }).join("")}
    </tbody></table></div></section>`;
}
function vistaEnsayos() {
  const pe = porEnsayar(), todos = [], vistos = new Set();
  for (const r of todosRegs()) { const k = loteKey(r); if (vistos.has(k) || !(r.probetas || r.fc7 != null || r.fc28 != null)) continue; vistos.add(k); todos.push({ r, rs: lote(r) }); }
  todos.sort((a, b) => String(b.r.fecha).localeCompare(String(a.r.fecha)));
  return `<section class="obracard"><h3 class="h3n">Probetas por ensayar${pe.length ? " (" + pe.length + ")" : ""}</h3>
    ${pe.length ? `<div class="tblw"><table class="cmp ar-tb"><thead><tr><th>Elemento</th><th>Componente</th><th>Fundida</th><th>Probetas</th><th>Edad</th><th>Días</th><th></th></tr></thead><tbody>
      ${pe.map((x) => { const dl = descLote(x.rs); return `<tr><td><button class="lnk" type="button" data-el="${esc(dl.it.elemento)}">${esc(dl.el)}</button></td><td>${esc(dl.comp)}</td><td>${fmtF(x.r.fecha)}</td><td>${esc(x.r.probetas)}</td><td>${x.edad} d</td><td>${x.d}</td>
        <td><button class="btn sm ghost" type="button" data-ensir="${x.r.id}" data-it="${x.r.item_id}">Registrar</button></td></tr>`; }).join("")}</tbody></table></div>` : `<span class="code">No hay probetas con ensayo vencido sin resultado.</span>`}</section>
    <section class="obracard"><h3 class="h3n">Resultados</h3>${todos.length ? `<div class="tblw"><table class="cmp ar-tb"><thead><tr><th>Elemento</th><th>Componente</th><th>Fundida</th><th>m³</th><th>Asent.</th><th>Probetas</th><th>f'c</th><th>7 d</th><th>28 d</th></tr></thead><tbody>
      ${todos.map(({ r, rs }) => { const dl = descLote(rs), it = dl.it; return `<tr><td><button class="lnk" type="button" data-el="${esc(it.elemento)}">${esc(dl.el)}</button></td><td>${esc(dl.comp)}</td><td>${fmtF(r.fecha)}</td><td>${m3(rs.reduce((a, x) => a + num(x.volumen), 0))}</td><td>${r.asentamiento != null ? nf(r.asentamiento) : "—"}</td><td>${esc(r.probetas || "—")}</td><td>${it.fc}</td>
        <td class="${r.fc7 != null && num(r.fc7) < MIN7 * it.fc ? "rojo" : ""}">${r.fc7 != null ? nf(r.fc7) : "—"}</td><td class="${r.fc28 != null && num(r.fc28) < it.fc ? "rojo" : ""}">${r.fc28 != null ? nf(r.fc28) : "—"}</td></tr>`; }).join("")}</tbody></table></div>`
      : `<span class="code">Todavía no hay probetas registradas.</span>`}
      <span class="code">Mínimo a 7 días: ${pct(MIN7 * 100)} de f'c. A 28 días se exige f'c del plano.</span></section>`;
}

/* ---------- importar base (Excel de control) ---------- */
function vistaImportar() {
  const p = imp;
  return `<section class="obracard"><h3 class="h3n">Cargar la base de hormigón de ${esc(obra().nombre || "la obra")}</h3>
    <span class="code">Usa el Excel de control generado desde el metrado (hoja «Control»: ID, Grupo, Elemento, Eje, Tipo, Nivel, Componente, Dimensiones, f'c, Vol. teórico, Cofre, Fundida). Puedes volver a importarlo: las filas con el mismo ID se actualizan y los registros de obra se conservan.</span>
    <div class="grid2"><label class="fld"><span>Archivo Excel</span><input type="file" id="impFile" accept=".xlsx,.xls"></label></div>
    ${p ? `<div class="kv2"><span>Filas leídas</span><b>${p.filas.length}</b><span>Elementos</span><b>${new Set(p.filas.map((f) => f.elemento)).size}</b><span>Grupos</span><b>${esc(uniq(p.filas.map((f) => f.grupo)).join(", "))}</b>
        <span>m³ teórico</span><b>${m3(p.filas.reduce((s, f) => s + f.volumen, 0))}</b><span>Fundidas registradas en el Excel</span><b>${p.regs.length}</b>
        <span>Ya existen en la obra</span><b>${p.filas.filter((f) => items.some((i) => i.clave === f.clave)).length}</b></div>
      ${p.errores.length ? `<div class="note">${p.errores.slice(0, 6).map(esc).join("<br>")}${p.errores.length > 6 ? "<br>…y " + (p.errores.length - 6) + " más" : ""}</div>` : ""}
      ${p.regs.length ? `<label class="chk"><input type="checkbox" id="impRegs"${p.conRegs ? " checked" : ""}>Importar también las ${p.regs.length} fundidas llenadas en el Excel</label>` : ""}
      <div class="ar-acc"><span class="sp"></span><button class="btn primary" type="button" data-importar="1"${ocupado ? " disabled" : ""}>${ocupado ? "Importando…" : "Importar " + p.filas.length + " filas"}</button></div>` : ""}
  </section>`;
}
function leerExcel(file) {
  const rd = new FileReader();
  rd.onload = () => {
    try {
      const wb = XLSX.read(rd.result, { type: "array", cellDates: true });
      const sh = wb.Sheets["Control"] || wb.Sheets[wb.SheetNames.find((n) => /control/i.test(n)) || wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(sh, { defval: null, raw: true });
      const g = (r, ...ks) => { for (const k of ks) { const kk = Object.keys(r).find((x) => x.trim().toLowerCase().startsWith(k.toLowerCase())); if (kk && r[kk] != null && r[kk] !== "") return r[kk]; } return null; };
      const fecha = (f) => { f = f instanceof Date ? ymd(f) : f ? String(f).slice(0, 10) : hoy(); if (/^\d{2}\/\d{2}\/\d{4}$/.test(f)) { const [dd, mm, yy] = f.split("/"); f = yy + "-" + mm + "-" + dd; } return f; };
      const opt = (v) => (v != null && String(v).trim() !== "" ? num(v) : null);
      const filas = [], regsX = [], errores = [];
      rows.forEach((r, i) => {
        const clave = g(r, "ID"), el = g(r, "Elemento"), comp = g(r, "Componente"), fc = parseInt(g(r, "f'c (", "f´c (", "fc"), 10), vol = num(g(r, "Vol. teórico", "Volumen teórico"));
        if (!clave && !el) return;
        if (!clave || !el || !comp || !fc || !(vol >= 0)) { errores.push("Fila " + (i + 2) + ": faltan datos (ID, elemento, componente, f'c o volumen)."); return; }
        const nivel = String(g(r, "Nivel") || "").trim();
        filas.push({ obra_id: obraId, clave: String(clave), grupo: String(g(r, "Grupo") || "Otros"), elemento: String(el), eje: g(r, "Eje") != null ? String(g(r, "Eje")) : null,
          tipo: g(r, "Tipo") != null ? String(g(r, "Tipo")) : null, nivel, orden: ordNivel(nivel), componente: String(comp), dimensiones: g(r, "Dimensiones"),
          fc, volumen: vol, cofre: opt(g(r, "Cofre")), fundida: g(r, "Fundida") });
        const vc = g(r, "Vol. colocado");
        if (vc != null && String(vc).trim() !== "") {
          regsX.push({ clave: String(clave), fecha: fecha(g(r, "Fecha")), volumen: num(vc), guias: g(r, "Guías", "Guias"), proveedor: g(r, "Planta"), asentamiento: opt(g(r, "Asentamiento")),
            probetas: g(r, "Probetas"), fc7: opt(g(r, "f'c 7", "f´c 7")), fc28: opt(g(r, "f'c 28", "f´c 28")), responsable: g(r, "Responsable"), observacion: g(r, "Observación", "Observacion") });
        }
      });
      const vistos = new Set(); for (const f of filas) { if (vistos.has(f.clave)) errores.push("ID repetido: " + f.clave); vistos.add(f.clave); }
      imp = { filas, regs: regsX, errores, conRegs: true };
      if (!filas.length) toast("No se encontraron filas en la hoja «Control».");
    } catch (e) { toast("No se pudo leer el Excel: " + e.message); imp = null; }
    render();
  };
  rd.readAsArrayBuffer(file);
}
async function importar() {
  if (!imp || !imp.filas.length || ocupado) return;
  if (imp.errores.some((e) => e.startsWith("ID repetido"))) return toast("El Excel tiene IDs repetidos; corrígelo antes de importar.");
  ocupado = true; render();
  try {
    for (let i = 0; i < imp.filas.length; i += 500) {
      const lote = imp.filas.slice(i, i + 500).map((f) => ({ ...f, actualizado: new Date().toISOString() }));
      const { error } = await sb.from("hormigon_items").upsert(lote, { onConflict: "obra_id,clave" });
      if (error) throw error;
    }
    let nr = 0;
    if (imp.conRegs && imp.regs.length) {
      const ids = await fetchAll(() => sb.from("hormigon_items").select("id,clave").eq("obra_id", obraId).order("id"));
      const mapa = Object.fromEntries(ids.map((x) => [x.clave, x.id]));
      const s = (v) => (v != null && String(v).trim() !== "" ? String(v) : null);
      const filas = imp.regs.filter((r) => mapa[r.clave]).map((r) => ({ obra_id: obraId, item_id: mapa[r.clave], fecha: r.fecha, volumen: r.volumen, guias: s(r.guias), proveedor: s(r.proveedor),
        asentamiento: r.asentamiento, probetas: s(r.probetas), fc7: r.fc7, fc28: r.fc28, responsable: s(r.responsable), observacion: s(r.observacion), fotos: [] }));
      for (let i = 0; i < filas.length; i += 500) { const { error } = await sb.from("hormigon_registros").insert(filas.slice(i, i + 500)); if (error) throw error; nr += Math.min(500, filas.length - i); }
    }
    toast("Base importada: " + imp.filas.length + " filas" + (nr ? " y " + nr + " fundidas" : "") + ".");
    imp = null; vista = "lista"; ocupado = false; await cargarObra();
  } catch (e) { ocupado = false; toast("No se pudo importar: " + (e.message || e)); render(); }
}

/* ---------- registrar ---------- */
function nuevoForm(extra) {
  const ult = Object.values(regs).flat().sort((a, b) => String(b.creado).localeCompare(String(a.creado)))[0];
  return { fecha: hoy(), volumen: "", guias: "", proveedor: (ult && ult.proveedor) || "", asentamiento: "", probetas: "", responsable: (perfil && perfil.nombre) || "", observacion: "", fotos: [], ...extra };
}
function abrirForm(it) { const rest = Math.max(0, num(it.volumen) - estado(it).vc); form = nuevoForm({ item: it.id, volumen: rest ? +rest.toFixed(2) : "" }); ens = null; render(); }
function abrirGrupo() {
  const pend = items.filter((i) => i.elemento === elSel && estado(i).est === "PENDIENTE");
  form = nuevoForm({ grupo: elSel, volumen: +pend.reduce((s, i) => s + num(i.volumen), 0).toFixed(2) }); ens = null; render();
}
async function guardarForm() {
  if (ocupado) return;
  const v = num(form.volumen);
  if (!(v > 0)) return toast("Indica el volumen colocado (m³).");
  const base = { obra_id: obraId, fecha: form.fecha || hoy(), guias: form.guias || null, proveedor: form.proveedor || null,
    asentamiento: form.asentamiento !== "" ? num(form.asentamiento) : null, probetas: form.probetas || null, responsable: form.responsable || null, observacion: form.observacion || null, fotos: form.fotos };
  let rows;
  if (form.conj) {
    const sel = items.filter((i) => conj && conj.sel.has(i.id));
    if (!sel.length) return toast("Marca al menos un componente.");
    const pesos = sel.map((i) => Math.max(0, num(i.volumen) - estado(i).vc) || num(i.volumen)), tt = pesos.reduce((a, b) => a + b, 0);
    let acum = 0;
    rows = sel.map((it, k) => { const vv = k === sel.length - 1 ? +(v - acum).toFixed(3) : +(v * pesos[k] / (tt || 1)).toFixed(3); acum += vv;
      return { ...base, item_id: it.id, volumen: vv, observacion: [base.observacion, "Fundida conjunta: " + nf(v) + " m³ en " + sel.length + " componentes"].filter(Boolean).join(" · ") }; });
  } else if (form.grupo) {
    const pend = items.filter((i) => i.elemento === form.grupo && estado(i).est === "PENDIENTE"), tt = pend.reduce((s, i) => s + num(i.volumen), 0);
    if (!pend.length) return toast("No hay componentes pendientes.");
    let acum = 0;
    rows = pend.map((it, k) => { const vv = k === pend.length - 1 ? +(v - acum).toFixed(3) : +(v * num(it.volumen) / (tt || 1)).toFixed(3); acum += vv;
      return { ...base, item_id: it.id, volumen: vv, observacion: [base.observacion, "Fundida del elemento: " + nf(v) + " m³ repartidos"].filter(Boolean).join(" · ") }; });
  } else rows = [{ ...base, item_id: form.item, volumen: v }];
  ocupado = true; render();
  const { data, error } = await sb.from("hormigon_registros").insert(rows).select();
  ocupado = false;
  if (error) { toast("No se pudo guardar: " + error.message); return render(); }
  for (const r of data || []) (regs[r.item_id] = regs[r.item_id] || []).unshift(r);
  if (form.conj && conj) { conj.sel = new Set(); form = nuevoForm({ conj: true }); } else form = null;
  toast(rows.length > 1 ? "Fundida registrada en " + rows.length + " componentes." : "Fundida registrada."); render();
}
function abrirEd(id, modo) {
  const r = todosRegs().find((x) => x.id === id); if (!r) return;
  const rs = lote(r), v = (x) => (x == null ? "" : x);
  ens = { id, modo, ids: rs.map((x) => x.id), fecha: String(r.fecha).slice(0, 10), volumen: +rs.reduce((a, x) => a + num(x.volumen), 0).toFixed(3), guias: v(r.guias), proveedor: v(r.proveedor),
    asentamiento: v(r.asentamiento), probetas: v(r.probetas), responsable: v(r.responsable), observacion: obsUser(r.observacion), marca: obsMarca(r.observacion), fc7: v(r.fc7), fc28: v(r.fc28) };
  form = null; borr = null; histAb[r.item_id] = true; render();
}
const nOpt = (x) => (x !== "" && x != null ? num(x) : null), sOpt = (x) => (x != null && String(x).trim() !== "" ? String(x).trim() : null);
function reemplazar(data) { const m = Object.fromEntries((data || []).map((d) => [d.id, d])); for (const k in regs) regs[k] = regs[k].map((r) => m[r.id] || r); }
async function guardarEnsayos() {
  if (!ens || ocupado) return;
  const rs = ens.ids.map((id) => todosRegs().find((r) => r.id === id)).filter(Boolean);
  let comun = { fc7: nOpt(ens.fc7), fc28: nOpt(ens.fc28) }, vols = null;
  if (ens.modo === "edit") {
    const V = num(ens.volumen), T = rs.reduce((a, x) => a + num(x.volumen), 0);
    if (!(V > 0)) return toast("Indica el volumen (m³).");
    comun = { ...comun, fecha: ens.fecha || hoy(), guias: sOpt(ens.guias), proveedor: sOpt(ens.proveedor), asentamiento: nOpt(ens.asentamiento), probetas: sOpt(ens.probetas),
      responsable: sOpt(ens.responsable), observacion: [sOpt(ens.observacion), (ens.marca || "").replace(/: [\d.,]+ m³/, ": " + nf(V) + " m³") || null].filter(Boolean).join(" · ") || null };
    if (Math.abs(V - T) > 1e-6) { let acum = 0; vols = rs.map((x, k) => { const vv = k === rs.length - 1 ? +(V - acum).toFixed(3) : +(T ? num(x.volumen) * V / T : V / rs.length).toFixed(3); acum += vv; return vv; }); }
  }
  ocupado = true; render();
  try {
    if (ens.modo === "ens") {
      const { data, error } = await sb.rpc("hormigon_ensayos", { p_ids: rs.map((x) => x.id), p_fc7: comun.fc7, p_fc28: comun.fc28 });
      if (error) throw error; reemplazar(data);
    } else if (vols) {
      for (let k = 0; k < rs.length; k += 10) {
        const res = await Promise.all(rs.slice(k, k + 10).map((x, j) => sb.from("hormigon_registros").update({ ...comun, volumen: vols[k + j] }).eq("id", x.id).select().single()));
        for (const r of res) { if (r.error) throw r.error; reemplazar([r.data]); }
      }
    } else {
      const { data, error } = await sb.from("hormigon_registros").update(comun).in("id", rs.map((x) => x.id)).select();
      if (error) throw error; reemplazar(data);
    }
    toast(ens.modo === "ens" ? (rs.length > 1 ? "Resultados guardados en " + rs.length + " componentes." : "Resultados guardados.") : "Fundida actualizada."); ens = null;
  } catch (e) { toast("No se pudo guardar: " + (e.message || e)); }
  ocupado = false; render();
}
async function borrarRegistro() {
  if (ocupado || !borr) return;
  const r = todosRegs().find((x) => x.id === borr.id), motivo = borr.motivo.trim();
  if (!r) { borr = null; return render(); }
  if (motivo.length < 5) { toast("Escribe el motivo del borrado (mínimo 5 letras)."); const i = $("[data-bmot]"); if (i) i.focus(); return; }
  const ids = lote(r).map((x) => x.id);
  ocupado = true; render();
  const { data, error } = await sb.rpc("hormigon_borrar", { p_ids: ids, p_motivo: motivo });
  ocupado = false;
  if (error) { toast("No se pudo borrar: " + error.message); return render(); }
  if (data !== ids.length) { toast("Se borraron " + data + " de " + ids.length + " registros."); return cargarObra(); }
  for (const k in regs) { regs[k] = regs[k].filter((x) => !ids.includes(x.id)); if (!regs[k].length) histAb[k] = false; }
  ens = null; borr = null; borrados = null; toast(ids.length > 1 ? "Fundida borrada (" + ids.length + " componentes)." : "Registro borrado."); render();
}
async function quitarDelLote(id) {
  // Quita un componente de una fundida conjunta; su volumen se reparte entre los demás para conservar el total de las guías
  const r = todosRegs().find((x) => x.id === id); if (!r) return;
  const resto = lote(r).filter((x) => x.id !== id), T = resto.reduce((a, x) => a + num(x.volumen), 0), V = T + num(r.volumen);
  if (!resto.length) return;
  ocupado = true; render();
  try {
    const del = await sb.rpc("hormigon_borrar", { p_ids: [id], p_motivo: "Quitado de la fundida conjunta; su volumen se repartió entre los demás" }); if (del.error) throw del.error; borrados = null;
    for (const k in regs) regs[k] = regs[k].filter((x) => x.id !== id);
    let acum = 0;
    for (let k = 0; k < resto.length; k++) {
      const vv = k === resto.length - 1 ? +(V - acum).toFixed(3) : +(T ? num(resto[k].volumen) * V / T : V / resto.length).toFixed(3); acum += vv;
      const obs = String(resto[k].observacion || "").replace(/en \d+ componentes/, "en " + resto.length + " componentes");
      const u = await sb.from("hormigon_registros").update({ volumen: vv, observacion: obs }).eq("id", resto[k].id).select().single(); if (u.error) throw u.error; reemplazar([u.data]);
    }
    ens = null; toast("Componente quitado; el volumen se repartió entre los " + resto.length + " restantes.");
  } catch (e) { toast("No se pudo quitar: " + (e.message || e)); }
  ocupado = false; render();
}

/* ---------- Excel ---------- */
function exportarExcel() {
  const lista = vista === "ficha" && elSel ? items.filter((i) => i.elemento === elSel) : filtrados();
  const filas = [];
  for (const it of lista) {
    const e = estado(it), rs = e.rs.length ? [...e.rs].reverse() : [null];
    rs.forEach((r, k) => { r = r || {};
      filas.push({ ID: it.clave, Grupo: it.grupo, Elemento: it.elemento, Eje: it.eje, Tipo: it.tipo, Nivel: it.nivel, Componente: it.componente, "Dimensiones (m)": it.dimensiones,
        "f'c (kg/cm²)": it.fc, "Vol. teórico (m³)": k ? null : num(it.volumen), "Cofre (m²)": k ? null : it.cofre, Fundida: it.fundida, Fecha: r.fecha || null, "Vol. colocado (m³)": r.volumen ?? null,
        "Guías / mixers": r.guias || null, "Planta / proveedor": r.proveedor || null, "Asentamiento (cm)": r.asentamiento ?? null, "Probetas (códigos)": r.probetas || null,
        "f'c 7 días (kg/cm²)": r.fc7 ?? null, "f'c 28 días (kg/cm²)": r.fc28 ?? null, Responsable: r.responsable || null, "Observación": r.observacion || null, Fotos: (r.fotos || []).length || null,
        "Vol. colocado total (m³)": k ? null : +e.vc.toFixed(3), Estado: k ? null : e.est, Alerta: k ? null : e.alertas.join(" · ") || null }); });
  }
  const ws = XLSX.utils.json_to_sheet(filas);
  ws["!cols"] = [30, 11, 14, 9, 12, 8, 26, 30, 8, 10, 9, 26, 11, 10, 16, 16, 10, 16, 10, 10, 14, 24, 6, 11, 11, 30].map((w) => ({ wch: w }));
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Control");
  const name = `Control de hormigón ${(obra().nombre || "").replace(/[\\/:*?"<>|]/g, "")}${vista === "ficha" && elSel ? " " + elSel : ""} ${hoy()}.xlsx`;
  const out = XLSX.write(wb, { bookType: "xlsx", type: "array" });
  const file = new File([out], name, { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  if (navigator.canShare && navigator.canShare({ files: [file] })) navigator.share({ files: [file], title: name }).catch(() => {});
  else { const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = name; a.click(); }
}

/* ---------- informe PDF ---------- */
async function imgData(key) {
  const u = await fotoURL(key), b = await (await fetch(u)).blob();
  return await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(b); });
}
async function pdf() {
  const { jsPDF } = window.jspdf, doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const NAVY = [31, 58, 95], M = 10, W = 297 - 2 * M; let y = M;
  const o = obra(), ficha = vista === "ficha" && elSel, lista = ficha ? items.filter((i) => i.elemento === elSel) : filtrados(), s = resumen(lista);
  const need = (h) => { if (y + h > Membrete.fin(doc)) { doc.addPage(); cab(); } };
  const bar = (t) => { need(8); doc.setFillColor(...NAVY); doc.rect(M, y, W, 5.5, "F"); doc.setFont("helvetica", "bold"); doc.setFontSize(7.6); doc.setTextColor(255, 255, 255); doc.text(t, M + 2, y + 3.8); y += 7; };
  let pg = 0; const alcance = ficha ? "elemento " + elSel : (filtro.tipo || filtro.grupo || "todos los elementos") + (filtro.q ? " (filtro «" + filtro.q + "»)" : "");
  const cab = () => { y = Membrete.encabezado(doc, { titulo: "INFORME DE CONTROL DE HORMIGÓN" + (ficha ? " — " + elSel : ""), sub: "Obra: " + (o.nombre || "—") + "   ·   Alcance: " + alcance, meta: [["FECHA", fmtF(hoy())]], pagina: ++pg, izq: M, der: M + W }); };
  cab();
  const kp = [["m³ teórico", m3(s.vt)], ["m³ colocado", m3(s.vc)], ["Avance", pct(s.p)], ["Desperdicio", s.desp == null ? "—" : pctS(s.desp)], ["Fundidos", s.fun + " de " + s.n], ["Parciales", String(s.par)], ["Con alerta", String(s.al)]];
  const kw = W / kp.length; kp.forEach(([k, v], i) => { doc.setDrawColor(210, 210, 210); doc.rect(M + i * kw, y, kw, 10); doc.setFontSize(6.6); doc.setTextColor(110, 110, 110); doc.text(k, M + i * kw + 2, y + 3.6);
    doc.setFont("helvetica", "bold"); doc.setFontSize(9.5); doc.setTextColor(30, 30, 30); doc.text(v, M + i * kw + 2, y + 8.3); doc.setFont("helvetica", "normal"); }); y += 14;
  const tabla = (cols, rows, colorFila) => {
    const tw = cols.reduce((a, c) => a + c[1], 0), k = W / tw;
    const head = () => { need(6); doc.setFillColor(235, 237, 242); doc.rect(M, y, W, 5.5, "F"); doc.setFont("helvetica", "bold"); doc.setFontSize(6.6); doc.setTextColor(50, 50, 50);
      let x = M; cols.forEach(([t, w]) => { doc.text(t, x + 1.2, y + 3.8); x += w * k; }); y += 5.5; };
    head();
    rows.forEach((r, ri) => { if (y + 5 > Membrete.fin(doc)) { doc.addPage(); cab(); head(); }
      const c = colorFila && colorFila(ri); if (c) { doc.setFillColor(...c); doc.rect(M, y, W, 4.8, "F"); }
      doc.setFont("helvetica", "normal"); doc.setFontSize(6.6); doc.setTextColor(30, 30, 30);
      let x = M; r.forEach((v, i) => { const w = cols[i][1] * k; doc.text(doc.splitTextToSize(String(v ?? ""), w - 2)[0] || "", x + 1.2, y + 3.4); x += w; });
      doc.setDrawColor(225, 225, 225); doc.line(M, y + 4.8, M + W, y + 4.8); y += 4.8; });
    y += 4;
  };
  const COL = { FUNDIDO: [226, 244, 232], PARCIAL: [255, 244, 214], PENDIENTE: null };
  if (!ficha) {
    bar("AVANCE POR FUNDIDA");
    const fu = new Map(); for (const it of lista) { const k = it.fundida || nomNivel(it.nivel); if (!fu.has(k)) fu.set(k, []); fu.get(k).push(it); }
    tabla([["Fundida", 46], ["f'c", 10], ["Componentes", 14], ["m³ teórico", 16], ["m³ colocado", 16], ["Avance", 12], ["Desperdicio", 14], ["Pendientes", 12], ["Alertas", 10]],
      [...fu.entries()].sort((a, b) => nat(a[0], b[0])).map(([k, its]) => { const x = resumen(its); return [k, uniq(its.map((i) => String(i.fc))).join(", "), x.n, m3(x.vt), m3(x.vc), pct(x.p), x.desp == null ? "—" : pctS(x.desp), x.pend, x.al]; }));
  }
  const det = lista.filter((it) => ficha || estado(it).est !== "PENDIENTE");
  if (det.length) {
    bar(ficha ? "DETALLE POR COMPONENTE" : "COMPONENTES FUNDIDOS O EN PROCESO");
    const rows = [], cols = [];
    for (const it of det) { const e = estado(it), r = e.r || {};
      rows.push([it.elemento, it.nivel, it.componente, it.fc, m3(it.volumen), m3(e.vc), num(it.volumen) && e.vc ? pctS((e.vc / num(it.volumen) - 1) * 100) : "", r.fecha ? fmtF(r.fecha) : "", r.guias || "", r.asentamiento != null ? nf(r.asentamiento) : "",
        r.probetas || "", r.fc7 != null ? nf(r.fc7) : "", r.fc28 != null ? nf(r.fc28) : "", e.est, e.alertas.join(" · ") || r.observacion || ""]); cols.push(e.est); }
    tabla([["Elemento", 18], ["Nivel", 9], ["Componente", 24], ["f'c", 7], ["m³ teór.", 10], ["m³ coloc.", 10], ["Dif.", 9], ["Fecha", 12], ["Guías", 18], ["Asent.", 8], ["Probetas", 16], ["7 d", 7], ["28 d", 7], ["Estado", 12], ["Alerta / observación", 38]],
      rows, (i) => COL[cols[i]]);
  }
  const fotos = [];
  for (const it of lista) for (const r of regs[it.id] || []) for (const f of r.fotos || []) fotos.push({ f, it, r });
  fotos.sort((a, b) => String(b.r.fecha).localeCompare(String(a.r.fecha)));
  const sel = fotos.slice(0, ficha ? 12 : 8);
  if (sel.length) {
    bar("PANEL FOTOGRÁFICO"); const fw = (W - 9) / 4, fh = fw * 0.72;
    for (let i = 0; i < sel.length; i++) {
      if (i % 4 === 0) need(fh + 9);
      const x = M + (i % 4) * (fw + 3);
      try { const d = await imgData(sel[i].f.key); const r = sel[i].f.w && sel[i].f.h ? sel[i].f.w / sel[i].f.h : 4 / 3; let w = fw, h = fw / r; if (h > fh) { h = fh; w = fh * r; }
        doc.addImage(d, "JPEG", x + (fw - w) / 2, y + (fh - h) / 2, w, h); } catch (_) { doc.setDrawColor(200, 200, 200); doc.rect(x, y, fw, fh); }
      doc.setFontSize(6.4); doc.setTextColor(60, 60, 60); doc.text(`${sel[i].it.elemento} · ${sel[i].it.componente} · ${fmtF(sel[i].r.fecha)}`, x, y + fh + 3.5);
      if (i % 4 === 3 || i === sel.length - 1) y += fh + 7;
    }
  }
  need(26); y += 4; const sw = (W - 12) / 3;
  [["RESIDENTE DE OBRA", o.residente], ["GERENTE DE PROYECTO", o.gerente], ["FISCALIZACIÓN", o.fiscalizador]].forEach(([t, n], i) => { const x = M + i * (sw + 6);
    doc.setFillColor(...NAVY); doc.rect(x, y, sw, 4, "F"); doc.setFont("helvetica", "bold"); doc.setFontSize(6.2); doc.setTextColor(255, 255, 255); doc.text(t, x + sw / 2, y + 2.8, { align: "center" });
    doc.setDrawColor(200, 200, 200); doc.rect(x, y + 4, sw, 16); doc.setFont("helvetica", "normal"); doc.setFontSize(6.6); doc.setTextColor(60, 60, 60); doc.text(n || "Nombre / firma", x + 2, y + 18); });
  const name = `Control de hormigón ${(o.nombre || "").replace(/[\\/:*?"<>|]/g, "")}${ficha ? " " + elSel : ""} ${hoy()}.pdf`;
  const blob = doc.output("blob"), file = new File([blob], name, { type: "application/pdf" });
  if (navigator.canShare && navigator.canShare({ files: [file] })) navigator.share({ files: [file], title: name }).catch((e) => { if (e.name !== "AbortError") doc.save(name); });
  else doc.save(name);
}

/* ---------- eventos ---------- */
document.addEventListener("input", (e) => {
  const t = e.target;
  if (t.dataset.ff && form) { form[t.dataset.ff] = t.value; return; }
  if (t.dataset.bmot && borr) { borr.motivo = t.value; return; }
  if (t.dataset.ef && ens) { ens[t.dataset.ef] = t.value; return; }
  if (t.dataset.cjf === "q" && conj) { conj.q = t.value; clearTimeout(t._t); t._t = setTimeout(() => { const pos = t.selectionStart; render(); const n = document.querySelector('[data-cjf="q"]'); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (_) {} } }, 250); return; }
  if (t.dataset.f === "q") { filtro.q = t.value; clearTimeout(t._t); t._t = setTimeout(() => { const pos = t.selectionStart; render(); const n = document.querySelector('[data-f="q"]'); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (_) {} } }, 250); }
});
document.addEventListener("change", (e) => {
  const t = e.target;
  if (t.id === "obraSel") { obraId = t.value; try { localStorage.setItem("dlv-obra", obraId); } catch (_) {} vista = "lista"; elSel = ""; imp = null; cargarObra(); return; }
  if (t.dataset.cj && conj) { if (t.checked) conj.sel.add(t.dataset.cj); else conj.sel.delete(t.dataset.cj); render(); return; }
  if (t.dataset.cjf === "fund" && conj) { conj.fund = t.value; render(); return; }
  if (t.dataset.f && t.dataset.f !== "q") { filtro[t.dataset.f] = t.value; if (t.dataset.f === "grupo") filtro.tipo = ""; render(); return; }
  if (t.dataset.fotos && form) { const fs = [...t.files]; t.value = ""; subirFotos(fs); return; }
  if (t.id === "impFile" && t.files[0]) { leerExcel(t.files[0]); return; }
  if (t.id === "impRegs" && imp) { imp.conRegs = t.checked; return; }
});
document.addEventListener("toggle", (e) => { const d = e.target; if (d.dataset && d.dataset.niv) abiertos[d.dataset.niv] = d.open; }, true);
document.addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.vista) { vista = b.dataset.vista; render(); return; }
  if (b.dataset.ensir) { const it = items.find((i) => i.id === b.dataset.it); if (it) { elSel = it.elemento; vista = "ficha"; abrirEd(b.dataset.ensir, "ens"); window.scrollTo(0, 0); } return; }
  if (b.dataset.el) { elSel = b.dataset.el; vista = "ficha"; form = null; ens = null; render(); window.scrollTo(0, 0); return; }
  if (b.dataset.conj) { abrirConjunta(b.dataset.fund || ""); return; }
  if (b.dataset.cjall && conj) { const its = items.filter((i) => fundKey(i) === b.dataset.cjall && estado(i).est !== "FUNDIDO" && (!conj.q || (i.elemento + " " + (i.eje || "") + " " + i.componente + " " + i.nivel).toLowerCase().includes(conj.q.toLowerCase())));
    const todos = its.every((i) => conj.sel.has(i.id)); for (const i of its) { if (todos) conj.sel.delete(i.id); else conj.sel.add(i.id); } render(); return; }
  if (b.dataset.cjnone && conj) { conj.sel = new Set(); render(); return; }
  if (b.id === "btnVolver") { vista = vista === "conjunta" && conj && conj.from === "fundidas" ? "fundidas" : "lista"; conj = null; form = null; ens = null; render(); return; }
  if (b.dataset.reg) { const it = items.find((i) => i.id === b.dataset.reg); if (it) abrirForm(it); return; }
  if (b.dataset.grupo) { abrirGrupo(); return; }
  if (b.dataset.cancel) { if (vista === "conjunta") { vista = conj && conj.from === "fundidas" ? "fundidas" : "lista"; conj = null; } form = null; render(); return; }
  if (b.dataset.guardar) { guardarForm(); return; }
  if (b.dataset.delfoto != null && form) { form.fotos.splice(+b.dataset.delfoto, 1); render(); return; }
  if (b.dataset.hist) { histAb[b.dataset.hist] = !histAb[b.dataset.hist]; render(); return; }
  if (b.dataset.ens) { abrirEd(b.dataset.ens, "ens"); return; }
  if (b.dataset.edit) { abrirEd(b.dataset.edit, "edit"); return; }
  if (b.dataset.quitar) { if (b.dataset.conf) quitarDelLote(b.dataset.quitar); else { b.dataset.conf = "1"; b.textContent = "¿Quitar este componente?"; } return; }
  if (b.dataset.enscancel) { ens = null; render(); return; }
  if (b.dataset.ensguardar) { guardarEnsayos(); return; }
  if (b.dataset.delreg) { borr = { id: b.dataset.delreg, motivo: "" }; ens = null; render(); const i = $("[data-bmot]"); if (i) i.focus(); return; }
  if (b.dataset.bcancel) { borr = null; render(); return; }
  if (b.dataset.bok) { borrarRegistro(); return; }
  if (b.dataset.importar) { importar(); return; }
  if (b.id === "btnExcel") { try { exportarExcel(); } catch (err) { toast("No se pudo generar el Excel."); } return; }
  if (b.id === "btnPDF") { b.disabled = true; pdf().catch(() => toast("No se pudo generar el PDF.")).finally(() => (b.disabled = false)); }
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
  const qs = new URLSearchParams(location.search), want = qs.get("obra") || saved;
  obraId = (obras.find((o) => o.id === want) || obras[0] || {}).id || "";
  if (qs.get("elemento")) { elSel = qs.get("elemento"); vista = "ficha"; }
  $("#obraSel").innerHTML = obras.length ? obras.map((o) => `<option value="${esc(o.id)}"${o.id === obraId ? " selected" : ""}>${esc(o.nombre)}</option>`).join("") : `<option value="">Sin obras asignadas</option>`;
  await cargarObra();
})();
window.addEventListener("beforeunload", (e) => { if (form && (form.fotos.length || form.observacion || form.guias)) { e.preventDefault(); e.returnValue = ""; } });
})();

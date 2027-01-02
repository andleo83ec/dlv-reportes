// DLV Plataforma — Control de armado: base teórica del acero de refuerzo por elemento, nivel y marca (modelo Tekla /
// planilla del estructural), registro en obra con piezas, medidas y fotos, comparación teórico vs. colocado, Excel e informe PDF.
// Datos en Supabase (armado_items, armado_registros) y fotos en R2 vía /api/fotos.
(function () {
"use strict";
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ymd = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
const hoy = () => ymd(new Date());
const fmtF = (f) => { if (!f) return "—"; const [y, m, d] = String(f).slice(0, 10).split("-"); return d + "/" + m + "/" + y; };
const num = (v) => { if (typeof v === "number") return v; const n = parseFloat(String(v ?? "").replace(",", ".")); return isFinite(n) ? n : 0; };
const kg = (n, d = 1) => (n || 0).toLocaleString("es-EC", { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (n) => (n || 0).toLocaleString("es-EC", { maximumFractionDigits: 0 }) + " %";
const nf = (n) => (Number.isInteger(+n) ? String(+n) : (+n).toLocaleString("es-EC", { maximumFractionDigits: 2 }));
let toastT;
function toast(m) { const t = $("#toast"); t.textContent = m; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 3600); }

const KGM = { 6: 0.222, 8: 0.395, 10: 0.617, 12: 0.888, 14: 1.208, 16: 1.578, 18: 1.998, 20: 2.466, 22: 2.984, 25: 3.853, 28: 4.834, 32: 6.313 };
const NIVELES = ["CIM", "S3", "S2", "S1", "PB", "P1", "P2", "P3", "P4", "P5", "P6", "P7", "P8", "P9", "P10", "CUB"];
const NOM_NIVEL = { CIM: "Arranque en zapata", S3: "Sótano 3", S2: "Sótano 2", S1: "Sótano 1", PB: "Planta baja", CUB: "Cubierta" };
const nomNivel = (n) => NOM_NIVEL[n] || (/^P\d+$/.test(n) ? "Piso " + n.slice(1) : n);
const MAX_FOTOS = 4;

let sb = null, user = null, perfil = null, obras = [], obraId = "";
let items = [], regs = {}, cargado = false, sinTabla = false;
let vista = "lista", elSel = "", filtro = { grupo: "", tipo: "", d: "", q: "" };
let form = null, abiertos = {}, histAb = {}, confNivel = "", imp = null, ocupado = false;
let borr = null, borrados = null;   // borrado en curso { id, motivo } y bitácora de borrados (solo administrador)
let mk = null;   // registro por marca: { key, sel: {item_id: piezas}, q }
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
async function cargarObra() {
  borr = null; borrados = null; items = []; regs = {}; cargado = false; sinTabla = false; form = null; elSel = vista === "ficha" ? elSel : "";
  render();
  if (!obraId) { cargado = true; return render(); }
  try {
    items = await fetchAll(() => sb.from("armado_items").select("*").eq("obra_id", obraId).order("elemento").order("orden").order("marca").order("id"));
    const rs = await fetchAll(() => sb.from("armado_registros").select("*").eq("obra_id", obraId).order("creado", { ascending: false }).order("id"));
    for (const r of rs) (regs[r.item_id] = regs[r.item_id] || []).push(r);
    const nat = (a, b) => String(a).localeCompare(String(b), "es", { numeric: true });
    items.sort((a, b) => nat(a.elemento, b.elemento) || a.orden - b.orden || (/^E/.test(a.marca) - /^E/.test(b.marca)) || nat(a.marca, b.marca));
  } catch (e) { sinTabla = true; }
  if (elSel && !items.some((i) => i.elemento === elSel)) { elSel = ""; vista = "lista"; }
  cargado = true; render();
}

/* ---------- cálculos ---------- */
const largoT = (it) => { const [a, b] = Formas.rango(it); return b - a > 0.005 ? nf(a) + " a " + nf(b) : nf(it.longitud); };      // marcas con barras de varios largos
const kgTeo = (it) => num(it.piezas) * num(it.longitud) * num(it.kg_m);
function estado(it) {
  const r = (regs[it.id] || [])[0];
  if (!r) return { est: "PENDIENTE", kgc: 0, alertas: [], r: null };
  const t = num(it.piezas), p = num(r.piezas);
  const est = p === t ? "COMPLETO" : p < t ? "INCOMPLETO" : "EXCESO";
  const alertas = [];
  if (r.traslape != null && it.traslape != null && num(r.traslape) < num(it.traslape)) alertas.push("Traslape corto (" + nf(r.traslape) + " de " + nf(it.traslape) + " cm)");
  if (r.longitud != null && Math.abs(num(r.longitud) - num(it.longitud)) > 0.02 * num(it.longitud)) alertas.push("Longitud " + nf(r.longitud) + " m (teórica " + nf(it.longitud) + ")");
  return { est, kgc: p * (r.longitud != null ? num(r.longitud) : num(it.longitud)) * num(it.kg_m), alertas, r };
}
function resumen(lista) {
  let kt = 0, kc = 0, pend = 0, inc = 0, exc = 0, al = 0, comp = 0;
  for (const it of lista) { const e = estado(it); kt += kgTeo(it); kc += e.kgc; al += e.alertas.length ? 1 : 0;
    if (e.est === "PENDIENTE") pend++; else if (e.est === "INCOMPLETO") inc++; else if (e.est === "EXCESO") exc++; else comp++; }
  return { kt, kc, p: kt ? kc / kt * 100 : 0, pend, inc, exc, al, comp, n: lista.length };
}
// Ø menor a 6 mm es malla electrosoldada: viene en paneles, no se corta de varilla (igual criterio que Cortes de hierro)
const esMalla = (it) => it.diametro < 6;
const txtDiam = (d) => d === "malla" ? "malla electrosoldada" : d === "varilla" ? "solo varilla" : d ? "Ø" + d : "";
function porDiametro(lista) {
  const m = new Map(); for (const it of lista) { if (!m.has(it.diametro)) m.set(it.diametro, []); m.get(it.diametro).push(it); }
  const fila = (t, its, tot) => { const s = resumen(its); return { t, tot, marcas: new Set(its.map((i) => i.marca)).size, pz: its.reduce((a, i) => a + num(i.piezas), 0), ml: its.reduce((a, i) => a + num(i.piezas) * num(i.longitud), 0), kt: s.kt, kc: s.kc, p: s.p }; };
  const v = lista.filter((i) => !esMalla(i)), ma = lista.filter(esMalla), f = [...m.entries()].sort((a, b) => a[0] - b[0]).filter(([d]) => d >= 6).map(([d, its]) => fila("Ø" + d, its));
  if (v.length) f.push(fila("Total varilla", v, true));
  if (ma.length) { for (const x of uniq(ma.map((i) => i.marca.replace(/ [HV]$/, "")))) f.push(fila("Malla " + x, ma.filter((i) => i.marca.replace(/ [HV]$/, "") === x))); }
  if (v.length && ma.length) f.push(fila("Total general", lista, true));
  return f;
}
const elementos = () => { const m = new Map(); for (const it of items) { if (!m.has(it.elemento)) m.set(it.elemento, []); m.get(it.elemento).push(it); } return m; };
const filtrados = () => items.filter((it) => (!filtro.grupo || it.grupo === filtro.grupo) && (!filtro.tipo || it.tipo === filtro.tipo) && (!filtro.d || (filtro.d === "malla" ? esMalla(it) : filtro.d === "varilla" ? !esMalla(it) : it.diametro === +filtro.d)) &&
  (!filtro.q || (it.elemento + " " + (it.eje || "") + " " + it.marca).toLowerCase().includes(filtro.q.toLowerCase())));
const uniq = (a) => [...new Set(a.filter(Boolean))].sort((x, y) => x.localeCompare(y, "es", { numeric: true }));
const pillEst = (e) => `<span class="ar-est ${e.toLowerCase()}">${e === "PENDIENTE" ? "Pendiente" : e === "COMPLETO" ? "Completo" : e === "INCOMPLETO" ? "Incompleto" : "Exceso"}</span>`;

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
  $("#btnVolver").hidden = vista !== "ficha" && vista !== "marca";
  $("#estado").textContent = ocupado ? "Guardando…" : "";
  if (!user) { m.innerHTML = `<div class="empty"><b>Inicia sesión</b><span>Entra desde el menú de DLV.</span><a class="btn primary" href="/">Ir al menú</a></div>`; return; }
  if (!obraId) { m.innerHTML = `<div class="empty"><b>Sin obras asignadas.</b></div>`; return; }
  if (!cargado) { m.innerHTML = `<div class="empty">Cargando…</div>`; return; }
  if (sinTabla) { m.innerHTML = `<div class="empty"><b>Falta activar el control de armado.</b><span>Ejecuta <b>supabase/armado.sql</b> en Supabase → SQL Editor y recarga.</span></div>`; return; }
  if (vista === "ficha" && elSel) m.innerHTML = vistaFicha();
  else if (vista === "marca" && mk) m.innerHTML = vistaMarca();
  else {
    const tabs = `<div class="segtabs" role="tablist">
      <button type="button" role="tab" data-vista="lista" aria-selected="${vista === "lista"}">Elementos</button>
      <button type="button" role="tab" data-vista="marcas" aria-selected="${vista === "marcas"}">Marcas</button>
      <button type="button" role="tab" data-vista="resumen" aria-selected="${vista === "resumen"}">Resumen</button>
      ${esAdmin() ? `<button type="button" role="tab" data-vista="importar" aria-selected="${vista === "importar"}">Importar base</button>` : ""}</div>`;
    m.innerHTML = tabs + (vista === "importar" && esAdmin() ? vistaImportar() : !items.length ? vacio() : vista === "resumen" ? vistaResumen() : vista === "marcas" ? vistaMarcas() : vistaLista());
  }
  pintarFotos();
}
function vacio() {
  return `<div class="empty"><b>Esta obra todavía no tiene base de armado.</b><span>${esAdmin() ? "Carga el Excel de control (hoja «Control») en la pestaña Importar base." : "Pide al administrador que cargue la base de armado de la obra."}</span></div>`;
}
function kpis(s) {
  return `<div class="ar-kpis"><div><small>kg teórico</small><b>${kg(s.kt, 0)}</b></div><div><small>kg colocado</small><b>${kg(s.kc, 0)}</b></div>
    <div><small>Avance</small><b>${pct(s.p)}</b></div><div><small>Pendientes</small><b>${s.pend}</b></div><div><small>Alertas</small><b class="${s.al ? "rojo" : ""}">${s.al}</b></div></div>
    <div class="meter big"><i style="width:${Math.min(100, s.p).toFixed(1)}%"></i></div>`;
}
function filtrosHTML() {
  const grupos = uniq(items.map((i) => i.grupo)), tipos = uniq(items.filter((i) => !filtro.grupo || i.grupo === filtro.grupo).map((i) => i.tipo));
  return `<div class="ar-filtros">
    ${grupos.length > 1 ? `<label class="fld"><span>Grupo</span><select data-f="grupo"><option value="">Todos</option>${grupos.map((g) => `<option${g === filtro.grupo ? " selected" : ""}>${esc(g)}</option>`).join("")}</select></label>` : ""}
    <label class="fld"><span>Tipo</span><select data-f="tipo"><option value="">Todos</option>${tipos.map((g) => `<option${g === filtro.tipo ? " selected" : ""}>${esc(g)}</option>`).join("")}</select></label>
    <label class="fld"><span>Diámetro</span><select data-f="d"><option value="">Todos</option>${[...(items.some(esMalla) ? [["varilla", "Solo varilla"]] : []), ...[...new Set(items.filter((i) => !esMalla(i)).map((i) => i.diametro))].sort((a, b) => a - b).map((d) => [String(d), "Ø" + d]), ...(items.some(esMalla) ? [["malla", "Malla electrosoldada"]] : [])].map(([v, t]) => `<option value="${v}"${v === filtro.d ? " selected" : ""}>${t}</option>`).join("")}</select></label>
    <label class="fld"><span>Buscar</span><input type="search" data-f="q" value="${esc(filtro.q)}" placeholder="Elemento, eje o marca"></label></div>`;
}
function vistaLista() {
  const lista = filtrados(), els = new Map();
  for (const it of lista) { if (!els.has(it.elemento)) els.set(it.elemento, []); els.get(it.elemento).push(it); }
  const cards = [...els.entries()].sort((a, b) => a[0].localeCompare(b[0], "es", { numeric: true })).map(([el, its]) => {
    const s = resumen(its), it0 = its[0];
    return `<button type="button" class="ar-card" data-el="${esc(el)}">
      <span class="ar-h"><b>${esc(el)}</b><span class="pill">${esc(it0.tipo || "")}</span></span>
      <span class="ar-sub">Eje ${esc(it0.eje || "—")} · ${esc(it0.grupo)} · ${kg(s.kt, 0)} kg</span>
      <span class="meter"><i style="width:${Math.min(100, s.p).toFixed(1)}%"></i></span>
      <span class="ar-sub">${pct(s.p)} · ${s.comp} de ${s.n} marcas completas${s.al ? ` · <b class="rojo">${s.al} alerta${s.al > 1 ? "s" : ""}</b>` : ""}</span></button>`;
  }).join("");
  return kpis(resumen(lista)) + filtrosHTML() + `<div class="ar-grid">${cards || `<div class="empty">Ningún elemento coincide con el filtro.</div>`}</div>`;
}
function vistaFicha() {
  const its = items.filter((i) => i.elemento === elSel), it0 = its[0] || {}, s = resumen(its);
  const niveles = uniq(its.map((i) => i.nivel)).sort((a, b) => (its.find((i) => i.nivel === a).orden - its.find((i) => i.nivel === b).orden));
  const secs = niveles.map((nv) => {
    const ni = its.filter((i) => i.nivel === nv), sn = resumen(ni), key = elSel + "|" + nv;
    const open = key in abiertos ? abiertos[key] : (sn.pend > 0 || sn.al > 0 || sn.inc > 0);
    return `<details class="sec" data-niv="${esc(key)}"${open ? " open" : ""}><summary><span class="num">${sn.comp}/${sn.n}</span><h2>${esc(nomNivel(nv))}<small class="ar-tr"> ${esc(ni[0].tramo || "")} · ${esc(ni[0].seccion || "")}</small></h2><span class="sum">${pct(sn.p)}</span></summary><div class="body">
      <div class="ar-items">${ni.map(filaItem).join("")}</div>
      ${sn.comp < sn.n ? `<button class="btn sm${confNivel === key ? " primary" : ""}" type="button" data-nivelok="${esc(key)}">${confNivel === key ? "Toca otra vez para confirmar" : "Registrar nivel completo (piezas teóricas)"}</button>` : ""}
    </div></details>`;
  }).join("");
  return `<div class="ar-fh"><div><h1 class="ar-t">${esc(elSel)}</h1><span class="ar-sub">Tipo ${esc(it0.tipo || "—")} · eje ${esc(it0.eje || "—")} · ${esc(it0.grupo || "")}</span></div>
      <a class="btn sm" href="/planos?obra=${encodeURIComponent(obraId)}&elemento=${encodeURIComponent(elSel)}">Plano y hormigón</a></div>
    ${kpis(s)}<span class="code">Las barras longitudinales se registran en el nivel donde arrancan. Marca piezas colocadas; la longitud y el traslape medidos son opcionales.</span>${secs}`;
}
function filaItem(it) {
  const e = estado(it), r = e.r, hs = regs[it.id] || [];
  const f = form && form.item === it.id ? formHTML(it) : "";
  return `<div class="ar-it ${e.est.toLowerCase()}">
    <div class="ar-row"><b class="ar-mk">${esc(it.marca)}</b><span class="ar-d">${esc(it.pieza || "")} Ø${it.diametro} · L ${largoT(it)} m${it.traslape != null ? ` · trasl. ${nf(it.traslape)}` : ""}</span>
      <span class="ar-q">${r ? nf(r.piezas) + " / " : ""}${nf(it.piezas)} pzas</span>${pillEst(e.est)}</div>
    ${it.forma ? `<span class="ar-sub">${esc(it.forma)}</span>` : ""}
    ${r ? `<span class="ar-sub">Último: ${fmtF(r.fecha)}${r.responsable ? " · " + esc(r.responsable) : ""}${r.fotos && r.fotos.length ? " · " + r.fotos.length + " foto" + (r.fotos.length > 1 ? "s" : "") : ""}${r.observacion ? " · " + esc(r.observacion) : ""}</span>` : ""}
    ${e.alertas.length ? `<span class="ar-al">${e.alertas.map(esc).join(" · ")}</span>` : ""}
    ${r && r.fotos && r.fotos.length ? `<div class="ar-fotos">${r.fotos.map((p) => `<img data-key="${esc(p.key)}" alt="Foto ${esc(it.marca)}">`).join("")}</div>` : ""}
    <div class="ar-acc">${f ? "" : `<button class="btn sm primary" type="button" data-reg="${it.id}">Registrar</button>`}
      ${hs.length > 1 || (hs.length && esAdmin()) ? `<button class="btn sm ghost" type="button" data-hist="${it.id}">${histAb[it.id] ? "Ocultar" : "Historial (" + hs.length + ")"}</button>` : ""}</div>
    ${histAb[it.id] ? `<div class="ar-hist">${hs.map((h) => `<div><b>${fmtF(h.fecha)}</b> ${nf(h.piezas)} pzas${h.longitud != null ? " · L " + nf(h.longitud) : ""}${h.traslape != null ? " · trasl. " + nf(h.traslape) : ""}${h.responsable ? " · " + esc(h.responsable) : ""}${h.observacion ? " · " + esc(h.observacion) : ""}${esAdmin() && !(borr && borr.id === h.id) ? ` <button class="btn sm ghost rojo" type="button" data-delreg="${h.id}">Borrar</button>` : ""}${borr && borr.id === h.id ? borrarHTML(h) : ""}</div>`).join("")}</div>` : ""}
    ${f}</div>`;
}
// Registros guardados en la misma operación (nivel completo o registro por marca): comparten la hora de creación y el autor
const loteDe = (h) => Object.values(regs).flat().filter((x) => x.creado === h.creado && x.creado_por === h.creado_por);
function borrarHTML(h) {
  const n = loteDe(h).length;
  return `<div class="ar-form ar-borrar"><label class="fld"><span>Motivo del borrado (obligatorio)</span><input type="text" data-bmot="1" maxlength="300" value="${esc(borr.motivo)}" placeholder="Ej.: avance de prueba"></label>
    <div class="ar-acc"><button class="btn sm ghost" type="button" data-bcancel="1">Cancelar</button><span class="sp"></span>
      ${n > 1 ? `<button class="btn sm ghost rojo" type="button" data-bok="lote"${ocupado ? " disabled" : ""}>Borrar los ${n} guardados juntos</button>` : ""}
      <button class="btn sm ghost rojo" type="button" data-bok="uno"${ocupado ? " disabled" : ""}>Borrar ${n > 1 ? "solo este" : "registro"}</button></div></div>`;
}
function borradosHTML() {
  if (!esAdmin()) return "";
  if (!borrados) { cargarBorrados(); return ""; }
  if (!borrados.length) return "";
  return `<section class="obracard"><h3 class="h3n">Registros borrados</h3><div class="tblw"><table class="cmp ar-tb"><thead><tr><th>Elemento</th><th>Nivel</th><th>Marca</th><th>Pzas</th><th>Fecha avance</th><th>Borrado</th><th>Por</th><th>Motivo</th></tr></thead><tbody>
    ${borrados.map((b) => `<tr><td>${esc(b.elemento)}</td><td>${esc(b.nivel)}</td><td>${esc(b.marca)}</td><td>${nf(b.registro.piezas)}</td><td>${fmtF(b.registro.fecha)}</td><td>${fmtF(ymd(new Date(b.borrado)))}</td><td>${esc(b.borrado_nom)}</td><td>${esc(b.motivo)}</td></tr>`).join("")}
    </tbody></table></div><span class="code">Solo lo ve el administrador. Se muestran los últimos 100.</span></section>`;
}
async function cargarBorrados() {
  const o = obraId; borrados = [];
  const { data } = await sb.from("armado_borrados").select("*").eq("obra_id", o).order("borrado", { ascending: false }).limit(100);
  if (o !== obraId || !data) return;
  borrados = data; if (data.length && vista === "resumen") render();
}
function formHTML(it) {
  const larga = /long/i.test(it.pieza || "") || it.traslape != null;
  return `<div class="ar-form">
    <div class="grid2"><label class="fld"><span>Fecha</span><input type="date" data-ff="fecha" value="${esc(form.fecha)}"></label>
      <label class="fld"><span>Piezas colocadas (teórico ${nf(it.piezas)})</span><input type="number" inputmode="numeric" min="0" step="1" data-ff="piezas" value="${esc(form.piezas)}"></label>
      <label class="fld"><span>Longitud medida (m, opcional)</span><input type="number" inputmode="decimal" step="0.01" data-ff="longitud" value="${esc(form.longitud)}" placeholder="${nf(it.longitud)}"></label>
      ${larga ? `<label class="fld"><span>Traslape medido (cm, opcional)</span><input type="number" inputmode="decimal" step="1" data-ff="traslape" value="${esc(form.traslape)}" placeholder="${it.traslape != null ? nf(it.traslape) : ""}"></label>` : ""}
      <label class="fld"><span>Responsable</span><input type="text" data-ff="responsable" value="${esc(form.responsable)}"></label>
      <label class="fld"><span>Observación</span><input type="text" data-ff="observacion" value="${esc(form.observacion)}" placeholder="Ej.: falta amarre en esquina norte"></label></div>
    <div class="ar-fotos">${form.fotos.map((p, i) => `<span class="ar-ft"><img data-key="${esc(p.key)}" alt="Foto"><button class="x" type="button" data-delfoto="${i}" aria-label="Quitar foto">×</button></span>`).join("")}
      ${form.subiendo ? `<span class="ar-sub">Subiendo foto…</span>` : ""}</div>
    <div class="ar-acc"><label class="btn sm"><input type="file" accept="image/*" capture="environment" multiple data-fotos="1" hidden>Agregar fotos</label>
      <span class="sp"></span><button class="btn sm ghost" type="button" data-cancel="1">Cancelar</button><button class="btn sm primary" type="button" data-guardar="1"${form.subiendo ? " disabled" : ""}>Guardar</button></div></div>`;
}
function vistaResumen() {
  const lista = filtrados(), els = new Map();
  for (const it of lista) { if (!els.has(it.elemento)) els.set(it.elemento, []); els.get(it.elemento).push(it); }
  const niv = uniq(lista.map((i) => i.nivel)).sort((a, b) => NIVELES.indexOf(a) - NIVELES.indexOf(b));
  const filas = [...els.entries()].sort((a, b) => a[0].localeCompare(b[0], "es", { numeric: true }));
  const porTipo = new Map(); for (const it of lista) { const k = it.tipo || "—"; if (!porTipo.has(k)) porTipo.set(k, []); porTipo.get(k).push(it); }
  return kpis(resumen(lista)) + filtrosHTML() + `
    <section class="obracard"><h3 class="h3n">Por diámetro</h3><div class="tblw"><table class="cmp ar-tb"><thead><tr><th>Ø</th><th>kg teórico</th><th>kg colocado</th><th>Avance</th><th>Marcas</th><th>Piezas</th><th>Metros</th></tr></thead><tbody>
      ${porDiametro(lista).map((f) => `<tr${f.tot ? ' class="ar-tot"' : ""}><td>${esc(f.t)}</td><td>${kg(f.kt, 0)}</td><td>${kg(f.kc, 0)}</td><td>${pct(f.p)}</td><td>${f.marcas}</td><td>${/Malla|general/.test(f.t) ? "—" : kg(f.pz, 0)}</td><td>${/Malla|general/.test(f.t) ? "—" : kg(f.ml, 0)}</td></tr>`).join("")}
    </tbody></table></div>${lista.some(esMalla) ? `<span class="code">La malla viene en paneles y se compra aparte; Cortes de hierro solo trabaja con «Total varilla».</span>` : ""}</section>
    <section class="obracard"><h3 class="h3n">Por tipo</h3><div class="tblw"><table class="cmp ar-tb"><thead><tr><th>Tipo</th><th>Elementos</th><th>kg teórico</th><th>kg colocado</th><th>Avance</th><th>Alertas</th></tr></thead><tbody>
      ${[...porTipo.entries()].sort((a, b) => a[0].localeCompare(b[0], "es", { numeric: true })).map(([t, its]) => { const s = resumen(its); return `<tr><td>${esc(t)}</td><td>${new Set(its.map((i) => i.elemento)).size}</td><td>${kg(s.kt, 0)}</td><td>${kg(s.kc, 0)}</td><td>${pct(s.p)}</td><td class="${s.al ? "rojo" : ""}">${s.al}</td></tr>`; }).join("")}
    </tbody></table></div></section>
    <section class="obracard"><h3 class="h3n">Avance por elemento y nivel (kg)</h3><div class="tblw"><table class="cmp ar-tb ar-mx"><thead><tr><th>Elemento</th>${niv.map((n) => `<th>${esc(n)}</th>`).join("")}<th>Total</th></tr></thead><tbody>
      ${filas.map(([el, its]) => `<tr><td><button class="lnk" type="button" data-el="${esc(el)}">${esc(el)}</button></td>${niv.map((n) => { const x = its.filter((i) => i.nivel === n); if (!x.length) return `<td class="na">—</td>`; const s = resumen(x); return `<td style="--p:${Math.min(100, s.p).toFixed(0)}%" class="mx${s.al ? " al" : ""}">${pct(s.p)}</td>`; }).join("")}<td><b>${pct(resumen(its).p)}</b></td></tr>`).join("")}
    </tbody></table></div><span class="code">% = kg colocado / kg teórico (con la longitud medida cuando existe). Toca un elemento para abrir su ficha.</span></section>` + borradosHTML();
}

/* ---------- registro por marca ---------- */
const mkKey = (it) => it.marca + "|" + it.diametro;
const colocadas = (it) => { const r = (regs[it.id] || [])[0]; return r ? num(r.piezas) : 0; };
function vistaMarcas() {
  const lista = filtrados(), g = new Map();
  for (const it of lista) { const k = mkKey(it); if (!g.has(k)) g.set(k, []); g.get(k).push(it); }
  const filas = [...g.entries()].sort((a, b) => b[1][0].diametro - a[1][0].diametro || a[1][0].marca.localeCompare(b[1][0].marca, "es", { numeric: true }));
  return kpis(resumen(lista)) + filtrosHTML() + `<span class="code">Elige una marca para registrar de una sola vez en todos los elementos y niveles donde se colocó.</span>
    <div class="tblw"><table class="cmp ar-tb mk-tb"><thead><tr><th>Marca</th><th>Ø</th><th>Pieza</th><th>Elem.</th><th>Pzas teór.</th><th>Colocadas</th><th>Avance</th><th></th></tr></thead><tbody>
    ${filas.map(([k, its]) => { const s = resumen(its), pt = its.reduce((a, i) => a + num(i.piezas), 0), pc = its.reduce((a, i) => a + colocadas(i), 0), it0 = its[0];
      return `<tr><td><b>${esc(it0.marca)}</b></td><td>${it0.diametro}</td><td>${esc(it0.pieza || "")}</td><td>${new Set(its.map((i) => i.elemento)).size}</td><td>${nf(pt)}</td><td>${nf(pc)}</td>
        <td style="--p:${Math.min(100, s.p).toFixed(0)}%" class="mx${s.al ? " al" : ""}">${pct(s.p)}</td><td><button class="btn sm ghost" type="button" data-mk="${esc(k)}">Registrar</button></td></tr>`; }).join("") || `<tr><td colspan="8">Ninguna marca coincide con el filtro.</td></tr>`}
    </tbody></table></div>`;
}
function abrirMarca(k) {
  mk = { key: k, sel: {}, q: "" };
  form = { marca: true, fecha: hoy(), responsable: (perfil && perfil.nombre) || "", observacion: "", fotos: [] };
  vista = "marca"; render(); window.scrollTo(0, 0);
}
function vistaMarca() {
  const its = items.filter((i) => mkKey(i) === mk.key).sort((a, b) => a.elemento.localeCompare(b.elemento, "es", { numeric: true }) || a.orden - b.orden);
  const it0 = its[0] || {}, q = mk.q.toLowerCase();
  const vis = its.filter((i) => !q || (i.elemento + " " + (i.eje || "") + " " + i.nivel + " " + (i.tramo || "")).toLowerCase().includes(q));
  const ids = Object.keys(mk.sel), selIts = its.filter((i) => ids.includes(i.id)), pzSel = selIts.reduce((a, i) => a + num(mk.sel[i.id]), 0);
  const pend = vis.filter((i) => estado(i).est !== "COMPLETO");
  const filas = vis.map((it) => { const e = estado(it), on = it.id in mk.sel, comp = e.est === "COMPLETO";
    return `<div class="cj-it${on ? " on" : ""}${comp ? " ok" : ""}"><input type="checkbox" data-mks="${it.id}"${on ? " checked" : ""}${comp ? " disabled" : ""} aria-label="Marcar ${esc(it.elemento)} ${esc(it.nivel)}">
      <span><b>${esc(it.elemento)}</b> · ${esc(nomNivel(it.nivel))}${it.tramo ? `<small class="ar-tr"> ${esc(it.tramo)}</small>` : ""}<br><small>${e.r ? nf(e.r.piezas) + " de " : ""}${nf(it.piezas)} pzas · L ${largoT(it)} m</small></span>
      ${comp ? pillEst(e.est) : on ? `<input class="mk-pz" type="number" inputmode="numeric" min="0" step="1" data-mkp="${it.id}" value="${esc(mk.sel[it.id])}" aria-label="Piezas colocadas">` : `<span class="cj-v">${nf(it.piezas)} pzas</span>`}</div>`; }).join("");
  return `<div class="ar-fh"><div><h1 class="ar-t">${esc(it0.marca || "")} · Ø${it0.diametro || ""}</h1><span class="ar-sub">${esc(it0.pieza || "")}${it0.forma ? " · " + esc(it0.forma) : ""} · L ${largoT(it0)} m${it0.traslape != null ? " · traslape " + nf(it0.traslape) + " cm" : ""}</span></div></div>
    ${kpis(resumen(its))}
    <div class="ar-filtros"><label class="fld"><span>Buscar</span><input type="search" data-mkq="1" value="${esc(mk.q)}" placeholder="Elemento, eje o nivel"></label></div>
    <div class="ar-acc"><button class="btn sm ghost" type="button" data-mkall="1">Marcar pendientes (${pend.length})</button>${ids.length ? `<button class="btn sm ghost" type="button" data-mknone="1">Limpiar</button>` : ""}</div>
    <div class="cj-g">${filas || `<div class="empty">Ningún elemento coincide con la búsqueda.</div>`}</div>
    <div class="ar-it cj-res"><div class="ar-row"><b class="ar-mk">${selIts.length} ubicaci${selIts.length === 1 ? "ón" : "ones"} · ${nf(pzSel)} piezas</b>
      <span class="ar-q">${kg(selIts.reduce((a, i) => a + num(mk.sel[i.id]) * num(i.longitud) * num(i.kg_m), 0), 0)} kg</span></div>
      <span class="ar-sub">Por defecto se registran las piezas teóricas; corrige el número en la fila si se colocaron menos.</span>
      ${selIts.length ? `<div class="ar-form"><div class="grid2"><label class="fld"><span>Fecha</span><input type="date" data-ff="fecha" value="${esc(form.fecha)}"></label>
        <label class="fld"><span>Responsable</span><input type="text" data-ff="responsable" value="${esc(form.responsable)}"></label>
        <label class="fld"><span>Observación</span><input type="text" data-ff="observacion" value="${esc(form.observacion)}"></label></div>
        <div class="ar-fotos">${form.fotos.map((p, i) => `<span class="ar-ft"><img data-key="${esc(p.key)}" alt="Foto"><button class="x" type="button" data-delfoto="${i}" aria-label="Quitar foto">×</button></span>`).join("")}${form.subiendo ? `<span class="ar-sub">Subiendo foto…</span>` : ""}</div>
        <div class="ar-acc"><label class="btn sm"><input type="file" accept="image/*" capture="environment" multiple data-fotos="1" hidden>Agregar fotos</label><span class="sp"></span>
          <button class="btn sm primary" type="button" data-mkguardar="1"${form.subiendo || ocupado ? " disabled" : ""}>Registrar ${selIts.length}</button></div></div>` : ""}</div>`;
}
async function guardarMarca() {
  if (ocupado || !mk) return;
  const its = items.filter((i) => i.id in mk.sel);
  if (!its.length) return toast("Marca al menos una ubicación.");
  for (const it of its) if (!(parseInt(mk.sel[it.id], 10) >= 0)) return toast("Revisa las piezas de " + it.elemento + ".");
  const obs = [form.observacion || null, "Registro por marca " + its[0].marca].filter(Boolean).join(" · ");
  const rows = its.map((it) => ({ obra_id: obraId, item_id: it.id, fecha: form.fecha || hoy(), piezas: parseInt(mk.sel[it.id], 10), responsable: form.responsable || null, observacion: obs, fotos: form.fotos }));
  ocupado = true; render();
  const { data, error } = await sb.from("armado_registros").insert(rows).select();
  ocupado = false;
  if (error) { toast("No se pudo guardar: " + error.message); return render(); }
  for (const r of data || []) (regs[r.item_id] = regs[r.item_id] || []).unshift(r);
  mk.sel = {}; form.fotos = []; form.observacion = "";
  toast(rows.length + " ubicaciones registradas para " + its[0].marca + "."); render();
}

/* ---------- importar base (Excel de control) ---------- */
function vistaImportar() {
  const p = imp;
  return `<section class="obracard"><h3 class="h3n">Cargar la base de armado de ${esc(obra().nombre || "la obra")}</h3>
    <span class="code">Usa el Excel de control generado desde el modelo (hoja «Control»: ID, Elemento, Eje, Tipo, Nivel, Tramo, Sección, Marca, Tipo pieza, Ø, L teórica, Piezas teóricas, Traslape requerido). Puedes volver a importarlo: las filas con el mismo ID se actualizan y los registros de obra se conservan.</span>
    <div class="grid2"><label class="fld"><span>Grupo de elementos</span><select id="impGrupo">${["Columnas", "Vigas", "Losas", "Muros", "Cimentación", "Escaleras", "Otros"].map((g) => `<option${p && p.grupo === g ? " selected" : ""}>${g}</option>`).join("")}</select></label>
      <label class="fld"><span>Archivo Excel</span><input type="file" id="impFile" accept=".xlsx,.xls"></label></div>
    ${p ? `<div class="kv2"><span>Filas leídas</span><b>${p.filas.length}</b><span>Elementos</span><b>${new Set(p.filas.map((f) => f.elemento)).size}</b><span>Tipos</span><b>${esc(uniq(p.filas.map((f) => f.tipo)).join(", "))}</b>
        <span>kg teórico</span><b>${kg(p.filas.reduce((s, f) => s + f.piezas * f.longitud * f.kg_m, 0), 0)}</b><span>Registros de obra en el Excel</span><b>${p.regs.length}</b>
        <span>Ya existen en la obra</span><b>${p.filas.filter((f) => items.some((i) => i.clave === f.clave)).length}</b></div>
      ${p.errores.length ? `<div class="note">${p.errores.slice(0, 6).map(esc).join("<br>")}${p.errores.length > 6 ? "<br>…y " + (p.errores.length - 6) + " más" : ""}</div>` : ""}
      ${p.regs.length ? `<label class="chk"><input type="checkbox" id="impRegs"${p.conRegs ? " checked" : ""}>Importar también los ${p.regs.length} registros llenados en el Excel</label>` : ""}
      <div class="ar-acc"><span class="sp"></span><button class="btn primary" type="button" data-importar="1"${ocupado ? " disabled" : ""}>${ocupado ? "Importando…" : "Importar " + p.filas.length + " filas"}</button></div>` : ""}
  </section>${items.length ? `<section class="obracard"><h3 class="h3n">Croquis de doblado</h3>
    <span class="code">Lee la forma y las medidas de cada marca en las láminas de despiece cargadas en Planos por elemento. Se dibujan en el PDF para taller de Cortes de hierro. Repítelo si cambias la base o las láminas.</span>
    <div class="ar-acc"><span class="ar-sub">${items.filter((i) => i.croquis).length} de ${items.filter((i) => i.diametro >= 6).length} filas con croquis</span><span class="sp"></span><button class="btn sm" type="button" data-formas="1"${ocupado ? " disabled" : ""}>Leer de las láminas</button></div></section>` : ""}`;
}
async function leerFormas() {
  if (ocupado) return; ocupado = true; render();
  try {
    const pags = await fetchAll(() => sb.from("planos_paginas").select("id,juego,pagina,texto").eq("obra_id", obraId).order("juego").order("pagina").order("id"));
    const filas = Formas.asignar(items.filter((i) => !(i.croquis && i.croquis.fte)), Formas.leer(pags));
    if (!filas.length) { toast("No se encontraron croquis en las láminas de esta obra."); return; }
    const { data, error } = await sb.rpc("armado_guardar_croquis", { p_obra: obraId, p_filas: filas }); if (error) throw error;
    const m = new Map(filas.map((f) => [f.id, f.croquis])); for (const i of items) if (m.has(i.id)) i.croquis = m.get(i.id);
    toast(data + " filas con croquis; " + filas.filter((f) => Formas.pendiente(f.croquis)).length + " por confirmar.");
  } catch (e) { toast("No se pudieron leer los croquis: " + (e.message || e)); }
  finally { ocupado = false; render(); }
}
function leerExcel(file) {
  const rd = new FileReader();
  rd.onload = () => {
    try {
      const wb = XLSX.read(rd.result, { type: "array", cellDates: true });
      const sh = wb.Sheets["Control"] || wb.Sheets[wb.SheetNames.find((n) => /control/i.test(n)) || wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(sh, { defval: null, raw: true });
      const g = (r, ...ks) => { for (const k of ks) { const kk = Object.keys(r).find((x) => x.trim().toLowerCase().startsWith(k.toLowerCase())); if (kk && r[kk] != null && r[kk] !== "") return r[kk]; } return null; };
      const grupo = $("#impGrupo").value, filas = [], regsX = [], errores = [];
      rows.forEach((r, i) => {
        const clave = g(r, "ID"), el = g(r, "Elemento"), marca = g(r, "Marca"), d = parseInt(g(r, "Ø", "Diam"), 10), L = num(g(r, "L teórica", "Longitud")), pz = num(g(r, "Piezas teóricas", "Piezas teor"));
        if (!clave && !el) return;
        if (!clave || !el || !marca || !d || !L) { errores.push("Fila " + (i + 2) + ": faltan datos (ID, elemento, marca, Ø o longitud)."); return; }
        const nivel = String(g(r, "Nivel") || "").trim(), tr = g(r, "Traslape requerido", "Traslape req");
        filas.push({ obra_id: obraId, clave: String(clave), grupo: String(g(r, "Grupo") || grupo), elemento: String(el), eje: g(r, "Eje") != null ? String(g(r, "Eje")) : null,
          tipo: g(r, "Tipo") != null ? String(g(r, "Tipo")) : null, nivel, orden: NIVELES.indexOf(nivel) >= 0 ? NIVELES.indexOf(nivel) : 99,
          tramo: g(r, "Tramo"), seccion: g(r, "Sección", "Seccion"), marca: String(marca), pieza: g(r, "Tipo pieza"), diametro: d, longitud: L, piezas: pz,
          traslape: tr != null && isFinite(num(tr)) && String(tr).trim() !== "-" ? num(tr) : null, kg_m: KGM[d] || +(d * d * 0.00617).toFixed(3), forma: null });
        const pc = g(r, "Piezas colocadas");
        if (pc != null && String(pc).trim() !== "") {
          let f = g(r, "Fecha"); f = f instanceof Date ? ymd(f) : f ? String(f).slice(0, 10) : hoy();
          if (/^\d{2}\/\d{2}\/\d{4}$/.test(f)) { const [dd, mm, yy] = f.split("/"); f = yy + "-" + mm + "-" + dd; }
          regsX.push({ clave: String(clave), fecha: f, piezas: Math.round(num(pc)), longitud: g(r, "Long. medida") != null ? num(g(r, "Long. medida")) : null,
            traslape: g(r, "Traslape medido") != null ? num(g(r, "Traslape medido")) : null, responsable: g(r, "Responsable"), observacion: g(r, "Observación", "Observacion") });
        }
      });
      const vistos = new Set(); for (const f of filas) { if (vistos.has(f.clave)) errores.push("ID repetido: " + f.clave); vistos.add(f.clave); }
      imp = { grupo, filas, regs: regsX, errores, conRegs: true };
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
      const { error } = await sb.from("armado_items").upsert(lote, { onConflict: "obra_id,clave" });
      if (error) throw error;
    }
    let nr = 0;
    if (imp.conRegs && imp.regs.length) {
      const ids = await fetchAll(() => sb.from("armado_items").select("id,clave").eq("obra_id", obraId).order("id"));
      const mapa = Object.fromEntries(ids.map((x) => [x.clave, x.id]));
      const filas = imp.regs.filter((r) => mapa[r.clave]).map((r) => ({ obra_id: obraId, item_id: mapa[r.clave], fecha: r.fecha, piezas: r.piezas, longitud: r.longitud, traslape: r.traslape,
        responsable: r.responsable ? String(r.responsable) : null, observacion: r.observacion ? String(r.observacion) : null, fotos: [] }));
      for (let i = 0; i < filas.length; i += 500) { const { error } = await sb.from("armado_registros").insert(filas.slice(i, i + 500)); if (error) throw error; nr += Math.min(500, filas.length - i); }
    }
    toast("Base importada: " + imp.filas.length + " filas" + (nr ? " y " + nr + " registros" : "") + ".");
    imp = null; vista = "lista"; ocupado = false; await cargarObra();
  } catch (e) { ocupado = false; toast("No se pudo importar: " + (e.message || e)); render(); }
}

/* ---------- registrar ---------- */
function abrirForm(it) {
  const r = (regs[it.id] || [])[0];
  form = { item: it.id, fecha: hoy(), piezas: r ? r.piezas : nf(it.piezas), longitud: "", traslape: "", responsable: (perfil && perfil.nombre) || "", observacion: "", fotos: [] };
  render();
}
async function guardarForm() {
  const it = items.find((i) => i.id === form.item); if (!it || ocupado) return;
  const p = parseInt(form.piezas, 10);
  if (!(p >= 0)) return toast("Indica las piezas colocadas.");
  ocupado = true; render();
  const row = { obra_id: obraId, item_id: it.id, fecha: form.fecha || hoy(), piezas: p, longitud: form.longitud !== "" ? num(form.longitud) : null,
    traslape: form.traslape !== "" ? num(form.traslape) : null, responsable: form.responsable || null, observacion: form.observacion || null, fotos: form.fotos };
  const { data, error } = await sb.from("armado_registros").insert(row).select().single();
  ocupado = false;
  if (error) { toast("No se pudo guardar: " + error.message); return render(); }
  (regs[it.id] = regs[it.id] || []).unshift(data); form = null; toast("Registro guardado."); render();
}
async function nivelCompleto(key) {
  const [el, nv] = key.split("|");
  const pend = items.filter((i) => i.elemento === el && i.nivel === nv && estado(i).est !== "COMPLETO");
  if (!pend.length || ocupado) return;
  ocupado = true; render();
  const rows = pend.map((it) => ({ obra_id: obraId, item_id: it.id, fecha: hoy(), piezas: Math.round(num(it.piezas)), responsable: (perfil && perfil.nombre) || null, observacion: "Nivel completo", fotos: [] }));
  const { data, error } = await sb.from("armado_registros").insert(rows).select();
  ocupado = false; confNivel = "";
  if (error) { toast("No se pudo guardar: " + error.message); return render(); }
  for (const r of data || []) (regs[r.item_id] = regs[r.item_id] || []).unshift(r);
  toast(rows.length + " marcas registradas como completas."); render();
}
async function borrarRegistro(modo) {
  if (ocupado || !borr) return;
  const h = Object.values(regs).flat().find((x) => x.id === borr.id), motivo = borr.motivo.trim();
  if (!h) { borr = null; return render(); }
  if (motivo.length < 5) { toast("Escribe el motivo del borrado (mínimo 5 letras)."); const i = $("[data-bmot]"); if (i) i.focus(); return; }
  const ids = (modo === "lote" ? loteDe(h) : [h]).map((x) => x.id);
  ocupado = true; render();
  const { data, error } = await sb.rpc("armado_borrar", { p_ids: ids, p_motivo: motivo });
  ocupado = false;
  if (error) { toast("No se pudo borrar: " + error.message); return render(); }
  if (data !== ids.length) { toast("Se borraron " + data + " de " + ids.length + " registros."); return cargarObra(); }
  for (const k in regs) { regs[k] = regs[k].filter((r) => !ids.includes(r.id)); if (!regs[k].length) histAb[k] = false; }
  borr = null; borrados = null;
  toast(ids.length > 1 ? ids.length + " registros borrados." : "Registro borrado."); render();
}

/* ---------- Excel ---------- */
function exportarExcel() {
  const lista = vista === "ficha" && elSel ? items.filter((i) => i.elemento === elSel) : filtrados();
  const filas = lista.map((it) => { const e = estado(it), r = e.r || {};
    return { ID: it.clave, Grupo: it.grupo, Elemento: it.elemento, Eje: it.eje, Tipo: it.tipo, Nivel: it.nivel, Tramo: it.tramo, "Sección": it.seccion, Marca: it.marca, "Tipo pieza": it.pieza,
      "Ø (mm)": it.diametro, "L teórica (m)": num(it.longitud), "Piezas teóricas": num(it.piezas), "Traslape requerido (cm)": it.traslape, "kg teórico": +kgTeo(it).toFixed(2),
      Fecha: r.fecha || null, "Piezas colocadas": r.piezas ?? null, "Long. medida (m)": r.longitud ?? null, "Traslape medido (cm)": r.traslape ?? null, Responsable: r.responsable || null,
      "Observación": r.observacion || null, Fotos: (r.fotos || []).length || null, "kg colocado": +e.kgc.toFixed(2), Estado: e.est, Alerta: e.alertas.join(" · ") || null }; });
  const ws = XLSX.utils.json_to_sheet(filas);
  ws["!cols"] = [26, 10, 11, 8, 6, 6, 16, 7, 8, 11, 6, 8, 8, 9, 9, 11, 9, 9, 9, 16, 24, 6, 9, 11, 24].map((w) => ({ wch: w }));
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Control");
  const wd = XLSX.utils.json_to_sheet(porDiametro(lista).map((f) => ({ "Diámetro": f.t, "kg teórico": +f.kt.toFixed(1), "kg colocado": +f.kc.toFixed(1), "Avance %": +f.p.toFixed(1), Marcas: f.marcas, Piezas: /Malla|general/.test(f.t) ? null : f.pz, Metros: /Malla|general/.test(f.t) ? null : +f.ml.toFixed(1) })));
  wd["!cols"] = [18, 12, 12, 10, 9, 10, 12].map((w) => ({ wch: w })); XLSX.utils.book_append_sheet(wb, wd, "Por diámetro");
  const name = `Control de armado ${(obra().nombre || "").replace(/[\\/:*?"<>|]/g, "")}${vista === "ficha" && elSel ? " " + elSel : ""} ${hoy()}.xlsx`;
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
  let pg = 0; const alcance = ficha ? "elemento " + elSel : (filtro.tipo || filtro.grupo || "todos los elementos") + (filtro.d ? " · " + txtDiam(filtro.d) : "") + (filtro.q ? " (filtro «" + filtro.q + "»)" : "");
  const cab = () => { y = Membrete.encabezado(doc, { titulo: "INFORME DE CONTROL DE ARMADO" + (ficha ? " — " + elSel : ""), sub: "Obra: " + (o.nombre || "—") + "   ·   Alcance: " + alcance, meta: [["FECHA", fmtF(hoy())]], pagina: ++pg, izq: M, der: M + W }); };
  cab();
  const kp = [["kg teórico", kg(s.kt, 1)], ["kg colocado", kg(s.kc, 1)], ["Avance", pct(s.p)], ["Completas", s.comp + " de " + s.n], ["Pendientes", String(s.pend)], ["Incompletas / exceso", s.inc + " / " + s.exc], ["Con alerta", String(s.al)]];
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
  const COL = { COMPLETO: [226, 244, 232], INCOMPLETO: [255, 244, 214], EXCESO: [253, 226, 226], PENDIENTE: null };
  if (lista.length) {
    bar("RESUMEN POR DIÁMETRO"); const f = porDiametro(lista), np = (x) => /Malla|general/.test(x.t);
    tabla([["Diámetro", 30], ["kg teórico", 16], ["kg colocado", 16], ["Avance", 12], ["Marcas", 12], ["Piezas", 14], ["Metros", 16]], f.map((x) => [x.t, kg(x.kt), kg(x.kc), pct(x.p), x.marcas, np(x) ? "—" : kg(x.pz, 0), np(x) ? "—" : kg(x.ml, 1)]), (i) => f[i].tot ? [235, 237, 242] : null);
  }
  if (!ficha) {
    bar("RESUMEN POR ELEMENTO");
    const els = new Map(); for (const it of lista) { if (!els.has(it.elemento)) els.set(it.elemento, []); els.get(it.elemento).push(it); }
    const rows = [...els.entries()].sort((a, b) => a[0].localeCompare(b[0], "es", { numeric: true })).map(([el, its]) => { const x = resumen(its);
      return [el, its[0].tipo || "", its[0].eje || "", kg(x.kt), kg(x.kc), pct(x.p), x.comp + "/" + x.n, x.pend, x.inc + x.exc, x.al]; });
    tabla([["Elemento", 22], ["Tipo", 10], ["Eje", 16], ["kg teórico", 14], ["kg colocado", 14], ["Avance", 10], ["Completas", 12], ["Pendientes", 12], ["Difieren", 10], ["Alertas", 10]], rows);
  }
  const det = lista.filter((it) => !ficha ? estado(it).est !== "PENDIENTE" && estado(it).est !== "COMPLETO" || estado(it).alertas.length : true);
  if (det.length) {
    bar(ficha ? "DETALLE POR NIVEL Y MARCA" : "MARCAS CON DIFERENCIAS O ALERTAS");
    const rows = det.map((it) => { const e = estado(it), r = e.r || {};
      return [it.elemento, it.nivel, it.marca, (it.pieza || "") + " Ø" + it.diametro, nf(it.longitud), nf(it.piezas), r.piezas != null ? nf(r.piezas) : "—", r.longitud != null ? nf(r.longitud) : "", r.traslape != null ? nf(r.traslape) + (it.traslape != null ? "/" + nf(it.traslape) : "") : "",
        kg(kgTeo(it)), kg(e.kgc), e.est, r.fecha ? fmtF(r.fecha) : "", e.alertas.join(" · ") || r.observacion || ""]; });
    tabla([["Elemento", 16], ["Nivel", 8], ["Marca", 11], ["Pieza", 18], ["L (m)", 8], ["Teór.", 8], ["Coloc.", 8], ["L med.", 9], ["Trasl. med/req", 13], ["kg teór.", 10], ["kg coloc.", 10], ["Estado", 13], ["Fecha", 12], ["Alerta / observación", 40]],
      rows, (i) => COL[estado(det[i]).est]);
  }
  // panel fotográfico (últimas fotos del alcance)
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
      doc.setFontSize(6.4); doc.setTextColor(60, 60, 60); doc.text(`${sel[i].it.elemento} · ${sel[i].it.nivel} · ${sel[i].it.marca} · ${fmtF(sel[i].r.fecha)}`, x, y + fh + 3.5);
      if (i % 4 === 3 || i === sel.length - 1) y += fh + 7;
    }
  }
  need(26); y += 4; const sw = (W - 12) / 3;
  [["RESIDENTE DE OBRA", o.residente], ["GERENTE DE PROYECTO", o.gerente], ["FISCALIZACIÓN", o.fiscalizador]].forEach(([t, n], i) => { const x = M + i * (sw + 6);
    doc.setFillColor(...NAVY); doc.rect(x, y, sw, 4, "F"); doc.setFont("helvetica", "bold"); doc.setFontSize(6.2); doc.setTextColor(255, 255, 255); doc.text(t, x + sw / 2, y + 2.8, { align: "center" });
    doc.setDrawColor(200, 200, 200); doc.rect(x, y + 4, sw, 16); doc.setFont("helvetica", "normal"); doc.setFontSize(6.6); doc.setTextColor(60, 60, 60); doc.text(n || "Nombre / firma", x + 2, y + 18); });
  const name = `Control de armado ${(o.nombre || "").replace(/[\\/:*?"<>|]/g, "")}${ficha ? " " + elSel : ""} ${hoy()}.pdf`;
  const blob = doc.output("blob"), file = new File([blob], name, { type: "application/pdf" });
  if (navigator.canShare && navigator.canShare({ files: [file] })) navigator.share({ files: [file], title: name }).catch((e) => { if (e.name !== "AbortError") doc.save(name); });
  else doc.save(name);
}

/* ---------- eventos ---------- */
document.addEventListener("input", (e) => {
  const t = e.target;
  if (t.dataset.ff && form) { form[t.dataset.ff] = t.value; return; }
  if (t.dataset.bmot && borr) { borr.motivo = t.value; return; }
  if (t.dataset.mkp && mk) { mk.sel[t.dataset.mkp] = t.value; return; }
  if (t.dataset.mkq && mk) { mk.q = t.value; clearTimeout(t._t); t._t = setTimeout(() => { const pos = t.selectionStart; render(); const n = document.querySelector("[data-mkq]"); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (_) {} } }, 250); return; }
  if (t.dataset.f === "q") { filtro.q = t.value; clearTimeout(t._t); t._t = setTimeout(() => { const pos = t.selectionStart; render(); const n = document.querySelector('[data-f="q"]'); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (_) {} } }, 250); }
});
document.addEventListener("change", (e) => {
  const t = e.target;
  if (t.id === "obraSel") { obraId = t.value; try { localStorage.setItem("dlv-obra", obraId); } catch (_) {} vista = "lista"; elSel = ""; imp = null; cargarObra(); return; }
  if (t.dataset.f && t.dataset.f !== "q") { filtro[t.dataset.f] = t.value; if (t.dataset.f === "grupo") filtro.tipo = ""; render(); return; }
  if (t.dataset.mks && mk) { const it = items.find((i) => i.id === t.dataset.mks); if (t.checked) mk.sel[t.dataset.mks] = String(Math.round(num(it.piezas))); else delete mk.sel[t.dataset.mks]; render(); return; }
  if (t.dataset.mkp && mk) { render(); return; }
  if (t.dataset.fotos && form) { const fs = [...t.files]; t.value = ""; subirFotos(fs); return; }
  if (t.id === "impFile" && t.files[0]) { leerExcel(t.files[0]); return; }
  if (t.id === "impRegs" && imp) { imp.conRegs = t.checked; return; }
});
document.addEventListener("toggle", (e) => { const d = e.target; if (d.dataset && d.dataset.niv) abiertos[d.dataset.niv] = d.open; }, true);
document.addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.vista) { vista = b.dataset.vista; render(); return; }
  if (b.dataset.el) { elSel = b.dataset.el; vista = "ficha"; form = null; confNivel = ""; render(); window.scrollTo(0, 0); return; }
  if (b.dataset.mk) { abrirMarca(b.dataset.mk); return; }
  if (b.dataset.mkall && mk) { const q = mk.q.toLowerCase(); for (const it of items.filter((i) => mkKey(i) === mk.key && estado(i).est !== "COMPLETO" && (!q || (i.elemento + " " + (i.eje || "") + " " + i.nivel + " " + (i.tramo || "")).toLowerCase().includes(q)))) if (!(it.id in mk.sel)) mk.sel[it.id] = String(Math.round(num(it.piezas))); render(); return; }
  if (b.dataset.mknone && mk) { mk.sel = {}; render(); return; }
  if (b.dataset.mkguardar) { guardarMarca(); return; }
  if (b.id === "btnVolver") { if (vista === "marca") { vista = "marcas"; mk = null; } else vista = "lista"; form = null; render(); return; }
  if (b.dataset.reg) { const it = items.find((i) => i.id === b.dataset.reg); if (it) abrirForm(it); return; }
  if (b.dataset.cancel) { form = null; render(); return; }
  if (b.dataset.guardar) { guardarForm(); return; }
  if (b.dataset.delfoto != null && b.dataset.delfoto !== undefined && form) { form.fotos.splice(+b.dataset.delfoto, 1); render(); return; }
  if (b.dataset.hist) { histAb[b.dataset.hist] = !histAb[b.dataset.hist]; render(); return; }
  if (b.dataset.delreg) { borr = { id: b.dataset.delreg, motivo: "" }; render(); const i = $("[data-bmot]"); if (i) i.focus(); return; }
  if (b.dataset.bcancel) { borr = null; render(); return; }
  if (b.dataset.bok) { borrarRegistro(b.dataset.bok); return; }
  if (b.dataset.nivelok) { if (confNivel === b.dataset.nivelok) nivelCompleto(b.dataset.nivelok); else { confNivel = b.dataset.nivelok; render(); } return; }
  if (b.dataset.formas) { leerFormas(); return; }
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
window.addEventListener("beforeunload", (e) => { if (form && (form.fotos.length || form.observacion)) { e.preventDefault(); e.returnValue = ""; } });
})();

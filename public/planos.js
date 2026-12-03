// DLV Plataforma — Planos por elemento: las láminas de despiece (PDF) se cargan por página como imágenes en R2 y se vinculan
// a cada elemento estructural por su código, tipo o nivel. La ficha del elemento junta su plano con el avance de armado
// (armado_items / armado_registros) y de hormigón (hormigon_items / hormigon_registros), con enlaces a los dos controles.
(function () {
"use strict";
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = (v) => { const n = typeof v === "number" ? v : parseFloat(String(v ?? "").replace(",", ".")); return isFinite(n) ? n : 0; };
const fx = (n, d = 0) => (n || 0).toLocaleString("es-EC", { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (n) => fx(n) + " %";
const nat = (a, b) => String(a).localeCompare(String(b), "es", { numeric: true });
const uniq = (a) => [...new Set(a.filter(Boolean))].sort(nat);
let toastT;
function toast(m) { const t = $("#toast"); t.textContent = m; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 3600); }

const NIVELES = ["CIM", "VSM", "S3", "S2", "MURO", "S2-S1", "N-3.24", "RAMPA", "S1", "N+0.00", "PB", "N+4.50", "P1", "N+7.74", "P2", "N+10.98", "P3", "N+14.22",
  "P4", "N+17.46", "P5", "N+20.70", "P6", "N+23.94", "P7", "N+27.09", "P8", "CUB"];
const NOM = { CIM: "Cimentación", VSM: "Viga soporte", MURO: "Muro", "S2-S1": "Muro", S3: "Sótano 3", S2: "Sótano 2", S1: "Sótano 1", PB: "Planta baja", RAMPA: "Rampa", CUB: "Cubierta" };
const nomNivel = (n) => NOM[n] || (/^P\d+$/.test(n) ? "Piso " + n.slice(1) : /^N[+-]/.test(n) ? "Losa " + n : n);
const ordNivel = (n) => { const i = NIVELES.indexOf(n); return i >= 0 ? i : 99; };
const GO = { "Cimentación": 0, Muros: 1, Columnas: 2, Losas: 3, Vigas: 3 };
// Las vigas embebidas tienen su propio elemento en armado (VIGAS N+x) y van con la losa en hormigón (LOSA N+x): se muestran juntas
const clave = (el) => String(el).replace(/^VIGAS /, "LOSA ");

let sb = null, user = null, perfil = null, obras = [], obraId = "";
let A = [], RA = {}, H = [], RH = {}, P = [], cargado = false, faltan = [];
let vista = "lista", elSel = "", filtro = { grupo: "", q: "" }, visor = null, carga = null, ocupado = false;
const esAdmin = () => perfil && perfil.rol === "admin";
const obra = () => obras.find((o) => o.id === obraId) || {};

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
async function cargar() {
  A = []; RA = {}; H = []; RH = {}; P = []; faltan = []; cargado = false; render();
  if (!obraId) { cargado = true; return render(); }
  const tabla = async (t, build) => { try { return await fetchAll(build); } catch (e) { faltan.push(t); return []; } };
  const [a, ra, h, rh, p] = await Promise.all([
    tabla("armado", () => sb.from("armado_items").select("id,elemento,eje,tipo,grupo,nivel,orden,tramo,marca,diametro,longitud,piezas,kg_m").eq("obra_id", obraId).order("id")),
    tabla("armado", () => sb.from("armado_registros").select("item_id,piezas,longitud,fecha,creado").eq("obra_id", obraId).order("creado", { ascending: false }).order("id")),
    tabla("hormigon", () => sb.from("hormigon_items").select("id,elemento,eje,tipo,grupo,nivel,orden,componente,fc,volumen").eq("obra_id", obraId).order("id")),
    tabla("hormigon", () => sb.from("hormigon_registros").select("item_id,volumen,fecha,fc7,fc28,probetas").eq("obra_id", obraId).order("id")),
    tabla("planos", () => sb.from("planos_paginas").select("*").eq("obra_id", obraId).order("juego").order("pagina"))
  ]);
  A = a; H = h; P = p;
  for (const r of ra) (RA[r.item_id] = RA[r.item_id] || []).push(r);
  for (const r of rh) (RH[r.item_id] = RH[r.item_id] || []).push(r);
  faltan = uniq(faltan);
  cargado = true; render();
}

/* ---------- estado ---------- */
const kgTeo = (it) => num(it.piezas) * num(it.longitud) * num(it.kg_m);
function estA(it) { const r = (RA[it.id] || [])[0]; if (!r) return { est: "PENDIENTE", kgc: 0 }; const t = num(it.piezas), p = num(r.piezas);
  return { est: p === t ? "COMPLETO" : p < t ? "INCOMPLETO" : "EXCESO", kgc: p * (r.longitud != null ? num(r.longitud) : num(it.longitud)) * num(it.kg_m) }; }
function resA(its) { let kt = 0, kc = 0, pend = 0, comp = 0; for (const it of its) { const e = estA(it); kt += kgTeo(it); kc += e.kgc; if (e.est === "PENDIENTE") pend++; else if (e.est === "COMPLETO") comp++; }
  return { kt, kc, p: kt ? kc / kt * 100 : 0, pend, comp, n: its.length }; }
function estH(it) { const rs = RH[it.id] || [], vc = rs.reduce((a, r) => a + num(r.volumen), 0), t = num(it.volumen);
  const bajo = rs.some((r) => (r.fc28 != null && num(r.fc28) < num(it.fc)) || (r.fc7 != null && num(r.fc7) < 0.65 * num(it.fc)));
  return { est: !rs.length ? "PENDIENTE" : vc >= 0.97 * t ? "FUNDIDO" : "PARCIAL", vc, bajo, rs }; }
function resH(its) { let vt = 0, vc = 0, vf = 0, pend = 0, fun = 0, al = 0; for (const it of its) { const e = estH(it), t = num(it.volumen); vt += t; vc += e.vc; if (e.bajo) al++;
  if (e.est === "PENDIENTE") pend++; else if (e.est === "FUNDIDO") { fun++; vf += t; } }
  return { vt, vc, p: vt ? vf / vt * 100 : 0, pend, fun, al, n: its.length }; }

/* ---------- elementos ---------- */
function elementos() {
  const m = new Map();
  const add = (it, k) => {
    const c = clave(it.elemento); let e = m.get(c);
    if (!e) { e = { el: c, eje: it.eje, tipo: it.tipo, grupo: it.grupo === "Vigas" ? "Losas" : it.grupo, a: [], h: [], codigos: new Set() }; m.set(c, e); }
    e[k].push(it); e.codigos.add(it.elemento);
    if (k === "h") { e.tipo = it.tipo; e.grupo = it.grupo; if (!e.eje || e.eje === "—") e.eje = it.eje; }
  };
  for (const it of A) add(it, "a");
  for (const it of H) add(it, "h");
  return [...m.values()].sort((x, y) => (GO[x.grupo] ?? 9) - (GO[y.grupo] ?? 9) || nat(x.tipo || "", y.tipo || "") || nat(x.el, y.el));
}
// Vínculo página ↔ elemento: el código aparece en el texto de la lámina, o el título nombra su tipo, su nivel o su grupo
function tieneCodigo(texto, c) {
  const t = texto || "", n = c.length; let i = t.indexOf(c);
  while (i >= 0) { const a = t[i - 1] || " ", b = t[i + n] || " "; if (!/[A-Za-z0-9\-]/.test(a) && !/[A-Za-z0-9(]/.test(b)) return true; i = t.indexOf(c, i + 1); }
  return false;
}
function paginasDe(e) {
  const out = [];
  for (const p of P) {
    const tit = (p.titulo || "").toUpperCase(); let por = "";
    if ([...e.codigos].some((c) => tieneCodigo(p.texto, c))) por = "código";
    else if (e.tipo && /COLUMNA/.test(tit) && new RegExp("\\b" + e.tipo + "\\b").test(tit)) por = "tipo";
    else if (/^LOSA /.test(e.el) && tit.includes("(" + e.el.slice(5) + ")")) por = "nivel";
    else if (e.el === "RAMPA" && /L[AÁ]MINA R-|RAMPA/.test(tit) && !/RESUMEN/.test(tit)) por = "rampa";
    else if (e.grupo === "Cimentación" && /L[AÁ]MINA C-1\b/.test(tit)) por = "planta";
    else if (e.grupo === "Muros" && /L[AÁ]MINA M-2\b/.test(tit)) por = "catálogo";
    if (por) out.push({ p, por });
  }
  return out;
}

/* ---------- render ---------- */
function render() {
  const m = $("#main");
  $("#top").hidden = !user;
  $("#dock").hidden = !(user && cargado && vista === "ficha");
  $("#btnVolver").hidden = vista !== "ficha";
  $("#estado").textContent = ocupado ? "Procesando…" : "";
  if (!user) { m.innerHTML = `<div class="empty"><b>Inicia sesión</b><span>Entra desde el menú de DLV.</span><a class="btn primary" href="/">Ir al menú</a></div>`; return; }
  if (!obraId) { m.innerHTML = `<div class="empty"><b>Sin obras asignadas.</b></div>`; return; }
  if (!cargado) { m.innerHTML = `<div class="empty">Cargando…</div>`; return; }
  if (faltan.includes("planos")) { m.innerHTML = `<div class="empty"><b>Falta activar Planos por elemento.</b><span>Ejecuta <b>supabase/planos.sql</b> en Supabase → SQL Editor y recarga.</span></div>`; return; }
  if (vista === "ficha" && elSel) m.innerHTML = vistaFicha();
  else {
    const tabs = `<div class="segtabs" role="tablist">
      <button type="button" role="tab" data-vista="lista" aria-selected="${vista === "lista"}">Elementos</button>
      <button type="button" role="tab" data-vista="laminas" aria-selected="${vista === "laminas"}">Láminas (${P.length})</button>
      ${esAdmin() ? `<button type="button" role="tab" data-vista="cargar" aria-selected="${vista === "cargar"}">Cargar láminas</button>` : ""}</div>`;
    m.innerHTML = tabs + (vista === "cargar" && esAdmin() ? vistaCargar() : vista === "laminas" ? vistaLaminas() : vistaLista());
  }
  pintar();
  renderVisor();
}
function vistaLista() {
  const els = elementos();
  if (!els.length) return `<div class="empty"><b>Esta obra todavía no tiene elementos.</b><span>Los elementos salen de las bases de Control de armado y Control de hormigón.</span></div>`;
  const grupos = uniq(els.map((e) => e.grupo)), q = filtro.q.toLowerCase();
  const lista = els.filter((e) => (!filtro.grupo || e.grupo === filtro.grupo) && (!q || (e.el + " " + (e.eje || "") + " " + (e.tipo || "")).toLowerCase().includes(q)));
  const cards = lista.map((e) => { const ra = resA(e.a), rh = resH(e.h), np = paginasDe(e).length;
    return `<button type="button" class="ar-card" data-el="${esc(e.el)}"><span class="ar-h"><b>${esc(e.el)}</b><span class="pill">${esc(e.tipo || "")}</span></span>
      <span class="ar-sub">${e.eje && e.eje !== "—" ? "Eje " + esc(e.eje) + " · " : ""}${esc(e.grupo || "")} · ${np ? np + " lámina" + (np > 1 ? "s" : "") : "sin lámina"}</span>
      ${e.a.length ? `<span class="pl-bar"><small>Armado</small><span class="meter"><i style="width:${Math.min(100, ra.p).toFixed(1)}%"></i></span><small>${pct(ra.p)}</small></span>` : ""}
      ${e.h.length ? `<span class="pl-bar"><small>Hormigón</small><span class="meter hm"><i style="width:${Math.min(100, rh.p).toFixed(1)}%"></i></span><small>${pct(rh.p)}</small></span>` : ""}</button>`; }).join("");
  return `<div class="ar-filtros"><label class="fld"><span>Grupo</span><select data-f="grupo"><option value="">Todos</option>${grupos.map((g) => `<option${g === filtro.grupo ? " selected" : ""}>${esc(g)}</option>`).join("")}</select></label>
    <label class="fld"><span>Buscar</span><input type="search" data-f="q" value="${esc(filtro.q)}" placeholder="Elemento, eje o tipo"></label></div>
    ${!P.length ? `<div class="note">Todavía no hay láminas cargadas en esta obra.${esAdmin() ? " Súbelas en la pestaña «Cargar láminas»." : ""}</div>` : ""}
    <div class="ar-grid">${cards || `<div class="empty">Ningún elemento coincide con el filtro.</div>`}</div>`;
}
function vistaFicha() {
  const e = elementos().find((x) => x.el === elSel);
  if (!e) return `<div class="empty"><b>No se encontró el elemento ${esc(elSel)}.</b></div>`;
  const ra = resA(e.a), rh = resH(e.h), pags = paginasDe(e), qs = (el) => `?obra=${encodeURIComponent(obraId)}&elemento=${encodeURIComponent(el)}`;
  const gA = new Map(); for (const it of [...e.a].sort((x, y) => ordNivel(x.nivel) - ordNivel(y.nivel) || x.orden - y.orden)) { const k = it.nivel + "|" + (it.tramo || ""); if (!gA.has(k)) gA.set(k, []); gA.get(k).push(it); }
  const elsA = uniq(e.a.map((i) => i.elemento));
  const comp = [...e.h].sort((x, y) => x.orden - y.orden || nat(x.componente, y.componente));
  return `<div class="ar-fh"><div><h1 class="ar-t">${esc(e.el)}</h1><span class="ar-sub">${esc(e.tipo || "—")}${e.eje && e.eje !== "—" ? " · eje " + esc(e.eje) : ""} · ${esc(e.grupo || "")}</span></div></div>
    <section class="pl-sec"><h3 class="h3n">Láminas${pags.length ? " (" + pags.length + ")" : ""}</h3>
      ${pags.length ? `<div class="pl-thumbs">${pags.map(({ p, por }) => `<button type="button" class="pl-th" data-ver="${p.id}"><img data-key="${esc(p.foto_key)}" alt="${esc(p.titulo || "Lámina")}"><span>${esc(p.titulo || "Página " + p.pagina)}</span><small>${esc(p.juego)} · pág. ${p.pagina} · por ${por}</small></button>`).join("")}</div>`
        : `<span class="code">No hay láminas vinculadas a este elemento.${esAdmin() ? " Cárgalas en «Cargar láminas»." : ""}</span>`}</section>
    <section class="pl-sec"><div class="pl-hd"><h3 class="h3n">Control de armado</h3>${elsA.map((x) => `<a class="btn sm primary" href="/armado${qs(x)}">${elsA.length > 1 ? "Abrir " + esc(x) : "Abrir y registrar"}</a>`).join("")}</div>
      ${e.a.length ? `<div class="ar-kpis pl-k"><div><small>kg teórico</small><b>${fx(ra.kt)}</b></div><div><small>kg colocado</small><b>${fx(ra.kc)}</b></div><div><small>Avance</small><b>${pct(ra.p)}</b></div><div><small>Marcas completas</small><b>${ra.comp}/${ra.n}</b></div></div>
        <div class="tblw"><table class="cmp ar-tb"><thead><tr><th>Nivel</th><th>Marcas</th><th>kg teórico</th><th>kg colocado</th><th>Avance</th></tr></thead><tbody>
        ${[...gA.values()].map((its) => { const s = resA(its); return `<tr><td>${esc(nomNivel(its[0].nivel))}${its[0].tramo ? ` <small class="ar-tr">${esc(its[0].tramo)}</small>` : ""}</td><td>${s.comp}/${s.n}</td><td>${fx(s.kt)}</td><td>${fx(s.kc)}</td>
          <td style="--p:${Math.min(100, s.p).toFixed(0)}%" class="mx">${pct(s.p)}</td></tr>`; }).join("")}</tbody></table></div>` : `<span class="code">Este elemento no está en la base de armado.</span>`}</section>
    <section class="pl-sec"><div class="pl-hd"><h3 class="h3n">Control de hormigón</h3>${e.h.length ? `<a class="btn sm primary" href="/hormigon${qs(e.h[0].elemento)}">Abrir y registrar</a>` : ""}</div>
      ${e.h.length ? `<div class="ar-kpis pl-k"><div><small>m³ teórico</small><b>${fx(rh.vt, 2)}</b></div><div><small>m³ colocado</small><b>${fx(rh.vc, 2)}</b></div><div><small>Avance</small><b>${pct(rh.p)}</b></div><div><small>Fundidos</small><b>${rh.fun}/${rh.n}</b></div></div>
        <div class="tblw"><table class="cmp ar-tb"><thead><tr><th>Nivel</th><th>Componente</th><th>f'c</th><th>m³ teórico</th><th>m³ colocado</th><th>Estado</th></tr></thead><tbody>
        ${comp.map((it) => { const s = estH(it); return `<tr><td>${esc(nomNivel(it.nivel))}</td><td>${esc(it.componente)}</td><td>${it.fc}</td><td>${fx(num(it.volumen), 2)}</td><td>${s.vc ? fx(s.vc, 2) : "—"}</td>
          <td><span class="ar-est ${s.est === "FUNDIDO" ? "completo" : s.est === "PARCIAL" ? "incompleto" : ""}${s.bajo ? " exceso" : ""}">${s.bajo ? "Resistencia baja" : s.est === "FUNDIDO" ? "Fundido" : s.est === "PARCIAL" ? "Parcial" : "Pendiente"}</span></td></tr>`; }).join("")}</tbody></table></div>` : `<span class="code">Este elemento no está en la base de hormigón.</span>`}</section>`;
}
function vistaLaminas() {
  if (!P.length) return `<div class="empty"><b>Todavía no hay láminas cargadas.</b>${esAdmin() ? `<span>Súbelas en «Cargar láminas».</span>` : ""}</div>`;
  const els = elementos(), juegos = uniq(P.map((p) => p.juego));
  return juegos.map((j) => `<section class="pl-sec"><div class="pl-hd"><h3 class="h3n">${esc(j)}</h3>${esAdmin() ? `<button class="btn sm ghost" type="button" data-borrarjuego="${esc(j)}">Quitar juego</button>` : ""}</div>
    <div class="pl-thumbs">${P.filter((p) => p.juego === j).map((p) => { const n = els.filter((e) => paginasDe(e).some((x) => x.p.id === p.id)).length;
      return `<button type="button" class="pl-th" data-ver="${p.id}"><img data-key="${esc(p.foto_key)}" alt="${esc(p.titulo || "")}"><span>${esc(p.titulo || "Página " + p.pagina)}</span><small>pág. ${p.pagina} · ${n} elemento${n === 1 ? "" : "s"}</small></button>`; }).join("")}</div></section>`).join("");
}

/* ---------- visor de lámina ---------- */
function renderVisor() {
  const v = $("#visor");
  if (!visor) { v.hidden = true; v.innerHTML = ""; document.body.style.overflow = ""; return; }
  const p = P.find((x) => x.id === visor.id); if (!p) { visor = null; return renderVisor(); }
  const lista = visor.lista, i = lista.indexOf(p.id);
  const els = elementos().filter((e) => paginasDe(e).some((x) => x.p.id === p.id));
  v.hidden = false; document.body.style.overflow = "hidden";
  v.innerHTML = `<div class="pl-vbar"><button class="btn sm" type="button" data-vcerrar="1">✕ Cerrar</button><b>${esc(p.titulo || "Página " + p.pagina)}</b><span class="sp"></span>
      <button class="btn sm ghost" type="button" data-vzoom="-1" aria-label="Alejar">−</button><span class="pl-z">${Math.round(visor.z * 100)} %</span><button class="btn sm ghost" type="button" data-vzoom="1" aria-label="Acercar">+</button>
      ${lista.length > 1 ? `<button class="btn sm ghost" type="button" data-vnav="-1"${i <= 0 ? " disabled" : ""}>‹</button><span class="pl-z">${i + 1}/${lista.length}</span><button class="btn sm ghost" type="button" data-vnav="1"${i >= lista.length - 1 ? " disabled" : ""}>›</button>` : ""}</div>
    <div class="pl-vimg"><img data-key="${esc(p.foto_key)}" style="width:${visor.z * 100}%" alt="${esc(p.titulo || "")}"></div>
    ${els.length ? `<div class="pl-vels"><small>Elementos en esta lámina:</small> ${els.slice(0, 60).map((e) => `<button class="lnk" type="button" data-el="${esc(e.el)}">${esc(e.el)}</button>`).join(" ")}${els.length > 60 ? " …" : ""}</div>` : ""}`;
  pintar();
}

/* ---------- imágenes ---------- */
const urlCache = {};
async function fotoURL(key) {
  if (urlCache[key]) return urlCache[key];
  const r = await fetch(`/api/fotos?obra=${encodeURIComponent(obraId)}&key=${encodeURIComponent(key)}`, { headers: { Authorization: "Bearer " + await token() } });
  if (!r.ok) throw new Error("foto");
  return (urlCache[key] = URL.createObjectURL(await r.blob()));
}
function pintar() { for (const img of document.querySelectorAll("img[data-key]")) { if (img.src) continue; fotoURL(img.dataset.key).then((u) => { img.src = u; }).catch(() => {}); } }

/* ---------- cargar láminas (PDF → imágenes por página) ---------- */
function vistaCargar() {
  const c = carga;
  return `<section class="obracard"><h3 class="h3n">Cargar láminas de ${esc(obra().nombre || "la obra")}</h3>
    <span class="code">Sube el PDF de láminas (por ejemplo «ARCUS_Laminas_Acero_Total.pdf» o el metrado de hormigón). Cada página se guarda como imagen y se vincula sola a los elementos cuyo código, tipo o nivel aparece en ella. Si vuelves a subir un PDF con el mismo nombre, reemplaza sus páginas.</span>
    <div class="grid2"><label class="fld"><span>PDF de láminas</span><input type="file" id="pdfFile" accept="application/pdf,.pdf"${ocupado ? " disabled" : ""}></label></div>
    ${c ? `<div class="kv2"><span>Archivo</span><b>${esc(c.nombre)}</b><span>Páginas</span><b>${c.total || "…"}</b><span>Procesadas</span><b>${c.hechas}</b></div>
      <div class="meter big"><i style="width:${c.total ? (c.hechas / c.total * 100).toFixed(1) : 0}%"></i></div>${c.msg ? `<span class="code">${esc(c.msg)}</span>` : ""}` : ""}
  </section>`;
}
let pdfjsP = null;
function pdfjs() {
  if (!pdfjsP) pdfjsP = new Promise((res, rej) => {
    const s = document.createElement("script"); s.src = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js";
    s.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js"; res(window.pdfjsLib); };
    s.onerror = () => rej(new Error("No se pudo cargar el lector de PDF")); document.head.appendChild(s);
  });
  return pdfjsP;
}
function lineas(tc) {
  const filas = new Map();
  for (const it of tc.items) { if (!it.str || !it.str.trim()) continue; const y = Math.round(it.transform[5] / 3); if (!filas.has(y)) filas.set(y, []); filas.get(y).push(it); }
  return [...filas.entries()].sort((a, b) => b[0] - a[0]).map(([, its]) => its.sort((a, b) => a.transform[4] - b.transform[4]).map((x) => x.str).join(" ").replace(/\s+/g, " ").trim());
}
const TITULO = /(L[AÁ]MINA\s+[A-Z]+-\d+.*|PLANILLA DE METRADOS.*|METRADO.*|PROGRAMA DE FUNDIDAS.*|RESUMEN.*|[ÍI]NDICE.*|DESPIECE POR MARCA.*|ORDEN DE PRODUCCI[ÓO]N.*)/i;
async function subirPDF(file) {
  if (ocupado) return;
  const nombre = file.name; ocupado = true; carga = { nombre, total: 0, hechas: 0, msg: "Leyendo el PDF…" }; render();
  try {
    const lib = await pdfjs();
    const doc = await lib.getDocument({ data: await file.arrayBuffer() }).promise;
    carga.total = doc.numPages; carga.msg = "Convirtiendo páginas en imágenes y subiéndolas…"; render();
    const filas = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const pg = await doc.getPage(n), v1 = pg.getViewport({ scale: 1 }), sc = Math.min(4, 2600 / Math.max(v1.width, v1.height)), vp = pg.getViewport({ scale: sc });
      const cv = document.createElement("canvas"); cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
      const cx = cv.getContext("2d"); cx.fillStyle = "#fff"; cx.fillRect(0, 0, cv.width, cv.height);
      await pg.render({ canvasContext: cx, viewport: vp }).promise;
      let blob = await new Promise((r) => cv.toBlob(r, "image/jpeg", 0.8));
      if (blob.size > 4.8 * 1024 * 1024) blob = await new Promise((r) => cv.toBlob(r, "image/jpeg", 0.55));
      const ls = lineas(await pg.getTextContent()), tit = (ls.find((l) => TITULO.test(l)) || ls[0] || "").match(TITULO)?.[0] || ls[0] || "";
      const r = await fetch(`/api/fotos?obra=${encodeURIComponent(obraId)}`, { method: "POST", body: blob, headers: { "Content-Type": "image/jpeg", Authorization: "Bearer " + await token() } });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "no se pudo subir la página " + n);
      filas.push({ obra_id: obraId, juego: nombre, pagina: n, titulo: tit.slice(0, 160), texto: ls.join("\n").slice(0, 20000), foto_key: j.key, w: cv.width, h: cv.height });
      carga.hechas = n; render(); cv.width = cv.height = 0;
    }
    const del = await sb.from("planos_paginas").delete().eq("obra_id", obraId).eq("juego", nombre); if (del.error) throw del.error;
    for (let i = 0; i < filas.length; i += 100) { const { error } = await sb.from("planos_paginas").insert(filas.slice(i, i + 100)); if (error) throw error; }
    toast(filas.length + " láminas cargadas."); carga = null; ocupado = false; vista = "laminas"; await cargar();
  } catch (e) { ocupado = false; if (carga) carga.msg = "Error: " + (e.message || e); toast("No se pudo cargar: " + (e.message || e)); render(); }
}
async function borrarJuego(j) {
  const { error } = await sb.from("planos_paginas").delete().eq("obra_id", obraId).eq("juego", j);
  if (error) return toast("No se pudo quitar: " + error.message);
  P = P.filter((p) => p.juego !== j); toast("Juego de láminas quitado."); render();
}

/* ---------- eventos ---------- */
function abrirVisor(id, lista) { visor = { id, lista: lista && lista.length ? lista : [id], z: 1 }; renderVisor(); }
document.addEventListener("input", (e) => {
  const t = e.target;
  if (t.dataset.f === "q") { filtro.q = t.value; clearTimeout(t._t); t._t = setTimeout(() => { const pos = t.selectionStart; render(); const n = document.querySelector('[data-f="q"]'); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (_) {} } }, 250); }
});
document.addEventListener("change", (e) => {
  const t = e.target;
  if (t.id === "obraSel") { obraId = t.value; try { localStorage.setItem("dlv-obra", obraId); } catch (_) {} vista = "lista"; elSel = ""; cargar(); return; }
  if (t.dataset.f === "grupo") { filtro.grupo = t.value; render(); return; }
  if (t.id === "pdfFile" && t.files[0]) { const f = t.files[0]; t.value = ""; subirPDF(f); }
});
document.addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.vista) { vista = b.dataset.vista; render(); return; }
  if (b.dataset.el) { elSel = b.dataset.el; vista = "ficha"; visor = null; render(); window.scrollTo(0, 0); return; }
  if (b.id === "btnVolver") { vista = "lista"; render(); return; }
  if (b.dataset.ver) {
    let lista = [];
    if (vista === "ficha") { const el = elementos().find((x) => x.el === elSel); lista = el ? paginasDe(el).map((x) => x.p.id) : []; }
    else { const p = P.find((x) => x.id === b.dataset.ver); lista = P.filter((x) => x.juego === (p && p.juego)).map((x) => x.id); }
    abrirVisor(b.dataset.ver, lista); return;
  }
  if (b.dataset.vcerrar) { visor = null; renderVisor(); return; }
  if (b.dataset.vzoom && visor) { visor.z = Math.max(1, Math.min(4, visor.z + (+b.dataset.vzoom) * 0.5)); renderVisor(); return; }
  if (b.dataset.vnav && visor) { const i = visor.lista.indexOf(visor.id) + (+b.dataset.vnav); if (visor.lista[i]) { visor.id = visor.lista[i]; visor.z = 1; renderVisor(); } return; }
  if (b.dataset.borrarjuego) { if (b.dataset.conf) borrarJuego(b.dataset.borrarjuego); else { b.dataset.conf = "1"; b.textContent = "¿Quitar todas sus láminas?"; } }
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && visor) { visor = null; renderVisor(); } });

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
  if (qs.get("elemento")) { elSel = clave(qs.get("elemento")); vista = "ficha"; }
  $("#obraSel").innerHTML = obras.length ? obras.map((o) => `<option value="${esc(o.id)}"${o.id === obraId ? " selected" : ""}>${esc(o.nombre)}</option>`).join("") : `<option value="">Sin obras asignadas</option>`;
  await cargar();
})();
})();

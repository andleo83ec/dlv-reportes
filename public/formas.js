// DLV Plataforma — Formas de doblado: lee la forma y las medidas de cada marca en el texto de las láminas de despiece
// (planos_paginas), las comprueba contra la longitud de corte de la planilla y las dibuja (SVG en pantalla, jsPDF en papel).
// Croquis: { t: recta|L|C|bayoneta|escalonada|doblada|estribo|vincha, i: pata izq., tr: [tramos], d: pata der. (cm),
//            ir, dr: retorno de la pata (C1/C2 o gancho de 180°; g180 si es gancho), tx: textos de los tramos, prom: largo promedio de la marca,
//            largos: [{ l: largo m, n: piezas, ...croquis }] cuando la marca tiene barras de varios largos (la fila lleva el promedio), pl: quiebre en planta,
//            fte: "tekla" si viene del modelo (no se reemplaza con las láminas), a, b, g: estribo/vincha, ok: comprobado, var: el largo no es el del croquis de la lámina, lam: página }
(function (raiz) {
"use strict";
const FORMA = "C \\(2 patas\\)|Doblada \\(bayoneta\\)|Doblada|Escalonada|Estribo|Recta|C|L";
const FILA = new RegExp("(?:^|\\s)(Mc\\.\\S+|E\\d+) (\\d+) (?:(" + FORMA + ")(?= ))?\\s*((?:\\d+x\\d+ )|(?:\\d\\d? ){1,2})?(\\d+\\.\\d\\d)(?: – (\\d+\\.\\d\\d))? ");
const PLAN = /(Mc\.\S+|E\d+) (LONGITUD\.|ESTRIBO|VINCHA) (\d+) [\d.]+(?: \d{3})? (\d+) (\d+\.\d\d)/;
const suma = (a) => a.reduce((s, x) => s + x, 0);

/* ---------- lectura de láminas ---------- */
// Cada fila trae los tramos en las líneas de arriba y las patas en la misma línea o en la de abajo. Se prueba a qué fila
// pertenece cada línea y se queda con el reparto que mejor cuadra con la longitud de corte.
function valorar(r, pre, post) {
  if (r.f === "Estribo") return [pre.length || post ? 50 * (pre.length + 1) : 0, {}];
  if (r.inl && post) return null;
  const patas = r.inl || post || []; let tr = [], cola = null;
  for (const q of pre) { if (q.length > 2) return null; tr.push(q[0]); if (q.length === 2) cola = q[1]; }
  tr.reverse(); if (r.tramos) tr = r.tramos.slice();
  if (!tr.length) return [200, { i: null, tr: [], d: null }];
  if (cola != null) tr.push(cola);
  let i = null, d = null; if (patas.length === 2) [i, d] = patas; else if (patas.length === 1) { if (cola != null) d = patas[0]; else i = patas[0]; }
  const tot = suma(tr) + suma(patas); let c = 0;
  if (tot < r.l0 * 100 - 2) c += 10 + Math.min(40, (r.l0 * 100 - tot) / 10);
  if (tot > r.l1 * 100 + 14) c += 10 + Math.min(40, (tot - r.l1 * 100) / 10);
  const debe = { Recta: 0, L: 1, C: 2, "C (2 patas)": 2 }[r.f]; if (debe != null) c += 6 * Math.abs(patas.length + tr.length - 1 - debe);
  if (r.f === "Doblada (bayoneta)" && patas.length !== 2) c += 60;
  if (patas.some((p) => p > 60)) c += 20;
  return [c, { i, tr, d }];
}
function repartir(seq, out) {
  const filas = []; let hueco = []; const huecos = [];
  for (const x of seq) if (x.r) { huecos.push(hueco); hueco = []; filas.push(x.r); } else hueco.push(x.n);
  huecos.push(hueco);
  let est = new Map([[0, [0, []]]]);
  filas.forEach((r, j) => { const nue = new Map();
    for (const [k, [c, sol]] of est) for (let a = 0; a <= Math.min(1, huecos[j + 1].length); a++) {
      const post = a ? huecos[j + 1][0] : null; if (post && post.length > 2) continue;
      const v = valorar(r, huecos[j].slice(k), post); if (!v) continue;
      if (!nue.has(a) || nue.get(a)[0] > c + v[0]) nue.set(a, [c + v[0], [...sol, v[1]]]);
    } est = nue; });
  const fin = [...est.values()].sort((a, b) => a[0] - b[0])[0]; if (!fin) return;
  filas.forEach((r, i) => out.push(Object.assign(r, fin[1][i])));
}
function leer(paginas) {
  const out = [];
  for (const { pagina, texto } of paginas) {
    const L = String(texto || "").split(/\r?\n/).map((l) => l.trim());
    if (/DESCRIPCIÓN \/ CROQUIS/.test(texto)) {                 // planillas de columnas
      L.forEach((l, k) => { const m = PLAN.exec(l); if (!m) return;
        const r = { m: m[1], diam: +m[3], f: m[2], l0: +m[5], l1: +m[5], lam: pagina }, ant = L[k - 1] || "", sig = L[k + 1] || "";
        if (r.f === "ESTRIBO") { const e = /gancho 2x(\d+) (\d+) x (\d+)/.exec(l) || /gancho 2x(\d+) (\d+) x (\d+)/.exec(ant); if (!e) return; r.est = [+e[2], +e[3], +e[1]]; }
        else if (r.f === "VINCHA") { const e = /2x(\d+)/.exec(l.split(m[1])[0] + "|" + ant + "|" + (L[k - 2] || "")); if (!e) return; r.est = [Math.round(r.l0 * 100 - 2 * e[1]), 0, +e[1]]; }
        else { const p = /^\d\d( \d\d)?$/.test(sig) ? sig.split(" ").map(Number) : []; if (!/^\d+$/.test(ant)) return; r.i = p[0] ?? null; r.d = p[1] ?? null; r.tr = [+ant]; if (Math.abs(+ant + suma(p) - r.l0 * 100) > 1.5) r.duda = true; }
        out.push(r); });
      continue;
    }
    if (!/Croquis \(cm\)/.test(texto)) continue;
    const conForma = /Forma Croquis/.test(texto), zap = /ZAPATAS/.test(texto), seq = []; let tramos = null, medida = null;
    for (const l of L) {
      if (/^\d+( \d+)?$/.test(l)) { seq.push({ n: l.split(" ").map(Number) }); continue; }
      if (/^\d+( \+ \d+)+$/.test(l)) { tramos = l.split(" + ").map(Number); continue; }
      const e = /^(\d+)x(\d+)$/.exec(l); if (e) { medida = [+e[1], +e[2]]; continue; }
      const m = FILA.exec(l); if (!m) continue;
      const r = { m: m[1], diam: +m[2], f: m[3] || (m[1][0] === "E" ? "Estribo" : zap || !conForma && /^Mc\.0/.test(m[1]) ? "C" : "Recta"), l0: +m[5], l1: +(m[6] || m[5]), inl: null, lam: pagina }, x = (m[4] || "").trim();
      if (x.includes("x")) r.est = x.split("x").map(Number); else if (x) r.inl = x.split(" ").map(Number);
      if (r.f === "Estribo" && !r.est) { if (!medida) continue; r.est = medida; }
      if (r.f === "Doblada") r.tramos = tramos;
      seq.push({ r });
    }
    repartir(seq, out);
  }
  return out;
}

/* ---------- asignación a la planilla ---------- */
const DESC = { 10: 3, 12: 3, 14: 3, 16: 4, 18: 4, 20: 5, 22: 5, 25: 6, 28: 7 };      // descuento por los 2 dobleces (cm), sale de las mismas láminas
const TIPO = { Recta: "recta", L: "L", C: "C", "C (2 patas)": "C", "Doblada (bayoneta)": "bayoneta", Escalonada: "escalonada", Doblada: "doblada" };
function croquis(it, filas) {
  const L = +it.longitud, cm = L * 100, cand = [];
  for (const r of filas) {
    if (L < r.l0 - 0.006 || L > r.l1 + 0.006) continue;
    const fijo = r.l1 - r.l0 < 0.006; let x;
    if (r.f === "ESTRIBO" || r.f === "Estribo") x = { t: "estribo", a: r.est[0], b: r.est[1], g: r.est[2] || null, ok: fijo };
    else if (r.f === "VINCHA") x = { t: "vincha", a: r.est[0], g: r.est[2], ok: fijo };
    else {
      const nb = (r.i != null) + (r.d != null), t = TIPO[r.f] || ["recta", "L", "C"][nb]; x = { t, i: r.i ?? null, tr: r.tr.slice(), d: r.d ?? null, ok: false };
      if (!r.tr.length || r.duda || t === "bayoneta" || t === "doblada" || r.tr.length > 1 || { recta: 0, L: 1, C: 2 }[t] !== nb) { if (!fijo) x.var = true; }
      else if (fijo) x.ok = true;
      else { const p = Math.round(cm + (DESC[it.diametro] ?? 4) * nb / 2 - (r.i || 0) - (r.d || 0)); if (Math.abs(p - r.tr[0]) <= Math.max(4, 0.15 * r.tr[0])) { x.ok = true; x.tr = [p]; } else x.var = true; }
    }
    if (!fijo && +it.piezas > 1 && it.grupo === "Losas") { x.prom = true; x.ok = false; x.var = true; }      // la planilla trae un solo largo promedio
    x.lam = r.lam; cand.push([x.ok ? 0 : 1, r.l1 - r.l0, x]);
  }
  if (!cand.length) return null;
  cand.sort((a, b) => a[0] - b[0] || a[1] - b[1]); const x = cand[0][2], firma = (c) => JSON.stringify([c.t, c.i, c.d, c.a, c.b]);
  if (x.ok && cand.some((c) => c[2].ok && firma(c[2]) !== firma(x))) { x.ok = false; x.var = true; }      // la misma marca sale con dos formas
  return x;
}
function asignar(items, filas) {
  const m = new Map(); for (const r of filas) { const k = r.m + "|" + r.diam; if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
  return items.filter((i) => i.diametro >= 6).map((i) => ({ id: i.id, croquis: croquis(i, m.get(i.marca + "|" + i.diametro) || []) })).filter((x) => x.croquis);
}

/* ---------- marcas con varios largos ---------- */
// La planilla de armado lleva una fila por marca (largo promedio); para cortar se abre en sus largos reales.
// Lo ya colocado no dice qué largo fue: se descuenta desde el más corto, así lo que falta nunca sale corto (parcial = avisar).
function desplegar(items, puestas) {
  const out = [];
  for (const i of items) {
    const ls = i.croquis && i.croquis.largos; if (!ls || !ls.length) { out.push(i); continue; }
    let q = Math.min(puestas[i.id] || 0, suma(ls.map((x) => x.n))); const parcial = q > 0 && q < suma(ls.map((x) => x.n));
    ls.slice().sort((a, b) => a.l - b.l).forEach(({ l, n, ...c }, k) => { const id = i.id + "#" + k, u = Math.min(q, n); q -= u; if (u) puestas[id] = u;
      out.push({ ...i, id, longitud: l, piezas: n, parcial, croquis: { i: null, d: null, ...c, ok: true, fte: i.croquis.fte } }); });
  }
  return out;
}
const rango = (i) => { const ls = i.croquis && i.croquis.largos; return ls && ls.length ? [Math.min(...ls.map((x) => x.l)), Math.max(...ls.map((x) => x.l))] : [+i.longitud, +i.longitud]; };

/* ---------- textos ---------- */
const NOMBRE = { recta: "Recta", L: "L", C: "C", bayoneta: "Bayoneta", escalonada: "Escalonada", doblada: "Doblada", traslape: "Con traslape", I: "I", estribo: "Estribo", vincha: "Vincha" };
// Bayoneta y escalonada se cortan en taller y el quiebre se dobla en obra (decisión de DLV): no quedan por confirmar
const enObra = (c) => !!c && !c.prom && ["bayoneta", "escalonada", "doblada", "traslape"].includes(c.t);
const pendiente = (c) => !c || (!c.ok && !enObra(c));
function nota(c) { if (!c) return "Sin croquis en las láminas"; if (c.prom) return "Largo promedio: no cortar todavía"; if (enObra(c)) return (c.pl ? "Quiebre en planta" : "Quiebre") + ": doblar en obra" + (c.var && c.lam ? " (ver lámina pág. " + c.lam + ")" : ""); if (c.ok) return ""; return (c.var ? "Confirmar forma y medidas" : "Confirmar el quiebre") + (c.lam ? " (lámina pág. " + c.lam + ")" : ""); }
// En las piezas por confirmar de largo variable no se escribe la medida del tramo mayor: la de la lámina es de otra pieza
function tramos(c) { if (c.tx) return c.tx; const may = Math.max(...c.tr); return c.tr.map((v) => c.var && v === may ? "?" : String(v)); }
function medidas(c) {
  if (!c) return ""; if (c.t === "estribo") return c.a + " x " + c.b + (c.g ? ", ganchos " + c.g : ""); if (c.t === "vincha") return c.a + ", ganchos " + c.g;
  const pt = (v, r) => v == null ? null : c.g180 ? "gancho 180°" : r ? v + " (retorno " + r + ")" : v;
  return [pt(c.i, c.ir), ...tramos(c), pt(c.d, c.dr)].filter((v) => v != null).join(" + ");
}

/* ---------- dibujo: líneas y textos en una caja de w x h ---------- */
function trazos(c, w, h, fs) {
  const P = [], T = []; if (!c) return { P, T };
  const tx = (s, x, y, a = "middle") => T.push({ s: String(s), x, y, a });
  if (c.t === "estribo") {
    const k = Math.min((w - fs * (c.g ? 13 : 5)) / c.a, (h - fs * 2.2) / c.b), aw = c.a * k, bh = c.b * k, x = (w - aw) / 2 - (c.g ? fs * 2 : 0), y = fs * 1.5 + (h - fs * 2.2 - bh) / 2, g = Math.min(aw, bh) * 0.28;
    P.push([[x, y], [x + aw, y], [x + aw, y + bh], [x, y + bh], [x, y]], [[x, y + g * 0.35], [x + g, y + g * 1.35]], [[x + g * 0.35, y], [x + g * 1.35, y + g]]);
    tx(c.a, x + aw / 2, y - fs * 0.4); if (c.g) tx("ganchos " + c.g, x + aw + fs * 0.5, y + bh / 2 + fs * 1.5, "start"); tx(c.b, x + aw + fs * 0.5, y + bh / 2 + fs * 0.35, "start"); return { P, T };
  }
  const m = fs * 2.2, x0 = m, x1 = w - m, y = h * 0.5, pata = h * 0.26;
  if (c.t === "vincha") { const g = h * 0.2; P.push([[x0 + g, y + g], [x0, y], [x1, y], [x1 - g, y + g]]); tx(c.a, w / 2, y - fs * 0.5); tx(c.g, x0 + g * 1.3, y + g + fs * 0.9); tx(c.g, x1 - g * 1.3, y + g + fs * 0.9); return { P, T }; }
  let pts, tt = tramos(c);
  if (c.t === "bayoneta") { const s = h * 0.13, q = (x1 - x0) * 0.12; pts = [[x0, y], [x0 + q, y], [x0 + q + s, y - s], [x1 - q - s, y - s], [x1 - q, y], [x1, y]]; tx(tt[0], w / 2, y - s - fs * 0.4); }
  else if (c.t === "traslape") { const s = h * 0.13, r = Math.min(0.8, Math.max(0.24, c.tr[0] / suma(c.tr))), xm = x0 + (x1 - x0) * r; pts = [[x0, y], [xm, y], [xm + s, y - s], [x1, y - s]]; tx(tt[0], (x0 + xm) / 2, y - fs * 0.4); tx(tt[1], (xm + s + x1) / 2, y - s - fs * 0.4); }
  else if (c.tr.length === 2) { const r = Math.min(0.75, Math.max(0.2, c.tr[0] / suma(c.tr))), xm = x0 + (x1 - x0) * r, s = h * 0.15; pts = [[x0, y], [xm, y], [x1, y - s]]; tx(tt[0], (x0 + xm) / 2, y - fs * 0.4); tx(tt[1], (xm + x1) / 2, y - s / 2 - fs * 0.6); }
  else { pts = [[x0, y], [x1, y]]; tx(tt.join(" + "), w / 2, y - fs * 0.4); }
  const fin = pts[pts.length - 1];
  const pg = c.g180 ? h * 0.17 : pata, rt = w * 0.07;
  if (c.i != null) { pts.unshift([x0, y + pg]); if (c.ir) pts.unshift([x0 + rt, y + pg]); if (c.g180) tx("180°", x0 + rt * 1.15, y + pg + fs * 0.35, "start"); else { tx(c.i, x0 - fs * 0.3, y + pata * 0.75, "end"); if (c.ir) tx(c.ir, x0 + rt * 1.15, y + pg + fs * 0.35, "start"); } }
  if (c.d != null) { const yd = fin[1] + pg; pts.push([x1, yd]); if (c.dr) pts.push([x1 - rt, yd]); if (c.g180) tx("180°", x1 - rt * 1.15, yd + fs * 0.35, "end"); else { tx(c.d, x1 + fs * 0.3, fin[1] + pata * 0.75, "start"); if (c.dr) tx(c.dr, x1 - rt * 1.15, yd + fs * 0.35, "end"); } }
  P.push(pts); return { P, T };
}
function svg(c, w = 170, h = 58) {
  const { P, T } = trazos(c, w, h, 11); if (!P.length) return "";
  return `<svg class="fo-c" viewBox="0 0 ${w} ${h}" role="img" aria-label="${NOMBRE[c.t]} ${medidas(c)}">${P.map((p) => `<polyline points="${p.map((q) => q.map((v) => v.toFixed(1)).join(",")).join(" ")}"${pendiente(c) ? ' stroke-dasharray="5 3"' : ""}/>`).join("")}${T.map((t) => `<text x="${t.x.toFixed(1)}" y="${t.y.toFixed(1)}" text-anchor="${t.a}">${t.s}</text>`).join("")}</svg>`;
}
function pdf(doc, c, x, y, w, h) {
  const { P, T } = trazos(c, w, h, 2.7); doc.setDrawColor(45, 45, 45); doc.setLineWidth(0.5); doc.setLineDashPattern(c && pendiente(c) ? [1.4, 0.9] : [], 0);
  for (const p of P) for (let i = 1; i < p.length; i++) doc.line(x + p[i - 1][0], y + p[i - 1][1], x + p[i][0], y + p[i][1]);
  doc.setLineDashPattern([], 0); doc.setFont("helvetica", "normal"); doc.setFontSize(7.4); doc.setTextColor(45, 45, 45);
  for (const t of T) doc.text(t.s, x + t.x, y + t.y, { align: { middle: "center", start: "left", end: "right" }[t.a] });
}
const api = { leer, asignar, desplegar, rango, nota, pendiente, medidas, svg, pdf, NOMBRE };
if (typeof module !== "undefined" && module.exports) module.exports = api; else raiz.Formas = api;
})(typeof window !== "undefined" ? window : globalThis);

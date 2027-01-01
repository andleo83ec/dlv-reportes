// DLV Plataforma — Motor de optimización de cortes de varilla (código propio de DLV, sin dependencias).
// Problema: sacar todas las piezas pedidas de varillas comerciales usando la menor cantidad posible.
// Método: 1) llena primero los retazos disponibles; 2) programación lineal con generación de patrones (Gilmore-Gomory)
// para el grueso del pedido; 3) las piezas sueltas que quedan se acomodan probando varios órdenes y se toma el mejor.
// Además calcula el mínimo teórico de varillas, para saber qué tan cerca quedó el plan. Mismo pedido = mismo plan.
(function (raiz) {
"use strict";
const mcd = (a, b) => { while (b) [a, b] = [b, a % b]; return a; };
function azar(s) { return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// Mayor relleno posible de «cap» con las piezas que quedan. Devuelve cuántas de cada largo.
function llenar(cap, w, queda, orden) {
  const de = new Int32Array(cap + 1).fill(-1), us = new Int32Array(cap + 1); de[0] = -2; let mejor = 0;
  for (const i of orden) {
    if (!(queda[i] > 0) || w[i] > cap) continue;
    us.fill(0);
    for (let c = w[i]; c <= cap; c++) if (de[c] === -1 && de[c - w[i]] !== -1 && us[c - w[i]] < queda[i]) { de[c] = i; us[c] = us[c - w[i]] + 1; if (c > mejor) mejor = c; }
    if (mejor === cap) break;
  }
  const p = new Map(); for (let c = mejor; c > 0;) { const i = de[c]; p.set(i, (p.get(i) || 0) + 1); c -= w[i]; }
  return p;
}
// Arma varillas una por una: fija la pieza más larga que queda y rellena el resto lo mejor posible.
function secuencial(cap, w, dem, rnd, tope) {
  const q = dem.slice(), idx = w.map((_, i) => i).sort((a, b) => w[b] - w[a]), pats = []; let n = 0;
  for (;;) {
    const may = idx.find((i) => q[i] > 0); if (may === undefined) return { pats, n };
    if (n >= tope) return null;
    q[may]--;
    const ord = rnd ? idx.map((i) => [i, w[i] * (0.55 + rnd())]).sort((a, b) => b[1] - a[1]).map((x) => x[0]) : idx;
    const p = llenar(cap - w[may], w, q, ord); q[may]++; p.set(may, (p.get(may) || 0) + 1);
    let veces = Infinity; for (const [i, c] of p) veces = Math.min(veces, Math.floor(q[i] / c));
    if (rnd) veces = Math.max(1, Math.ceil(veces * rnd()));
    for (const [i, c] of p) q[i] -= c * veces;
    pats.push({ p, n: veces }); n += veces;
  }
}
// Relajación lineal con generación de columnas. Devuelve patrones con cantidad fraccionaria y la cota inferior.
function lineal(cap, w, dem, limite) {
  const m = w.length, B = [], inv = [], x = [], cB = new Float64Array(m).fill(1);
  for (let i = 0; i < m; i++) { const k = Math.floor(cap / w[i]); B.push(new Map([[i, k]])); const f = new Float64Array(m); f[i] = 1 / k; inv.push(f); x.push(dem[i] / k); }
  let cota = 0; const y = new Float64Array(m), val = new Float64Array(cap + 1), de = new Int32Array(cap + 1);
  for (let it = 0; it < 40 * m + 200; it++) {
    y.fill(0); for (let r = 0; r < m; r++) { const f = inv[r]; for (let j = 0; j < m; j++) y[j] += cB[r] * f[j]; }
    val.fill(0); de.fill(-1);
    for (let i = 0; i < m; i++) { const v = y[i], a = w[i]; if (v <= 1e-9) continue; for (let c = a; c <= cap; c++) { const t = val[c - a] + v; if (t > val[c] + 1e-12) { val[c] = t; de[c] = i; } } }
    let z = 0, zp = 0; for (let i = 0; i < m; i++) { z += x[i]; zp += Math.max(0, y[i]) * dem[i]; }
    cota = Math.max(cota, zp / Math.max(1, val[cap]));           // cota de Farley: válida en cualquier iteración
    if (val[cap] <= 1 + 1e-7 || Date.now() > limite) break;
    const p = new Map(); for (let c = cap; c > 0 && de[c] >= 0;) { p.set(de[c], (p.get(de[c]) || 0) + 1); c -= w[de[c]]; }
    const d = new Float64Array(m); for (let r = 0; r < m; r++) { let s = 0; for (const [i, c] of p) s += inv[r][i] * c; d[r] = s; }
    let sal = -1, th = Infinity; for (let r = 0; r < m; r++) if (d[r] > 1e-9) { const t = x[r] / d[r]; if (t < th - 1e-12) { th = t; sal = r; } }
    if (sal < 0) break;
    const fs = inv[sal], pv = d[sal]; for (let j = 0; j < m; j++) fs[j] /= pv;
    for (let r = 0; r < m; r++) if (r !== sal && d[r] !== 0) { const f = inv[r], k = d[r]; for (let j = 0; j < m; j++) f[j] -= k * fs[j]; x[r] = Math.max(0, x[r] - k * th); }
    x[sal] = th; B[sal] = p;
  }
  return { pats: B.map((p, i) => ({ p, x: x[i] })), cota };
}

// piezas: [{ largo (m), cant, marca }] · op: { barra (m), perdida (mm por corte), minRetazo (m), retazos: [{ id, largo (m), cant }], ms }
function optimizar(piezas, op = {}) {
  const barra = Math.round((op.barra || 12) * 1000), perdida = Math.max(0, Math.round(op.perdida || 0)), minRet = Math.round((op.minRetazo ?? 1) * 1000);
  const t0 = Date.now(), lim = op.ms || 900;
  // el largo se redondea hacia arriba al centímetro: es la precisión con la que se corta en taller
  const mapa = new Map(), fuera = [];
  for (const z of piezas) {
    const mm = Math.ceil(Math.round(z.largo * 1000) / 10 - 1e-9) * 10, c = Math.round(z.cant);
    if (!(mm > 0) || !(c > 0)) continue;
    if (mm > barra) { fuera.push({ ...z, cant: c }); continue; }
    if (!mapa.has(mm)) mapa.set(mm, []); mapa.get(mm).push({ marca: z.marca || "", cant: c });
  }
  const L = [...mapa.keys()].sort((a, b) => b - a), dem = L.map((l) => mapa.get(l).reduce((s, x) => s + x.cant, 0));
  const total = L.reduce((s, l, i) => s + l * dem[i], 0), salida = [];
  // Cada pieza ocupa su largo + un corte; la última puede terminar justo en la punta, por eso la varilla «mide» un corte más.
  const poner = (p, n, largo, retazo) => {
    const cortes = [...p].sort((a, b) => L[b[0]] - L[a[0]]).map(([i, c]) => ({ i, largo: L[i] / 1000, cant: c }));
    const piezasMm = [...p].reduce((s, [i, c]) => s + L[i] * c, 0), nc = [...p.values()].reduce((a, b) => a + b, 0);
    const sobra = Math.max(0, largo - piezasMm - perdida * nc);
    salida.push({ n, largo: largo / 1000, retazo: retazo || null, cortes, sobra: sobra / 1000, reutilizable: sobra >= minRet && sobra > 0, usado: piezasMm / 1000 });
  };
  // 1) retazos, del más corto al más largo
  const q = dem.slice(), ord = L.map((_, i) => i);
  for (const r of (op.retazos || []).filter((r) => r.cant > 0).sort((a, b) => a.largo - b.largo)) {
    const mm = Math.floor(Math.round(r.largo * 1000) / 10 + 1e-9) * 10, g = [...L.map((l) => l + perdida)].reduce(mcd, mm + perdida) || 1;
    for (let k = 0; k < r.cant; k++) {
      const p = llenar((mm + perdida) / g, L.map((l) => (l + perdida) / g), q, ord); if (!p.size) break;
      for (const [i, c] of p) q[i] -= c;
      const u = salida[salida.length - 1], firma = (pp) => [...pp].sort((a, b) => a[0] - b[0]).join("|");
      if (u && u.retazo === r.id && u._f === firma(p)) u.n++; else { poner(p, 1, mm, r.id); salida[salida.length - 1]._f = firma(p); }
    }
  }
  // 2) varillas nuevas
  const viv = ord.filter((i) => q[i] > 0); let barras = 0, minimo = 0;
  if (viv.length) {
    const g = viv.reduce((a, i) => mcd(a, L[i] + perdida), barra + perdida), cap = (barra + perdida) / g, w = viv.map((i) => (L[i] + perdida) / g), d = viv.map((i) => q[i]);
    const lp = lineal(cap, w, d, t0 + lim); minimo = Math.ceil(Math.max(lp.cota, w.reduce((s, a, i) => s + a * d[i], 0) / cap) - 1e-6);
    let mejor = secuencial(cap, w, d, null, Infinity);
    const rnd = azar(20270101);
    for (const corte of [1, 0.999999]) {                            // parte entera del plan lineal + resto
      if (mejor.n <= minimo) break;
      const res = d.slice(), base = []; let nb = 0;
      for (const { p, x } of lp.pats) { let n = Math.floor(x + 1 - corte + 1e-7); for (const [i, c] of p) n = Math.min(n, Math.floor(res[i] / c)); if (n > 0) { base.push({ p, n }); nb += n; for (const [i, c] of p) res[i] -= c * n; } }
      for (let k = 0; k < 400 && mejor.n > minimo && (k < 12 || Date.now() < t0 + 2 * lim); k++) {
        const r = secuencial(cap, w, res, k ? rnd : null, mejor.n - nb - 1 >= 0 ? mejor.n - nb : 0);
        if (r && nb + r.n < mejor.n) mejor = { pats: base.concat(r.pats), n: nb + r.n };
      }
    }
    const junta = new Map();
    for (const { p, n } of mejor.pats) { const f = [...p].sort((a, b) => a[0] - b[0]).join("|"); if (junta.has(f)) junta.get(f).n += n; else junta.set(f, { p, n }); }
    for (const { p, n } of [...junta.values()].sort((a, b) => b.n - a.n)) poner(new Map([...p].map(([i, c]) => [viv[i], c])), n, barra);
    barras = mejor.n;
  }
  // marcas: se reparten en orden entre los patrones que llevan ese largo
  const cola = L.map((l) => mapa.get(l).map((x) => ({ ...x })));
  for (const s of salida) { delete s._f; for (const c of s.cortes) { let n = c.cant * s.n; c.marcas = []; while (n > 0) { const k = cola[c.i][0], t = Math.min(n, k.cant); c.marcas.push({ marca: k.marca, cant: t }); k.cant -= t; n -= t; if (!k.cant) cola[c.i].shift(); } delete c.i; } }
  const sin = L.reduce((s, l, i) => s + Math.ceil(dem[i] / Math.floor((barra + perdida) / (l + perdida))), 0);
  const metros = total / 1000, nuevas = salida.filter((s) => !s.retazo), ret = nuevas.reduce((s, x) => s + (x.reutilizable ? x.sobra * x.n : 0), 0);
  const usadoN = nuevas.reduce((s, x) => s + x.usado * x.n, 0), comprado = barras * barra / 1000;
  return { patrones: salida, varillas: barras, minimo, sinCombinar: sin, metros, comprado, retazos: ret, chatarra: Math.max(0, comprado - usadoN - ret), retazosUsados: salida.filter((s) => s.retazo).reduce((a, s) => a + s.n, 0),
    desperdicio: comprado ? (comprado - usadoN) / comprado : 0, fuera, ms: Date.now() - t0 };
}
const api = { optimizar };
if (typeof module !== "undefined" && module.exports) module.exports = api; else raiz.CortesMotor = api;
})(typeof window !== "undefined" ? window : globalThis);

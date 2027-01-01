// DLV Plataforma — Motor del comparador de planos (código propio de DLV). Trabaja en el navegador con los PDF abiertos por pdf.js.
//  1) empareja láminas por su contenido; 2) alinea cada dibujo usando los textos que se repiten en las dos versiones (sirve aunque
//  cambien el tamaño de hoja, la escala o la posición); 3) compara textos y cotas; 4) compara las líneas, con tolerancia al trazo.
(function (raiz) {
"use strict";
const norma = (s) => String(s).normalize("NFC").replace(/\s+/g, " ").trim();
function azar(s) { return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// Textos de una página con su centro, en puntos y con el origen arriba a la izquierda
async function textos(page) {
  const vp = page.getViewport({ scale: 1 }), tc = await page.getTextContent(), out = [];
  for (const it of tc.items) {
    const s = norma(it.str || ""); if (!s) continue;
    const t = it.transform, h = Math.hypot(t[2], t[3]) || it.height || 1, l = Math.hypot(t[0], t[1]) || 1, ux = t[0] / l, uy = t[1] / l, w = it.width || 0;
    const esq = [[0, 0], [w, 0], [0, h * 0.75], [w, h * 0.75]].map(([a, b]) => vp.convertToViewportPoint(t[4] + ux * a - uy * b, t[5] + uy * a + ux * b));
    const xs = esq.map((p) => p[0]), ys = esq.map((p) => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    out.push({ s, x: (x0 + x1) / 2, y: (y0 + y1) / 2, x0, y0, x1, y1, h });
  }
  for (let i = out.length - 1; i > 0; i--) { const a = out[i - 1], b = out[i]; if (/^[23]$/.test(b.s) && b.h < a.h * 0.85 && /m$/.test(a.s) && b.x0 - a.x1 < a.h && b.x0 > a.x0 && Math.abs(b.y - a.y) < a.h) { a.s += b.s === "2" ? "²" : "³"; a.x1 = Math.max(a.x1, b.x1); a.x = (a.x0 + a.x1) / 2; out.splice(i, 1); } }
  return { t: out, W: vp.width, H: vp.height };
}

// Parejas de láminas: se comparan los textos propios de cada una (los que no salen en todas las hojas)
function emparejar(A, B) {
  const df = new Map(), juegos = (L) => L.map((p) => new Set(p.t.map((x) => x.s)));
  const a = juegos(A), b = juegos(B); for (const s of [...a, ...b]) for (const k of s) df.set(k, (df.get(k) || 0) + 1);
  const N = a.length + b.length, peso = (k) => Math.log(1 + N / df.get(k)) - 0.69, sum = (s) => { let t = 0; for (const k of s) t += peso(k); return t; };
  const sa = a.map(sum), sb = b.map(sum), c = [];
  a.forEach((x, i) => b.forEach((y, j) => { let t = 0; for (const k of x) if (y.has(k)) t += peso(k); const d = sa[i] + sb[j] - t; c.push([d > 0 ? t / d : 0, i, j]); }));
  c.sort((x, y) => y[0] - x[0] || Math.abs(x[1] - x[2]) - Math.abs(y[1] - y[2])); const ua = new Set(), ub = new Set(), out = [];
  for (const [p, i, j] of c) if (p > 0.08 && !ua.has(i) && !ub.has(j)) { ua.add(i); ub.add(j); out.push({ a: i, b: j, p }); }
  // sin texto (planos escaneados): por orden
  const fa = a.map((_, i) => i).filter((i) => !ua.has(i)), fb = b.map((_, i) => i).filter((i) => !ub.has(i));
  for (const i of fa.slice()) if (!a[i].size) { const j = fb.find((k) => !b[k].size); if (j !== undefined) { out.push({ a: i, b: j, p: 0 }); fa.splice(fa.indexOf(i), 1); fb.splice(fb.indexOf(j), 1); } }
  for (const j of fb) out.push({ a: -1, b: j, p: 0 }); for (const i of fa) out.push({ a: i, b: -1, p: 0 });
  return out.sort((x, y) => (x.b < 0 ? 1e6 + x.a : x.b) - (y.b < 0 ? 1e6 + y.a : y.b));
}

// Transformaciones A→B (escala y traslado). Puede haber varias en una hoja: una por cada dibujo que se movió por su cuenta.
function alinear(A, B) {
  const tol = Math.max(B.W, B.H) * 0.0012, rnd = azar(7), por = (L) => { const m = new Map(); L.t.forEach((x, i) => { if (!m.has(x.s)) m.set(x.s, []); m.get(x.s).push(i); }); return m; };
  const ma = por(A), mb = por(B), usA = new Set(), usB = new Set(), partes = [];
  for (let vuelta = 0; vuelta < 8; vuelta++) {
    const cand = []; for (const [s, ia] of ma) { const jb = mb.get(s); if (!jb) continue; const x = ia.filter((i) => !usA.has(i)), y = jb.filter((j) => !usB.has(j)); if (x.length * y.length <= (partes.length ? 16 : 9)) for (const i of x) for (const j of y) cand.push([i, j, 1 / (x.length * y.length)]); }
    if (cand.length < 4) break;
    const acum = []; let tt = 0; for (const c of cand) acum.push((tt += c[2])); const toma = () => { const v = rnd() * tt; let a = 0, b = acum.length - 1; while (a < b) { const m = (a + b) >> 1; if (acum[m] < v) a = m + 1; else b = m; } return cand[a]; };
    const cuenta = (T) => { let n = 0; for (const [i, j, p] of cand) { const a = A.t[i], b = B.t[j]; if (Math.abs(a.x * T.s + T.x - b.x) < tol && Math.abs(a.y * T.s + T.y - b.y) < tol) n += p; } return n; };
    let mejor = null, mn = 0;
    for (let k = 0; k < 2500; k++) {
      const [i, j] = toma(), [u, v] = toma(); if (i === u || j === v) continue; const a = A.t[i], b = B.t[j], c = A.t[u], d = B.t[v], dx = c.x - a.x, dy = c.y - a.y, ex = d.x - b.x, ey = d.y - b.y, l = Math.hypot(dx, dy), m = Math.hypot(ex, ey);
      if (l < A.W * 0.04 || m < 1) continue; const s = m / l; if (s < 0.2 || s > 5 || Math.hypot(dx * s - ex, dy * s - ey) > tol * 1.5) continue;
      const T = { s, x: b.x - a.x * s, y: b.y - a.y * s }, n = cuenta(T) * (partes.some((q) => Math.abs(q.s / s - 1) < 0.0012) ? 1.6 : 1); if (n > mn) { mn = n; mejor = T; }
    }
    if (!mejor) break;
    for (let r = 0; r < 3; r++) {                                                     // ajuste fino por mínimos cuadrados
      const q = []; for (const [i, j] of cand) { const a = A.t[i], b = B.t[j]; if (Math.abs(a.x * mejor.s + mejor.x - b.x) < tol && Math.abs(a.y * mejor.s + mejor.y - b.y) < tol) q.push([a, b]); }
      if (q.length < 3) break; let mx = 0, my = 0, nx = 0, ny = 0; for (const [a, b] of q) { mx += a.x; my += a.y; nx += b.x; ny += b.y; } const n = q.length; mx /= n; my /= n; nx /= n; ny /= n;
      let u = 0, w = 0; for (const [a, b] of q) { u += (a.x - mx) * (b.x - nx) + (a.y - my) * (b.y - ny); w += (a.x - mx) ** 2 + (a.y - my) ** 2; } if (!w) break; const s = u / w; mejor = { s, x: nx - mx * s, y: ny - my * s };
    }
    // todos los textos que calzan con esta transformación, repetidos incluidos
    const pares = []; for (const [s, ia] of ma) { const jb = mb.get(s); if (!jb) continue; for (const i of ia) { if (usA.has(i)) continue; const a = A.t[i], x = a.x * mejor.s + mejor.x, y = a.y * mejor.s + mejor.y; let bj = -1, bd = tol * 1.5; for (const j of jb) if (!usB.has(j)) { const d = Math.hypot(B.t[j].x - x, B.t[j].y - y); if (d < bd) { bd = d; bj = j; } } if (bj >= 0) { pares.push([i, bj]); usB.add(bj); usA.add(i); } } }
    const dist = new Set(pares.map(([i]) => A.t[i].s)).size; if (pares.length < 6 || dist < 5) { for (const [i, j] of pares) { usA.delete(i); usB.delete(j); } break; }
    // se descartan los puntos lejanos sueltos para que la zona sea la del dibujo
    const xs = pares.map(([, j]) => B.t[j].x).sort((a, b) => a - b), ys = pares.map(([, j]) => B.t[j].y).sort((a, b) => a - b), c = (v, p) => v[Math.min(v.length - 1, Math.floor(v.length * p))], k = pares.length > 60 ? 0.005 : 0;
    partes.push({ ...mejor, n: pares.length, pares, x0: c(xs, k), x1: c(xs, 1 - k), y0: c(ys, k), y1: c(ys, 1 - k) });
  }
  return partes;
}

const NUM = /^[±+\-]?\d+([.,]\d+)?\s*(m[2²]?|%|cm|mm)?$/i, fuera = (q, x, y) => Math.hypot(Math.max(q.x0 - x, 0, x - q.x1), Math.max(q.y0 - y, 0, y - q.y1));
// Un dibujo lleva cotas y niveles; una nota o el rótulo llevan frases.
const esDibujo = (q, B) => q.n >= 9 && q.pares.filter(([, j]) => NUM.test(B.t[j].s)).length >= q.n * 0.3;
function dibujos(partes, B) { const l = []; for (const q of partes.filter((x) => esDibujo(x, B)).sort((a, b) => b.n - a.n)) { const ar = Math.max(1, (q.x1 - q.x0) * (q.y1 - q.y0)); if (!l.some((o) => Math.max(0, Math.min(o.x1, q.x1) - Math.max(o.x0, q.x0)) * Math.max(0, Math.min(o.y1, q.y1) - Math.max(o.y0, q.y0)) > ar * 0.5)) l.push(q); } return l; }
function cajaA(q, A) { const p = q.pares.map(([i]) => A.t[i]); return { x0: Math.min(...p.map((t) => t.x)), x1: Math.max(...p.map((t) => t.x)), y0: Math.min(...p.map((t) => t.y)), y1: Math.max(...p.map((t) => t.y)) }; }
const cerca = (L, x, y) => { let m = null, d = Infinity; for (const q of L) { const e = fuera(q.c || q, x, y); if (e < d - 1e-6) { d = e; m = q; } } return m && { q: m, d }; };

// Cambios de texto: cotas modificadas, textos agregados y eliminados, separando el dibujo del rótulo y las notas
function difTextos(A, B, partes) {
  const pa = new Set(), pb = new Set(); for (const q of partes) for (const [i, j] of q.pares) { pa.add(i); pb.add(j); }
  const dib = dibujos(partes, B), L = partes.map((q) => ({ ...q, c: cajaA(q, A) })), U = B.W / 2384, zona = (x, y) => { const c = cerca(dib, x, y); return !!c && c.d < 45 * U; };
  const a = [], b = [];
  A.t.forEach((t, i) => { if (pa.has(i)) return; const c = cerca(L, t.x, t.y), q = c ? c.q : { s: 1, x: 0, y: 0 }; a.push({ s: t.s, x: t.x * q.s + q.x, y: t.y * q.s + q.y, h: t.h * q.s, w: (t.x1 - t.x0) * q.s, al: (t.y1 - t.y0) * q.s }); });
  B.t.forEach((t, j) => { if (!pb.has(j)) b.push({ s: t.s, x: t.x, y: t.y, h: t.h, w: t.x1 - t.x0, al: t.y1 - t.y0 }); });
  const out = [], une = (r, ok, fn) => { const c = []; a.forEach((p, i) => { if (!p.u) b.forEach((q, j) => { if (!q.u) { const d = Math.hypot(p.x - q.x, p.y - q.y); if (d < r && ok(p, q)) c.push([d, i, j]); } }); }); c.sort((x, y) => x[0] - y[0]); for (const [d, i, j] of c) if (!a[i].u && !b[j].u) { a[i].u = b[j].u = 1; fn(a[i], b[j], d); } };
  une(6 * U, (p, q) => p.s === q.s, () => {});                                       // mismo texto, apenas corrido
  // mismo párrafo partido en otras líneas: se junta por cercanía y se compara la bolsa de palabras
  const pal = (l) => l.flatMap((t) => t.s.toLowerCase().split(/[\s:]+/)).filter(Boolean).sort().join(" "), letra = (t) => /[a-záéíóúñ]{2}/i.test(t.s);
  const grupos = (l) => { const g = []; for (const t of l) { if (t.u || !letra(t)) continue; const k = g.filter((c) => c.some((o) => Math.abs(o.x - t.x) < (o.w + t.w) / 2 + t.h * 1.2 && Math.abs(o.y - t.y) < (o.al + t.al) / 2 + t.h * 1.4)); const n = [t].concat(...k); for (const c of k) g.splice(g.indexOf(c), 1); g.push(n); } return g; };
  const gb = grupos(b); for (const g of grupos(a)) { const w = pal(g), i = gb.findIndex((h) => pal(h) === w); if (i >= 0) { for (const t of g) t.u = 1; for (const t of gb[i]) t.u = 1; gb.splice(i, 1); } }
  une(26 * U, (p, q) => p.s === q.s && zona(q.x, q.y), (p, q, d) => out.push({ tipo: "movido", a: p.s, b: q.s, x: q.x, y: q.y, w: q.w, al: q.al, zona: true }));
  une(12 * U, (p, q) => NUM.test(p.s) === NUM.test(q.s) && Math.abs(p.h - q.h) < 0.35 * q.h && (p.w > p.al) === (q.w > q.al) , (p, q) => out.push({ tipo: "cambiado", a: p.s, b: q.s, x: q.x, y: q.y, w: q.w, al: q.al, zona: zona(q.x, q.y) }));
  for (const t of a) if (!t.u) out.push({ tipo: "quitado", a: t.s, x: t.x, y: t.y, w: t.w, al: t.al, zona: zona(t.x, t.y) });
  for (const t of b) if (!t.u) out.push({ tipo: "nuevo", b: t.s, x: t.x, y: t.y, w: t.w, al: t.al, zona: zona(t.x, t.y) });
  return out;
}

// ---- líneas ----
const lienzo = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };
async function trazo(page, W, H, esc, T, umbral) {                                      // 1 donde hay tinta
  const c = lienzo(W, H), g = c.getContext("2d", { willReadFrequently: true }); g.fillStyle = "#fff"; g.fillRect(0, 0, W, H);
  await page.render({ canvasContext: g, viewport: page.getViewport({ scale: esc * T.s, offsetX: T.x * esc, offsetY: T.y * esc }), annotationMode: 0, background: "rgba(255,255,255,1)" }).promise;
  const out = new Uint8Array(W * H); for (let y = 0; y < H; y += 256) { const h = Math.min(256, H - y), d = g.getImageData(0, y, W, h).data; for (let i = 0, k = y * W; i < d.length; i += 4, k++) if (d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11 < umbral) out[k] = 1; }
  c.width = c.height = 0; return out;
}
function engordar(m, W, H, r) { const t = new Uint8Array(W * H), o = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) { let u = -1e9; const f = y * W; for (let x = 0; x < W; x++) { if (m[f + x]) u = x; if (x - u <= r) t[f + x] = 1; } u = 1e9; for (let x = W - 1; x >= 0; x--) { if (m[f + x]) u = x; if (u - x <= r) t[f + x] = 1; } }
  for (let x = 0; x < W; x++) { let u = -1e9; for (let y = 0, k = x; y < H; y++, k += W) { if (t[k]) u = y; if (y - u <= r) o[k] = 1; } u = 1e9; for (let y = H - 1, k = x + y * W; y >= 0; y--, k -= W) { if (t[k]) u = y; if (u - y <= r) o[k] = 1; } }
  return o; }
// quita manchas sueltas (suavizado del trazo) y deja las que forman líneas
function limpiar(m, W, H, min) { const vis = new Uint8Array(W * H), pila = new Int32Array(W * H); for (let i = 0; i < m.length; i++) { if (!m[i] || vis[i]) continue; let n = 0, p = 0; pila[n++] = i; vis[i] = 1; while (p < n) { const k = pila[p++], x = k % W; for (let dy = -W; dy <= W; dy += W) for (let dx = -1; dx <= 1; dx++) { const q = k + dy + dx, qx = x + dx; if (qx < 0 || qx >= W || q < 0 || q >= m.length || vis[q] || !m[q]) continue; vis[q] = 1; pila[n++] = q; } } if (n < min) for (let j = 0; j < n; j++) m[pila[j]] = 0; } return m; }

// Zonas con cambios: se juntan las líneas y los textos cercanos. Las líneas largas y finas (ejes, cortes, linderos) van aparte.
function zonas(R, dif, B) {
  const U = B.W / 2384, lado = 11 * U, nx = Math.ceil(B.W / lado), ny = Math.ceil(B.H / lado), q = new Float64Array(nx * ny), n = new Float64Array(nx * ny), px = lado * R.esc, tx = dif.filter((d) => d.zona && d.tipo !== "movido");
  for (let y = 0; y < R.H; y++) { const f = y * R.W, g = Math.min(ny - 1, Math.floor(y / px)) * nx; for (let x = 0; x < R.W; x++) { if (R.antes[f + x]) q[g + Math.min(nx - 1, Math.floor(x / px))]++; else if (R.ahora[f + x]) n[g + Math.min(nx - 1, Math.floor(x / px))]++; } }
  // tramos rectos largos de una celda de ancho
  const on = (i) => q[i] + n[i] > 4, linea = new Uint8Array(nx * ny), L = 26;
  const marca = (ini, paso, tot, lat) => { let a = -1, hue = 0, u = 0; for (let k = 0; k <= tot; k++) { const i = ini + k * paso, v = k < tot && on(i); if (v) { if (a < 0) a = k; u = k; hue = 0; } else if (a >= 0 && (++hue > 2 || k === tot)) { if (u - a >= L) for (let j = a; j <= u; j++) { const c = ini + j * paso; if (!(on(c - 2 * lat) || on(c + 2 * lat))) linea[c] = 1; } a = -1; hue = 0; } } };
  for (let x = 2; x < nx - 2; x++) marca(x, nx, ny, 1); for (let y = 2; y < ny - 2; y++) marca(y * nx, 1, nx, nx);
  const id = new Int32Array(nx * ny), out = []; tx.forEach((d) => { const i = Math.min(ny - 1, Math.max(0, Math.floor(d.y / lado))) * nx + Math.min(nx - 1, Math.max(0, Math.floor(d.x / lado))); (d.c = i), (linea[i] = 0); });
  const viva = (i) => on(i) || tx.some((d) => d.c === i), vivas = new Uint8Array(nx * ny); for (let i = 0; i < nx * ny; i++) vivas[i] = viva(i) ? 1 : 0;
  for (let i = 0; i < nx * ny; i++) { if (!vivas[i] || id[i]) continue; const l = linea[i], p = [i], z = out.length + 1; id[i] = z; for (let k = 0; k < p.length; k++) { const c = p[k], x = c % nx, y = (c - x) / nx, r = l ? 3 : 2; for (let b = Math.max(0, y - r); b <= Math.min(ny - 1, y + r); b++) for (let a = Math.max(0, x - r); a <= Math.min(nx - 1, x + r); a++) { const j = b * nx + a; if (vivas[j] && !id[j] && linea[j] === l) { id[j] = z; p.push(j); } } }
    const xs = p.map((c) => c % nx), ys = p.map((c) => Math.floor(c / nx)), t = tx.filter((d) => p.includes(d.c)); out.push({ x0: Math.min(...xs) * lado, y0: Math.min(...ys) * lado, x1: (Math.max(...xs) + 1) * lado, y1: (Math.max(...ys) + 1) * lado, quita: p.reduce((a, c) => a + q[c], 0) / R.esc / U, pone: p.reduce((a, c) => a + n[c], 0) / R.esc / U, textos: t, linea: !!l }); }
  // se descarta lo insignificante y se junta lo que quedó encimado
  let z = out.filter((o) => o.textos.length || o.quita + o.pone > 26), junto = true;
  while (junto) { junto = false; for (let i = 0; i < z.length && !junto; i++) for (let j = i + 1; j < z.length && !junto; j++) { const a = z[i], b = z[j]; if (a.linea || b.linea) continue; const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0), m = Math.min((a.x1 - a.x0) * (a.y1 - a.y0), (b.x1 - b.x0) * (b.y1 - b.y0)); if (w > 0 && h > 0 && w * h > m * 0.5) { z[i] = { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1), quita: a.quita + b.quita, pone: a.pone + b.pone, textos: a.textos.concat(b.textos), linea: false }; z.splice(j, 1); junto = true; } } }
  const nom = B.t.filter((t) => /[A-ZÁÉÍÓÚÑ]{4}|[a-záéíóúñ]{4}/.test(t.s) && !NUM.test(t.s) && !/^(ANTES|AHORA|ACCESO|CC\.|artificial|Ventilaci|iluminaci|natural|Circulaci|retiro|CONTIENE|ESCALA|ÁREA\s*:|TOTAL|BAÑO)/i.test(t.s));
  for (const o of z) { o.peso = o.quita + o.pone + o.textos.length * 14; const cx = (o.x0 + o.x1) / 2, cy = (o.y0 + o.y1) / 2; let m = null, d = 90 * U; for (const t of nom) { const e = fuera(o, t.x, t.y) + Math.hypot(t.x - cx, t.y - cy) * 0.15; if (e < d) { d = e; m = t; } }
    if (m) { const deb = B.t.find((t) => t !== m && Math.abs(t.x - m.x) < m.h * 1.5 && t.y - m.y > 0 && t.y - m.y < m.h * 1.9 && t.s.length <= 12 && Math.abs(t.h - m.h) < 0.5); o.cerca = m.s + (deb ? " " + deb.s : ""); } }
  return z.sort((a, b) => a.linea - b.linea || Math.round(a.y0 / (B.H / 9)) - Math.round(b.y0 / (B.H / 9)) || a.x0 - b.x0);
}

// Devuelve { W, H, esc, comun, antes, ahora } (máscaras) y las zonas con cambios, en puntos de la hoja B
async function comparar(pa, pb, A, B, partes, op = {}) {
  const esc = Math.min((op.ancho || 3600) / B.W, Math.sqrt((op.pixeles || 12e6) / (B.W * B.H))), W = Math.round(B.W * esc), H = Math.round(B.H * esc), U = B.W / 2384, um = op.umbral || 165;
  let dib = dibujos(partes, B); if (!dib.length) dib = partes.slice(0, 1); if (!dib.length) dib = [{ s: Math.min(B.W / A.W, B.H / A.H), x: 0, y: 0, x0: 0, y0: 0, x1: B.W, y1: B.H, n: 0, pares: [] }];
  const tb = await trazo(pb, W, H, esc, { s: 1, x: 0, y: 0 }, um), otras = partes.filter((q) => !dib.includes(q));
  const ta = new Uint8Array(W * H), de = new Uint8Array(W * H), C = 8;                     // a qué dibujo pertenece cada sitio de la hoja
  for (let y = 0; y < H; y += C) for (let x = 0; x < W; x += C) { const px = (x + C / 2) / esc, py = (y + C / 2) / esc, c = cerca(dib, px, py); if (!c || c.d > 60 * U || otras.some((q) => q.n >= 10 && fuera(q, px, py) < 4 * U && c.d > 0)) continue; const v = dib.indexOf(c.q) + 1; for (let j = y; j < Math.min(H, y + C); j++) de.fill(v, j * W + x, j * W + Math.min(W, x + C)); }
  const esca = []; for (const q of dib) { const g = esca.find((l) => Math.abs(l[0].s / q.s - 1) < 0.0005); if (g) g.push(q); else esca.push([q]); }
  for (let e = 0; e < esca.length; e++) {
    const g = esca[e];
    if (g.length === 1) { const m = await trazo(pa, W, H, esc, g[0], um), v = dib.indexOf(g[0]) + 1; for (let i = 0; i < m.length; i++) if (m[i] && de[i] === v) ta[i] = 1; }
    else {                                                                            // varios dibujos a la misma escala: se dibuja la hoja una vez y se corre cada uno
      const s = g[0].s, cs = g.map((q) => cajaA(q, A)), mg = 70 * U / s, x0 = Math.max(0, Math.min(...cs.map((c) => c.x0)) - mg), y0 = Math.max(0, Math.min(...cs.map((c) => c.y0)) - mg), x1 = Math.min(A.W, Math.max(...cs.map((c) => c.x1)) + mg), y1 = Math.min(A.H, Math.max(...cs.map((c) => c.y1)) + mg);
      const w = Math.ceil((x1 - x0) * esc * s), h = Math.ceil((y1 - y0) * esc * s), m = await trazo(pa, w, h, esc, { s, x: -x0 * s, y: -y0 * s }, um);
      for (const q of g) { const v = dib.indexOf(q) + 1, dx = Math.round((q.x + x0 * s) * esc), dy = Math.round((q.y + y0 * s) * esc); for (let y = Math.max(0, dy); y < Math.min(H, h + dy); y++) { const f = y * W, k = (y - dy) * w - dx; for (let x = Math.max(0, dx); x < Math.min(W, w + dx); x++) if (de[f + x] === v && m[k + x]) ta[f + x] = 1; } }
    }
    if (op.avance) op.avance((e + 1) / esca.length);
  }
  const r = Math.max(1, Math.round(1.1 * U * esc)), ga = engordar(ta, W, H, r), gb = engordar(tb, W, H, r), antes = new Uint8Array(W * H), ahora = new Uint8Array(W * H);
  for (let i = 0; i < ta.length; i++) { if (ta[i] && !gb[i]) antes[i] = 1; if (tb[i] && !ga[i] && de[i]) ahora[i] = 1; }
  const borra = (x0, y0, x1, y1) => { const a = Math.max(0, Math.floor((x0 - U) * esc)), b = Math.min(W, Math.ceil((x1 + U) * esc)), c = Math.max(0, Math.floor((y0 - U) * esc)), d = Math.min(H, Math.ceil((y1 + U) * esc)); for (let y = c; y < d; y++) { antes.fill(0, y * W + a, y * W + Math.max(a, b)); ahora.fill(0, y * W + a, y * W + Math.max(a, b)); } };
  for (const t of B.t) borra(t.x0, t.y0, t.x1, t.y1); for (const t of A.t) { const c = cerca(dib.map((q) => ({ ...q, c: q.pares.length ? cajaA(q, A) : { x0: 0, y0: 0, x1: A.W, y1: A.H } })), t.x, t.y); if (c && c.d < 70 * U / c.q.s) borra(t.x0 * c.q.s + c.q.x, t.y0 * c.q.s + c.q.y, t.x1 * c.q.s + c.q.x, t.y1 * c.q.s + c.q.y); }
  const min = Math.round(9 * U * esc); limpiar(antes, W, H, min); limpiar(ahora, W, H, min);
  return { W, H, esc, tinta: tb, previa: ta, antes, ahora, dib, zonas: zonas({ W, H, esc, antes, ahora }, op.textos || [], B) };
}
raiz.CompararMotor = { difTextos, comparar, esDibujo, textos, emparejar, alinear, azar, norma };
})(window);

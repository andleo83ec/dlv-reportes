// DLV Plataforma — Comparar planos: muestra qué cambió entre dos versiones de un juego de láminas en PDF. Los archivos se
// comparan en el propio equipo (no se suben). También se abre desde Planos y documentos con ?a=<revisión>&b=<revisión>.
// El cálculo está en comparar-motor.js.
(function () {
"use strict";
const $ = (s) => document.querySelector(s), C = window.CompararMotor;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pl = (n, a, b) => n + " " + (n === 1 ? a : b), hoy = () => { const d = new Date(); return String(d.getDate()).padStart(2, "0") + "/" + String(d.getMonth() + 1).padStart(2, "0") + "/" + d.getFullYear(); };
let toastT; function toast(m) { const t = $("#toast"); t.textContent = m; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 4500); }
const movil = matchMedia("(pointer:coarse)").matches, OP = movil ? { ancho: 3000, pixeles: 7e6 } : { ancho: 3800, pixeles: 11e6 };
const ROJO = [205, 40, 40], AZUL = [20, 85, 215], NUM = /^[±+\-]?\d+([.,]\d+)?\s*(m[2²]?|%|cm|mm)?$/i;
let sb = null, user = null, perfil = null, arch = { a: null, b: null }, doc = { a: null, b: null }, hojas = { a: [], b: [] }, pares = [], vista = "inicio", act = -1, R = null, modo = "cambios", sel = -1, ocupado = "", origen = "", P = { x: 0, y: 0, k: 1 }, orden = 0;

/* ---------- carga ---------- */
async function abrir(k) {
  const d = await pdfjsLib.getDocument({ data: new Uint8Array(await arch[k].arrayBuffer()), cMapUrl: "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/cmaps/", cMapPacked: true, standardFontDataUrl: "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/standard_fonts/" }).promise;
  doc[k] = d; hojas[k] = [];
  for (let i = 1; i <= d.numPages; i++) { estado(`Leyendo ${k === "a" ? "la versión anterior" : "la versión nueva"}: ${i} de ${d.numPages}`); const p = await d.getPage(i); hojas[k].push(await C.textos(p)); p.cleanup(); }
}
function estado(t) { ocupado = t; const e = $("#prog"); if (e && t) e.textContent = t; else render(); }
function titulo(h, n) {                                                            // nombre de la lámina: rótulo de la esquina o el que está sobre la escala
  if (!h) return "Lámina " + n; const e = h.t.find((t) => t.x0 < h.W * 0.06 && t.y0 < h.H * 0.06 && /[A-Za-zÁ-ú]{3}/.test(t.s)); if (e) return e.s;
  const l = h.t.filter((t) => /^ESC(ALA)?\b.*\d/i.test(t.s)).map((c) => h.t.filter((t) => t !== c && Math.abs(t.x0 - c.x0) < 12 && c.y - t.y > 0 && c.y - t.y < t.h * 3).sort((a, b) => b.y - a.y)[0]).filter(Boolean); return l.length ? [...new Set(l.map((t) => t.s))].slice(0, 2).join(", ") : "Lámina " + n;
}
async function iniciar() {
  if (!arch.a || !arch.b) return toast("Elige los dos archivos.");
  for (const k of ["a", "b"]) if (!/\.pdf$/i.test(arch[k].name)) return toast("Por ahora compara solo PDF. Exporta el plano a PDF e inténtalo de nuevo.");
  estado("Abriendo los archivos…");
  try { for (const k of ["a", "b"]) { try { await abrir(k); } catch (e) { console.error(e); throw new Error(e.name === "PasswordException" ? `«${arch[k].name}» tiene contraseña.` : `No se pudo leer «${arch[k].name}».`); } } }
  catch (e) { ocupado = ""; render(); return toast(e.message); }
  pares = C.emparejar(hojas.a, hojas.b).map((p) => ({ ...p, nombre: p.b >= 0 ? titulo(hojas.b[p.b], p.b + 1) : titulo(hojas.a[p.a], p.a + 1) }));
  vista = "lista"; ocupado = ""; render(); if (pares.length === 1 && pares[0].a >= 0 && pares[0].b >= 0) ver(0);
}

/* ---------- comparación de una lámina ---------- */
async function calcular(i) {
  const p = pares[i], A = hojas.a[p.a], B = hojas.b[p.b], pa = await doc.a.getPage(p.a + 1), pb = await doc.b.getPage(p.b + 1), partes = C.alinear(A, B), dif = C.difTextos(A, B, partes), r = await C.comparar(pa, pb, A, B, partes, { ...OP, textos: dif });
  pa.cleanup(); pb.cleanup(); const g = [], m = []; for (const z of r.zonas) (!z.linea && (z.peso >= 110 || z.textos.some((t) => !NUM.test(t.b || t.a || "") && (t.b || t.a || "").length > 3)) ? g : m).push(z);
  // si son demasiadas, las de menor peso pasan a detalles menores
  if (g.length > 24) { const c = g.map((z) => z.peso).sort((x, y) => y - x)[23]; for (let k = g.length - 1; k >= 0; k--) if (g[k].peso < c) m.push(g.splice(k, 1)[0]); }
  g.sort((x, y) => y.peso - x.peso);                                              // la 1 es la de mayor cambio
  p.res = { zonas: g, menores: m, rotulo: dif.filter((d) => !d.zona), alin: partes.length > 0, W: B.W, H: B.H, dib: r.dib.map((q) => ({ x0: q.x0, y0: q.y0, x1: q.x1, y1: q.y1 })) }; r.B = B; r.dif = dif; return r;
}
function pintar(r, m, res) {
  const c = document.createElement("canvas"); c.width = r.W; c.height = r.H; const g = c.getContext("2d"), h = 256;
  for (let y = 0; y < r.H; y += h) { const n = Math.min(h, r.H - y), I = g.createImageData(r.W, n), d = I.data; for (let i = y * r.W, k = 0, f = i + n * r.W; i < f; i++, k += 4) { let q = 255, v = null; if (m === "cambios") { if (r.ahora[i]) v = AZUL; else if (r.antes[i]) v = ROJO; else if (r.tinta[i]) q = 178; } else if (m === "antes" ? r.previa[i] : r.tinta[i]) { q = 60; if (m === "antes" ? r.antes[i] : r.ahora[i]) v = m === "antes" ? ROJO : AZUL; } if (v) { d[k] = v[0]; d[k + 1] = v[1]; d[k + 2] = v[2]; } else d[k] = d[k + 1] = d[k + 2] = q; d[k + 3] = 255; } g.putImageData(I, 0, y); }
  if (m !== "cambios") return c;
  for (const t of r.dif) { if (!t.zona || t.tipo === "movido") continue; const x = (t.x - t.w / 2) * r.esc, y = (t.y - t.al / 2) * r.esc, w = t.w * r.esc, a = t.al * r.esc; g.lineWidth = 2; g.globalAlpha = 0.16; g.fillStyle = t.tipo === "quitado" ? "#cd2828" : "#1455d7"; g.fillRect(x - 3, y - 3, w + 6, a + 6); g.globalAlpha = 1; if (t.tipo === "quitado") { const ver = a > w * 1.3; g.save(); g.translate(x + w / 2, y + a / 2); if (ver) g.rotate(-Math.PI / 2); g.font = `${Math.max(8, Math.min(w, a) * 0.95)}px Arial`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(t.a, 0, 0, ver ? a : w); g.restore(); } }
  g.lineWidth = Math.max(2, r.W / 1100); g.strokeStyle = "#d9730d"; res.zonas.forEach((z) => { g.beginPath(); const x = z.x0 * r.esc - 6, y = z.y0 * r.esc - 6, w = (z.x1 - z.x0) * r.esc + 12, a = (z.y1 - z.y0) * r.esc + 12; if (g.roundRect) g.roundRect(x, y, w, a, 10); else g.rect(x, y, w, a); g.stroke(); });
  return c;
}
async function ver(i) {
  const p = pares[i]; if (p.a < 0 || p.b < 0) return toast(p.a < 0 ? "Esta lámina solo está en la versión nueva." : "Esta lámina ya no está en la versión nueva.");
  act = i; sel = -1; modo = "cambios"; vista = "hoja"; R = null; const yo = ++orden; estado("Comparando " + p.nombre + "…"); scrollTo(0, 0); await new Promise((r) => setTimeout(r, 30));
  try { const r = await calcular(i); if (yo !== orden) return; R = r; ocupado = ""; render(); encuadrar(); } catch (e) { if (yo !== orden) return; console.error(e); ocupado = ""; vista = "lista"; render(); toast("No se pudo comparar esta lámina."); }
}
async function todas() { const yo = ++orden; for (let i = 0; i < pares.length; i++) { const p = pares[i]; if (p.res || p.a < 0 || p.b < 0) continue; estado(`Comparando ${p.nombre} (${i + 1} de ${pares.length})…`); await new Promise((r) => setTimeout(r, 20)); try { await calcular(i); } catch (e) { console.error(e); p.mal = true; } if (yo !== orden) return; } ocupado = ""; render(); }

/* ---------- descripción ---------- */
function sector(z, res) { const d = res.dib.find((q) => z.x0 < q.x1 + 60 && z.x1 > q.x0 - 60 && z.y0 < q.y1 + 60 && z.y1 > q.y0 - 60) || { x0: 0, y0: 0, x1: res.W, y1: res.H }, fx = ((z.x0 + z.x1) / 2 - d.x0) / (d.x1 - d.x0 || 1), fy = ((z.y0 + z.y1) / 2 - d.y0) / (d.y1 - d.y0 || 1); return "Parte " + (fy < 0.34 ? "superior" : fy > 0.66 ? "inferior" : "central") + (fx < 0.34 ? " izquierda" : fx > 0.66 ? " derecha" : ""); }
const nombreZ = (z, res) => z.cerca ? "Junto a " + z.cerca : sector(z, res);
const corta = (l, n) => l.slice(0, n).join(", ") + (l.length > n ? ` y ${l.length - n} más` : "");
function detalle(z) {
  const o = [], t = z.textos, es = (x) => NUM.test(x), c = t.filter((x) => x.tipo === "cambiado"), n = t.filter((x) => x.tipo === "nuevo"), q = t.filter((x) => x.tipo === "quitado");
  const eje = (v) => /^[A-Z]['’]?$|^\d{1,2}['’]$/.test(v), ej = (l, k) => [...new Set(l.map((x) => x[k]).filter(eje))];
  for (const [l, k, w] of [[n, "b", "Eje nuevo: "], [q, "a", "Eje eliminado o corrido: "]]) { const e = ej(l, k); if (e.length) o.push(w + e.join(", ")); }
  const cl = c.filter((x) => !es(x.b)), cn = c.filter((x) => es(x.b)), nl = [...new Set(n.filter((x) => !es(x.b) && !eje(x.b)).map((x) => x.b))], ql = [...new Set(q.filter((x) => !es(x.a) && !eje(x.a)).map((x) => x.a))];
  for (const x of cl.slice(0, 4)) o.push(`«${x.a}» pasa a «${x.b}»`); if (nl.length) o.push("Texto nuevo: " + corta(nl, 5)); if (ql.length) o.push("Texto eliminado: " + corta(ql, 5));
  if (cn.length) o.push("Cotas: " + corta(cn.map((x) => `${x.a} pasa a ${x.b}`), 5)); const nn = n.filter((x) => es(x.b)).map((x) => x.b), qn = q.filter((x) => es(x.a)).map((x) => x.a); if (nn.length) o.push("Cotas nuevas: " + corta(nn, 8)); if (qn.length) o.push("Cotas eliminadas: " + corta(qn, 8));
  const s = z.quita + z.pone; if (s > 26) o.push(z.quita < s * 0.12 ? "Se agregaron líneas" : z.pone < s * 0.12 ? "Se quitaron líneas" : "Se modificaron líneas"); return o;
}
function rotulo(l) { const o = []; for (const d of l.filter((x) => x.tipo === "cambiado" && x.a.length > 2)) o.push(`«${d.a}» pasa a «${d.b}»`); const n = l.filter((x) => x.tipo === "nuevo" && x.b.length > 3).map((x) => x.b), q = l.filter((x) => x.tipo === "quitado" && x.a.length > 3).map((x) => x.a); if (n.length) o.push("Texto nuevo: " + corta([...new Set(n)], 14)); if (q.length) o.push("Texto eliminado: " + corta([...new Set(q)], 14)); return o; }

/* ---------- pantalla ---------- */
function render() {
  const m = $("#main"); $("#top").hidden = !user; $("#dock").hidden = !user || !!ocupado || vista === "inicio"; $("#estado").textContent = "";
  if (!user) { m.innerHTML = `<div class="empty"><b>Inicia sesión</b><span>Entra desde el menú de DLV.</span><a class="btn primary" href="/">Ir al menú</a></div>`; return; }
  if (ocupado) { m.innerHTML = `<div class="empty"><b id="prog">${esc(ocupado)}</b></div>`; return; }
  if (vista === "inicio") { m.innerHTML = vInicio(); return; } if (vista === "lista") { m.innerHTML = vLista(); return; }
  m.innerHTML = vHoja(); const v = $("#visor"); if (v && R) { const c = pintar(R, modo, pares[act].res); c.id = "lienzo"; v.prepend(c); mover(); }
}
function vInicio() {
  const f = (k, t, d) => `<div class="cp-f"><span><b>${t}</b></span><small class="ar-sub">${arch[k] ? esc(arch[k].name) : d}</small><label class="btn"><input type="file" data-arch="${k}" accept="application/pdf,.pdf" hidden>${arch[k] ? "Cambiar archivo" : "Elegir PDF"}</label></div>`;
  return `<section class="obracard">${f("a", "Versión anterior", "El plano como estaba antes")}${f("b", "Versión nueva", "El plano actualizado")}<div class="ar-acc"><span class="sp"></span><button class="btn primary" type="button" data-a="iniciar"${arch.a && arch.b ? "" : " disabled"}>Comparar</button></div></section>
    <span class="code">Sirve con juegos completos: empareja las láminas aunque cambien el orden, el tamaño de hoja o la escala. Los archivos se comparan en este equipo y no se guardan.</span>`;
}
function vLista() {
  const f = pares.filter((p) => !p.res && !p.mal && p.a >= 0 && p.b >= 0).length;
  return `<h1 class="ar-t">${pl(pares.length, "lámina", "láminas")}</h1><span class="ar-sub">Anterior: ${esc(arch.a.name)}<br>Nueva: ${esc(arch.b.name)}</span>${f ? `<div class="ar-acc"><button class="btn primary" type="button" data-a="todas">Comparar todas</button></div>` : ""}
    <section class="obracard"><div>${pares.map((p, i) => `<button class="cp-h" type="button" data-ver="${i}"><span>${esc(p.nombre)}<small>${p.a < 0 ? "No estaba en la versión anterior" : p.b < 0 ? "No está en la versión nueva" : "Hoja " + (p.a + 1) + " anterior, hoja " + (p.b + 1) + " nueva"}</small></span><em class="${p.a < 0 || p.b < 0 ? "si" : p.res ? (p.res.zonas.length ? "si" : "no") : ""}">${p.a < 0 ? "Nueva" : p.b < 0 ? "Retirada" : p.mal ? "No se pudo" : p.res ? (p.res.zonas.length ? pl(p.res.zonas.length, "zona", "zonas") : p.res.menores.length ? "Detalles" : "Sin cambios") : "Ver"}</em></button>`).join("")}</div></section>`;
}
function vHoja() {
  const p = pares[act], s = p.res, rt = rotulo(s.rotulo);
  return `<div><h1 class="ar-t">${esc(p.nombre)}</h1><span class="ar-sub">${s.zonas.length ? pl(s.zonas.length, "zona con cambios", "zonas con cambios") : "Sin cambios importantes en el dibujo"}</span></div>
    ${s.alin ? "" : `<div class="note">No hay textos en común para alinear los dibujos (puede ser un plano escaneado). Se compararon las hojas una sobre otra, así que revisa el resultado con cuidado.</div>`}
    <div class="co-chips">${[["cambios", "Cambios"], ["antes", "Anterior"], ["ahora", "Nueva"]].map(([k, t]) => `<button type="button" data-modo="${k}" aria-pressed="${modo === k}">${t}</button>`).join("")}</div>
    <div class="cp-v" id="visor"><div id="marcas">${modo === "cambios" ? s.zonas.map((_, i) => `<button class="cp-n${sel === i ? " on" : ""}" type="button" data-z="${i}" aria-label="Zona ${i + 1}">${i + 1}</button>`).join("") : ""}</div><div class="cp-z"><button class="btn" type="button" data-a="menos" aria-label="Alejar">−</button><button class="btn" type="button" data-a="mas" aria-label="Acercar">+</button><button class="btn" type="button" data-a="todo">Todo</button></div></div>
    <div class="cp-ley"><span><i style="background:rgb(${ROJO})"></i>Estaba antes</span><span><i style="background:rgb(${AZUL})"></i>Es nuevo</span><span><i style="background:#b2b2b2"></i>Sin cambio</span></div>
    ${s.zonas.length ? `<section class="obracard"><div>${s.zonas.map((z, i) => `<button class="cp-l${sel === i ? " on" : ""}" type="button" data-z="${i}"><b>${i + 1}</b><span><strong>${esc(nombreZ(z, s))}</strong>${detalle(z).map((d) => `<small>${esc(d)}</small>`).join("")}</span></button>`).join("")}</div></section>` : ""}
    ${s.menores.length ? `<details class="sec"><summary><h2>Detalles menores y ejes</h2><span class="sum">${s.menores.length}</span></summary><div class="body"><span class="code">Cotas sueltas, líneas cortas y líneas largas como ejes, cortes o linderos.</span>${s.menores.filter((z) => z.textos.length || z.linea).slice(0, 40).map((z) => `<div><b>${esc(nombreZ(z, s))}</b><br><small class="ar-sub">${esc((z.linea ? ["Línea larga"] : []).concat(detalle(z)).join(". "))}</small></div>`).join("")}</div></details>` : ""}
    ${rt.length ? `<details class="sec"><summary><h2>Rótulo, notas y cuadros</h2></summary><div class="body">${rt.map((x) => `<span>${esc(x)}</span>`).join("")}</div></details>` : ""}`;
}

/* ---------- visor ---------- */
function mover() { const c = $("#lienzo"); if (!c || !R) return; c.style.transform = `translate(${P.x}px,${P.y}px) scale(${P.k})`; const s = pares[act].res; document.querySelectorAll("#marcas [data-z]").forEach((b) => { const z = s.zonas[+b.dataset.z]; b.style.left = P.x + z.x0 * R.esc * P.k + "px"; b.style.top = P.y + z.y0 * R.esc * P.k + "px"; }); }
function caja(x0, y0, x1, y1, mg) { const v = $("#visor"); if (!v || !R) return; const w = (x1 - x0) * R.esc, h = (y1 - y0) * R.esc, k = Math.min((v.clientWidth - mg * 2) / w, (v.clientHeight - mg * 2) / h, 2.5); P = { k, x: v.clientWidth / 2 - (x0 * R.esc + w / 2) * k, y: v.clientHeight / 2 - (y0 * R.esc + h / 2) * k }; mover(); }
function encuadrar() { const s = pares[act].res, ar = (q) => (q.x1 - q.x0) * (q.y1 - q.y0), g = Math.max(0, ...s.dib.map(ar)), d = s.dib.filter((q) => ar(q) >= g * 0.2); if (!d.length) d.push({ x0: 0, y0: 0, x1: s.W, y1: s.H }); caja(Math.min(...d.map((q) => q.x0)), Math.min(...d.map((q) => q.y0)), Math.max(...d.map((q) => q.x1)), Math.max(...d.map((q) => q.y1)), 14); }
function zoom(f, cx, cy) { const k = Math.min(6, Math.max(0.03, P.k * f)); P.x = cx - (cx - P.x) * k / P.k; P.y = cy - (cy - P.y) * k / P.k; P.k = k; mover(); }
const dedos = new Map();
document.addEventListener("pointerdown", (e) => { const v = e.target.closest && e.target.closest("#visor"); if (!v || e.target.closest("button")) return; dedos.set(e.pointerId, [e.clientX, e.clientY]); try { v.setPointerCapture(e.pointerId); } catch (_) {} });
document.addEventListener("pointermove", (e) => { const a = dedos.get(e.pointerId); if (!a) return; const n = [e.clientX, e.clientY]; if (dedos.size === 1) { P.x += n[0] - a[0]; P.y += n[1] - a[1]; dedos.set(e.pointerId, n); mover(); } else { const o = [...dedos].find(([k]) => k !== e.pointerId)[1], r = $("#visor").getBoundingClientRect(), d0 = Math.hypot(a[0] - o[0], a[1] - o[1]), d1 = Math.hypot(n[0] - o[0], n[1] - o[1]); dedos.set(e.pointerId, n); P.x += (n[0] - a[0]) / 2; P.y += (n[1] - a[1]) / 2; if (d0 > 5) zoom(d1 / d0, (n[0] + o[0]) / 2 - r.left, (n[1] + o[1]) / 2 - r.top); } });
for (const ev of ["pointerup", "pointercancel"]) document.addEventListener(ev, (e) => dedos.delete(e.pointerId));
document.addEventListener("wheel", (e) => { const v = e.target.closest && e.target.closest("#visor"); if (!v) return; e.preventDefault(); const r = v.getBoundingClientRect(); zoom(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top); }, { passive: false });

/* ---------- informe ---------- */
async function informe() {
  const yo = ++orden, antesV = vista, lista = vista === "hoja" ? [act] : pares.map((_, i) => i); await Membrete.cargando;
  const J = new window.jspdf.jsPDF({ orientation: "landscape", unit: "mm", format: "a3", compress: true }), M = 14, W = 392, LX = 292; let pg = 0, y = 0;
  const cab = (sub) => { if (pg) J.addPage(); y = Membrete.encabezado(J, { titulo: "CAMBIOS ENTRE VERSIONES DE PLANOS", sub, meta: [["FECHA", hoy()]], pagina: ++pg, izq: M, der: M + W }); };
  const tx = (s, x, yy, sz = 9, b = false, o) => { J.setFont("helvetica", b ? "bold" : "normal"); J.setFontSize(sz); J.text(s, x, yy, o); };
  const hacer = async () => {
    const im = [];
    for (const i of lista) { const p = pares[i]; if (p.a < 0 || p.b < 0 || p.mal) continue; estado(`Preparando el informe: ${p.nombre}…`); await new Promise((r) => setTimeout(r, 20)); let r; try { r = await calcular(i); } catch (e) { console.error(e); p.mal = true; continue; } if (yo !== orden) return false; const s = p.res;
      if (!s.zonas.length && lista.length > 1) continue; const d = s.dib.concat(s.zonas), x0 = Math.max(0, Math.min(...d.map((q) => q.x0)) - 30), y0 = Math.max(0, Math.min(...d.map((q) => q.y0)) - 30), x1 = Math.min(s.W, Math.max(...d.map((q) => q.x1)) + 30), y1 = Math.min(s.H, Math.max(...d.map((q) => q.y1)) + 30);
      const c = pintar(r, "cambios", s), w = (x1 - x0) * r.esc, h = (y1 - y0) * r.esc, k = Math.min(1, 3200 / w), q = document.createElement("canvas"); q.width = Math.round(w * k); q.height = Math.round(h * k); const g = q.getContext("2d"); g.imageSmoothingQuality = "high"; g.drawImage(c, x0 * r.esc, y0 * r.esc, w, h, 0, 0, q.width, q.height); im.push({ i, img: q.toDataURL("image/jpeg", 0.86), x0, y0, x1, y1 }); c.width = q.width = 0; }
    if (lista.length > 1) {
      cab("Resumen"); J.setTextColor(60, 60, 60); tx("Versión anterior: " + arch.a.name, M, y + 2); tx("Versión nueva: " + arch.b.name, M, y + 7); y += 13; J.setFillColor(236, 235, 231); J.rect(M, y, W, 7, "F"); tx("Lámina", M + 2, y + 4.8, 9, true); tx("Zonas con cambios", M + 150, y + 4.8, 9, true); tx("Principales", M + 190, y + 4.8, 9, true); y += 7;
      for (const p of pares) { const s = p.res, n = s && s.zonas.slice().sort((a, b) => b.peso - a.peso).slice(0, 4).map((z) => nombreZ(z, s)), ls = J.splitTextToSize(p.a < 0 ? "Lámina nueva" : p.b < 0 ? "No está en la versión nueva" : p.mal ? "No se pudo comparar" : n.length ? [...new Set(n)].join("; ") : s.menores.length ? "Solo detalles menores" : "Sin cambios en el dibujo", 198), h = Math.max(1, ls.length) * 4.2 + 2.8; if (y + h > Membrete.fin(J)) cab("Resumen"); J.setTextColor(60, 60, 60); tx(p.nombre, M + 2, y + 4.6); tx(s ? String(s.zonas.length) : "", M + 150, y + 4.6); ls.forEach((l, j) => tx(l, M + 190, y + 4.6 + j * 4.2)); J.setDrawColor(214, 214, 214); J.setLineWidth(0.15); J.line(M, y + h, M + W, y + h); y += h; }
    }
    for (const e of im) {
      const p = pares[e.i], s = p.res, sub = p.nombre + "  ·  " + arch.a.name + "  →  " + arch.b.name; cab(sub.replace("→", "a")); const top = y, fin = Membrete.fin(J), mw = LX - M - 6, mh = fin - top - 8, k = Math.min(mw / (e.x1 - e.x0), mh / (e.y1 - e.y0)), w = (e.x1 - e.x0) * k, h = (e.y1 - e.y0) * k; J.addImage(e.img, "JPEG", M, top, w, h, undefined, "FAST"); J.setDrawColor(200, 200, 200); J.setLineWidth(0.2); J.rect(M, top, w, h);
      s.zonas.forEach((z, j) => { const x = M + (z.x0 - e.x0) * k, yy = top + (z.y0 - e.y0) * k; J.setFillColor(217, 115, 13); J.circle(x, yy, 2.3, "F"); J.setTextColor(255, 255, 255); tx(String(j + 1), x, yy + 0.95, 7, true, { align: "center" }); });
      const ly = top + h + 4; J.setFillColor(...ROJO); J.rect(M, ly - 1.4, 7, 1.2, "F"); J.setFillColor(...AZUL); J.rect(M + 36, ly - 1.4, 7, 1.2, "F"); J.setTextColor(80, 80, 80); tx("Estaba antes", M + 9, ly, 8); tx("Es nuevo", M + 45, ly, 8);
      y = top + 2; let col = LX, an = M + W - LX, ini = y; s.zonas.forEach((z, j) => { J.setFont("helvetica", "normal"); J.setFontSize(8.4); const ls = detalle(z).flatMap((d) => J.splitTextToSize(d, an - 9)), al = 6 + ls.length * 3.7 + 1.5; if (y + al > fin) { if (an < 130 && col !== LX && col + an * 2 + 6 < M + W + 1) { col += an + 6; y = ini; } else { cab(sub.replace("→", "a")); y += 2; ini = y; an = (W - 12) / 3; col = M; } } J.setFillColor(217, 115, 13); J.circle(col + 2.6, y + 1.4, 2.6, "F"); J.setTextColor(255, 255, 255); tx(String(j + 1), col + 2.6, y + 2.5, 7.6, true, { align: "center" }); J.setTextColor(45, 45, 45); tx(J.splitTextToSize(nombreZ(z, s), an - 9)[0], col + 7.5, y + 2.6, 9.4, true); J.setTextColor(80, 80, 80); ls.forEach((l, q) => tx(l, col + 7.5, y + 6.8 + q * 3.7, 8.4)); y += al; });
    }
    return true;
  };
  let ok = false; try { ok = await hacer(); } finally { if (yo === orden) { ocupado = ""; vista = antesV; if (vista === "hoja") await ver(act); else render(); } } if (!ok) return;
  const name = ("Cambios de planos " + (lista.length === 1 ? pares[lista[0]].nombre : arch.b.name.replace(/\.pdf$/i, ""))).replace(/[^\p{L}\p{N} ._-]+/gu, " ").replace(/\s+/g, " ").trim() + ".pdf", file = new File([J.output("blob")], name, { type: "application/pdf" });
  if (navigator.canShare && navigator.canShare({ files: [file] })) navigator.share({ files: [file], title: name }).catch((e) => { if (e.name !== "AbortError") J.save(name); }); else J.save(name);
}

/* ---------- eventos ---------- */
document.addEventListener("change", (e) => { const k = e.target.dataset.arch; if (k && e.target.files[0]) { arch[k] = e.target.files[0]; render(); } });
const AC = { iniciar, todas, mas: () => { const v = $("#visor"); zoom(1.5, v.clientWidth / 2, v.clientHeight / 2); }, menos: () => { const v = $("#visor"); zoom(1 / 1.5, v.clientWidth / 2, v.clientHeight / 2); }, todo: encuadrar };
document.addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b || ocupado) return; const d = b.dataset;
  if (d.a) return AC[d.a](); if (d.ver) return ver(+d.ver); if (d.modo) { modo = d.modo; return render(); }
  if (d.z) { sel = +d.z; const z = pares[act].res.zonas[sel], m = Math.max(40, (z.x1 - z.x0) * 0.35, (z.y1 - z.y0) * 0.35); if (modo !== "cambios") modo = "cambios"; render(); caja(z.x0 - m, z.y0 - m, z.x1 + m, z.y1 + m, 10); $("#visor").scrollIntoView({ block: "center", behavior: "smooth" }); return; }
  if (b.id === "btnVolver") { orden++; R = null; if (vista === "hoja" && pares.length > 1) vista = "lista"; else if (origen) { location.href = origen; return; } else { vista = "inicio"; for (const k of ["a", "b"]) { if (doc[k]) doc[k].destroy(); doc[k] = null; } pares = []; } return render(); }
  if (b.id === "btnPDF") informe().catch((x) => { console.error(x); toast("No se pudo generar el informe."); });
});

/* ---------- arranque ---------- */
(async () => {
  try { pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js"; const cfg = await (await fetch("/api/config")).json(); if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) throw new Error("config"); sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey); }
  catch (_) { $("#main").innerHTML = `<div class="empty"><b>No se pudo abrir el comparador.</b><span>Revisa la conexión y recarga.</span></div>`; return; }
  const { data: { session } } = await sb.auth.getSession(); user = session ? session.user : null; if (!user) return render();
  const { data: pf } = await sb.from("perfiles").select("*").eq("id", user.id).maybeSingle(); perfil = pf || {}; $("#quien").textContent = perfil.nombre || user.email;
  const q = new URLSearchParams(location.search), ids = { a: q.get("a"), b: q.get("b") };
  if (ids.a && ids.b) { origen = "/cde" + (q.get("doc") ? "?doc=" + encodeURIComponent(q.get("doc")) : ""); estado("Descargando las dos revisiones…");
    try { for (const k of ["a", "b"]) { const { data: rv } = await sb.from("cde_revisiones").select("revision,archivo_nombre").eq("id", ids[k]).maybeSingle(), r = await fetch("/api/cde?rev=" + encodeURIComponent(ids[k]), { headers: { Authorization: "Bearer " + session.access_token } }); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "No se pudo descargar la revisión."); arch[k] = new File([await r.blob()], (rv ? "Rev. " + rv.revision + " " + rv.archivo_nombre : "revision") .replace(/(\.pdf)?$/i, ".pdf")); } }
    catch (e) { ocupado = ""; origen = ""; arch = { a: null, b: null }; render(); return toast(e.message); }
    return iniciar(); }
  render();
})();
})();

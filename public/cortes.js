// DLV Plataforma — Cortes de hierro: plan de corte de varillas con el menor desperdicio. Lee la planilla de Control de armado
// (armado_items) o una lista propia, usa primero los retazos de la obra y entrega el plan para taller en PDF y Excel.
// El cálculo está en cortes-motor.js; los planes y retazos en Supabase (cortes_planes, cortes_retazos — supabase/cortes.sql).
(function () {
"use strict";
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = (v) => { if (typeof v === "number") return v; const n = parseFloat(String(v ?? "").trim().replace(",", ".")); return isFinite(n) ? n : 0; };
const f0 = (n) => Math.round(n || 0).toLocaleString("es-EC"), f1 = (n) => (n || 0).toLocaleString("es-EC", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const f2 = (n) => (n || 0).toLocaleString("es-EC", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const hoy = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
const fmtF = (f) => { const [y, m, d] = String(f || "").slice(0, 10).split("-"); return d ? d + "/" + m + "/" + y : "—"; };
let toastT; function toast(m) { const t = $("#toast"); t.textContent = m; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 4200); }
const KGM = { 6: 0.222, 8: 0.395, 10: 0.617, 12: 0.888, 14: 1.208, 16: 1.578, 18: 1.998, 20: 2.466, 22: 2.984, 25: 3.853, 28: 4.834, 32: 6.313 };
const kgm = (d) => KGM[d] || d * d * 0.00617;
const NIVELES = ["CIM", "S3", "S2", "S1", "PB", "P1", "P2", "P3", "P4", "P5", "P6", "P7", "P8", "P9", "P10", "CUB"];

let sb = null, user = null, perfil = null, obras = [], obraId = "", items = [], puestas = {}, retazos = [], planes = [], sinTabla = false, cargado = false, ocupado = false, carga = 0;
let vista = "pedido", fuente = "planilla", sel = { grupo: [], nivel: [], d: [] }, pend = true, selM = new Set(), qM = "", verM = 40;
let op = { barra: "12", perdida: "0", minRetazo: "1", usarRet: true };
let lista = [{ d: "", largo: "", cant: "", marca: "" }], pegar = "", plan = null, nuevoRet = { d: "", largo: "", cant: "" }, conf = "";
const obra = () => obras.find((o) => o.id === obraId) || {};
const uniq = (a) => [...new Set(a)];
const ordNiv = (a, b) => { const i = NIVELES.indexOf(a), j = NIVELES.indexOf(b); return (i < 0 ? 99 : i) - (j < 0 ? 99 : j) || String(a).localeCompare(String(b), "es", { numeric: true }); };

/* ---------- datos ---------- */
async function todo(build) { const out = []; for (let i = 0; ; i += 1000) { const { data, error } = await build().range(i, i + 999); if (error) throw error; out.push(...(data || [])); if (!data || data.length < 1000) return out; } }
async function cargar() {
  const yo = ++carga, ob = obraId;
  items = []; puestas = {}; retazos = []; planes = []; plan = null; sinTabla = false; cargado = false; sel = { grupo: [], nivel: [], d: [] }; selM = new Set(); qM = ""; verM = 40; render();
  if (!ob) { cargado = true; return render(); }
  let it = [], pu = {}, falla = "";
  try {
    it = await todo(() => sb.from("armado_items").select("id,grupo,elemento,nivel,marca,diametro,longitud,piezas,kg_m,croquis").eq("obra_id", ob).order("id"));
    const rs = await todo(() => sb.from("armado_registros").select("item_id,piezas,creado").eq("obra_id", ob).order("creado", { ascending: false }).order("id"));
    for (const r of rs) if (!(r.item_id in pu)) pu[r.item_id] = num(r.piezas);
  } catch (e) { falla = "No se pudo leer la planilla de armado: " + (e.message || e); }
  let ret = [], pl = [], st = false;
  try {
    ret = await todo(() => sb.from("cortes_retazos").select("*").eq("obra_id", ob).order("diametro").order("longitud").order("id"));
    const q = await sb.from("cortes_planes").select("id,nombre,varillas,kg,cortado,creado,creado_por").eq("obra_id", ob).order("creado", { ascending: false }).limit(100); if (q.error) throw q.error; pl = q.data || [];
  } catch (_) { st = true; }
  if (yo !== carga) return;                                   // ya se cambió de obra
  items = Formas.desplegar(it, pu); puestas = pu; retazos = ret; planes = pl; sinTabla = st;
  if (!items.length && fuente !== "lista") fuente = "lista";
  cargado = true; render(); if (falla) toast(falla);
}
const faltan = (i) => Math.max(0, num(i.piezas) - (pend ? puestas[i.id] || 0 : 0));
// Ø menores a 6 mm son malla electrosoldada: no se cortan de varilla
const cortables = () => items.filter((i) => i.diametro >= 6);
const alcance = () => cortables().filter((i) => (!sel.grupo.length || sel.grupo.includes(i.grupo)) && (!sel.nivel.length || sel.nivel.includes(i.nivel)) && (!sel.d.length || sel.d.includes(i.diametro)));
const claveM = (i) => i.diametro + "|" + i.marca;
// Marcas del alcance: piezas por cortar, largos y elementos donde va cada una
function marcasAlcance() {
  const m = new Map();
  for (const i of alcance()) { const c = Math.round(faltan(i)); if (!c) continue; const k = claveM(i); let x = m.get(k); if (!x) m.set(k, x = { k, d: i.diametro, marca: i.marca, cant: 0, largos: new Set(), els: new Set(), croquis: i.croquis }); x.cant += c; x.largos.add(num(i.longitud)); x.els.add(i.elemento); }
  return [...m.values()].sort((a, b) => a.marca.localeCompare(b.marca, "es", { numeric: true }) || a.d - b.d);
}
const buscadas = () => { const q = qM.trim().toLowerCase(); return marcasAlcance().filter((x) => !q || x.marca.toLowerCase().includes(q) || [...x.els].some((e) => e.toLowerCase().includes(q))); };
const aCortar = () => fuente === "marcas" ? alcance().filter((i) => selM.has(claveM(i))) : alcance();
function pedido() {
  if (fuente === "lista") return lista.map((r) => ({ d: Math.round(num(r.d)), largo: num(r.largo), cant: Math.round(num(r.cant)), marca: r.marca.trim() })).filter((r) => r.d > 0 && r.largo > 0 && r.cant > 0);
  const m = new Map();
  for (const i of aCortar()) { const c = Math.round(faltan(i)); if (!c) continue; const k = i.diametro + "|" + i.marca + "|" + i.longitud; if (m.has(k)) m.get(k).cant += c; else m.set(k, { d: i.diametro, largo: num(i.longitud), cant: c, marca: i.marca }); }
  return [...m.values()];
}
// Piezas del plan con su croquis y los elementos donde van; se guarda con el plan para que el PDF no cambie después
function formasDe() {
  if (fuente === "lista") return [];
  const m = new Map();
  for (const i of aCortar()) { const c = Math.round(faltan(i)); if (!c) continue; const q = i.croquis || {}, k = [claveM(i), i.longitud, q.t, q.i, q.ir, q.d, q.dr].join("|"); let x = m.get(k); if (!x) m.set(k, x = { marca: i.marca, d: i.diametro, largo: num(i.longitud), cant: 0, croquis: i.croquis || null, els: {} }); x.cant += c; x.els[i.elemento] = (x.els[i.elemento] || 0) + c; }
  return [...m.values()].sort((a, b) => a.d - b.d || a.marca.localeCompare(b.marca, "es", { numeric: true }) || b.largo - a.largo);
}
const marcasElegidas = (n = 12) => { const a = marcasAlcance().filter((x) => selM.has(x.k)).map((x) => x.marca); return "Marcas " + a.slice(0, n).join(", ") + (a.length > n ? " y " + (a.length - n) + " más" : ""); };
const textoAlcance = () => fuente === "lista" ? "Lista propia" : [fuente === "marcas" ? marcasElegidas() : "", sel.grupo.join(", ") || "Todos los grupos", sel.nivel.join(", ") || "todos los niveles", sel.d.length ? sel.d.map((d) => "Ø" + d).join(", ") : "", pend ? "pendiente de colocar" : "planilla completa"].filter(Boolean).join(" · ");

/* ---------- cálculo ---------- */
async function calcular() {
  const ped = pedido(), barra = num(op.barra), perdida = num(op.perdida), minR = num(op.minRetazo);
  if (!ped.length) return toast(fuente === "lista" ? "Escribe al menos una fila con Ø, longitud y piezas." : fuente === "marcas" ? "Elige al menos una marca." : "No hay piezas pendientes con ese filtro.");
  if (!(barra >= 1 && barra <= 18)) return toast("La varilla debe medir entre 1 y 18 m.");
  if (perdida < 0 || perdida > 20) return toast("La pérdida por corte debe estar entre 0 y 20 mm.");
  if (!(minR >= 0.1 && minR < barra)) return toast("El retazo mínimo debe ser de al menos 0,10 m y menor que la varilla.");
  ocupado = true; render(); const yo = carga, res = [];
  for (const d of uniq(ped.map((p) => p.d)).sort((a, b) => a - b)) {
    await new Promise((r) => setTimeout(r, 15));
    res.push({ d, ...CortesMotor.optimizar(ped.filter((p) => p.d === d), { barra, perdida, minRetazo: minR, retazos: op.usarRet ? retazos.filter((r) => r.diametro === d).map((r) => ({ id: r.id, largo: num(r.longitud), cant: r.cantidad })) : [] }) });
  }
  ocupado = false; if (yo !== carga) return;
  plan = { id: "", formas: formasDe(), nombre: fuente === "lista" ? "Lista propia " + fmtF(hoy()) : fuente === "marcas" ? marcasElegidas(4) + " " + fmtF(hoy()) : (sel.grupo.join(", ") || "Todo") + (sel.nivel.length ? " " + sel.nivel.join(", ") : "") + " " + fmtF(hoy()), alcance: textoAlcance(), op: { barra, perdida, minRetazo: minR }, res, cortado: null, fecha: hoy() };
  vista = "plan"; conf = ""; render(); scrollTo(0, 0);
}
function totales(p) {
  const t = { varillas: 0, sin: 0, neto: 0, compra: 0, compraSin: 0, ret: 0, cha: 0, usados: 0, minimo: 0, fuera: 0 };
  for (const r of p.res) { const k = kgm(r.d); t.varillas += r.varillas; t.sin += r.sinCombinar; t.minimo += r.minimo; t.neto += r.metros * k; t.compra += r.comprado * k; t.compraSin += r.sinCombinar * p.op.barra * k; t.ret += r.retazos * k; t.cha += r.chatarra * k; t.usados += r.retazosUsados; t.fuera += r.fuera.length; }
  return t;
}

/* ---------- pantalla ---------- */
function render() {
  const m = $("#main"); $("#top").hidden = !user;
  $("#dock").hidden = !(user && cargado && vista === "plan" && plan); $("#btnVolver").hidden = false; $("#estado").textContent = "";
  if (!user) { m.innerHTML = `<div class="empty"><b>Inicia sesión</b><span>Entra desde el menú de DLV.</span><a class="btn primary" href="/">Ir al menú</a></div>`; return; }
  if (!obraId) { m.innerHTML = `<div class="empty"><b>Sin obras asignadas.</b></div>`; return; }
  if (!cargado) { m.innerHTML = `<div class="empty">Cargando…</div>`; return; }
  if (ocupado) { m.innerHTML = `<div class="empty"><b>Calculando los cortes…</b></div>`; return; }
  if (vista === "plan" && plan) { m.innerHTML = vPlan(); return; }
  const tab = (v, t) => `<button type="button" role="tab" data-vista="${v}" aria-selected="${vista === v}">${t}</button>`;
  m.innerHTML = `<div class="segtabs" role="tablist">${tab("pedido", "Qué cortar")}${tab("retazos", "Retazos")}${tab("planes", "Planes")}</div>` +
    (vista !== "pedido" && sinTabla ? `<div class="empty"><b>Falta activar los retazos y planes guardados.</b><span>Ejecuta <b>supabase/cortes.sql</b> en Supabase. Mientras tanto puedes calcular planes y bajarlos en PDF o Excel.</span></div>` : vista === "retazos" ? vRetazos() : vista === "planes" ? vPlanes() : vPedido());
}
function chips(k, vals, txt) { return `<div class="co-chips">${vals.map((v) => `<button type="button" data-chip="${k}" data-v="${esc(v)}" aria-pressed="${sel[k].includes(v)}">${esc(txt ? txt(v) : v)}</button>`).join("")}</div>`; }
function resumenPedido() { const p = pedido(); return p.length ? `<b>${f0(p.reduce((a, x) => a + x.cant, 0))}</b> piezas · <b>${f0(p.reduce((a, x) => a + x.cant * x.largo * kgm(x.d), 0))}</b> kg` : "Sin piezas por cortar"; }
function vMarcas() {
  const a = buscadas(), v = a.slice(0, verM), n = marcasAlcance().filter((x) => selM.has(x.k)).length;
  const largos = (s) => { const l = [...s].sort((x, y) => x - y); return l.length > 1 ? f2(l[0]) + " a " + f2(l[l.length - 1]) + " m" : f2(l[0]) + " m"; };
  return `<div class="ar-acc" style="margin:8px 0"><b>${f0(n)} elegida${n === 1 ? "" : "s"}</b><span class="sp"></span>${a.length ? `<button class="btn sm ghost" type="button" data-mtodas="1">Marcar ${f0(a.length)}</button>` : ""}${selM.size ? `<button class="btn sm ghost" type="button" data-mninguna="1">Limpiar</button>` : ""}</div>
    ${v.map((x) => { const e = [...x.els]; return `<label class="co-mk"><input type="checkbox" data-mk="${esc(x.k)}"${selM.has(x.k) ? " checked" : ""}><span class="co-mt"><b>${esc(x.marca)}</b> Ø${x.d}<br><small>${f0(x.cant)} piezas · ${largos(x.largos)}<br>${esc(e.slice(0, 3).join(", "))}${e.length > 3 ? " y " + (e.length - 3) + " más" : ""}</small></span>${Formas.svg(x.largos.size > 1 && x.croquis ? { ...x.croquis, var: x.croquis.t !== "estribo" && x.croquis.t !== "vincha" } : x.croquis)}</label>`; }).join("") || `<div class="empty">Ninguna marca pendiente coincide.</div>`}
    ${a.length > v.length ? `<div class="ar-acc" style="margin-top:8px"><button class="btn sm" type="button" data-mmas="1">Mostrar más (${f0(a.length - v.length)})</button></div>` : ""}`;
}
// Planes guardados antes de tener croquis: se arman con las marcas del plan y la planilla actual
function formasPlan() {
  if (plan.formas) return plan.formas;
  const m = new Map();
  for (const r of plan.res) for (const p of r.patrones) for (const c of p.cortes) for (const x of c.marcas) { if (!x.marca) continue; const k = r.d + "|" + x.marca + "|" + c.largo; if (!m.has(k)) { const i = items.find((q) => q.diametro === r.d && q.marca === x.marca && Math.abs(cmArriba(num(q.longitud)) - c.largo) < 0.001); m.set(k, { marca: x.marca, d: r.d, largo: c.largo, cant: 0, croquis: i ? i.croquis : null, els: {} }); } m.get(k).cant += x.cant; }
  return (plan.formas = [...m.values()].sort((a, b) => a.d - b.d || a.marca.localeCompare(b.marca, "es", { numeric: true })));
}
const textoEls = (f, max = 99) => { const a = Object.entries(f.els || {}); return a.slice(0, max).map(([e, c]) => e + (a.length > 1 ? " (" + f0(c) + ")" : "")).join(", ") + (a.length > max ? " y " + (a.length - max) + " más" : ""); };
const cmArriba = (l) => Math.ceil(Math.round(l * 1000) / 10 - 1e-9) / 100;      // mismo redondeo que el motor de cortes
const firmaF = (c) => c ? [c.t, c.i, c.ir, c.d, c.dr].map((v) => v ?? "").join("|") : "";
// Misma marca y mismo largo con dos formas: se dibuja la más numerosa y se avisa cuántas van de cada una
const notaF = (f) => [Formas.nota(f.croquis), f.fs && f.fs.length > 1 ? "Dos formas con este largo, en todo el plan: " + f.fs.map((x) => f0(x.n) + " " + (x.c ? Formas.NOMBRE[x.c.t] : "sin croquis") + " (" + Formas.medidas(x.c) + ")").join("; ") : ""].filter(Boolean).join(". ");
function buscarForma(d, marca, largo) {
  if (!plan._f) { plan._f = new Map(); for (const f of formasPlan()) { const k = f.d + "|" + f.marca + "|" + cmArriba(f.largo).toFixed(2), a = plan._f.get(k); if (!a) plan._f.set(k, { ...f, els: { ...f.els }, fs: [{ c: f.croquis, n: f.cant }] }); else { const g = a.fs.find((x) => firmaF(x.c) === firmaF(f.croquis)); if (g) g.n += f.cant; else a.fs.push({ c: f.croquis, n: f.cant }); a.cant += f.cant; for (const e in f.els) a.els[e] = (a.els[e] || 0) + f.els[e]; } } }
  return plan._f.get(d + "|" + marca + "|" + largo.toFixed(2));
}
// Piezas que salen de una varilla, en el orden de los cortes, con su forma y elementos
const avisoParcial = () => { const a = fuente === "lista" || !pend ? [] : uniq(aCortar().filter((i) => i.parcial && faltan(i)).map((i) => i.marca)); return a.length ? a.slice(0, 8).join(", ") + (a.length > 8 ? " y " + (a.length - 8) + " más" : "") + ": ya hay piezas colocadas y la marca tiene varios largos. Se descontaron las más cortas; comprueba en obra cuáles faltan." : ""; };
const avisoProm = () => { const a = formasPlan().filter((f) => f.croquis && f.croquis.prom); return a.length ? a.length + (a.length === 1 ? " marca tiene" : " marcas tienen") + " un solo largo promedio en la planilla (las barras reales miden distinto). El peso sirve; los cortes de esas marcas no." : ""; };
const piezasDe = (r, p) => p.cortes.flatMap((c) => c.marcas.filter((x) => x.marca).map((x) => ({ marca: x.marca, cant: x.cant, largo: c.largo, f: buscarForma(r.d, x.marca, c.largo) })));
const vDobleces = (r, p) => { const a = piezasDe(r, p).filter((z) => z.f); return a.length ? `<div class="co-fo">${a.map((z) => `<div><div class="co-ph"><b>${esc(z.marca)}</b><span>${f0(z.cant)} de ${f2(z.largo)} m</span></div>${Formas.svg(z.f.croquis)}<small>${esc(((e) => e.slice(0, 4).join(", ") + (e.length > 4 ? " y " + (e.length - 4) + " más" : ""))(Object.keys(z.f.els || {})))}${notaF(z.f) ? `<br><b${Formas.pendiente(z.f.croquis) ? ' class="rojo"' : ""}>${esc(notaF(z.f))}</b>` : ""}</small></div>`).join("")}</div>` : ""; };
// Cuadre con Control de armado: la malla no se corta de varilla, se muestra aparte con los mismos filtros
function vCuadre() {
  const en = items.filter((i) => (!sel.grupo.length || sel.grupo.includes(i.grupo)) && (!sel.nivel.length || sel.nivel.includes(i.nivel))), kgs = (a) => a.reduce((s, i) => s + faltan(i) * num(i.longitud) * (num(i.kg_m) || kgm(i.diametro)), 0);
  const ma = sel.d.length || fuente === "marcas" ? [] : en.filter((i) => i.diametro < 6); if (!ma.length) return items.some((i) => i.diametro < 6) ? `<span class="code">No se incluye la malla electrosoldada (menor a Ø6).</span>` : "";
  const v = kgs(alcance()), m = kgs(ma); return `<span class="code">Varilla <b>${f0(v)} kg</b> + malla electrosoldada <b>${f0(m)} kg</b> = <b>${f0(v + m)} kg</b> en Control de armado${pend ? " (sin lo ya colocado)" : ""}. La malla se compra en paneles y no entra en los cortes.</span>`;
}
function vPedido() {
  const c = cortables();
  let h = `<section class="obracard"><div class="co-chips"><button type="button" data-fuente="planilla" aria-pressed="${fuente === "planilla"}"${items.length ? "" : " disabled"}>Planilla de armado</button><button type="button" data-fuente="marcas" aria-pressed="${fuente === "marcas"}"${items.length ? "" : " disabled"}>Por marcas</button><button type="button" data-fuente="lista" aria-pressed="${fuente === "lista"}">Lista propia</button></div>`;
  if (fuente !== "lista") h += `<span class="co-l">Elementos (sin marcar = todos)</span>${chips("grupo", uniq(c.map((i) => i.grupo)).sort())}
    <span class="co-l">Niveles</span>${chips("nivel", uniq(c.filter((i) => !sel.grupo.length || sel.grupo.includes(i.grupo)).map((i) => i.nivel)).sort(ordNiv))}
    <span class="co-l">Diámetros</span>${chips("d", uniq(c.map((i) => i.diametro)).sort((a, b) => a - b), (d) => "Ø" + d)}
    <label class="chk" style="margin-top:12px"><input type="checkbox" id="pend"${pend ? " checked" : ""}>Solo lo que falta colocar según Control de armado</label>
    <div id="cuadre">${vCuadre()}</div>${fuente === "marcas" ? `<label class="fld" style="margin-top:12px"><span>Buscar marca o elemento</span><input type="search" id="qM" value="${esc(qM)}" placeholder="Ej.: E101, Mc.213, CH07"></label><div id="listaM">${vMarcas()}</div>` : ""}`;
  else h += `${items.length ? "" : `<span class="code">Esta obra no tiene planilla en Control de armado. Escribe la lista aquí.</span>`}
    <div class="tblw" style="margin-top:10px"><table class="cmp co-t"><thead><tr><th>Ø mm</th><th>Largo m</th><th>Piezas</th><th>Marca</th><th></th></tr></thead><tbody>${lista.map((r, i) => `<tr>${[["d", "numeric"], ["largo", "decimal"], ["cant", "numeric"], ["marca", "text"]].map(([k, im]) => `<td><input type="text" inputmode="${im}" data-li="${i}" data-k="${k}" value="${esc(r[k])}" aria-label="${k} fila ${i + 1}"></td>`).join("")}<td><button class="x" type="button" data-delfila="${i}" aria-label="Quitar fila">×</button></td></tr>`).join("")}</tbody></table></div>
    <div class="ar-acc" style="margin-top:8px"><button class="btn sm" type="button" data-masfila="1">Agregar fila</button></div>
    <label class="fld" style="margin-top:10px"><span>O pega desde Excel: Ø, largo, piezas, marca</span><textarea id="pegar" rows="3">${esc(pegar)}</textarea></label>
    <div class="ar-acc" style="margin-top:6px"><button class="btn sm" type="button" data-pegar="1">Cargar lo pegado</button></div>`;
  const nr = retazos.reduce((a, r) => a + r.cantidad, 0);
  return h + `</section><section class="obracard"><div class="grid2">
    <label class="fld"><span>Largo de la varilla (m)</span><input type="text" inputmode="decimal" data-op="barra" value="${esc(op.barra)}"></label>
    <label class="fld"><span>Guardar retazos desde (m)</span><input type="text" inputmode="decimal" data-op="minRetazo" value="${esc(op.minRetazo)}"></label>
    <label class="fld"><span>Pérdida por corte (mm)</span><input type="text" inputmode="decimal" data-op="perdida" value="${esc(op.perdida)}"></label></div>
    <span class="code">Con cizalla la pérdida es 0; con disco, unos 3 mm.</span>
    ${nr ? `<label class="chk" style="margin-top:8px"><input type="checkbox" id="usarRet"${op.usarRet ? " checked" : ""}>Usar primero los ${f0(nr)} retazos de la obra</label>` : ""}</section>
    ${avisoParcial() ? `<div class="note">${esc(avisoParcial())}</div>` : ""}<div class="ar-acc"><span id="resPed">${resumenPedido()}</span><span class="sp"></span><button class="btn primary" type="button" data-calcular="1">Calcular cortes</button></div>`;
}
const marcasTxt = (c) => { const a = c.marcas.filter((x) => x.marca); return a.length ? a.map((x) => esc(x.marca) + (a.length > 1 ? " ×" + f0(x.cant) : "")).join(", ") : ""; };
function vPlan() {
  const t = totales(plan), ahorro = t.compraSin - t.compra;
  const bloques = plan.res.map((r) => `<details class="sec"${plan.res.length === 1 ? " open" : ""}><summary><span class="num">${f0(r.varillas)}</span><h2>Ø${r.d}</h2><span class="sum">${r.patrones.length === 1 ? "1 tipo de corte" : r.patrones.length + " tipos de corte"} · sobra ${f1(r.desperdicio * 100)} %</span></summary><div class="body">
    ${r.patrones.map((p) => `<div class="co-p"><div class="co-ph"><span><b>${f0(p.n)}</b> ${p.retazo ? "retazo" + (p.n > 1 ? "s" : "") + " de " + f2(p.largo) + " m" : "varilla" + (p.n > 1 ? "s" : "")}</span><span>${p.sobra > 0.0005 ? (p.reutilizable ? "retazo " : "sobra ") + f2(p.sobra) + " m" : "sin sobra"}</span></div>
      <div class="co-b">${p.cortes.map((c) => Array.from({ length: c.cant }, () => `<i style="width:${(c.largo / p.largo * 100).toFixed(2)}%">${c.largo / p.largo > 0.09 ? f2(c.largo) : ""}</i>`).join("")).join("")}${p.sobra > 0.0005 ? `<i class="${p.reutilizable ? "ret" : "cha"}" style="flex:1"></i>` : ""}</div>
      <div class="co-m">${p.cortes.map((c) => `${c.cant} de ${f2(c.largo)} m${marcasTxt(c) ? " (" + marcasTxt(c) + ")" : ""}`).join(" + ")}</div>${vDobleces(r, p)}</div>`).join("")}</div></details>`).join("");
  const fuera = plan.res.flatMap((r) => r.fuera.map((x) => `Ø${r.d} ${x.marca || ""} de ${f2(x.largo)} m (${f0(x.cant)})`));
  return `<div class="ar-fh"><div><h1 class="ar-t">${esc(plan.nombre)}</h1><span class="ar-sub">${esc(plan.alcance)} · varilla de ${f2(plan.op.barra)} m</span></div></div>
    ${avisoProm() ? `<div class="note"><b>No cortar todavía:</b> ${esc(avisoProm())}</div>` : ""}
    ${fuera.length ? `<div class="note"><b>No caben en la varilla y quedaron fuera:</b> ${fuera.map(esc).join("; ")}. Hay que dividirlas con traslape.</div>` : ""}
    <div class="co-res"><div><small>Varillas a comprar</small><b>${f0(t.varillas)}</b></div><div><small>Hierro a comprar</small><b>${f0(t.compra)} kg</b></div><div><small>Chatarra</small><b>${f0(t.cha)} kg</b></div><div><small>Retazos que quedan</small><b>${f0(t.ret)} kg</b></div></div>
    <span class="code">${ahorro > 0.5 ? `Ahorra ${f0(ahorro)} kg frente a cortar cada largo por separado (${f0(t.sin)} varillas). ` : ""}${t.varillas ? t.varillas <= t.minimo ? "Es el mínimo posible de varillas." : `El mínimo teórico es ${f0(t.minimo)}.` : ""}${t.usados ? ` Usa ${f0(t.usados)} retazos de obra.` : ""}</span>
    <section class="obracard"><div class="tblw"><table class="cmp ar-tb"><thead><tr><th>Ø</th><th>Piezas kg</th><th>Varillas</th><th>Compra kg</th><th>Chatarra kg</th><th>Retazos kg</th></tr></thead><tbody>
      ${plan.res.map((r) => { const k = kgm(r.d); return `<tr><td>Ø${r.d}</td><td>${f0(r.metros * k)}</td><td><b>${f0(r.varillas)}</b></td><td>${f0(r.comprado * k)}</td><td>${f0(r.chatarra * k)}</td><td>${f0(r.retazos * k)}</td></tr>`; }).join("")}
      <tr><td><b>Total</b></td><td>${f0(t.neto)}</td><td><b>${f0(t.varillas)}</b></td><td>${f0(t.compra)}</td><td>${f0(t.cha)}</td><td>${f0(t.ret)}</td></tr></tbody></table></div></section>
    ${bloques}
    ${sinTabla ? "" : plan.id ? `<section class="obracard">${plan.cortado ? `<span>Registrado como cortado el ${fmtF(plan.cortado)}.</span>` : `<span class="code">Cuando el taller termine, regístralo: se descuentan los retazos usados y se guardan los nuevos.</span><div class="ar-acc" style="margin-top:8px"><button class="btn sm${conf === "cortar" ? " primary" : ""}" type="button" data-cortado="1">${conf === "cortar" ? "Toca otra vez para confirmar" : "Registrar como cortado"}</button></div>`}</section>`
      : `<section class="obracard"><label class="fld"><span>Nombre del plan</span><input type="text" id="planNom" value="${esc(plan.nombre)}"></label><div class="ar-acc" style="margin-top:8px"><span class="sp"></span><button class="btn primary" type="button" data-guardar="1">Guardar plan</button></div></section>`}`;
}
function vRetazos() {
  return `<section class="obracard"><div class="tblw"><table class="cmp ar-tb"><thead><tr><th>Ø</th><th>Largo m</th><th>Cantidad</th><th>kg</th><th></th></tr></thead><tbody>
    ${retazos.map((r) => `<tr><td>Ø${r.diametro}</td><td>${f2(num(r.longitud))}</td><td>${f0(r.cantidad)}</td><td>${f1(r.cantidad * num(r.longitud) * kgm(r.diametro))}</td><td><button class="btn sm ghost" type="button" data-delret="${r.id}">${conf === r.id ? "¿Quitar?" : "Quitar"}</button></td></tr>`).join("") || `<tr><td colspan="5">Todavía no hay retazos registrados.</td></tr>`}</tbody></table></div></section>
    <section class="obracard"><div class="grid2">${[["d", "Ø (mm)", "numeric"], ["largo", "Largo (m)", "decimal"], ["cant", "Cantidad", "numeric"]].map(([k, t, im]) => `<label class="fld"><span>${t}</span><input type="text" inputmode="${im}" data-nr="${k}" value="${esc(nuevoRet[k])}"></label>`).join("")}</div>
    <div class="ar-acc" style="margin-top:8px"><span class="sp"></span><button class="btn primary" type="button" data-addret="1">Agregar retazo</button></div></section>`;
}
function vPlanes() {
  if (!planes.length) return `<div class="empty"><b>Todavía no hay planes guardados.</b><span>Calcula los cortes en «Qué cortar» y guárdalos.</span></div>`;
  return `<section class="obracard">${planes.map((p) => `<div class="co-pl"><span><b>${esc(p.nombre)}</b><br><small class="ar-sub">${fmtF(p.creado)} · ${f0(p.varillas)} varillas · ${f0(num(p.kg))} kg${p.cortado ? " · cortado" : ""}</small></span><span class="ar-acc">
    ${perfil.rol === "admin" || (p.creado_por === user.id && !p.cortado) ? `<button class="btn sm ghost" type="button" data-delplan="${p.id}">${conf === p.id ? "¿Borrar?" : "Borrar"}</button>` : ""}<button class="btn sm" type="button" data-abrir="${p.id}">Abrir</button></span></div>`).join("")}</section>`;
}

/* ---------- guardar ---------- */
async function guardar() {
  const nombre = ($("#planNom").value || "").trim(); if (!nombre) return toast("Ponle un nombre al plan.");
  const t = totales(plan), datos = { formas: formasPlan(), alcance: plan.alcance, op: plan.op, res: plan.res, fecha: plan.fecha };
  const { data, error } = await sb.from("cortes_planes").insert({ obra_id: obraId, nombre, varillas: t.varillas, kg: +t.compra.toFixed(1), datos }).select("id,nombre,varillas,kg,cortado,creado,creado_por").single();
  if (error) return toast("No se pudo guardar: " + error.message);
  plan.id = data.id; plan.nombre = nombre; planes.unshift(data); toast("Plan guardado."); render();
}
async function abrir(id) {
  const { data, error } = await sb.from("cortes_planes").select("*").eq("id", id).single();
  if (error) return toast("No se pudo abrir el plan: " + error.message);
  plan = { id, nombre: data.nombre, cortado: data.cortado, ...data.datos }; vista = "plan"; conf = ""; render(); scrollTo(0, 0);
}
async function cortado() {
  const { error } = await sb.rpc("cortes_confirmar", { p_plan: plan.id });
  conf = ""; if (error) { toast(error.message); return render(); }
  plan.cortado = new Date().toISOString(); const p = planes.find((x) => x.id === plan.id); if (p) p.cortado = plan.cortado;
  try { retazos = await todo(() => sb.from("cortes_retazos").select("*").eq("obra_id", obraId).order("diametro").order("longitud").order("id")); } catch (_) {}
  toast("Corte registrado. Los retazos quedaron actualizados."); render();
}
async function agregarRet() {
  const d = Math.round(num(nuevoRet.d)), l = num(nuevoRet.largo), c = Math.round(num(nuevoRet.cant));
  if (!(d >= 6 && d <= 50) || !(l > 0 && l <= 18) || !(c > 0)) return toast("Revisa el Ø, el largo y la cantidad.");
  const { data, error } = await sb.from("cortes_retazos").insert({ obra_id: obraId, diametro: d, longitud: l, cantidad: c }).select().single();
  if (error) return toast("No se pudo guardar: " + error.message);
  retazos.push(data); retazos.sort((a, b) => a.diametro - b.diametro || a.longitud - b.longitud); nuevoRet = { d: nuevoRet.d, largo: "", cant: "" }; render();
}

/* ---------- archivos ---------- */
const limpio = (s) => String(s || "").replace(/[^\p{L}\p{N} ._-]+/gu, " ").replace(/\s+/g, " ").trim();
function entregar(blob, name, tipo) {
  const file = new File([blob], name, { type: tipo });
  if (navigator.canShare && navigator.canShare({ files: [file] })) navigator.share({ files: [file], title: name }).catch(() => {});
  else { const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = name; a.click(); }
}
const textoCorte = (p) => p.cortes.map((c) => `${c.cant} x ${f2(c.largo)}`).join(" + ");
const textoMarcas = (p) => p.cortes.map((c) => { const a = c.marcas.filter((x) => x.marca); return a.length ? f2(c.largo) + ": " + a.map((x) => x.marca + " x" + x.cant).join(", ") : ""; }).filter(Boolean).join(" · ");
function excel() {
  const wb = XLSX.utils.book_new(), t = totales(plan), B = plan.op.barra;
  const s1 = [["Plan de corte", plan.nombre], ["Obra", obra().nombre || ""], ["Alcance", plan.alcance], ["Fecha", fmtF(plan.fecha)], ["Largo de varilla (m)", B], [],
    ["Ø (mm)", "Piezas (kg)", "Varillas", "Compra (kg)", "Chatarra (kg)", "Retazos (kg)", "Varillas sin combinar"],
    ...plan.res.map((r) => { const k = kgm(r.d), q = (n) => +n.toFixed(1); return [r.d, q(r.metros * k), r.varillas, q(r.comprado * k), q(r.chatarra * k), q(r.retazos * k), r.sinCombinar]; })];
  const a = 8, z = 7 + plan.res.length; s1.push(["Total", ...["B", "C", "D", "E", "F", "G"].map((c, i) => ({ t: "n", f: `SUM(${c}${a}:${c}${z})`, v: [t.neto, t.varillas, t.compra, t.cha, t.ret, t.sin][i] }))]);
  const w1 = XLSX.utils.aoa_to_sheet(s1); w1["!cols"] = [22, 16, 11, 13, 14, 13, 20].map((wch) => ({ wch })); XLSX.utils.book_append_sheet(wb, w1, "Resumen");
  const s2 = [["Ø (mm)", "Corte N°", "Cantidad", "Se corta de", "Largo (m)", "Cortes por barra", "Sobra (m)", "Destino", "Marcas"]];
  for (const r of plan.res) r.patrones.forEach((p, i) => s2.push([r.d, i + 1, p.n, p.retazo ? "Retazo" : "Varilla", p.largo, textoCorte(p), +p.sobra.toFixed(3), p.sobra < 0.0005 ? "" : p.reutilizable ? "Guardar" : "Chatarra", textoMarcas(p)]));
  const w2 = XLSX.utils.aoa_to_sheet(s2); w2["!cols"] = [8, 9, 9, 11, 9, 46, 9, 10, 60].map((wch) => ({ wch })); w2["!autofilter"] = { ref: "A1:I" + s2.length }; XLSX.utils.book_append_sheet(wb, w2, "Cortes");
  const fo = formasPlan();
  if (fo.length) { const s3 = [["Marca", "Ø (mm)", "Largo (m)", "Piezas", "Forma", "Medidas (cm)", "Elementos", "Nota"], ...fo.map((f) => [f.marca, f.d, f.largo, f.cant, f.croquis ? Formas.NOMBRE[f.croquis.t] : "", Formas.medidas(f.croquis), textoEls(f), Formas.nota(f.croquis)])];
    const w3 = XLSX.utils.aoa_to_sheet(s3); w3["!cols"] = [11, 8, 10, 8, 12, 24, 60, 44].map((wch) => ({ wch })); w3["!autofilter"] = { ref: "A1:H" + s3.length }; XLSX.utils.book_append_sheet(wb, w3, "Doblado"); }
  entregar(XLSX.write(wb, { bookType: "xlsx", type: "array" }), limpio("Plan de corte " + (obra().nombre || "") + " " + plan.nombre) + ".xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
}
async function pdf() {
  await Membrete.cargando;
  const doc = new window.jspdf.jsPDF({ unit: "mm", format: "a4" }), M = 12, W = 186, t = totales(plan); let y = 0, pg = 0;
  const cab = () => { y = Membrete.encabezado(doc, { titulo: "PLAN DE CORTE DE HIERRO", sub: (obra().nombre || "") + "  ·  " + plan.nombre, meta: [["FECHA", fmtF(plan.fecha)], ["VARILLA", f2(plan.op.barra) + " m"]], pagina: ++pg, izq: M, der: M + W }); };
  const cabe = (h) => { if (y + h > Membrete.fin(doc)) { doc.addPage(); cab(); return true; } return false; };
  const tx = (s, x, yy, sz = 8, b = false, o) => { doc.setFont("helvetica", b ? "bold" : "normal"); doc.setFontSize(sz); doc.setTextColor(45, 45, 45); doc.text(s, x, yy, o); };
  cab(); doc.setFont("helvetica", "normal"); doc.setFontSize(8);
  for (const l of doc.splitTextToSize("Alcance: " + plan.alcance, W)) { tx(l, M, y + 2); y += 4; } y += 2;
  if (avisoProm()) { doc.setFont("helvetica", "bold"); doc.setFontSize(8); for (const l of doc.splitTextToSize("NO CORTAR TODAVÍA: " + avisoProm(), W)) { tx(l, M, y + 2, 8, true); y += 4; } y += 2; }
  const X = [M + 2, M + 52, M + 80, M + 112, M + 148, M + W - 2], fila = (c, b) => { c.forEach((v, i) => tx(v, X[i], y + 3.8, 8, b, i ? { align: "right" } : undefined)); doc.setDrawColor(210, 210, 210); doc.setLineWidth(0.15); doc.line(M, y + 5.6, M + W, y + 5.6); y += 5.6; };
  doc.setFillColor(236, 235, 231); doc.rect(M, y, W, 5.6, "F"); fila(["Diámetro", "Piezas kg", "Varillas", "Compra kg", "Chatarra kg", "Retazos kg"], true);
  for (const r of plan.res) { const k = kgm(r.d); cabe(6); fila(["Ø" + r.d, f0(r.metros * k), f0(r.varillas), f0(r.comprado * k), f0(r.chatarra * k), f0(r.retazos * k)]); }
  fila(["Total", f0(t.neto), f0(t.varillas), f0(t.compra), f0(t.cha), f0(t.ret)], true); y += 4;
  const fuera = plan.res.flatMap((r) => r.fuera.map((x) => `Ø${r.d} ${x.marca || ""} de ${f2(x.largo)} m (${f0(x.cant)})`));
  if (fuera.length) { doc.setFontSize(8); for (const l of doc.splitTextToSize("NO INCLUIDO, no cabe en la varilla: " + fuera.join("; "), W)) { cabe(5); tx(l, M, y + 2, 8, true); y += 4; } y += 2; }
  const HD = 22.5;
  for (const r of plan.res) {
    const tit = (s) => { doc.setFillColor(77, 77, 77); doc.rect(M, y, W, 6, "F"); doc.setFont("helvetica", "bold"); doc.setFontSize(9); doc.setTextColor(255, 255, 255); doc.text(`Ø${r.d} mm`, M + 2, y + 4.2); doc.text(s, M + W - 2, y + 4.2, { align: "right" }); y += 8; };
    cabe(28); tit(f0(r.varillas) + " varillas");
    r.patrones.forEach((p, i) => {
      doc.setFont("helvetica", "normal"); doc.setFontSize(7.2); const pz = piezasDe(r, p).filter((z) => z.f), ls = doc.splitTextToSize(textoCorte(p) + " m" + (!pz.length && textoMarcas(p) ? "   |   " + textoMarcas(p) : ""), W - 30), h = 7.5 + ls.length * 3.2;
      if (cabe(h + (pz.length ? HD + 1 : 0))) tit("continúa");
      tx(f0(p.n), M + 11, y + 4.4, 12, true, { align: "right" }); tx(p.retazo ? "retazo" : "var.", M + 12.5, y + 4.4, 7);
      const x0 = M + 26, bw = (W - 26) * p.largo / Math.max(plan.op.barra, ...r.patrones.map((q) => q.largo)); let x = x0;
      doc.setDrawColor(77, 77, 77); doc.setLineWidth(0.2);
      for (const c of p.cortes) for (let k = 0; k < c.cant; k++) { const w = bw * c.largo / p.largo; doc.setFillColor(222, 221, 217); doc.rect(x, y, w, 5, "FD"); if (w > 8) tx(f2(c.largo), x + w / 2, y + 3.5, 7, false, { align: "center" }); x += w; }
      if (p.sobra > 0.0005) { const w = x0 + bw - x; if (w > 0.1) { if (!p.reutilizable) { doc.setFillColor(77, 77, 77); doc.rect(x, y, w, 5, "FD"); } else { doc.rect(x, y, w, 5, "S"); if (w > 18) tx("guardar " + f2(p.sobra), x + w / 2, y + 3.5, 6.6, false, { align: "center" }); } } }
      ls.forEach((l, j) => tx(l, x0, y + 8 + j * 3.2, 7.2)); y += h;
      // doblado de cada pieza que sale de esta varilla, debajo de la barra
      pz.forEach((z, q) => {
        if (q % 3 === 0 && cabe(HD)) tit("continúa");
        const cw = (W - 26) / 3, cx = x0 + (q % 3) * cw, w = cw - 2, n = z.f.fs.length > 1 ? "Dos formas en el plan: " + z.f.fs.map((x) => f0(x.n) + " " + (x.c ? Formas.NOMBRE[x.c.t] : "sin croquis")).join(", ") : Formas.nota(z.f.croquis);
        doc.setDrawColor(205, 205, 205); doc.setLineWidth(0.15); doc.rect(cx, y, w, HD - 1.5, "S");
        tx(z.marca, cx + 1.5, y + 3.6, 8.4, true); tx(f0(z.cant) + " de " + f2(z.largo) + " m", cx + w - 1.5, y + 3.6, 7.2, false, { align: "right" });
        Formas.pdf(doc, z.f.croquis, cx + 1, y + 4, w - 2, 11.5);
        if (n) tx(n, cx + 1.5, y + 17.2, 5.8, true);
        doc.setFont("helvetica", "normal"); doc.setFontSize(6); const e = Object.keys(z.f.els || {}); let k = e.length, t = ""; do { t = e.slice(0, k).join(", ") + (k < e.length ? " y " + (e.length - k) + " más" : ""); } while (doc.getTextWidth(t) > w - 3 && --k > 0); tx(t, cx + 1.5, y + 20.2, 6);
        if (q % 3 === 2 || q === pz.length - 1) y += HD;
      });
      if (pz.length) y += 1.5;
    });
    y += 3;
  }
  cabe(8); tx("Cortes en metros y doblados en centímetros, sin escala. En blanco: retazo que se guarda. En oscuro: chatarra. Línea entrecortada: forma por confirmar.", M, y + 3, 7.2);
  entregar(doc.output("blob"), limpio("Plan de corte " + (obra().nombre || "") + " " + plan.nombre) + ".pdf", "application/pdf");
}

/* ---------- eventos ---------- */
const refrescar = () => { const r = $("#resPed"); if (r) r.innerHTML = resumenPedido(); };
const pintarM = () => { const l = $("#listaM"); if (l) l.innerHTML = vMarcas(); refrescar(); };
document.addEventListener("input", (e) => { const t = e.target, d = t.dataset;
  if (d.li) { lista[+d.li][d.k] = t.value; refrescar(); } else if (d.op) op[d.op] = t.value; else if (d.nr) nuevoRet[d.nr] = t.value; else if (t.id === "pegar") pegar = t.value; else if (t.id === "qM") { qM = t.value; verM = 40; clearTimeout(t._t); t._t = setTimeout(pintarM, 200); } });
document.addEventListener("change", (e) => { const t = e.target;
  if (t.id === "obraSel") { obraId = t.value; try { localStorage.setItem("dlv-obra", obraId); } catch (_) {} vista = "pedido"; fuente = "planilla"; cargar(); }
  else if (t.id === "pend") { pend = t.checked; const q = $("#cuadre"); if (q) q.innerHTML = vCuadre(); pintarM(); } else if (t.dataset.mk) { if (t.checked) selM.add(t.dataset.mk); else selM.delete(t.dataset.mk); pintarM(); } else if (t.id === "usarRet") op.usarRet = t.checked; });
document.addEventListener("click", async (e) => {
  const b = e.target.closest("button"); if (!b || ocupado) return; const d = b.dataset;
  if (d.vista) { vista = d.vista; conf = ""; return render(); }
  if (d.fuente) { fuente = d.fuente; return render(); }
  if (d.chip) { const v = d.chip === "d" ? +d.v : d.v, a = sel[d.chip]; sel[d.chip] = a.includes(v) ? a.filter((x) => x !== v) : [...a, v]; if (d.chip === "grupo") { const hay = new Set(cortables().filter((i) => !sel.grupo.length || sel.grupo.includes(i.grupo)).map((i) => i.nivel)); sel.nivel = sel.nivel.filter((n) => hay.has(n)); } return render(); }
  if (d.mtodas) { for (const x of buscadas()) selM.add(x.k); return pintarM(); }
  if (d.mninguna) { selM.clear(); return pintarM(); }
  if (d.mmas) { verM += 100; return pintarM(); }
  if (d.masfila) { lista.push({ d: lista.length ? lista[lista.length - 1].d : "", largo: "", cant: "", marca: "" }); return render(); }
  if (d.delfila) { lista.splice(+d.delfila, 1); if (!lista.length) lista.push({ d: "", largo: "", cant: "", marca: "" }); return render(); }
  if (d.pegar) {
    const fs = pegar.split(/\r?\n/).map((l) => l.split(/\t|;/).map((x) => x.trim())).filter((c) => c.some(Boolean)), ok = fs.map((c) => ({ d: (c[0] || "").replace(/[^\d.,]/g, ""), largo: c[1] || "", cant: c[2] || "", marca: c[3] || "" })).filter((r) => num(r.d) > 0 && num(r.largo) > 0 && num(r.cant) > 0);
    if (!ok.length) return toast("No se reconoció ninguna fila. El orden es Ø, largo, piezas y marca.");
    lista = lista.filter((r) => r.d && r.largo && r.cant).concat(ok); pegar = ""; toast(ok.length + " filas cargadas" + (fs.length > ok.length ? "; " + (fs.length - ok.length) + " no se reconocieron" : "") + "."); return render();
  }
  if (d.calcular) return calcular().catch((err) => { console.error(err); ocupado = false; render(); toast("No se pudo calcular: " + err.message); });
  if (b.id === "btnVolver") { vista = plan && plan.id ? "planes" : "pedido"; plan = null; conf = ""; return render(); }
  if (d.addret) return agregarRet();
  if (d.guardar || d.abrir) { b.disabled = true; await (d.guardar ? guardar() : abrir(d.abrir)); b.disabled = false; return; }
  if (d.cortado) { if (conf !== "cortar") { conf = "cortar"; return render(); } b.disabled = true; return cortado(); }
  const borra = d.delret || d.delplan;
  if (borra) { if (conf !== borra) { conf = borra; return render(); }
    const { error } = await sb.from(d.delret ? "cortes_retazos" : "cortes_planes").delete().eq("id", borra); conf = "";
    if (error) toast("No se pudo borrar: " + error.message); else if (d.delret) retazos = retazos.filter((r) => r.id !== borra); else planes = planes.filter((r) => r.id !== borra); return render(); }
  if (b.id === "btnExcel") { try { excel(); } catch (err) { console.error(err); toast("No se pudo generar el Excel."); } return; }
  if (b.id === "btnPDF") { b.disabled = true; pdf().catch((err) => { console.error(err); toast("No se pudo generar el PDF."); }).finally(() => (b.disabled = false)); }
});

/* ---------- arranque ---------- */
(async () => {
  try { const cfg = await (await fetch("/api/config")).json(); if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) throw new Error("config"); sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey); }
  catch (_) { $("#main").innerHTML = `<div class="empty"><b>Falta configurar la plataforma.</b></div>`; return; }
  const { data: { session } } = await sb.auth.getSession(); user = session ? session.user : null; if (!user) return render();
  const { data: pf } = await sb.from("perfiles").select("*").eq("id", user.id).maybeSingle(); perfil = pf || { rol: "residente" }; $("#quien").textContent = perfil.nombre || user.email;
  const { data } = await sb.from("obras").select("*").eq("activa", true).order("nombre"); obras = data || [];
  let g = ""; try { g = localStorage.getItem("dlv-obra") || ""; } catch (_) {} const want = new URLSearchParams(location.search).get("obra") || g;
  obraId = (obras.find((o) => o.id === want) || obras[0] || {}).id || "";
  $("#obraSel").innerHTML = obras.length ? obras.map((o) => `<option value="${esc(o.id)}"${o.id === obraId ? " selected" : ""}>${esc(o.nombre)}</option>`).join("") : `<option value="">Sin obras asignadas</option>`;
  await cargar();
})();
})();

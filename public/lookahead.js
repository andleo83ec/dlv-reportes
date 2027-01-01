// DLV Plataforma — Lookahead de obra (Last Planner): actividades de las próximas semanas con sus restricciones, plan semanal
// que solo admite actividades liberadas (la regla también está en la base), PPC con causas, carga desde Excel y PDF de reunión.
// Datos en Supabase: look_actividades, look_restricciones, look_compromisos (supabase/lookahead.sql).
(function () {
"use strict";
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const p2 = (n) => String(n).padStart(2, "0"), iso = (d) => d.getFullYear() + "-" + p2(d.getMonth() + 1) + "-" + p2(d.getDate());
const pd = (s) => { const [y, m, d] = String(s).slice(0, 10).split("-"); return new Date(+y, +m - 1, +d); };
const mas = (s, n) => { const d = pd(s); d.setDate(d.getDate() + n); return iso(d); };
const lunes = (s) => mas(s, -((pd(s).getDay() + 6) % 7)), hoy = () => iso(new Date()), dias = (a, b) => Math.round((pd(b) - pd(a)) / 864e5);
const actual = () => { const h = hoy(), w = pd(h).getDay(); return w === 0 || w === 6 ? mas(lunes(h), 7) : lunes(h); };   // en fin de semana se planifica la siguiente
const MES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const fm = (s) => { if (!s) return "sin fecha"; const d = pd(s); return d.getDate() + " " + MES[d.getMonth()] + (Math.abs(d - new Date()) > 2e10 ? " " + d.getFullYear() : ""); };
const fF = (s) => { const [y, m, d] = String(s).slice(0, 10).split("-"); return d + "/" + m + "/" + y; };
const pl = (n, a, b) => n + " " + (n === 1 ? a : b);
const TIPOS = ["Plano o diseño", "Material", "Mano de obra", "Equipo", "Actividad previa", "Fiscalización", "Permiso", "Pago", "Otro"];
const CAUSAS = ["Restricción no liberada", "Falta de material", "Falta de mano de obra", "Equipo no disponible", "Actividad previa atrasada", "Cambio de diseño o planos", "Clima", "Fiscalización o cliente", "Programación deficiente", "Otro"];
const META = 80, EST = { ok: "Lista", warn: "Con restricciones", bad: "En riesgo", hecha: "Terminada" };
let toastT; function toast(m) { const t = $("#toast"); t.textContent = m; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 4200); }

let sb = null, user = null, perfil = null, obras = [], obraId = "", acts = [], ress = [], coms = [], subs = [], cargado = false, falla = "", carga = 0, ocupado = false;
let vista = "look", semana = actual(), ventana = 4, filtro = "pend", todas = false, actId = "", f = null, r = null, imp = null, pegar = "", conf = "", eligeCausa = "";
const obra = () => obras.find((o) => o.id === obraId) || {};
const ordena = () => acts.sort((a, b) => a.inicio.localeCompare(b.inicio) || a.fin.localeCompare(b.fin) || a.nombre.localeCompare(b.nombre, "es"));

/* ---------- datos ---------- */
async function todo(build) { const out = []; for (let i = 0; ; i += 1000) { const { data, error } = await build().range(i, i + 999); if (error) throw error; out.push(...(data || [])); if (!data || data.length < 1000) return out; } }
async function cargar() {
  const yo = ++carga, ob = obraId; acts = []; ress = []; coms = []; subs = []; cargado = false; falla = ""; render();
  if (!ob) { cargado = true; return render(); }
  let d = null, e1 = "";
  try { d = await Promise.all(["look_actividades", "look_restricciones", "look_compromisos"].map((t) => todo(() => sb.from(t).select("*").eq("obra_id", ob).order("id")))); }
  catch (e) { e1 = /does not exist|schema cache|PGRST205|42P01/i.test((e.code || "") + " " + (e.message || "")) ? "tabla" : e.message || "sin conexión"; }
  let s = []; try { s = (await sb.from("subcontratos").select("contratista").eq("obra_id", ob)).data || []; } catch (_) {}
  if (yo !== carga) return;
  if (d) { [acts, ress, coms] = d; ordena(); } falla = e1; subs = s; cargado = true; render();
}
async function guardar(q, ok) {
  if (ocupado) return null; ocupado = true;
  let data = null, error = null; try { ({ data, error } = await q); } catch (e) { error = e; }
  ocupado = false;
  if (error) { toast("No se pudo guardar: " + (error.code === "23505" ? "ya está en el plan de esta semana." : error.message || "revisa la conexión.")); return null; }
  if (ok) toast(ok); return data || true;
}

/* ---------- lógica ---------- */
const resDe = (id) => ress.filter((x) => x.actividad_id === id), pend = (id) => resDe(id).filter((x) => !x.liberada);
const cruza = (a, i, j) => a.inicio <= j && a.fin >= i;
function estado(a) {
  if (a.hecha) return "hecha"; const p = pend(a.id); if (!p.length) return "ok";
  if (a.inicio <= mas(actual(), 6)) return "bad";                                   // arranca ya y todavía le falta algo
  return p.some((x) => x.limite && (x.limite < hoy() || x.limite > a.inicio)) ? "bad" : "warn";
}
const ppc = (l) => { const c = l.filter((x) => x.estado !== "pend"); return c.length ? Math.round(c.filter((x) => x.estado === "ok").length * 100 / c.length) : null; };
const deSemana = (w) => coms.filter((c) => c.semana === w).sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
const enVentana = () => acts.filter((a) => !a.hecha && cruza(a, semana, mas(semana, 7 * ventana - 1)));
function causas(l) { const m = {}; for (const c of l) if (c.estado === "no") m[c.causa] = (m[c.causa] || 0) + 1; return Object.entries(m).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "es")); }
function porResp(l) { const m = new Map(); for (const c of l) if (c.estado !== "pend") { const k = c.responsable || "Sin responsable"; if (!m.has(k)) m.set(k, []); m.get(k).push(c); } return [...m].map(([k, x]) => [k, x.filter((c) => c.estado === "ok").length, x.length, ppc(x)]).sort((a, b) => a[3] - b[3]); }
function semanasPPC(n) { const m = new Map(); for (const c of coms) if (c.estado !== "pend") { if (!m.has(c.semana)) m.set(c.semana, []); m.get(c.semana).push(c); } return [...m].sort((a, b) => a[0].localeCompare(b[0])).slice(-n).map(([w, l]) => [w, ppc(l)]); }
function semRes(x) {
  const a = acts.find((y) => y.id === x.actividad_id) || {}, h = hoy();
  if (x.liberada) return ["ok", "Liberada el " + fm(x.liberada)]; if (!x.limite) return ["warn", "Sin fecha límite"];
  if (x.limite < h) return ["bad", "Vencida hace " + pl(dias(x.limite, h), "día", "días")]; if (x.limite > a.inicio) return ["bad", "Límite después del inicio"];
  const d = dias(h, x.limite); return ["warn", d ? "Vence en " + pl(d, "día", "días") : "Vence hoy"];
}

/* ---------- pantalla ---------- */
function render() {
  const m = $("#main"), lista = ["look", "res", "sem", "ppc"].includes(vista); $("#top").hidden = !user;
  $("#dock").hidden = !(user && cargado && !falla && acts.length + coms.length); $("#btnVolver").hidden = lista; $("#btnCopiar").hidden = $("#btnPDF").hidden = !lista; $("#estado").textContent = "";
  if (!user) { m.innerHTML = `<div class="empty"><b>Inicia sesión</b><span>Entra desde el menú de DLV.</span><a class="btn primary" href="/">Ir al menú</a></div>`; return; }
  if (!obraId) { m.innerHTML = `<div class="empty"><b>Sin obras asignadas.</b></div>`; return; }
  if (!cargado) { m.innerHTML = `<div class="empty">Cargando…</div>`; return; }
  if (falla === "tabla") { m.innerHTML = `<div class="empty"><b>Falta activar el lookahead.</b><span>Ejecuta <b>supabase/lookahead.sql</b> en Supabase y recarga.</span></div>`; return; }
  if (falla) { m.innerHTML = `<div class="empty"><b>No se pudieron leer los datos.</b><span>${esc(falla)}</span><button class="btn" type="button" data-a="recargar">Reintentar</button></div>`; return; }
  if (vista === "act") { m.innerHTML = vAct(); return; } if (vista === "imp") { m.innerHTML = vImp(); return; }
  const d = dias(actual(), semana) / 7, tab = (v, t) => `<button type="button" role="tab" data-vista="${v}" aria-selected="${vista === v}">${t}</button>`;
  m.innerHTML = `<div class="segtabs" role="tablist">${tab("look", "Semanas")}${tab("res", "Restricciones")}${tab("sem", "Plan")}${tab("ppc", "PPC")}</div>` +
    (vista === "look" || vista === "sem" ? `<div class="lk-sem"><button class="btn" type="button" data-a="ant" aria-label="Semana anterior">‹</button><span class="t"><b>${fm(semana)} al ${fm(mas(semana, 6))}</b><small>${d === 0 ? (actual() > hoy() ? "próxima semana" : "esta semana") : d > 0 ? "en " + pl(d, "semana", "semanas") : "hace " + pl(-d, "semana", "semanas")}</small></span><button class="btn" type="button" data-a="sig" aria-label="Semana siguiente">›</button></div>` : "") +
    (vista === "look" ? vLook() : vista === "res" ? vRes() : vista === "sem" ? vSem() : vPpc());
}
const kpi = (l) => `<div class="lk-k">${l.map(([n, t, c]) => `<div><b class="${c ? "t-" + c : ""}">${n}</b><small>${t}</small></div>`).join("")}</div>`;
const quien = (x) => esc(x.responsable || "Sin responsable");
function tarjeta(a) {
  const e = estado(a), n = pend(a.id).length;
  return `<button class="lk-c ${e}" type="button" data-act="${a.id}"><span class="lk-h"><b>${esc(a.nombre)}</b><span class="lk-p ${e}">${EST[e]}</span></span><small>${quien(a)} · ${fm(a.inicio)} a ${fm(a.fin)}${n ? " · falta liberar " + n : ""}</small>
    <span class="lk-s" style="grid-template-columns:repeat(${ventana},1fr)">${Array.from({ length: ventana }, (_, i) => `<i class="${cruza(a, mas(semana, 7 * i), mas(semana, 7 * i + 6)) ? "on" : ""}"></i>`).join("")}</span></button>`;
}
function vLook() {
  const v = enVentana(), c = { ok: 0, warn: 0, bad: 0 }; for (const a of v) c[estado(a)]++;
  const l = todas ? acts : v, atras = acts.filter((a) => !a.hecha && a.fin < semana && a.fin < hoy());
  return kpi([[c.ok, "Listas", "ok"], [c.warn, "Con restricciones", "warn"], [c.bad, "En riesgo", "bad"]]) +
    `<div class="ar-acc"><div class="co-chips">${[3, 4, 6].map((n) => `<button type="button" data-ven="${n}" aria-pressed="${ventana === n}">${n} sem.</button>`).join("")}</div><span class="sp"></span><button class="btn" type="button" data-a="importar">Cargar Excel</button><button class="btn primary" type="button" data-a="nueva">Agregar</button></div>` +
    (atras.length && !todas ? `<div class="note">${pl(atras.length, "actividad debía", "actividades debían")} terminar antes de esta semana y ${atras.length === 1 ? "sigue abierta" : "siguen abiertas"}: ${atras.slice(0, 4).map((a) => `<button class="lnk" type="button" data-act="${a.id}">${esc(a.nombre)}</button>`).join(", ")}${atras.length > 4 ? "…" : ""}. ${atras.length === 1 ? "Márcala como terminada" : "Márcalas como terminadas"} o cambia la fecha.</div>` : "") +
    (l.length ? `<div class="lk-s" style="grid-template-columns:repeat(${ventana},1fr);padding:0 14px 0 18px">${Array.from({ length: ventana }, (_, i) => { const w = mas(semana, 7 * i); return `<span class="${w === actual() ? "esta" : ""}">${fm(w)}</span>`; }).join("")}</div>` + l.map(tarjeta).join("")
      : `<div class="empty"><b>${acts.length ? "No hay actividades en estas semanas." : "Esta obra todavía no tiene actividades."}</b><span>Agrégalas una por una o carga el cronograma desde Excel.</span></div>`) +
    (acts.length > v.length || todas ? `<button class="btn ghost" type="button" data-a="todas">${todas ? "Ver solo estas semanas" : "Ver todas (" + acts.length + ")"}</button>` : "");
}
function filaRes(x, conAct) {
  const [c, t] = semRes(x), a = acts.find((y) => y.id === x.actividad_id) || {};
  return `<div class="lk-c ${c}"><span class="lk-h"><b class="${x.liberada ? "lk-done" : ""}">${esc(x.texto)}</b><span class="lk-p ${c}">${t}</span></span><small>${esc(x.tipo)} · ${esc(x.responsable || "sin responsable")}${x.limite ? " · límite " + fm(x.limite) : ""}</small>
    ${conAct ? `<small>Frena: ${esc(a.nombre)}, inicia ${fm(a.inicio)}</small>` : ""}<span class="ar-acc"><button class="btn sm${x.liberada ? " ghost" : " primary"}" type="button" data-lib="${x.id}">${x.liberada ? "Reabrir" : "Liberar"}</button>${conAct ? `<button class="btn sm ghost" type="button" data-act="${x.actividad_id}">Ver actividad</button>` : `<button class="btn sm ghost" type="button" data-delres="${x.id}">${conf === x.id ? "¿Quitar?" : "Quitar"}</button>`}</span></div>`;
}
function vRes() {
  const viv = new Set(acts.filter((a) => !a.hecha).map((a) => a.id)), t = ress.filter((x) => viv.has(x.actividad_id)), p = t.filter((x) => !x.liberada), h = hoy();
  const l = (filtro === "pend" ? p : t).slice().sort((a, b) => (a.limite || "9").localeCompare(b.limite || "9"));
  return kpi([[p.length, "Pendientes", "warn"], [p.filter((x) => x.limite && x.limite < h).length, "Vencidas", "bad"], [p.filter((x) => x.limite && x.limite >= h && dias(h, x.limite) <= 7).length, "Vencen en 7 días"]]) +
    `<div class="co-chips"><button type="button" data-fil="pend" aria-pressed="${filtro === "pend"}">Pendientes</button><button type="button" data-fil="todas" aria-pressed="${filtro === "todas"}">Todas</button></div>` +
    (l.map((x) => filaRes(x, true)).join("") || `<div class="empty"><b>${t.length ? "Todo está liberado." : "Aún no hay restricciones."}</b><span>${t.length ? "" : "Abre una actividad y anota lo que le falta para arrancar."}</span></div>`);
}
function vSem() {
  const l = deSemana(semana), p = ppc(l), ya = new Set(l.map((c) => c.actividad_id)), sin = l.filter((c) => c.estado === "pend").length, fin = mas(semana, 6);
  const cand = acts.filter((a) => !a.hecha && !ya.has(a.id) && cruza(a, semana, fin)), lis = cand.filter((a) => !pend(a.id).length), blo = cand.filter((a) => pend(a.id).length);
  const com = (c) => { const k = c.estado === "ok" ? "ok" : c.estado === "no" ? "bad" : "", n = c.estado === "pend" && c.actividad_id ? pend(c.actividad_id).length : 0;
    return `<div class="lk-c ${k}"><span class="lk-h"><b>${esc(c.nombre)}</b><span class="lk-p ${k}">${c.estado === "ok" ? "Cumplida" : c.estado === "no" ? "No cumplida" : "Por cerrar"}</span></span><small>${quien(c)}${c.causa ? " · Causa: " + esc(c.causa) : ""}</small>${n ? `<small class="t-bad">Después de comprometerla apareció ${pl(n, "restricción", "restricciones")} sin liberar.</small>` : ""}
      ${eligeCausa === c.id ? `<label class="fld"><span>¿Por qué no se cumplió?</span><select data-causa="${c.id}"><option value="">Elige la causa</option>${CAUSAS.map((x) => `<option${x === c.causa ? " selected" : ""}>${x}</option>`).join("")}</select></label>` : ""}
      <span class="ar-acc"><button class="btn sm${c.estado === "ok" ? " primary" : ""}" type="button" data-ok="${c.id}">Cumplida</button><button class="btn sm${c.estado === "no" ? " primary" : ""}" type="button" data-no="${c.id}">No cumplida</button>${c.estado !== "pend" ? `<button class="btn sm ghost" type="button" data-reab="${c.id}">Reabrir</button>` : `<button class="btn sm ghost" type="button" data-delcom="${c.id}">${conf === c.id ? "¿Quitar?" : "Quitar"}</button>`}</span></div>`; };
  return kpi([[p == null ? "—" : p + " %", "PPC de la semana", p == null ? "" : p >= META ? "ok" : "bad"], [l.length, "Comprometidas"], [sin, "Por cerrar"]]) +
    `<h2 class="lk-hh">Comprometidas</h2>${l.map(com).join("") || `<div class="empty"><span>Todavía no hay compromisos para esta semana.</span></div>`}` +
    (lis.length ? `<h2 class="lk-hh">Listas para comprometer</h2>${lis.map((a) => `<div class="lk-c ok"><span class="lk-h"><b>${esc(a.nombre)}</b></span><small>${quien(a)} · ${fm(a.inicio)} a ${fm(a.fin)}</small><span class="ar-acc"><button class="btn sm primary" type="button" data-comp="${a.id}">Comprometer</button></span></div>`).join("")}` : "") +
    (blo.length ? `<h2 class="lk-hh">Bloqueadas por restricciones</h2>${blo.map((a) => `<div class="lk-c bad"><span class="lk-h"><b>${esc(a.nombre)}</b></span><small>Falta: ${pend(a.id).map((x) => esc(x.texto)).join("; ")}</small><span class="ar-acc"><button class="btn sm" type="button" data-act="${a.id}">Ver restricciones</button></span></div>`).join("")}` : "");
}
function vPpc() {
  const c = coms.filter((x) => x.estado !== "pend"); if (!c.length) return `<div class="empty"><b>Todavía no hay semanas cerradas.</b><span>Marca cada compromiso como cumplido o no cumplido en «Plan».</span></div>`;
  const s = semanasPPC(8), u = s[s.length - 1], t = ppc(c), ca = causas(c);
  return kpi([[u[1] + " %", "Semana del " + fm(u[0]), u[1] >= META ? "ok" : "bad"], [t + " %", "Acumulado", t >= META ? "ok" : "bad"], [c.length, "Compromisos cerrados"]]) +
    `<section class="obracard"><h2 class="lk-hh">Cumplimiento por semana</h2><div class="lk-g" style="grid-template-columns:repeat(${s.length},1fr)"><span class="meta">meta ${META} %</span>${s.map(([, p]) => `<div class="b${p >= META ? "" : " bad"}" style="height:${p}%"><span>${p} %</span></div>`).join("")}</div><div class="lk-s" style="grid-template-columns:repeat(${s.length},1fr)">${s.map(([w]) => `<span>${fm(w)}</span>`).join("")}</div></section>` +
    (ca.length ? `<section class="obracard"><h2 class="lk-hh">Por qué no se cumplió</h2><div class="lk-ca">${ca.map(([k, n]) => `<span>${esc(k)}</span><b>${n}</b><i style="width:${Math.round(n * 100 / ca[0][1])}%"></i>`).join("")}</div></section>` : "") +
    `<section class="obracard"><h2 class="lk-hh">Por responsable</h2><div class="tblw"><table class="cmp ar-tb"><thead><tr><th>Responsable</th><th>Cumplidas</th><th>PPC</th></tr></thead><tbody>${porResp(c).map(([k, a, b, p]) => `<tr><td style="white-space:normal">${esc(k)}</td><td>${a} de ${b}</td><td><b class="t-${p >= META ? "ok" : "bad"}">${p} %</b></td></tr>`).join("")}</tbody></table></div></section>`;
}
const sugerir = () => `<datalist id="resps">${[...new Set([...acts, ...ress].map((x) => x.responsable).concat(subs.map((s) => s.contratista), obra().residente).filter(Boolean))].sort().map((x) => `<option value="${esc(x)}">`).join("")}</datalist>`;
const campo = (o, k, t, tipo = "text", ex = "") => `<label class="fld"><span>${t}</span><input type="${tipo}" data-${o}="${k}" value="${esc((o === "f" ? f : r)[k])}" ${ex}></label>`;
function vAct() {
  const a = acts.find((x) => x.id === actId), l = a ? resDe(a.id).sort((x, y) => !!x.liberada - !!y.liberada || (x.limite || "9").localeCompare(y.limite || "9")) : [], e = a && estado(a);
  return sugerir() + (a ? `<div class="ar-fh"><h1 class="ar-t">${esc(a.nombre)}</h1><span class="lk-p ${e}">${EST[e]}</span></div>` : `<h1 class="ar-t">Nueva actividad</h1>`) +
    (a ? `<h2 class="lk-hh">Restricciones</h2>${l.map((x) => filaRes(x)).join("") || `<div class="empty"><span>No tiene restricciones: está lista para comprometerse.</span></div>`}
    <section class="obracard">${campo("r", "texto", "¿Qué le falta para arrancar?", "text", 'placeholder="Ej.: planos eléctricos aprobados" autocomplete="off"')}<div class="grid2"><label class="fld"><span>Tipo</span><select data-r="tipo">${TIPOS.map((t) => `<option${t === r.tipo ? " selected" : ""}>${t}</option>`).join("")}</select></label>${campo("r", "limite", "Fecha límite", "date")}</div>
      ${campo("r", "responsable", "Quién la libera", "text", 'list="resps" autocomplete="off"')}<div class="ar-acc"><span class="sp"></span><button class="btn primary" type="button" data-a="addres">Agregar restricción</button></div></section><h2 class="lk-hh">Datos de la actividad</h2>` : "") +
    `<section class="obracard">${campo("f", "nombre", "Actividad", "text", 'placeholder="Ej.: fundición losa N+6.48" autocomplete="off"')}${campo("f", "responsable", "Responsable", "text", 'list="resps" autocomplete="off"')}<div class="grid2">${campo("f", "inicio", "Inicio", "date")}${campo("f", "fin", "Fin", "date")}</div>
      <div class="ar-acc"><span class="sp"></span><button class="btn${a ? "" : " primary"}" type="button" data-a="guardaract">${a ? "Guardar cambios" : "Crear actividad"}</button></div></section>` +
    (a ? `<div class="ar-acc"><button class="btn" type="button" data-a="hecha">${a.hecha ? "Reabrir actividad" : "Marcar como terminada"}</button><span class="sp"></span><button class="btn danger" type="button" data-a="delact">${conf === "act" ? "Toca otra vez para borrar" : "Borrar"}</button></div>` : "");
}
function vImp() {
  return `<h1 class="ar-t">Cargar actividades</h1><section class="obracard"><span>El orden de las columnas es: actividad, inicio, fin y responsable. Con encabezados puede ir en otro orden.</span>
    <label class="fld"><span>Archivo de Excel</span><input type="file" id="impFile" accept=".xlsx,.xls,.csv"></label><label class="fld"><span>O pega las filas desde Excel</span><textarea id="pegar" rows="4">${esc(pegar)}</textarea></label><div class="ar-acc"><button class="btn sm" type="button" data-a="leerpeg">Leer lo pegado</button></div></section>` +
    (imp ? `<section class="obracard">${imp.ok.length ? `<b>${pl(imp.ok.length, "actividad lista", "actividades listas")} para cargar</b><div class="tblw"><table class="cmp ar-tb"><thead><tr><th>Actividad</th><th>Inicio</th><th>Fin</th><th>Responsable</th></tr></thead><tbody>${imp.ok.slice(0, 40).map((x) => `<tr><td style="white-space:normal;min-width:150px">${esc(x.nombre)}</td><td>${fF(x.inicio)}</td><td>${fF(x.fin)}</td><td>${esc(x.responsable || "")}</td></tr>`).join("")}</tbody></table></div>${imp.ok.length > 40 ? `<span class="code">Se muestran las primeras 40.</span>` : ""}` : `<b>No se encontró ninguna actividad con fechas.</b>`}
      ${imp.rep ? `<span class="code">${pl(imp.rep, "fila ya estaba cargada y se omite", "filas ya estaban cargadas y se omiten")}.</span>` : ""}${imp.mal.length ? `<div class="note">${pl(imp.mal.length, "fila no se pudo leer", "filas no se pudieron leer")} (falta una fecha válida o el nombre): ${imp.mal.slice(0, 5).map(esc).join("; ")}${imp.mal.length > 5 ? "…" : ""}</div>` : ""}
      ${imp.ok.length ? `<div class="ar-acc"><span class="sp"></span><button class="btn primary" type="button" data-a="cargarimp">Cargar ${imp.ok.length}</button></div>` : ""}</section>` : "");
}

/* ---------- carga desde Excel ---------- */
function fecha(v) {
  let y, m, d; if (v instanceof Date) { const t = new Date(v.getTime() + 432e5); [y, m, d] = [t.getFullYear(), t.getMonth() + 1, t.getDate()]; }   // medio día de margen: SheetJS puede devolver segundos antes de medianoche
  else if (typeof v === "number" && v > 20000 && v < 80000) { const t = new Date(Math.floor(v - 25569) * 864e5); [y, m, d] = [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()]; }
  else { const s = String(v ?? "").trim().toLowerCase(); let k;
    if ((k = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) [y, m, d] = [+k[1], +k[2], +k[3]];
    else if ((k = s.match(/(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})/))) [d, m, y] = [+k[1], +k[2], +k[3]];
    else if ((k = s.match(/(\d{1,2})[\s\-\/]+(?:de\s+)?([a-zé]{3})[a-z]*\.?[\s\-\/]+(?:de\s+)?(\d{2,4})/))) [d, m, y] = [+k[1], MES.indexOf(k[2]) + 1, +k[3]];
    else return ""; }
  if (y < 100) y += 2000; const t = new Date(y, m - 1, d); return y > 2000 && y < 2100 && t.getMonth() === m - 1 && t.getDate() === d ? iso(t) : "";
}
function leer(filas) {
  const lim = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
  let c = { n: 0, i: 1, f: 2, r: 3 }, desde = 0;
  for (let k = 0; k < Math.min(15, filas.length); k++) { const h = filas[k].map(lim), i = h.findIndex((x) => /^(fecha (de )?)?(inicio|comienzo|start)/.test(x)), j = h.findIndex((x) => /^(fecha (de )?)?(fin|termino|finish)/.test(x)), n = h.findIndex((x) => /^(actividad|nombre|tarea|descripcion|rubro|task)/.test(x));
    if (i >= 0 && j >= 0 && n >= 0) { c = { n, i, f: j, r: h.findIndex((x) => /^(responsable|cuadrilla|contratista|subcontratista|recurso)/.test(x)) }; desde = k + 1; break; } }
  const ya = new Set(acts.map((a) => lim(a.nombre) + a.inicio + a.fin)), out = { ok: [], mal: [], rep: 0 };
  filas.slice(desde).forEach((x) => { if (!x.some((v) => String(v ?? "").trim())) return; const nombre = String(x[c.n] ?? "").trim(), inicio = fecha(x[c.i]), fin = fecha(x[c.f]);
    if (!nombre || !inicio || !fin || fin < inicio) return out.mal.push(nombre || "fila sin nombre"); const k = lim(nombre) + inicio + fin; if (ya.has(k)) return out.rep++; ya.add(k);
    out.ok.push({ obra_id: obraId, nombre, inicio, fin, responsable: c.r >= 0 ? String(x[c.r] ?? "").trim() || null : null }); });
  imp = out; render();
}

/* ---------- acciones ---------- */
function abrir(id) { const a = acts.find((x) => x.id === id); actId = id; conf = ""; f = a ? { nombre: a.nombre, responsable: a.responsable || "", inicio: a.inicio, fin: a.fin } : { nombre: "", responsable: "", inicio: semana, fin: mas(semana, 4) }; r = { texto: "", tipo: TIPOS[0], responsable: "", limite: a ? mas(a.inicio, -3) : "" }; desde = vista === "act" ? desde : vista; vista = "act"; render(); scrollTo(0, 0); }
let desde = "look";
async function resultado(id, est, causa) {
  const d = await guardar(sb.from("look_compromisos").update({ estado: est, causa: causa || null }).eq("id", id).select().single());
  if (d && d.id) { coms = coms.map((c) => (c.id === id ? d : c)); eligeCausa = ""; } render();
}
const AC = {
  recargar: cargar, ant() { semana = mas(semana, -7); render(); }, sig() { semana = mas(semana, 7); render(); }, todas() { todas = !todas; render(); }, nueva() { abrir(""); }, importar() { imp = null; pegar = ""; desde = vista; vista = "imp"; render(); },
  async guardaract() {
    const d = { nombre: f.nombre.trim(), responsable: f.responsable.trim() || null, inicio: f.inicio, fin: f.fin };
    if (!d.nombre) return toast("Escribe el nombre de la actividad."); if (!d.inicio || !d.fin) return toast("Pon las fechas de inicio y fin."); if (d.fin < d.inicio) return toast("El fin no puede ser antes del inicio.");
    const x = await guardar(actId ? sb.from("look_actividades").update(d).eq("id", actId).select().single() : sb.from("look_actividades").insert({ ...d, obra_id: obraId }).select().single(), actId ? "Cambios guardados." : "Actividad creada. Anota lo que le falta para arrancar."); if (!x) return;
    acts = acts.filter((a) => a.id !== x.id).concat(x); ordena(); const rr = r; abrir(x.id); if (rr.texto) { r = rr; render(); }
  },
  async addres() {
    if (!r.texto.trim()) return toast("Escribe qué le falta a la actividad.");
    const x = await guardar(sb.from("look_restricciones").insert({ obra_id: obraId, actividad_id: actId, texto: r.texto.trim(), tipo: r.tipo, responsable: r.responsable.trim() || null, limite: r.limite || null }).select().single(), "Restricción agregada."); if (!x) return;
    ress.push(x); r.texto = ""; render();
  },
  async hecha() { const a = acts.find((x) => x.id === actId), x = await guardar(sb.from("look_actividades").update({ hecha: !a.hecha }).eq("id", actId).select().single()); if (x) { Object.assign(a, x); render(); } },
  async delact() { if (conf !== "act") { conf = "act"; return render(); } if (!(await guardar(sb.from("look_actividades").delete().eq("id", actId), "Actividad borrada."))) return; acts = acts.filter((a) => a.id !== actId); ress = ress.filter((x) => x.actividad_id !== actId); coms.forEach((c) => { if (c.actividad_id === actId) c.actividad_id = null; }); vista = desde; conf = ""; render(); },
  leerpeg() { const l = pegar.split(/\r?\n/).filter((x) => x.trim()).map((x) => x.split(/\t|;/)); if (!l.length) return toast("Pega primero las filas."); leer(l); },
  async cargarimp() { const n = []; for (let i = 0; i < imp.ok.length; i += 500) { const d = await guardar(sb.from("look_actividades").insert(imp.ok.slice(i, i + 500)).select()); if (!d) { acts = acts.concat(n); ordena(); return render(); } n.push(...d); } acts = acts.concat(n); ordena(); imp = null; vista = "look"; todas = !enVentana().length; toast(pl(n.length, "actividad cargada.", "actividades cargadas.")); render(); }
};
document.addEventListener("input", (e) => { const t = e.target, d = t.dataset; if (d.f && f) f[d.f] = t.value; else if (d.r && r) r[d.r] = t.value; else if (t.id === "pegar") pegar = t.value; });
document.addEventListener("change", (e) => { const t = e.target;
  if (t.id === "obraSel") { obraId = t.value; try { localStorage.setItem("dlv-obra", obraId); } catch (_) {} vista = "look"; todas = false; imp = null; conf = ""; cargar(); }
  else if (t.dataset.causa && t.value) resultado(t.dataset.causa, "no", t.value);
  else if (t.id === "impFile" && t.files[0]) t.files[0].arrayBuffer().then((b) => { const w = XLSX.read(b, { cellDates: true }); leer(XLSX.utils.sheet_to_json(w.Sheets[w.SheetNames[0]], { header: 1, defval: "", raw: true })); }).catch(() => toast("No se pudo leer el archivo.")); });
document.addEventListener("click", async (e) => {
  const b = e.target.closest("button"); if (!b || ocupado) return; const d = b.dataset;
  if (d.a) return AC[d.a]();
  if (d.vista) { vista = d.vista; conf = eligeCausa = ""; return render(); }
  if (d.ven) { ventana = +d.ven; return render(); } if (d.fil) { filtro = d.fil; return render(); } if (d.act) return abrir(d.act);
  if (b.id === "btnVolver") { vista = desde; conf = ""; return render(); }
  if (d.lib) { const x = ress.find((y) => y.id === d.lib), n = await guardar(sb.from("look_restricciones").update({ liberada: x.liberada ? null : hoy() }).eq("id", x.id).select().single()); if (n) Object.assign(x, n); if (n && n.liberada && !pend(x.actividad_id).length) toast("Liberada. La actividad ya se puede comprometer."); return render(); }
  if (d.comp) { const x = await guardar(sb.from("look_compromisos").insert({ obra_id: obraId, actividad_id: d.comp, nombre: "-", semana }).select().single()); if (x) coms.push(x); else cargar(); return render(); }
  if (d.ok) return resultado(d.ok, "ok"); if (d.reab) return resultado(d.reab, "pend"); if (d.no) { eligeCausa = eligeCausa === d.no ? "" : d.no; return render(); }
  const q = d.delres || d.delcom; if (q) { if (conf !== q) { conf = q; return render(); } conf = ""; if (await guardar(sb.from(d.delres ? "look_restricciones" : "look_compromisos").delete().eq("id", q))) { if (d.delres) ress = ress.filter((x) => x.id !== q); else coms = coms.filter((x) => x.id !== q); } return render(); }
  if (b.id === "btnCopiar") { try { await navigator.clipboard.writeText(resumen()); toast("Resumen copiado. Pégalo en WhatsApp."); } catch (_) { toast("No se pudo copiar en este dispositivo."); } return; }
  if (b.id === "btnPDF") { b.disabled = true; pdf().catch((x) => { console.error(x); toast("No se pudo generar el PDF."); }).finally(() => (b.disabled = false)); }
});

/* ---------- resumen y PDF ---------- */
const pendientes = () => { const v = new Map(enVentana().map((a) => [a.id, a])); return ress.filter((x) => !x.liberada && v.has(x.actividad_id)).map((x) => ({ ...x, a: v.get(x.actividad_id) })).sort((a, b) => (a.limite || "9").localeCompare(b.limite || "9")); };
function resumen() {
  const l = deSemana(semana), p = ppc(l), L = ["*PLAN SEMANAL · " + (obra().nombre || "") + "*", "Semana del " + fm(semana) + " al " + fm(mas(semana, 6))]; if (p != null) L.push("PPC: " + p + " %"); L.push("");
  if (l.length) { L.push("*Comprometido*"); for (const c of l) L.push((c.estado === "ok" ? "✅ " : c.estado === "no" ? "❌ " : "• ") + c.nombre + (c.responsable ? " – " + c.responsable : "") + (c.causa ? " (" + c.causa + ")" : "")); L.push(""); }
  const q = pendientes(); if (q.length) { L.push("*Por liberar*"); for (const x of q) L.push("• " + x.texto + " – " + (x.responsable || "sin responsable") + (x.limite ? ", hasta el " + fm(x.limite) : "") + " (" + x.a.nombre + ")"); }
  return L.join("\n").trim();
}
async function pdf() {
  await Membrete.cargando; const doc = new window.jspdf.jsPDF({ orientation: "landscape", unit: "mm", format: "a4" }), M = 12, W = 273, o = obra(); let y = 0, pg = 0;
  const COL = { ok: [63, 125, 88], warn: [190, 135, 40], bad: [178, 66, 58], hecha: [150, 150, 150] };
  const cab = () => { y = Membrete.encabezado(doc, { titulo: "LOOKAHEAD Y PLAN SEMANAL", sub: (o.nombre || "") + "  ·  semana del " + fF(semana) + " al " + fF(mas(semana, 6)), meta: [["EMITIDO", fF(hoy())], ["VENTANA", ventana + " semanas"]], pagina: ++pg, izq: M, der: M + W }); };
  const tx = (s, x, yy, sz = 8, b = false, op) => { doc.setFont("helvetica", b ? "bold" : "normal"); doc.setFontSize(sz); doc.text(s, x, yy, op); }, gris = () => doc.setTextColor(45, 45, 45);
  const tit = (s) => { if (y + 24 > Membrete.fin(doc)) { doc.addPage(); cab(); } doc.setFillColor(77, 77, 77); doc.rect(M, y, W, 6, "F"); doc.setTextColor(255, 255, 255); tx(s, M + 2, y + 4.2, 9, true); gris(); y += 6; };
  const tabla = (s, cols, filas, pinta) => {                                       // cols: [título, ancho]
    tit(s); const X = []; let x = M; for (const c of cols) { X.push(x); x += c[1]; } const cabz = () => { doc.setFillColor(236, 235, 231); doc.rect(M, y, W, 5.4, "F"); gris(); cols.forEach((c, i) => tx(c[0], X[i] + 1.5, y + 3.7, 7.2, true)); y += 5.4; }; cabz();
    filas.forEach((fl, k) => { doc.setFont("helvetica", "normal"); doc.setFontSize(7.8); const ls = fl.map((v, i) => doc.splitTextToSize(String(v ?? ""), cols[i][1] - 3)), h = Math.max(...ls.map((l) => l.length)) * 3.3 + 2.4;
      if (y + h > Membrete.fin(doc)) { doc.addPage(); cab(); cabz(); } gris(); ls.forEach((l, i) => l.forEach((t, j) => tx(t, X[i] + 1.5, y + 3.9 + j * 3.3, 7.8))); if (pinta) pinta(k, X, y, h); doc.setDrawColor(214, 214, 214); doc.setLineWidth(0.15); doc.line(M, y + h, M + W, y + h); y += h; }); y += 5; };
  cab(); const v = enVentana(), sw = Math.min(30, 108 / ventana), nA = W - 44 - 38 - sw * ventana;
  if (v.length) tabla("PRÓXIMAS " + ventana + " SEMANAS", [["Actividad", nA], ["Responsable", 44], ["Estado", 38], ...Array.from({ length: ventana }, (_, i) => [fm(mas(semana, 7 * i)), sw])], v.map((a) => [a.nombre, a.responsable || "", EST[estado(a)], ...Array(ventana).fill("")]),
    (k, X, yy, h) => { const a = v[k]; doc.setFillColor(...COL[estado(a)]); for (let i = 0; i < ventana; i++) { const w = mas(semana, 7 * i), d0 = Math.max(0, dias(w, a.inicio)), d1 = Math.min(6, dias(w, a.fin)); if (d1 >= 0 && d0 <= 6) doc.rect(X[3 + i] + sw * d0 / 7, yy + h / 2 - 1.3, sw * (d1 - d0 + 1) / 7, 2.6, "F"); } });
  const l = deSemana(semana), p = ppc(l);
  if (l.length) tabla("PLAN DE LA SEMANA" + (p == null ? "" : "   PPC " + p + " %"), [["Actividad comprometida", 118], ["Responsable", 60], ["Resultado", 35], ["Causa", 60]], l.map((c) => [c.nombre, c.responsable || "", c.estado === "ok" ? "Cumplida" : c.estado === "no" ? "No cumplida" : "", c.causa || ""]));
  const q = pendientes(); if (q.length) tabla("RESTRICCIONES POR LIBERAR", [["Qué falta", 92], ["Tipo", 32], ["Responsable", 45], ["Límite", 24], ["Actividad que frena", 80]], q.map((x) => [x.texto, x.tipo, x.responsable || "", x.limite ? fF(x.limite) : "", x.a.nombre + " (" + fm(x.a.inicio) + ")"]), (k, X, yy) => { if (q[k].limite && q[k].limite < hoy()) { doc.setTextColor(178, 66, 58); tx("vencida", X[3] + 17, yy + 3.9, 6, true); gris(); } });
  const s = semanasPPC(8), ca = causas(coms); if (s.length) tabla("CUMPLIMIENTO (PPC), META " + META + " %", [["Semana del", 40], ["PPC", 30], ["Causas de incumplimiento acumuladas", 203]], s.map(([w, pp], i) => [fF(w), pp + " %", ca[i] ? ca[i][0] + ": " + ca[i][1] : ""]).concat(ca.slice(s.length).map(([k, n]) => ["", "", k + ": " + n])));
  if (!v.length && !l.length && !q.length) { gris(); tx("Sin actividades en esta ventana.", M, y + 3); }
  const name = ("Lookahead " + (o.nombre || "") + " " + semana).replace(/[^\p{L}\p{N} ._-]+/gu, " ").replace(/\s+/g, " ") + ".pdf", file = new File([doc.output("blob")], name, { type: "application/pdf" });
  if (navigator.canShare && navigator.canShare({ files: [file] })) navigator.share({ files: [file], title: name }).catch(() => {}); else doc.save(name);
}

/* ---------- arranque ---------- */
(async () => {
  try { const cfg = await (await fetch("/api/config")).json(); if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) throw new Error("config"); sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey); }
  catch (_) { $("#main").innerHTML = `<div class="empty"><b>Falta configurar la plataforma.</b></div>`; return; }
  const { data: { session } } = await sb.auth.getSession(); user = session ? session.user : null; if (!user) return render();
  const { data: pf } = await sb.from("perfiles").select("*").eq("id", user.id).maybeSingle(); perfil = pf || {}; $("#quien").textContent = perfil.nombre || user.email;
  const { data } = await sb.from("obras").select("*").eq("activa", true).order("nombre"); obras = data || [];
  let g = ""; try { g = localStorage.getItem("dlv-obra") || ""; } catch (_) {} const want = new URLSearchParams(location.search).get("obra") || g; obraId = (obras.find((o) => o.id === want) || obras[0] || {}).id || "";
  $("#obraSel").innerHTML = obras.length ? obras.map((o) => `<option value="${esc(o.id)}"${o.id === obraId ? " selected" : ""}>${esc(o.nombre)}</option>`).join("") : `<option value="">Sin obras asignadas</option>`;
  await cargar();
})();
})();

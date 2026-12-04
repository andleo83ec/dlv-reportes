// DLV Plataforma — Marcación: panel del día (entradas, salidas, selfies y marcaciones por revisar),
// enlaces personales y fotos de registro de cada trabajador, zona permitida de la obra y enlace del quiosco.
// Las marcaciones las crea el servidor desde /marcar (ver functions/api/marcar.js); aquí se revisan y se pasan a la asistencia.
(function () {
"use strict";
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const TZ = "America/Guayaquil";
const ymdEc = (d) => new Date(new Date(d).getTime() - 5 * 3600000).toISOString().slice(0, 10);
const hoy = () => ymdEc(Date.now());
const sumar = (f, n) => { const d = new Date(f + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const hora = (d) => new Date(d).toLocaleTimeString("es-EC", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });
const fLarga = (f) => new Date(f + "T12:00:00-05:00").toLocaleDateString("es-EC", { timeZone: TZ, weekday: "short", day: "numeric", month: "long" });
const fCorta = (d) => new Date(d).toLocaleDateString("es-EC", { timeZone: TZ, day: "2-digit", month: "2-digit" });
const dur = (ms) => { const m = Math.round(ms / 60000); return Math.floor(m / 60) + " h " + String(m % 60).padStart(2, "0"); };
const metros = (n) => (n >= 1000 ? (n / 1000).toFixed(1).replace(".", ",") + " km" : Math.round(n) + " m");
const nuevoToken = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
let toastT;
function toast(m) { const t = $("#toast"); t.textContent = m; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 3800); }

// Regla para pasar las horas marcadas a la asistencia diaria (P / medio día)
const H_PRESENTE = 6, H_MEDIO = 2;

let sb = null, user = null, perfil = null, obras = [], obraId = "";
let trabs = [], marcas = [], horarios = [], extras = [], turnos = [], imp = null, sinTablas = false, tab = "dia", fecha = hoy(), servicio = null;
let edH = null;      // plantilla de horario que se está editando ({ id?, ... }) o null
const DIAS = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"], DIAS_C = ["L", "M", "X", "J", "V", "S", "D"];
const diaSemana = (f) => ((new Date(f + "T12:00:00Z").getUTCDay() + 6) % 7) + 1;
const enMs = (f, hhmm) => new Date(f + "T" + hhmm + ":00-05:00").getTime();
const horasDec = (min) => Math.round((min / 60) * 100) / 100;
const decTxt = (n) => String(n).replace(".", ",");
let confirma = "", manual = false, fotoPara = "", ocupado = "";
const fotos = {};   // key -> objectURL | "x" (falló) | "…" (bajando)
const esAdmin = () => perfil && perfil.rol === "admin";
const obra = () => obras.find((o) => o.id === obraId) || {};
const deObra = () => trabs.filter((t) => t.obra_id === obraId && t.activo).sort((a, b) => a.nombres.localeCompare(b.nombres, "es"));
const enlace = (t) => location.origin + "/marcar#" + t;
async function tokenSesion() { const { data } = await sb.auth.getSession(); return data.session ? data.session.access_token : ""; }

/* ---------- datos ---------- */
async function cargarObra() {
  trabs = []; marcas = []; sinTablas = false;
  if (obraId) {
    const [a, b, c, d, e] = await Promise.all([
      sb.from("trabajadores").select("id,cedula,nombres,cargo,telefono,jornal,obra_id,activo,marca_token,rostro_fecha,horario_id").eq("obra_id", obraId).order("nombres"),
      sb.from("marcaciones").select("*").eq("obra_id", obraId).eq("fecha", fecha).order("momento"),
      sb.from("horarios").select("*").order("nombre"),
      sb.from("marcacion_extras").select("*").eq("obra_id", obraId).eq("fecha", fecha),
      sb.from("turnos").select("*").eq("obra_id", obraId).eq("fecha", fecha),
    ]);
    if (a.error || b.error || c.error || d.error || e.error) sinTablas = true; else { trabs = a.data || []; marcas = b.data || []; horarios = c.data || []; extras = d.data || []; turnos = e.data || []; }
  }
  render();
}
async function cargarDia() {
  const [m, x, tu] = await Promise.all([
    sb.from("marcaciones").select("*").eq("obra_id", obraId).eq("fecha", fecha).order("momento"),
    sb.from("marcacion_extras").select("*").eq("obra_id", obraId).eq("fecha", fecha),
    sb.from("turnos").select("*").eq("obra_id", obraId).eq("fecha", fecha),
  ]);
  if (!m.error) marcas = m.data || [];
  if (!x.error) extras = x.data || [];
  if (!tu.error) turnos = tu.data || [];
  render();
}
async function cargarServicio() {
  try { const r = await fetch("/api/marcar/rostro", { headers: { Authorization: "Bearer " + (await tokenSesion()) } }); servicio = r.ok ? await r.json() : { error: (await r.json().catch(() => ({}))).error || "sin respuesta" }; }
  catch (_) { servicio = { error: "sin conexión" }; }
  if (tab === "enlaces") render();
}

/* ---------- cálculo del día ---------- */
function filas() {
  const porT = {};
  for (const m of marcas) (porT[m.trabajador_id] = porT[m.trabajador_id] || []).push(m);
  const nombres = Object.fromEntries(trabs.map((t) => [t.id, t]));
  return Object.entries(porT).map(([id, l]) => {
    let tot = 0, ent = null;
    for (const m of l) { if (m.estado === "anulada") continue; const t = new Date(m.momento).getTime(); if (m.tipo === "entrada") ent = t; else if (ent !== null) { tot += t - ent; ent = null; } }
    const f = { id, t: nombres[id] || { nombres: "Trabajador de otra obra", cargo: "" }, l, tot, abierta: ent !== null, rev: l.filter((m) => m.estado === "revisar").length };
    f.j = jornada(f); f.x = extras.find((e) => e.trabajador_id === id) || null;
    return f;
  }).sort((a, b) => a.t.nombres.localeCompare(b.t.nombres, "es"));
}
// Lo trabajado contra el horario asignado. Llegar antes de la hora no suma; después de la salida es hora extra por aprobar.
// Día que rige para el trabajador: su turno de la fecha (cargado por Excel) manda sobre su horario fijo
const REGLAS = { tolerancia_min: 5, extra_desde_min: 30, extra_redondeo_min: 30 };
function diaEfectivo(t) {
  const base = horarios.find((h) => h.id === t.horario_id) || null, tu = turnos.find((x) => x.trabajador_id === t.id), dow = String(diaSemana(fecha));
  if (tu) {
    if (tu.libre) return { reglas: base || REGLAS, d: null, nombre: "Turno libre", turno: true };
    if (tu.e && tu.s) return { reglas: base || REGLAS, d: { e: tu.e, s: tu.s, alm: tu.alm || 0 }, nombre: "Turno", turno: true };
    const h = horarios.find((x) => x.id === tu.horario_id);
    if (h) return { reglas: h, d: (h.dias && (h.dias[dow] || Object.values(h.dias)[0])) || null, nombre: h.nombre, turno: true };
  }
  return base ? { reglas: base, d: (base.dias && base.dias[dow]) || null, nombre: base.nombre, turno: false } : null;
}
function jornada(f) {
  const ef = diaEfectivo(f.t);
  if (!ef) return null;
  const h = ef.reglas, d = ef.d;
  const tramos = []; let ent = null, primera = null, ultimaSalida = null;
  for (const m of f.l) { if (m.estado === "anulada") continue; const t = new Date(m.momento).getTime();
    if (m.tipo === "entrada") { ent = t; if (primera === null) primera = t; } else if (ent !== null) { tramos.push([ent, t]); ultimaSalida = t; ent = null; } }
  const red = Math.max(1, h.extra_redondeo_min || 30), desde = h.extra_desde_min ?? 30, tol = h.tolerancia_min ?? 5;
  const redondea = (min) => (min >= desde ? Math.floor(min / red) * red : 0);
  if (!d || !d.e || !d.s) {      // día no laborable o turno libre: todo lo trabajado es hora extra por aprobar
    const min = tramos.reduce((s, [a, b]) => s + (b - a), 0) / 60000;
    return { h, nombre: ef.nombre, turno: ef.turno, laborable: false, normal: 0, programadas: 0, extra: redondea(min), atraso: 0, antes: 0 };
  }
  const E = enMs(fecha, d.e), S = enMs(fecha, d.s), alm = Math.max(0, +d.alm || 0);
  let bruto = 0, despues = 0;
  for (const [a, b] of tramos) { bruto += Math.max(0, Math.min(b, S) - Math.max(a, E)); despues += Math.max(0, b - Math.max(a, S)); }
  bruto /= 60000; despues /= 60000;
  const normal = Math.max(0, bruto > 300 ? bruto - alm : bruto);      // el almuerzo se descuenta en jornadas de más de 5 horas
  const atraso = primera !== null ? Math.round((primera - E) / 60000) : 0, antes = ultimaSalida !== null && ent === null ? Math.round((S - ultimaSalida) / 60000) : 0;
  return { h, d, nombre: ef.nombre, turno: ef.turno, laborable: true, normal, programadas: Math.max(0, (S - E) / 60000 - alm), extra: redondea(despues), atraso: atraso > tol ? atraso : 0, antes: antes > tol ? antes : 0 };
}
const durMin = (min) => dur(min * 60000);

/* ---------- render ---------- */
function render() {
  const m = $("#main");
  $("#top").hidden = !user;
  if (!user) { m.innerHTML = `<div class="empty"><b>Inicia sesión</b><span>Entra desde el menú de DLV.</span><a class="btn primary" href="/">Ir al menú</a></div>`; return; }
  if (!obraId) { m.innerHTML = `<div class="empty"><b>Sin obras asignadas.</b></div>`; return; }
  if (sinTablas) { m.innerHTML = `<div class="empty"><b>Falta activar el módulo de marcación.</b><span>Ejecuta <b>supabase/marcacion.sql</b> en Supabase → SQL Editor y recarga. Antes debe estar activo <b>Personal</b>.</span></div>`; return; }
  const y = window.scrollY;
  m.innerHTML = `
  <div class="segtabs cuatro" role="tablist">${[["dia", "Día"], ["horarios", "Horarios"], ["enlaces", "Enlaces"], ["zona", "Zona"]].map(([k, v]) => `<button type="button" role="tab" data-tab="${k}" aria-selected="${tab === k}">${v}</button>`).join("")}</div>
  ${tab === "dia" ? htmlDia() : tab === "horarios" ? htmlHorarios() : tab === "enlaces" ? htmlEnlaces() : htmlZona()}`;
  window.scrollTo(0, y);
  if (tab === "dia") bajarFotos();
}
function chipsMarca(m) {
  const c = [`<span class="chip">${m.modo === "celular" ? "Celular" : m.modo === "quiosco" ? "Quiosco" : "Manual"}</span>`];
  if (m.distancia_m !== null && m.distancia_m !== undefined) c.push(`<span class="chip ${m.fuera_zona ? "mal" : "ok"}">${m.fuera_zona ? "Fuera de zona · " : "En zona · "}${metros(+m.distancia_m)}</span>`);
  if (m.rostro_ok === true) c.push(`<span class="chip ok">Rostro coincide</span>`);
  else if (m.rostro_ok === false) c.push(`<span class="chip mal">Rostro no coincide</span>`);
  else if (m.modo !== "manual") c.push(`<span class="chip">Rostro sin comparar</span>`);
  if (m.epp && m.epp.casco !== null && m.epp.casco !== undefined) c.push(`<span class="chip ${m.epp.casco ? "ok" : "av"}">${m.epp.casco ? "Con casco" : "Sin casco"}</span>`);
  if (m.epp && m.epp.chaleco !== null && m.epp.chaleco !== undefined) c.push(`<span class="chip ${m.epp.chaleco ? "ok" : "av"}">${m.epp.chaleco ? "Con chaleco" : "Sin chaleco"}</span>`);
  if (m.diferida) c.push(`<span class="chip av">Sin señal${m.recibida ? " · llegó " + (ymdEc(m.recibida) === m.fecha ? "" : fCorta(m.recibida) + " ") + hora(m.recibida) : ""}</span>`);
  if (m.gps_falso) c.push(`<span class="chip mal">Ubicación simulada</span>`);
  if (m.estado === "anulada") c.push(`<span class="chip mal">Anulada</span>`);
  return c.join("");
}
function htmlMarca(m) {
  const f = m.foto_key ? fotos[m.foto_key] : null;
  const th = !m.foto_key ? `<span class="th">sin foto</span>` : f && f !== "x" && f !== "…" ? `<button type="button" class="th" data-ver="${esc(m.foto_key)}" aria-label="Ver selfie"><img src="${f}" alt=""></button>` : `<span class="th" data-foto="${esc(m.foto_key)}">${f === "x" ? "—" : "…"}</span>`;
  const acc = m.estado === "revisar" ? `<button class="btn sm" type="button" data-est="ok" data-id="${m.id}">Aprobar</button><button class="btn sm danger" type="button" data-est="anulada" data-id="${m.id}">Anular</button>`
    : m.estado === "ok" ? `<button class="btn sm ghost" type="button" data-est="anulada" data-id="${m.id}">${confirma === "an" + m.id ? "¿Anular?" : "Anular"}</button>`
    : `<button class="btn sm ghost" type="button" data-est="ok" data-id="${m.id}">Restaurar</button>`;
  return `<div class="mk ${m.estado}">${th}<div class="cu">
    <div class="li"><span class="hh">${hora(m.momento)}</span><span>${m.tipo === "entrada" ? "Entrada" : "Salida"}</span></div>
    <div class="chips">${chipsMarca(m)}</div>
    ${m.estado === "revisar" && m.motivo ? `<span class="mot">Por revisar: ${esc(m.motivo)}</span>` : ""}${m.nota ? `<span class="txt">${esc(m.nota)}</span>` : ""}
    <div class="acts">${acc}</div></div></div>`;
}
function htmlDia() {
  const fs = filas(), esHoy = fecha === hoy();
  let ab = 0, rev = 0, n = 0;
  let tarde = 0, xPend = 0;
  for (const f of fs) { n += f.l.filter((m) => m.estado !== "anulada").length; if (f.abierta) ab++; rev += f.rev; if (f.j && f.j.atraso) tarde++; if (f.j && f.j.extra && !f.x) xPend++; }
  const con = new Set(fs.map((f) => f.id)), sin = deObra().filter((t) => !con.has(t.id));
  return `
  <section class="caja">
    <div class="fechabar"><button class="btn sm" type="button" data-dia="-1" aria-label="Día anterior">‹</button>
      <label class="fld"><span>${esc(fLarga(fecha))}${esHoy ? " · hoy" : ""}</span><input type="date" id="fFecha" value="${fecha}" max="${hoy()}"></label>
      <button class="btn sm" type="button" data-dia="1" aria-label="Día siguiente"${esHoy ? " disabled" : ""}>›</button></div>
    <div class="tot3"><div><b>${ab}</b><small>${esHoy ? "En obra ahora" : "Sin marcar salida"}</small></div><div><b>${n}</b><small>Marcaciones</small></div><div class="${rev ? "alerta" : ""}"><b>${rev}</b><small>Por revisar</small></div></div>
    ${tarde || xPend ? `<div class="chips">${tarde ? `<span class="chip mal">${tarde === 1 ? "1 atraso" : tarde + " atrasos"}</span>` : ""}${xPend ? `<span class="chip av">${xPend === 1 ? "1 hora extra por aprobar" : xPend + " horas extra por aprobar"}</span>` : ""}</div>` : ""}
    <div class="acts"><button class="btn sm" type="button" data-act="refrescar">Actualizar</button><button class="btn sm" type="button" data-act="manual">Agregar a mano</button>
      <button class="btn sm" type="button" data-act="asistencia"${fs.length ? "" : " disabled"}>${confirma === "asis" ? "Confirmar: pasar a asistencia" : "Pasar a asistencia"}</button>
      <button class="btn sm" type="button" data-act="csv"${fs.length ? "" : " disabled"}>Descargar CSV</button></div>
    ${confirma === "asis" ? `<p class="txt">Con horario: <b>presente</b> si cumplió el 75 % de su jornada y <b>medio día</b> si cumplió entre el 30 % y el 75 %. Sin horario: presente con ${H_PRESENTE} horas o más, medio día entre ${H_MEDIO} y ${H_PRESENTE}. Pasa las horas extra aprobadas. No cambia a quien ya tenga asistencia tomada ese día.</p>` : ""}
  </section>
  ${manual ? htmlManual() : ""}
  ${fs.map((f) => `<article class="pers${f.rev ? " rev" : ""}">
    <div class="pcab"><div><b>${esc(f.t.nombres)}</b><small>${esc(f.t.cargo || "")}</small></div>
      <div class="chips">${f.abierta ? (esHoy ? `<span class="chip ok">En obra</span>` : `<span class="chip mal">Falta la salida</span>`) : ""}</div><span class="horas">${f.j ? (f.j.normal ? durMin(f.j.normal) : "") : f.tot ? dur(f.tot) : ""}</span></div>
    ${htmlJornada(f)}${f.l.map(htmlMarca).join("")}</article>`).join("") || `<div class="empty"><b>Sin marcaciones este día.</b><span>Los trabajadores marcan desde el quiosco de la obra o desde su enlace personal.</span></div>`}
  ${sin.length ? `<section class="caja"><h2>Sin marcar (${sin.length})</h2><p class="txt">${sin.map((t) => esc(t.nombres)).join(" · ")}</p></section>` : ""}`;
}
function htmlJornada(f) {
  const j = f.j;
  if (!j) return horarios.length || turnos.length ? `<p class="txt">Sin horario asignado: se cuentan las horas entre entrada y salida.</p>` : "";
  const c = [];
  if (j.laborable) {
    c.push(`<span class="chip">${esc(j.nombre)} · ${esc(j.d.e)} a ${esc(j.d.s)}</span>`);
    if (j.atraso) c.push(`<span class="chip mal">Atraso ${j.atraso} min</span>`);
    if (j.antes) c.push(`<span class="chip av">Salió ${j.antes} min antes</span>`);
    if (j.normal && j.programadas) c.push(`<span class="chip ${j.normal >= j.programadas - 1 ? "ok" : ""}">${durMin(j.normal)} de ${durMin(j.programadas)}</span>`);
  } else c.push(`<span class="chip av">${j.turno ? "Turno libre" : esc(j.nombre) + " · día no laborable"}</span>`);
  let x = "";
  if (f.x) x = `<div class="extra"><span class="chip ok">Hora extra aprobada: ${decTxt(+f.x.horas)} h</span><button class="btn sm ghost" type="button" data-act="xQuitar" data-id="${f.id}">Quitar</button></div>`;
  else if (j.extra) x = `<div class="extra"><span class="txt">Hora extra calculada: <b>${durMin(j.extra)}</b></span>
      <label class="fld xh"><span>Horas a aprobar</span><input type="text" inputmode="decimal" id="x-${f.id}" value="${decTxt(horasDec(j.extra))}"></label>
      <button class="btn sm primary" type="button" data-act="xAprobar" data-id="${f.id}">Aprobar</button></div>`;
  return `<div class="chips">${c.join("")}</div>${x}`;
}
function resumenHorario(h) {
  const g = []; let i = 1;
  while (i <= 7) { const d = h.dias && h.dias[i]; if (!d) { i++; continue; } let k = i;
    while (k < 7 && h.dias[k + 1] && h.dias[k + 1].e === d.e && h.dias[k + 1].s === d.s) k++;
    g.push((k > i ? DIAS_C[i - 1] + "–" + DIAS_C[k - 1] : DIAS_C[i - 1]) + " " + d.e + "–" + d.s); i = k + 1; }
  return g.join(" · ") || "Sin días laborables";
}
function htmlHorarios() {
  const adm = esAdmin(), l = deObra();
  const lista = horarios.map((h) => `<div class="renglon"><div><b>${esc(h.nombre)}</b><span class="txt">${esc(resumenHorario(h))}<br>Tolerancia ${h.tolerancia_min} min · hora extra desde ${h.extra_desde_min} min, en tramos de ${h.extra_redondeo_min} min</span></div>
      ${adm ? `<div class="acts"><button class="btn sm" type="button" data-act="hEditar" data-id="${h.id}">Editar</button><button class="btn sm ghost" type="button" data-act="hBorrar" data-id="${h.id}">${confirma === "hb" + h.id ? "¿Eliminar? Quien lo tenga queda sin horario" : "Eliminar"}</button></div>` : ""}</div>`).join("");
  return `
  ${edH ? htmlEditorHorario() : `<section class="caja"><h2>Horarios</h2>
    <p class="txt">Con horario, las horas se cuentan desde la hora de entrada: llegar antes no suma. El atraso se avisa y lo trabajado después de la salida queda como hora extra por aprobar.</p>
    <div class="lista">${lista || `<p class="txt">Todavía no hay horarios.</p>`}</div>
    ${adm ? `<div class="acts"><button class="btn sm primary" type="button" data-act="hNuevo">Nuevo horario</button></div>` : `<p class="txt">Solo el administrador crea o cambia horarios.</p>`}</section>`}
  ${htmlExcel()}
  <section class="caja"><h2>Horario fijo de cada trabajador (${l.length})</h2>
    ${horarios.length && l.length > 1 ? `<div class="acts"><label class="fld todos"><span>Asignar a todos los de esta obra</span><select id="hTodos"><option value="">Elige un horario</option>${horarios.map((h) => `<option value="${h.id}">${esc(h.nombre)}</option>`).join("")}</select></label><button class="btn sm" type="button" data-act="hTodos">Aplicar</button></div>` : ""}
    <div class="lista">${l.map((t) => `<div class="renglon"><div><b>${esc(t.nombres)}</b><span class="txt">${esc(t.cargo || "")}</span></div>
      <select class="selh" data-horario-de="${t.id}" aria-label="Horario de ${esc(t.nombres)}"${horarios.length ? "" : " disabled"}><option value="">Sin horario</option>${horarios.map((h) => `<option value="${h.id}"${t.horario_id === h.id ? " selected" : ""}>${esc(h.nombre)}</option>`).join("")}</select></div>`).join("") || `<p class="txt">No hay trabajadores activos en esta obra.</p>`}</div></section>`;
}
function htmlExcel() {
  if (imp) {
    const r = imp.resumen, hay = r.nuevos + r.cambios + r.turnos + r.quitar;
    return `<section class="caja"><h2>Revisa antes de cargar</h2>
      <div class="chips"><span class="chip ${r.nuevos ? "ok" : ""}">${r.nuevos} trabajadores nuevos</span><span class="chip ${r.cambios ? "ok" : ""}">${r.cambios} actualizados</span><span class="chip ${r.turnos ? "ok" : ""}">${r.turnos} turnos</span>${r.quitar ? `<span class="chip">${r.quitar} turnos que vuelven al horario fijo</span>` : ""}<span class="chip ${imp.errores.length ? "mal" : ""}">${imp.errores.length} con problemas</span></div>
      ${imp.errores.length ? `<ul class="errs">${imp.errores.slice(0, 15).map((e) => `<li>${esc(e)}</li>`).join("")}${imp.errores.length > 15 ? `<li>… y ${imp.errores.length - 15} más</li>` : ""}</ul><p class="txt">Lo que tiene problemas no se carga; el resto sí.</p>` : ""}
      <div class="acts"><button class="btn sm primary" type="button" data-act="xlsConfirmar"${hay ? "" : " disabled"}>${ocupado === "xls" ? "Cargando…" : "Confirmar carga"}</button><button class="btn sm ghost" type="button" data-act="xlsCancelar">Cancelar</button></div></section>`;
  }
  return `<section class="caja"><h2>Cargar desde Excel</h2>
    <p class="txt">Un solo archivo con dos hojas: <b>Trabajadores</b> (crea o actualiza a cada uno, con su obra y su horario fijo) y <b>Turnos</b> (el horario de cada fecha, para turnos rotativos). La plantilla sale con los trabajadores de esta obra y los días de ${esc(new Date(fecha + "T12:00:00-05:00").toLocaleDateString("es-EC", { timeZone: TZ, month: "long", year: "numeric" }))}.</p>
    <div class="acts"><button class="btn sm" type="button" data-act="xlsPlantilla">Descargar plantilla</button><label for="xls" class="btn sm primary">${ocupado === "xls" ? "Leyendo…" : "Subir Excel"}</label></div>
    <p class="txt">En cada celda de Turnos: el nombre de un horario, unas horas como <b>07:00-16:00</b> (o <b>07:00-16:00/60</b> con el almuerzo), <b>Libre</b>, o <b>Fijo</b> para volver al horario fijo. Vacía no cambia nada.</p></section>`;
}
function htmlEditorHorario() {
  const h = edH;
  return `<section class="caja"><h2>${h.id ? "Editar horario" : "Nuevo horario"}</h2>
    <label class="fld"><span>Nombre</span><input type="text" id="hNombre" maxlength="60" value="${esc(h.nombre)}" placeholder="Jornada normal"></label>
    <div class="semana"><div class="dia cab"><span>Día</span><span>Entrada</span><span>Salida</span><span>Almuerzo (min)</span></div>${DIAS.map((n, i) => { const d = h.dias[i + 1], on = !!d;
      return `<div class="dia"><label class="chk"><input type="checkbox" data-dia="${i + 1}"${on ? " checked" : ""}><span>${n}</span></label>
        <input type="time" aria-label="Entrada ${n}" data-de="${i + 1}" value="${esc(on ? d.e : "07:00")}"${on ? "" : " disabled"}>
        <input type="time" aria-label="Salida ${n}" data-ds="${i + 1}" value="${esc(on ? d.s : "16:00")}"${on ? "" : " disabled"}>
        <input type="number" aria-label="Almuerzo ${n}, minutos" data-da="${i + 1}" min="0" max="180" step="5" value="${on ? +d.alm || 0 : 60}"${on ? "" : " disabled"}></div>`; }).join("")}
      <p class="txt">El almuerzo se descuenta cuando se trabajan más de 5 horas.</p></div>
    <div class="grid3f"><label class="fld"><span>Tolerancia de atraso (min)</span><input type="number" id="hTol" min="0" max="60" value="${h.tolerancia_min}"></label>
      <label class="fld"><span>Hora extra desde (min)</span><input type="number" id="hDesde" min="0" max="240" value="${h.extra_desde_min}"></label>
      <label class="fld"><span>Tramos de (min)</span><input type="number" id="hRed" min="1" max="60" value="${h.extra_redondeo_min}"></label></div>
    <p class="txt">Ejemplo con salida a las 16:00, desde 30 y tramos de 30: quien sale 16:20 no tiene hora extra; quien sale 17:10 tiene 1 hora.</p>
    <div class="acts"><button class="btn sm primary" type="button" data-act="hGuardar">Guardar horario</button><button class="btn sm ghost" type="button" data-act="hCancelar">Cancelar</button></div></section>`;
}
function htmlManual() {
  const ahora = hora(Date.now());
  return `<section class="caja"><h2>Marcación a mano</h2><p class="txt">Para corregir un olvido. Queda identificada como manual, con tu usuario.</p>
    <div class="grid3f"><label class="fld"><span>Trabajador</span><select id="mTrab">${deObra().map((t) => `<option value="${t.id}">${esc(t.nombres)}</option>`).join("")}</select></label>
      <label class="fld"><span>Tipo</span><select id="mTipo"><option value="entrada">Entrada</option><option value="salida">Salida</option></select></label>
      <label class="fld"><span>Hora</span><input type="time" id="mHora" value="${ahora}"></label></div>
    <label class="fld"><span>Motivo</span><input type="text" id="mNota" maxlength="140" placeholder="Olvidó marcar la salida"></label>
    <div class="acts"><button class="btn primary sm" type="button" data-act="manualOk">Guardar</button><button class="btn sm ghost" type="button" data-act="manualNo">Cancelar</button></div></section>`;
}
function htmlEnlaces() {
  const l = deObra(), s = servicio;
  const est = !s ? `<span class="chip">Consultando el servicio de rostros…</span>`
    : s.error ? `<span class="chip mal">No se pudo consultar: ${esc(s.error)}</span>`
    : !s.configurado ? `<span class="chip av">Servicio de rostros sin configurar</span>`
    : !s.responde ? `<span class="chip mal">El servicio de rostros no responde</span>`
    : `<span class="chip ok">Servicio de rostros activo</span>${s.yolo ? `<span class="chip ok">YOLO activo</span>` : ""}<span class="chip ${s.epp ? "ok" : ""}">${s.epp ? "Detecta casco y chaleco" : "Sin modelo de casco y chaleco"}</span>`;
  const activo = s && s.configurado && s.responde;
  return `
  <section class="caja"><h2>Comparación de rostro</h2><div class="chips">${est}</div>
    <p class="txt">${activo ? "Toma a cada trabajador una foto de registro: de frente, sin casco ni gafas y con buena luz. Cada selfie se compara con esa foto." : "Mientras el servicio no esté activo, las marcaciones se guardan con la selfie como evidencia y sin comparar. Los pasos están en la guía (LEEME → Marcación)."}</p></section>
  <section class="caja"><h2>Trabajadores de la obra (${l.length})</h2>
    <div class="lista">${l.map((t) => `<div class="renglon"><div><b>${esc(t.nombres)}</b><span class="chips"><span class="chip ${t.rostro_fecha ? "ok" : ""}">${t.rostro_fecha ? "Rostro registrado " + fCorta(t.rostro_fecha) : "Sin foto de registro"}</span><span class="chip ${t.marca_token ? "ok" : ""}">${t.marca_token ? "Con enlace" : "Sin enlace"}</span></span></div>
      <div class="acts">
        <label for="fotoReg" class="btn sm" data-reg="${t.id}"${activo ? "" : ' aria-disabled="true" style="opacity:.5;pointer-events:none"'}>${ocupado === "r" + t.id ? "Guardando…" : t.rostro_fecha ? "Cambiar foto" : "Foto de registro"}</label>
        ${t.rostro_fecha ? `<button class="btn sm ghost" type="button" data-act="delRostro" data-id="${t.id}">${confirma === "dr" + t.id ? "¿Borrar rostro?" : "Borrar rostro"}</button>` : ""}
        ${t.marca_token ? `<button class="btn sm" type="button" data-act="copiar" data-id="${t.id}">Copiar enlace</button><a class="btn sm" target="_blank" rel="noopener" href="${esc(waUrl(t))}">WhatsApp</a><button class="btn sm ghost" type="button" data-act="renovar" data-id="${t.id}">${confirma === "rn" + t.id ? "¿Renovar? El anterior deja de servir" : "Renovar"}</button>`
          : `<button class="btn sm primary" type="button" data-act="crear" data-id="${t.id}">Crear enlace</button>`}
      </div></div>`).join("") || `<p class="txt">No hay trabajadores activos en esta obra. Agrégalos en Personal.</p>`}</div></section>`;
}
function waUrl(t) {
  let tel = String(t.telefono || "").replace(/\D/g, "");
  if (/^09\d{8}$/.test(tel)) tel = "593" + tel.slice(1); else if (!/^593\d{9}$/.test(tel)) tel = "";
  const msg = `Hola ${t.nombres.split(" ")[0]}, este es tu enlace personal para marcar la entrada y la salida en ${obra().nombre || "la obra"}. No lo compartas: ${enlace(t.marca_token)}`;
  return "https://wa.me/" + tel + "?text=" + encodeURIComponent(msg);
}
function htmlZona() {
  const o = obra(), adm = esAdmin(), hay = o.lat !== null && o.lat !== undefined && o.lng !== null && o.lng !== undefined;
  return `
  <section class="caja"><h2>Zona permitida de ${esc(o.nombre || "")}</h2>
    <p class="txt">Centro de la obra y radio. Quien marque desde su celular fuera de ese radio queda para revisión. Se suma la imprecisión del GPS, hasta 50 m.</p>
    <div class="grid2f"><label class="fld"><span>Coordenadas (latitud, longitud)</span><input type="text" id="zCoord" value="${hay ? o.lat + ", " + o.lng : ""}" placeholder="-2.8974, -79.0045"${adm ? "" : " disabled"}></label>
      <label class="fld"><span>Radio (m)</span><input type="number" id="zRadio" min="20" max="2000" value="${o.radio_m || 100}"${adm ? "" : " disabled"}></label></div>
    ${adm ? `<div class="acts"><button class="btn sm" type="button" data-act="aqui">${ocupado === "gps" ? "Leyendo ubicación…" : "Usar mi ubicación actual"}</button><button class="btn sm primary" type="button" data-act="zonaOk">Guardar zona</button>${hay ? `<a class="btn sm ghost" target="_blank" rel="noopener" href="https://www.google.com/maps?q=${o.lat},${o.lng}">Ver en el mapa</a>` : ""}</div>` : `<p class="txt">Solo el administrador cambia la zona.</p>`}
    ${hay ? "" : `<div class="alertbar"><b>Esta obra no tiene zona.</b><span>Sin zona se registra la ubicación, pero no se sabe si está dentro o fuera.</span></div>`}
  </section>
  <section class="caja"><h2>Quiosco de la obra</h2>
    <p class="txt">Un teléfono o tablet fijo en la obra. Los trabajadores tocan su nombre y se toman la selfie; no necesita usuario ni contraseña, solo este enlace.</p>
    ${o.quiosco_token ? `<div class="enlace">${esc(enlace(o.quiosco_token))}</div>
      <div class="acts"><button class="btn sm" type="button" data-act="copiarQ">Copiar enlace</button><a class="btn sm" target="_blank" rel="noopener" href="${esc(enlace(o.quiosco_token))}">Abrir</a>
      ${adm ? `<button class="btn sm ghost" type="button" data-act="renovarQ">${confirma === "rq" ? "¿Renovar? El anterior deja de servir" : "Renovar"}</button><button class="btn sm ghost" type="button" data-act="quitarQ">${confirma === "qq" ? "¿Quitar el quiosco?" : "Quitar"}</button>` : ""}</div>
      <ol class="pasos"><li>Abre el enlace en el equipo que se queda en la obra.</li><li>En el navegador elige «Agregar a pantalla de inicio».</li><li>Déjalo a cargo del residente o del bodeguero, con cargador.</li></ol>`
    : adm ? `<div class="acts"><button class="btn sm primary" type="button" data-act="crearQ">Crear enlace de quiosco</button></div>` : `<p class="txt">El administrador todavía no crea el enlace del quiosco.</p>`}
  </section>`;
}

/* ---------- selfies ---------- */
let bajando = 0;
async function bajarFotos() {
  const pend = [...new Set(marcas.map((m) => m.foto_key).filter((k) => k && !fotos[k]))];
  if (!pend.length || bajando) return;
  bajando = 1; const tk = await tokenSesion();
  const uno = async (k) => {
    fotos[k] = "…";
    try { const r = await fetch(`/api/fotos?obra=${obraId}&key=${encodeURIComponent(k)}`, { headers: { Authorization: "Bearer " + tk } }); fotos[k] = r.ok ? URL.createObjectURL(await r.blob()) : "x"; }
    catch (_) { fotos[k] = "x"; }
    const el = document.querySelector(`[data-foto="${CSS.escape(k)}"]`);
    if (el && fotos[k] !== "x") { const b = document.createElement("button"); b.type = "button"; b.className = "th"; b.dataset.ver = k; b.setAttribute("aria-label", "Ver selfie"); const im = new Image(); im.src = fotos[k]; im.alt = ""; b.appendChild(im); el.replaceWith(b); }
    else if (el) el.textContent = "—";
  };
  const cola = pend.slice(); await Promise.all([0, 1, 2, 3].map(async () => { while (cola.length) await uno(cola.shift()); }));
  bajando = 0;
}
function reducir(file, max, q) {
  return new Promise((ok, no) => {
    const u = URL.createObjectURL(file), im = new Image();
    im.onload = () => { try { const k = Math.min(1, max / Math.max(im.width, im.height)), c = document.createElement("canvas"); c.width = Math.max(1, Math.round(im.width * k)); c.height = Math.max(1, Math.round(im.height * k)); c.getContext("2d").drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(u); c.toBlob((b) => (b ? ok(b) : no(new Error("foto"))), "image/jpeg", q); } catch (e) { no(e); } };
    im.onerror = () => { URL.revokeObjectURL(u); no(new Error("foto")); };
    im.src = u;
  });
}

/* ---------- Excel: trabajadores y turnos ---------- */
const pad2 = (n) => String(n).padStart(2, "0");
const norm = (v) => String(v ?? "").trim();
const clave = (v) => norm(v).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ");
const cedulaDe = (v) => { let c = norm(v).replace(/\D/g, ""); if (c.length === 9) c = "0" + c; return c; };      // Excel se come el cero inicial
const telDe = (v) => { let t = norm(v).replace(/[^\d+]/g, ""); if (/^9\d{8}$/.test(t)) t = "0" + t; return t; };
function fechaCelda(v) {
  if (v instanceof Date && !isNaN(v)) { const d = new Date(v.getTime() + 3600000); return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()); }
  const t = norm(v); let m = /(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t); if (m) return m[1] + "-" + pad2(m[2]) + "-" + pad2(m[3]);
  m = /(\d{1,2})[\/.](\d{1,2})[\/.](\d{4})/.exec(t); if (m) return m[3] + "-" + pad2(m[2]) + "-" + pad2(m[1]);
  return "";
}
// Una celda de la hoja Turnos: nombre de horario, horas escritas, Libre o Fijo
function celdaTurno(v, horPor) {
  const k = clave(v);
  if (["libre", "descanso", "franco", "l", "d"].includes(k)) return { libre: true, horario_id: null, e: null, s: null, alm: 0 };
  if (k === "fijo") return { fijo: true };
  const m = /^(\d{1,2})[:.h](\d{2})\s*(?:-|–|a)\s*(\d{1,2})[:.h](\d{2})(?:\s*\/\s*(\d{1,3}))?$/.exec(k);
  if (m) {
    const e = pad2(m[1]) + ":" + m[2], s2 = pad2(m[3]) + ":" + m[4];
    if (+m[1] > 23 || +m[2] > 59 || +m[3] > 23 || +m[4] > 59 || s2 <= e) return null;
    const largo = +m[3] * 60 + +m[4] - (+m[1] * 60 + +m[2]);
    return { libre: false, horario_id: null, e, s: s2, alm: m[5] !== undefined ? Math.min(180, +m[5]) : largo > 300 ? 60 : 0 };
  }
  const h = horPor.get(k);
  return h ? { libre: false, horario_id: h.id, e: null, s: null, alm: 0 } : null;
}
function bajar(nombre, bytes, tipo) {
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([bytes], { type: tipo })); a.download = nombre; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function plantillaExcel() {
  if (!window.XLSX) return toast("No se pudo cargar el lector de Excel. Revisa la conexión y recarga la página.");
  const l = deObra(), o = obra(), nomH = (id) => (horarios.find((h) => h.id === id) || {}).nombre || "";
  const t1 = [["Cédula", "Nombres", "Cargo", "Teléfono", "Obra", "Horario", "Jornal"], ...l.map((t) => [t.cedula || "", t.nombres, t.cargo || "", t.telefono || "", o.nombre || "", nomH(t.horario_id), +t.jornal || ""])];
  const [y, m] = fecha.split("-").map(Number), n = new Date(Date.UTC(y, m, 0)).getUTCDate(), dias = [];
  for (let d = 1; d <= n; d++) { const f = y + "-" + pad2(m) + "-" + pad2(d); dias.push(DIAS_C[diaSemana(f) - 1] + " " + f); }
  const t2 = [["Cédula", "Nombres", ...dias], ...l.map((t) => [t.cedula || "", t.nombres])];
  const ayuda = [["Cómo llenar este archivo"], [""],
    ["Hoja Trabajadores"], ["Una fila por trabajador. Si la cédula ya existe, se actualizan sus datos; si no, se crea."], ["Un trabajador nuevo necesita Nombres y Obra. Las celdas vacías no cambian nada."], [""],
    ["Hoja Turnos"], ["Una fila por trabajador y una columna por fecha. Sirve para turnos que cambian de un día a otro."],
    ["En cada celda: el nombre de un horario, unas horas como 07:00-16:00 (o 07:00-16:00/60 con los minutos de almuerzo), Libre, o Fijo para volver al horario fijo."],
    ["Una celda vacía no cambia nada: ese día rige el horario fijo del trabajador."], ["Puedes agregar más columnas de fecha; el encabezado debe llevar la fecha como 2026-12-31."], [""],
    ["Obras disponibles"], ...obras.map((x) => [x.nombre]), [""], ["Horarios disponibles"], ...(horarios.length ? horarios.map((h) => [h.nombre + " (" + resumenHorario(h) + ")"]) : [["Todavía no hay horarios: créalos en Marcación → Horarios."]])];
  const wb = XLSX.utils.book_new();
  const h1 = XLSX.utils.aoa_to_sheet(t1), h2 = XLSX.utils.aoa_to_sheet(t2), h3 = XLSX.utils.aoa_to_sheet(ayuda);
  h1["!cols"] = [{ wch: 12 }, { wch: 28 }, { wch: 18 }, { wch: 12 }, { wch: 22 }, { wch: 20 }, { wch: 8 }];
  h2["!cols"] = [{ wch: 12 }, { wch: 28 }, ...dias.map(() => ({ wch: 13 }))]; h3["!cols"] = [{ wch: 110 }];
  XLSX.utils.book_append_sheet(wb, h1, "Trabajadores"); XLSX.utils.book_append_sheet(wb, h2, "Turnos"); XLSX.utils.book_append_sheet(wb, h3, "Ayuda");
  bajar("marcacion-" + (o.nombre || "obra").replace(/[^\w-]+/g, "_") + "-" + fecha.slice(0, 7) + ".xlsx", XLSX.write(wb, { bookType: "xlsx", type: "array" }), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
}
async function leerExcel(file) {
  const wb = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: true });
  const filas = (n) => XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: "", raw: true });
  const busca = (ini) => { const n = wb.SheetNames.find((x) => clave(x).startsWith(ini)); return n ? filas(n) : null; };
  let trab = busca("trabajador"), tur = busca("turno");
  if (!trab && !tur && wb.SheetNames.length) {      // archivo de una sola hoja sin nombre conocido: se reconoce por sus encabezados
    const f = filas(wb.SheetNames[0]); if ((f[0] || []).some((c) => fechaCelda(c))) tur = f; else trab = f;
  }
  return { trab, tur };
}
// Compara el archivo con lo que hay y arma lo que se va a cargar; no guarda nada todavía
async function prepararCarga(h) {
  const { data: todos, error } = await sb.from("trabajadores").select("id,cedula,nombres,cargo,telefono,obra_id,horario_id,jornal");
  if (error) throw new Error(error.message);
  const porCed = new Map(), porNom = new Map();
  for (const t of todos || []) { if (t.cedula) porCed.set(cedulaDe(t.cedula), t); const k = clave(t.nombres); porNom.set(k, porNom.has(k) ? null : t); }
  const obraPor = new Map(obras.map((o) => [clave(o.nombre), o])), horPor = new Map(horarios.map((x) => [clave(x.nombre), x]));
  const errores = [], nuevos = [], cambios = [], turnosUp = new Map(), turnosDel = [], pend = new Map();
  const hallar = (ced, nom) => (ced ? porCed.get(ced) : porNom.get(clave(nom))) || null;
  if (h.trab && h.trab.length > 1) {
    const cab = h.trab[0].map(clave), col = (n) => cab.findIndex((c) => c.startsWith(n));
    const iC = col("cedula"), iN = col("nombre"), iCa = col("cargo"), iT = col("telefono"), iO = col("obra"), iH = col("horario"), iJ = col("jornal");
    if (iN < 0) errores.push("Hoja Trabajadores: falta la columna Nombres.");
    else h.trab.slice(1).forEach((r, k) => {
      const fila = "Trabajadores, fila " + (k + 2), nombres = norm(r[iN]), ced = iC >= 0 ? cedulaDe(r[iC]) : "";
      if (!nombres && !ced) return;
      if (!nombres) return errores.push(fila + ": falta el nombre.");
      if (ced && ced.length !== 10) return errores.push(fila + ": la cédula debe tener 10 dígitos.");
      const oTxt = iO >= 0 ? norm(r[iO]) : "", o = oTxt ? obraPor.get(clave(oTxt)) : null;
      if (oTxt && !o) return errores.push(fila + ": no existe la obra «" + oTxt + "».");
      const hTxt = iH >= 0 ? norm(r[iH]) : "", hh = hTxt ? horPor.get(clave(hTxt)) : null;
      if (hTxt && !hh) return errores.push(fila + ": no existe el horario «" + hTxt + "».");
      const llave = ced || clave(nombres);
      if (pend.has(llave)) return errores.push(fila + ": «" + nombres + "» está repetido en el archivo.");
      if (!ced && porNom.get(clave(nombres)) === null) return errores.push(fila + ": hay varios trabajadores llamados «" + nombres + "»; agrega la cédula.");
      const datos = {};
      if (iCa >= 0 && norm(r[iCa])) datos.cargo = norm(r[iCa]);
      if (iT >= 0 && telDe(r[iT])) datos.telefono = telDe(r[iT]);
      if (iJ >= 0 && Number(r[iJ]) > 0) datos.jornal = Number(r[iJ]);
      if (o) datos.obra_id = o.id;
      if (hh) datos.horario_id = hh.id;
      const ex = hallar(ced, nombres);
      if (ex) {
        const dif = {};
        for (const [c, v] of Object.entries({ nombres, ...datos })) if (String(ex[c] ?? "") !== String(v)) dif[c] = v;
        if (Object.keys(dif).length) cambios.push({ id: ex.id, dif });
        pend.set(llave, { id: ex.id, obra_id: datos.obra_id || ex.obra_id });
      } else {
        if (!o) return errores.push(fila + ": «" + nombres + "» es nuevo y necesita la obra.");
        nuevos.push({ cedula: ced || null, nombres, cargo: datos.cargo || null, telefono: datos.telefono || null, jornal: datos.jornal || 0, obra_id: o.id, horario_id: datos.horario_id || null, activo: true });
        pend.set(llave, { llave, obra_id: o.id });
      }
    });
  }
  if (h.tur && h.tur.length > 1) {
    const cab = h.tur[0], cabK = cab.map((c) => (c instanceof Date ? "" : clave(c)));
    const iC = cabK.findIndex((c) => c.startsWith("cedula")), iN = cabK.findIndex((c) => c.startsWith("nombre")), cols = [];
    cab.forEach((v, i) => { if (i !== iC && i !== iN) { const f = fechaCelda(v); if (f) cols.push([i, f]); } });
    if (!cols.length) errores.push("Hoja Turnos: ningún encabezado trae una fecha (por ejemplo 2026-12-31).");
    else h.tur.slice(1).forEach((r, k) => {
      const fila = "Turnos, fila " + (k + 2), ced = iC >= 0 ? cedulaDe(r[iC]) : "", nom = iN >= 0 ? norm(r[iN]) : "";
      if (!ced && !nom) return;
      const celdas = cols.map(([i, f]) => [f, r[i] instanceof Date ? "" : norm(r[i])]).filter(([, v]) => v);
      if (!celdas.length) return;
      const ex = hallar(ced, nom), p = pend.get(ced || clave(nom)), ref = p || (ex ? { id: ex.id, obra_id: ex.obra_id } : null);
      if (!ref) return errores.push(fila + ": no se encontró a «" + (nom || ced) + "». Agrégalo en la hoja Trabajadores.");
      if (!ref.obra_id) return errores.push(fila + ": «" + (nom || ced) + "» no tiene obra asignada.");
      for (const [f, v] of celdas) {
        const t = celdaTurno(v, horPor);
        if (!t) errores.push(fila + ", " + f + ": no se entiende «" + v + "».");
        else if (t.fijo) { if (ref.id) turnosDel.push({ id: ref.id, fecha: f }); }
        else turnosUp.set((ref.id || ref.llave) + "|" + f, { ref, fecha: f, ...t });
      }
    });
  }
  if (!h.trab && !h.tur) errores.push("El archivo no tiene las hojas Trabajadores ni Turnos.");
  imp = { nuevos, cambios, turnosUp: [...turnosUp.values()], turnosDel, errores, resumen: { nuevos: nuevos.length, cambios: cambios.length, turnos: turnosUp.size, quitar: turnosDel.length } };
}
async function confirmarCarga() {
  const I = imp, fallos = [], ids = new Map();
  ocupado = "xls"; render();
  if (I.nuevos.length) {
    const { data, error } = await sb.from("trabajadores").insert(I.nuevos).select("id,cedula,nombres");
    if (error) fallos.push("trabajadores nuevos (" + error.message + ")");
    else for (const t of data || []) ids.set(t.cedula ? cedulaDe(t.cedula) : clave(t.nombres), t.id);
  }
  for (const c of I.cambios) { const { error } = await sb.from("trabajadores").update(c.dif).eq("id", c.id); if (error) { fallos.push("actualizar trabajadores (" + error.message + ")"); break; } }
  const filas = I.turnosUp.map((t) => { const id = t.ref.id || ids.get(t.ref.llave); return id ? { trabajador_id: id, fecha: t.fecha, obra_id: t.ref.obra_id, horario_id: t.horario_id, e: t.e, s: t.s, alm: t.alm, libre: t.libre } : null; }).filter(Boolean);
  for (let i = 0; i < filas.length; i += 300) { const { error } = await sb.from("turnos").upsert(filas.slice(i, i + 300), { onConflict: "trabajador_id,fecha" }); if (error) { fallos.push("turnos (" + error.message + ")"); break; } }
  for (const t of I.turnosDel) await sb.from("turnos").delete().eq("trabajador_id", t.id).eq("fecha", t.fecha);
  ocupado = ""; imp = null;
  await cargarObra();
  toast(fallos.length ? "No se pudo cargar: " + fallos.join("; ") : "Carga terminada");
}

/* ---------- acciones ---------- */
async function ponerToken(id, valor) {
  const { error } = await sb.from("trabajadores").update({ marca_token: valor }).eq("id", id);
  if (error) return toast("No se pudo guardar el enlace: " + error.message), false;
  const t = trabs.find((x) => x.id === id); if (t) t.marca_token = valor; return true;
}
async function ponerQuiosco(valor) {
  const { error } = await sb.from("obras").update({ quiosco_token: valor }).eq("id", obraId);
  if (error) return toast("No se pudo guardar: " + error.message), false;
  obra().quiosco_token = valor; return true;
}
async function copiar(txt) { try { await navigator.clipboard.writeText(txt); toast("Enlace copiado"); } catch (_) { toast("No se pudo copiar. Mantén presionado el enlace para copiarlo."); } }
async function pasarAsistencia() {
  const { data: act } = await sb.from("asistencia").select("marcas").eq("obra_id", obraId).eq("fecha", fecha).maybeSingle();
  const m = { ...((act && act.marcas) || {}) }; let n = 0;
  for (const f of filas()) {
    const hx = f.x ? +f.x.horas : 0;
    if (m[f.id] && m[f.id].e) {      // ya tiene asistencia: solo se completa la hora extra aprobada
      if (hx && m[f.id].e !== "F" && !+m[f.id].hx) { m[f.id] = { ...m[f.id], hx }; n++; }
      continue;
    }
    let e = "";
    if (f.j) { if (!f.j.laborable || !f.j.programadas) continue; const r = f.j.normal / f.j.programadas; e = r >= 0.75 ? "P" : r >= 0.3 ? "M" : ""; }
    else { const h = f.tot / 3600000; e = h >= H_PRESENTE ? "P" : h >= H_MEDIO ? "M" : ""; }
    if (!e) continue;
    m[f.id] = { e, hx, cargo: f.t.cargo || "", n: f.t.nombres }; n++;
  }
  if (!n) return toast("Nada que pasar: nadie nuevo cumple lo mínimo de la jornada.");
  const { error } = await sb.from("asistencia").upsert({ obra_id: obraId, fecha, marcas: m, actualizado: new Date().toISOString() }, { onConflict: "obra_id,fecha" });
  toast(error ? "No se pudo pasar: " + error.message : n + (n === 1 ? " trabajador pasó" : " trabajadores pasaron") + " a la asistencia del día");
}
function csv() {
  const q = (v) => '"' + String(v ?? "").replace(/"/g, '""') + '"';
  const rows = [["Fecha", "Trabajador", "Cargo", "Tipo", "Hora", "Modo", "Distancia (m)", "Fuera de zona", "Rostro", "Estado", "Motivo", "Nota", "Atraso (min)", "Horas normales", "Hora extra aprobada"]];
  for (const f of filas()) for (const m of f.l) rows.push([m.fecha, f.t.nombres, f.t.cargo || "", m.tipo, hora(m.momento), m.modo, m.distancia_m ?? "", m.fuera_zona ? "sí" : "no", m.rostro_ok === true ? "coincide" : m.rostro_ok === false ? "no coincide" : "sin comparar", m.estado, m.motivo || "", m.nota || "", m === f.l[0] && f.j ? f.j.atraso : "", m === f.l[0] && f.j ? decTxt(horasDec(f.j.normal)) : "", m === f.l[0] && f.x ? decTxt(+f.x.horas) : ""]);
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["﻿" + rows.map((r) => r.map(q).join(",")).join("\n")], { type: "text/csv" }));
  a.download = "marcaciones-" + (obra().nombre || "obra").replace(/[^\w-]+/g, "_") + "-" + fecha + ".csv"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

document.addEventListener("change", async (e) => {
  const t = e.target;
  if (t.id === "obraSel") { obraId = t.value; try { localStorage.setItem("dlv-obra", obraId); } catch (_) {} confirma = ""; manual = false; return cargarObra(); }
  if (t.id === "fFecha") { const f = t.value || hoy(); fecha = f > hoy() ? hoy() : f; confirma = ""; return cargarDia(); }
  if (t.dataset.dia) { for (const k of ["de", "ds", "da"]) { const el = document.querySelector(`[data-${k}="${t.dataset.dia}"]`); if (el) el.disabled = !t.checked; } return; }
  if (t.dataset.horarioDe) {
    const id = t.dataset.horarioDe, v = t.value || null;
    const { error } = await sb.from("trabajadores").update({ horario_id: v }).eq("id", id);
    if (error) { toast("No se pudo guardar: " + error.message); return render(); }
    const x = trabs.find((y) => y.id === id); if (x) x.horario_id = v; return toast(v ? "Horario asignado" : "Queda sin horario");
  }
  if (t.id === "xls") {
    const f = t.files && t.files[0]; t.value = ""; if (!f) return;
    if (!window.XLSX) return toast("No se pudo cargar el lector de Excel. Revisa la conexión y recarga la página.");
    ocupado = "xls"; render();
    try { await prepararCarga(await leerExcel(f)); } catch (e) { imp = null; toast("No se pudo leer el archivo: " + ((e && e.message) || "formato desconocido")); }
    ocupado = ""; return render();
  }
  if (t.id === "fotoReg") {
    const f = t.files && t.files[0], id = fotoPara; t.value = ""; if (!f || !id) return;
    ocupado = "r" + id; render();
    try {
      const blob = await reducir(f, 900, 0.8);
      const r = await fetch("/api/marcar/rostro?trabajador=" + id, { method: "POST", headers: { Authorization: "Bearer " + (await tokenSesion()), "Content-Type": "image/jpeg" }, body: blob });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) toast(d.error || "No se pudo registrar el rostro.");
      else { const x = trabs.find((y) => y.id === id); if (x) x.rostro_fecha = d.rostro_fecha; toast("Rostro registrado"); }
    } catch (_) { toast("Sin conexión. Intenta de nuevo."); }
    ocupado = ""; render();
  }
});
document.addEventListener("click", async (e) => {
  if (e.target.closest("#visor")) { $("#visor").hidden = true; $("#visor").innerHTML = ""; return; }
  const reg = e.target.closest("[data-reg]"); if (reg) { fotoPara = reg.dataset.reg; return; }   // el <label> abre la cámara
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.ver) { const u = fotos[b.dataset.ver]; if (u) { $("#visor").innerHTML = `<img src="${u}" alt="Selfie de la marcación">`; $("#visor").hidden = false; } return; }
  if (b.dataset.tab) { tab = b.dataset.tab; confirma = ""; manual = false; edH = null; imp = null; render(); window.scrollTo(0, 0); if (tab === "enlaces" && !servicio) cargarServicio(); return; }
  if (b.dataset.dia) { const f = sumar(fecha, +b.dataset.dia); if (f > hoy()) return; fecha = f; confirma = ""; return cargarDia(); }
  const pedir = (k) => { if (confirma !== k) { confirma = k; render(); return true; } confirma = ""; return false; };
  if (b.dataset.est) {
    const id = b.dataset.id, m = marcas.find((x) => x.id === id); if (!m) return;
    if (b.dataset.est === "anulada" && m.estado === "ok" && pedir("an" + id)) return;
    const { error } = await sb.from("marcaciones").update({ estado: b.dataset.est, revisado_por: user.id, revisado: new Date().toISOString() }).eq("id", id);
    if (error) return toast("No se pudo guardar: " + error.message);
    m.estado = b.dataset.est; confirma = ""; render(); return;
  }
  const a = b.dataset.act, id = b.dataset.id;
  if (a !== "asistencia" && a !== "renovar" && a !== "delRostro" && a !== "renovarQ" && a !== "quitarQ" && a !== "hBorrar" && confirma) confirma = "";
  if (a === "refrescar") return cargarDia();
  if (a === "xlsPlantilla") return plantillaExcel();
  if (a === "xlsCancelar") { imp = null; return render(); }
  if (a === "xlsConfirmar") return confirmarCarga();
  if (a === "xAprobar") {
    const f = filas().find((x) => x.id === id), horas = Number(String($("#x-" + id).value).replace(",", "."));
    if (!f || !Number.isFinite(horas) || horas <= 0 || horas > 16) return toast("Escribe las horas extra a aprobar, por ejemplo 1,5");
    const { error } = await sb.from("marcacion_extras").upsert({ trabajador_id: id, fecha, obra_id: obraId, horas, calculadas: horasDec(f.j ? f.j.extra : 0), aprobado_por: user.id, aprobado: new Date().toISOString() }, { onConflict: "trabajador_id,fecha" });
    if (error) return toast("No se pudo aprobar: " + error.message);
    toast("Hora extra aprobada"); return cargarDia();
  }
  if (a === "xQuitar") {
    const { error } = await sb.from("marcacion_extras").delete().eq("trabajador_id", id).eq("fecha", fecha);
    if (error) return toast("No se pudo quitar: " + error.message);
    return cargarDia();
  }
  if (a === "hNuevo") { edH = { nombre: "", dias: Object.fromEntries([1, 2, 3, 4, 5].map((i) => [i, { e: "07:00", s: "16:00", alm: 60 }])), tolerancia_min: 5, extra_desde_min: 30, extra_redondeo_min: 30 }; return render(); }
  if (a === "hEditar") { const h = horarios.find((x) => x.id === id); if (h) edH = JSON.parse(JSON.stringify(h)); return render(); }
  if (a === "hCancelar") { edH = null; return render(); }
  if (a === "hGuardar") {
    const nombre = $("#hNombre").value.trim(), dias = {};
    if (!nombre) return toast("Ponle un nombre al horario.");
    for (let i = 1; i <= 7; i++) {
      if (!document.querySelector(`[data-dia="${i}"]`).checked) continue;
      const e = document.querySelector(`[data-de="${i}"]`).value, s2 = document.querySelector(`[data-ds="${i}"]`).value, alm = Math.round(Number(document.querySelector(`[data-da="${i}"]`).value) || 0);
      if (!/^\d{2}:\d{2}$/.test(e) || !/^\d{2}:\d{2}$/.test(s2) || s2 <= e) return toast(DIAS[i - 1] + ": la salida debe ser después de la entrada.");
      if (alm < 0 || alm > 180) return toast(DIAS[i - 1] + ": el almuerzo va de 0 a 180 minutos.");
      dias[i] = { e, s: s2, alm };
    }
    if (!Object.keys(dias).length) return toast("Marca al menos un día laborable.");
    const num = (sel, min, max, def) => { const n = Math.round(Number($(sel).value)); return Number.isFinite(n) && n >= min && n <= max ? n : def; };
    const fila = { nombre, dias, tolerancia_min: num("#hTol", 0, 60, 5), extra_desde_min: num("#hDesde", 0, 240, 30), extra_redondeo_min: num("#hRed", 1, 60, 30) };
    const q = edH.id ? sb.from("horarios").update(fila).eq("id", edH.id) : sb.from("horarios").insert(fila);
    const { error } = await q;
    if (error) return toast("No se pudo guardar: " + error.message);
    edH = null; toast("Horario guardado");
    const r = await sb.from("horarios").select("*").order("nombre"); if (!r.error) horarios = r.data || [];
    return render();
  }
  if (a === "hBorrar") {
    if (pedir("hb" + id)) return;
    const { error } = await sb.from("horarios").delete().eq("id", id);
    if (error) return toast("No se pudo eliminar: " + error.message);
    horarios = horarios.filter((h) => h.id !== id); trabs.forEach((t) => { if (t.horario_id === id) t.horario_id = null; }); return render();
  }
  if (a === "hTodos") {
    const v = $("#hTodos").value; if (!v) return toast("Elige el horario que quieres asignar.");
    const ids = deObra().map((t) => t.id);
    const { error } = await sb.from("trabajadores").update({ horario_id: v }).in("id", ids);
    if (error) return toast("No se pudo asignar: " + error.message);
    trabs.forEach((t) => { if (ids.includes(t.id)) t.horario_id = v; }); toast("Horario asignado a " + ids.length + " trabajadores"); return render();
  }
  if (a === "manual") { manual = true; return render(); }
  if (a === "manualNo") { manual = false; return render(); }
  if (a === "manualOk") {
    const tid = $("#mTrab").value, h = $("#mHora").value;
    if (!tid || !/^\d{2}:\d{2}$/.test(h)) return toast("Elige el trabajador y la hora.");
    const momento = new Date(fecha + "T" + h + ":00-05:00");
    if (momento.getTime() > Date.now() + 60000) return toast("La hora no puede ser futura.");
    const { error } = await sb.from("marcaciones").insert({ trabajador_id: tid, obra_id: obraId, tipo: $("#mTipo").value, momento: momento.toISOString(), fecha, modo: "manual", nota: $("#mNota").value.trim() || null, estado: "ok" });
    if (error) return toast("No se pudo guardar: " + error.message);
    manual = false; toast("Marcación agregada"); return cargarDia();
  }
  if (a === "asistencia") { if (pedir("asis")) return; await pasarAsistencia(); return render(); }
  if (a === "csv") return csv();
  if (a === "crear") { if (await ponerToken(id, nuevoToken())) render(); return; }
  if (a === "renovar") { if (pedir("rn" + id)) return; if (await ponerToken(id, nuevoToken())) toast("Enlace renovado. Envíale el nuevo."); return render(); }
  if (a === "copiar") { const t = trabs.find((x) => x.id === id); return t && copiar(enlace(t.marca_token)); }
  if (a === "delRostro") {
    if (pedir("dr" + id)) return;
    const r = await fetch("/api/marcar/rostro?trabajador=" + id, { method: "DELETE", headers: { Authorization: "Bearer " + (await tokenSesion()) } }).catch(() => null);
    if (!r || !r.ok) toast("No se pudo borrar el rostro."); else { const t = trabs.find((x) => x.id === id); if (t) t.rostro_fecha = null; toast("Rostro borrado"); }
    return render();
  }
  if (a === "aqui") {
    if (!navigator.geolocation) return toast("Este equipo no tiene GPS.");
    ocupado = "gps"; render();
    navigator.geolocation.getCurrentPosition(
      (p) => { ocupado = ""; render(); $("#zCoord").value = p.coords.latitude.toFixed(6) + ", " + p.coords.longitude.toFixed(6); toast("Ubicación leída (precisión " + metros(p.coords.accuracy) + "). Revisa y guarda."); },
      () => { ocupado = ""; render(); toast("No se pudo leer la ubicación. Revisa el permiso del navegador."); },
      { enableHighAccuracy: true, timeout: 15000 });
    return;
  }
  if (a === "zonaOk") {
    const c = $("#zCoord").value.split(/[,;\s]+/).filter(Boolean).map(Number), r = Math.round(Number($("#zRadio").value));
    if (c.length !== 2 || !c.every(Number.isFinite) || Math.abs(c[0]) > 90 || Math.abs(c[1]) > 180) return toast("Escribe las coordenadas como latitud, longitud. Ejemplo: -2.8974, -79.0045");
    if (!(r >= 20 && r <= 2000)) return toast("El radio debe estar entre 20 y 2000 metros.");
    const { error } = await sb.from("obras").update({ lat: c[0], lng: c[1], radio_m: r }).eq("id", obraId);
    if (error) return toast("No se pudo guardar: " + error.message);
    Object.assign(obra(), { lat: c[0], lng: c[1], radio_m: r }); toast("Zona guardada"); return render();
  }
  if (a === "crearQ") { if (await ponerQuiosco(nuevoToken())) render(); return; }
  if (a === "renovarQ") { if (pedir("rq")) return; if (await ponerQuiosco(nuevoToken())) toast("Enlace renovado. Ábrelo de nuevo en el equipo de la obra."); return render(); }
  if (a === "quitarQ") { if (pedir("qq")) return; await ponerQuiosco(null); return render(); }
  if (a === "copiarQ") return copiar(enlace(obra().quiosco_token));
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
  const qs = new URLSearchParams(location.search);
  obraId = (obras.find((o) => o.id === (qs.get("obra") || saved)) || obras[0] || {}).id || "";
  if (["dia", "horarios", "enlaces", "zona"].includes(qs.get("tab"))) tab = qs.get("tab");
  $("#obraSel").innerHTML = obras.length ? obras.map((o) => `<option value="${esc(o.id)}"${o.id === obraId ? " selected" : ""}>${esc(o.nombre)}</option>`).join("") : `<option value="">Sin obras asignadas</option>`;
  await cargarObra();
  if (tab === "enlaces") cargarServicio();
})();
})();

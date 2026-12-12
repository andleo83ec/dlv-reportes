// DLV Plataforma — Facturas SRI (solo administradores). Las facturas llegan solas por correo al servicio de integraciones,
// que las valida en el SRI. Aquí se asignan a una obra (crean el gasto en Control de costos) o a una orden de compra,
// se revisan las pendientes del SRI y se concilia el mes con el listado de comprobantes recibidos.
(function () {
"use strict";
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ymd = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
const hoy = () => ymd(new Date());
const fmtF = (f) => { if (!f) return ""; const [y, m, d] = String(f).slice(0, 10).split("-"); return d + "/" + m + "/" + y; };
const num = (v) => { const n = typeof v === "number" ? v : parseFloat(String(v ?? "").replace(",", ".")); return isFinite(n) ? n : 0; };
const r2 = (n) => Math.round(n * 100) / 100;
const money = (n) => "$ " + (n || 0).toLocaleString("es-EC", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const mesTxt = (k) => { const [y, m] = k.split("-"); return MESES[+m - 1] + " " + y; };
let toastT;
function toast(m) { const t = $("#toast"); t.textContent = m; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 4200); }

const TIPOS = { factura: "Factura", nota_credito: "Nota de crédito", nota_debito: "Nota de débito", liquidacion: "Liquidación de compra", retencion: "Retención", guia_remision: "Guía de remisión" };
const EST = { pendiente_sri: "Esperando al SRI", procesada: "Validada", ajena: "No es de DLV", no_encontrada: "No existe en el SRI", no_autorizada: "No autorizada", error: "Error" };
const CATS = { materiales: "Materiales", mano_obra: "Mano de obra", equipos: "Equipos y transporte", indirectos: "Indirectos de obra", otros: "Otros" };
const ORIG = { correo: "correo", listado_sri: "listado SRI", manual: "a mano" };

let sb = null, user = null, perfil = null, obras = [], provs = [], facts = [], links = [], ocs = [], reglas = [], detalle = {}, sinTablas = false, estado = null;
let fDesde = "", fHasta = "";
let rNom = null;   // asignación en edición: { id, texto, q, recurso, factor, soloProv, nuevo, nGrupo, nDesc, nUni }
let cat = null, catCargando = false, catFallo = false, catPrecios = null, cF = { clase: "", sub: "", grupo: "" };   // catálogo de materiales (cat_recurso) y precios reales
let tab = "asignar", sel = {}, abierto = null, fMes = "", fObra = "", fBus = "", conc = null, trabajando = false;
let rObra = "", rVer = "revisar", rBus = "", rProv = "", rRubros = {}, rLineas = {}, rCargando = false, rError = "";
let rSel = new Set(), rOrd = { k: "fecha", d: -1 }, rSolo = false, rIgual = true, rMasivo = "", rEdit = false;
const esAdmin = () => perfil && perfil.rol === "admin";
const obraNom = (id) => (obras.find((o) => o.id === id) || {}).nombre || "";
const signo = (f) => (f.cod_doc === "04" ? -1 : 1); // la nota de crédito resta
const enOC = (f) => links.find((l) => l.clave_acceso === f.clave_acceso);
const porAsignar = (f) => f.estado === "procesada" && !f.obra_id && !f.categoria && !enOC(f) && ["01", "04", "05", "03"].includes(f.cod_doc);

/* ---------- datos ---------- */
async function tok() { const { data: { session } } = await sb.auth.getSession(); return session ? session.access_token : ""; }
async function integra(ruta, opts = {}) {
  const r = await fetch("/api/integra/" + ruta, { ...opts, headers: { Authorization: "Bearer " + (await tok()), ...(opts.headers || {}) } });
  const ct = r.headers.get("Content-Type") || "";
  if (!ct.includes("json")) { if (!r.ok) throw new Error("El servicio respondió " + r.status); return r; }
  const j = await r.json();
  if (!r.ok) throw new Error(j.mensaje || j.error || "El servicio respondió " + r.status);
  return j;
}
// Supabase entrega máximo 1000 filas por consulta: se pide por páginas para no perder los meses más antiguos
async function todasPag(build) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().range(from, from + 999);
    if (error) return { error };
    out.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return { data: out };
}
const enRango = (f) => { const d = String(f.fecha_emision || "").slice(0, 10); return (!fDesde || d >= fDesde) && (!fHasta || d <= fHasta); };
const filtroFechas = () => `<label class="fld"><span>Desde</span><input id="fDesde" type="date" value="${esc(fDesde)}"></label><label class="fld"><span>Hasta</span><input id="fHasta" type="date" value="${esc(fHasta)}"></label>`;
async function cargar() {
  const desde = ymd(new Date(new Date().getFullYear(), new Date().getMonth() - 14, 1));
  const [f, l, o, ob, pv, rg] = await Promise.all([
    todasPag(() => sb.from("facturas_proveedor").select("clave_acceso,cod_doc,tipo,ruc_emisor,razon_social,numero,fecha_emision,subtotal,descuento,iva,total,estado,estado_sri,intentos,ultimo_error,origen,email_de,xml_key,pdf_key,en_listado_sri,obra_sugerida_id,obra_id,asignada_por,asignada_en,gasto_id,categoria,creado_en").gte("fecha_emision", desde).order("fecha_emision", { ascending: false }).order("clave_acceso")),
    sb.from("compras_orden_facturas").select("orden_id,clave_acceso,numero,gasto_id"),
    sb.from("compras_ordenes").select("id,numero,obra_id,proveedor_ruc,estado,subtotal,fecha,categoria,capitulo,requerimiento_id"),
    sb.from("obras").select("id,nombre,activa").order("nombre"),
    sb.from("proveedores").select("ruc,razon_social,obra_sugerida_id"),
    sb.from("reglas_obra").select("*")
  ]);
  if (f.error) { sinTablas = true; return render(); }
  facts = f.data || []; links = (l.data || []).filter((x) => x.clave_acceso); ocs = o.data || []; obras = (ob.data || []).filter((x) => x.activa !== false); provs = pv.data || []; reglas = rg.data || [];
  render();
  integra("estado").then((e) => { estado = e; render(); }).catch((e) => { estado = { error: e.message }; render(); });
}

/* ---------- render ---------- */
function render() {
  const m = $("#main");
  $("#top").hidden = !user; $("#dock").hidden = true;
  if (!user) { m.innerHTML = `<div class="empty"><b>Inicia sesión</b><span>Entra desde el menú de DLV.</span><a class="btn primary" href="/">Ir al menú</a></div>`; return; }
  if (!esAdmin()) { m.innerHTML = `<div class="empty"><b>Solo para administradores.</b><span>Las facturas de proveedores las revisa la oficina.</span><a class="btn" href="/">Volver al menú</a></div>`; return; }
  if (sinTablas) { m.innerHTML = `<div class="empty"><b>Falta activar Facturas SRI.</b><span>Ejecuta <b>supabase/integraciones.sql</b> (o <b>instalar_todo.sql</b>) en Supabase → SQL Editor y recarga.</span></div>`; return; }
  const pend = facts.filter(porAsignar), esperando = facts.filter((f) => f.estado === "pendiente_sri"), mes = hoy().slice(0, 7);
  const delMes = facts.filter((f) => String(f.fecha_emision).startsWith(mes) && f.estado === "procesada");
  const cargado = delMes.filter((f) => f.obra_id || enOC(f)).reduce((t, f) => t + signo(f) * num(f.subtotal), 0);
  const problemas = facts.filter((f) => ["no_autorizada", "no_encontrada", "error"].includes(f.estado));
  m.innerHTML = `
  ${estado && (estado.error || estado.ok === undefined) ? `<div class="alertbar"><b>El servicio de correo y SRI todavía no está conectado.</b><span>Las facturas que ya estén en la base se ven y se asignan igual. Para que lleguen solas, sigue la sección «Facturas por correo y WhatsApp» de la guía (LEEME).</span></div>` : ""}
  <section class="obracard"><div class="kpis">
    <div><small>Por asignar</small><b class="${pend.length ? "ambar" : ""}">${pend.length}</b></div><div><small>Esperando al SRI</small><b>${esperando.length}</b></div>
    <div><small>Validadas en ${MESES[+mes.slice(5) - 1]}</small><b>${delMes.length}</b></div><div><small>Cargado a obras en el mes</small><b>${money(cargado)}</b></div></div>
    ${estado && estado.ok ? `<span class="code">Llegan solas por correo y se validan en el SRI${estado.facturas && estado.facturas.ruc.length ? " · RUC " + esc(estado.facturas.ruc.join(", ")) : ""}.</span>` : ""}
  </section>
  <div class="segtabs cinco" role="tablist">${[["asignar", "Por asignar (" + pend.length + ")"], ["todas", "Todas"], ["rubros", "Rubros"], ["sri", "SRI" + (problemas.length + esperando.length ? " (" + (problemas.length + esperando.length) + ")" : "")], ["conciliar", "Conciliar"]].map(([k, v]) => `<button type="button" role="tab" data-tab="${k}" aria-selected="${tab === k}">${v}</button>`).join("")}</div>
  ${tab === "asignar" ? htmlAsignar(pend) : tab === "todas" ? htmlTodas() : tab === "rubros" ? htmlRubros() : tab === "sri" ? htmlSri(esperando, problemas) : htmlConciliar()}`;
}
function sugerida(f) {
  if (f.obra_sugerida_id) return f.obra_sugerida_id;
  const oc = ocsAbiertas(f)[0]; if (oc) return oc.obra_id;
  return (provs.find((p) => p.ruc === f.ruc_emisor) || {}).obra_sugerida_id || "";
}
const ocsAbiertas = (f) => ocs.filter((o) => o.proveedor_ruc === f.ruc_emisor && !["borrador", "anulada", "facturada"].includes(o.estado));
function htmlAsignar(pend) {
  if (!pend.length) return `<div class="empty"><b>Todo asignado.</b><span>Las próximas facturas aparecen aquí apenas lleguen por correo y el SRI las valide.</span></div>`;
  return `<div class="list">${pend.map((f) => {
    const s = sel[f.clave_acceso] || (sel[f.clave_acceso] = { obra: sugerida(f), cat: "materiales", oc: (ocsAbiertas(f)[0] || {}).id || "" });
    const os = ocsAbiertas(f);
    return `<article class="fac${abierto === f.clave_acceso ? " abierta" : ""}">
      <div class="fh"><span class="pr">${esc(f.razon_social || f.ruc_emisor)}</span><b class="tt">${money(signo(f) * num(f.total))}</b></div>
      <div class="meta"><span>${TIPOS[f.tipo] || f.tipo} ${esc(f.numero)}</span><span>${fmtF(f.fecha_emision)}</span><span>sin IVA ${money(signo(f) * num(f.subtotal))}</span><span>por ${ORIG[f.origen] || f.origen}</span></div>
      <div class="meta">${s.obra && !os.length ? `<span class="chip sug">Sugerida: ${esc(obraNom(s.obra))}</span>` : ""}${os.length ? `<span class="chip sug">${os.length === 1 ? "Hay una orden abierta" : os.length + " órdenes abiertas"} de este proveedor</span>` : ""}${f.cod_doc === "04" ? `<span class="chip">Resta del costo</span>` : ""}</div>
      <button class="lnk" type="button" data-ver="${esc(f.clave_acceso)}">${abierto === f.clave_acceso ? "Ocultar detalle" : "Ver detalle"}</button>
      ${abierto === f.clave_acceso ? htmlDetalle(f) : ""}
      <div class="asig">
        ${os.length ? `<label class="fld"><span>Orden de compra</span><select data-soc="${esc(f.clave_acceso)}"><option value="">No es de una orden</option>${os.map((o) => `<option value="${esc(o.id)}"${s.oc === o.id ? " selected" : ""}>${esc(o.numero || "OC")} · ${esc(obraNom(o.obra_id))} · ${money(num(o.subtotal))}</option>`).join("")}</select></label>` : ""}
        ${s.oc ? "" : `<label class="fld"><span>Obra</span><select data-sobra="${esc(f.clave_acceso)}"><option value="">Elegir obra…</option>${obras.map((o) => `<option value="${esc(o.id)}"${s.obra === o.id ? " selected" : ""}>${esc(o.nombre)}</option>`).join("")}</select></label>
        <label class="fld"><span>Cargar como</span><select data-scat="${esc(f.clave_acceso)}">${Object.entries(CATS).map(([k, v]) => `<option value="${k}"${s.cat === k ? " selected" : ""}>${v}</option>`).join("")}</select></label>`}
        <div class="acts"><button class="btn primary" type="button" data-asignar="${esc(f.clave_acceso)}">${s.oc ? "Vincular a la orden" : "Asignar a la obra"}</button><button class="btn sm ghost" type="button" data-noobra="${esc(f.clave_acceso)}">No es de obra</button></div>
      </div></article>`; }).join("")}</div>
  <span class="code">Al asignar, el valor sin IVA entra como gasto de esa obra en Control de costos. Si la factura es de una orden de compra, se vincula a la orden y se cruza con lo recibido.</span>`;
}
function htmlDetalle(f) {
  const d = detalle[f.clave_acceso];
  return `<div class="det">${d ? `<div class="tblw"><table><thead><tr><th>Descripción</th><th>Cant.</th><th>P. unit.</th><th>Subtotal</th></tr></thead><tbody>${d.map((x) => `<tr><td>${esc(x.descripcion)}</td><td>${num(x.cantidad).toLocaleString("es-EC", { maximumFractionDigits: 3 })}</td><td>${money(num(x.precio_unitario))}</td><td>${money(num(x.subtotal))}</td></tr>`).join("")}</tbody></table></div>` : `<span class="code">Cargando…</span>`}
    <div class="acts">${f.pdf_key ? `<button class="btn sm" type="button" data-arch="${esc(f.clave_acceso)}.pdf">PDF</button>` : ""}${f.xml_key ? `<button class="btn sm" type="button" data-arch="${esc(f.clave_acceso)}.xml">XML</button>` : ""}<span class="code clave">Clave ${esc(f.clave_acceso)}</span></div></div>`;
}
function htmlTodas() {
  const q = fBus.trim().toLowerCase();
  const meses = [...new Set(facts.map((f) => String(f.fecha_emision).slice(0, 7)))].sort().reverse();
  const lista = facts.filter((f) => f.estado === "procesada" && enRango(f) && (!fMes || String(f.fecha_emision).startsWith(fMes)) && (!fObra || (fObra === "_sin" ? !f.obra_id && !enOC(f) : f.obra_id === fObra || (enOC(f) && (ocs.find((o) => o.id === enOC(f).orden_id) || {}).obra_id === fObra)))
    && (!q || [f.razon_social, f.numero, f.ruc_emisor].some((x) => String(x || "").toLowerCase().includes(q))));
  const tot = lista.reduce((t, f) => t + signo(f) * num(f.subtotal), 0);
  return `<div class="filtros"><label class="fld"><span>Buscar</span><input id="fBus" type="search" placeholder="Proveedor, número o RUC" value="${esc(fBus)}"></label>
    <label class="fld"><span>Mes</span><select id="fMes"><option value="">Todos</option>${meses.map((k) => `<option value="${k}"${fMes === k ? " selected" : ""}>${mesTxt(k)}</option>`).join("")}</select></label>
    <label class="fld"><span>Obra</span><select id="fObra"><option value="">Todas</option><option value="_sin"${fObra === "_sin" ? " selected" : ""}>Sin obra</option>${obras.map((o) => `<option value="${esc(o.id)}"${fObra === o.id ? " selected" : ""}>${esc(o.nombre)}</option>`).join("")}</select></label>${filtroFechas()}</div>
  <div class="totline"><span>${lista.length} comprobantes</span><b>${money(tot)}</b><span>sin IVA</span></div>
  <div class="list">${lista.slice(0, 300).map((f) => { const l = enOC(f), oc = l && ocs.find((o) => o.id === l.orden_id); return `
    <button class="rep fr" type="button" data-ver="${esc(f.clave_acceso)}"><span style="min-width:0;display:flex;flex-direction:column;gap:2px"><span class="t">${esc(f.razon_social || f.ruc_emisor)}</span>
      <span class="d">${esc([TIPOS[f.tipo] || f.tipo, f.numero, fmtF(f.fecha_emision)].join(" · "))}</span>
      <span>${oc ? `<span class="pill">${esc(oc.numero || "OC")} · ${esc(obraNom(oc.obra_id))}</span>` : f.obra_id ? `<span class="pill${f.asignada_por === "asumida_por_carpeta" ? " rojo" : ""}">${esc(obraNom(f.obra_id))}${f.asignada_por === "asumida_por_carpeta" ? " · obra asumida" : ""}</span>` : f.categoria === "oficina" ? `<span class="pill">Oficina</span>` : `<span class="pill gp-aviso">Por asignar</span>`}${f.en_listado_sri ? "" : ` <span class="pill">aún no en el listado SRI</span>`}</span></span>
      <b class="mt">${money(signo(f) * num(f.subtotal))}</b></button>
    ${abierto === f.clave_acceso ? htmlDetalle(f) + (f.obra_id || f.categoria === "oficina" ? `<div><button class="btn sm ghost" type="button" data-desasignar="${esc(f.clave_acceso)}">Quitar la asignación${f.gasto_id ? " y su gasto" : ""}</button></div>` : "") : ""}`; }).join("") || `<div class="empty"><span>No hay comprobantes con ese filtro.</span></div>`}</div>`;
}
function htmlSri(esperando, problemas) {
  const fila = (f) => `<div class="rep fr"><span style="min-width:0;display:flex;flex-direction:column;gap:2px"><span class="t">${esc(f.razon_social || f.ruc_emisor)} · ${esc(f.numero)}</span>
    <span class="d">${fmtF(f.fecha_emision)} · ${EST[f.estado] || f.estado}${f.intentos ? " · " + f.intentos + " intentos" : ""}${f.ultimo_error ? " · " + esc(String(f.ultimo_error).slice(0, 80)) : ""}</span></span><span class="pill ${f.estado === "pendiente_sri" ? "" : "gp-mal"}">${EST[f.estado] || f.estado}</span></div>`;
  return `<section class="obracard"><div class="listhead"><h2 class="h2">Esperando al SRI</h2><button class="btn sm" type="button" data-act="procesar"${trabajando ? " disabled" : ""}>Reintentar ahora</button></div>
    <span class="code">Cuando una factura recién emitida aún no aparece en el SRI, el servicio la vuelve a consultar cada 15 minutos con espera creciente.</span>
    <div class="list">${esperando.map(fila).join("") || `<span class="code">Ninguna.</span>`}</div></section>
  ${problemas.length ? `<section class="obracard"><div class="listhead"><h2 class="h2">Con problemas</h2></div><span class="code">No autorizadas, inexistentes o con error: revísalas con el proveedor.</span><div class="list">${problemas.map(fila).join("")}</div></section>` : ""}
  <section class="obracard"><div class="listhead"><h2 class="h2">Agregar por clave de acceso</h2></div>
    <span class="code">Para una factura que no llegó por correo: copia los 49 dígitos de la clave de acceso del RIDE.</span>
    <div class="clavebox"><label class="fld"><span>Clave de acceso</span><input id="clave" type="text" inputmode="numeric" maxlength="60" placeholder="0711202601019078123400120020010000034121234567811"></label><button class="btn primary" type="button" data-act="clave"${trabajando ? " disabled" : ""}>Consultar al SRI</button></div></section>`;
}
function htmlConciliar() {
  return `<section class="obracard"><div class="listhead"><h2 class="h2">Conciliación mensual</h2></div>
    <ol class="pasos"><li>Entra a SRI en línea → Facturación electrónica → <b>Comprobantes electrónicos recibidos</b>.</li><li>Elige el mes y descarga el listado en TXT.</li><li>Súbelo aquí: se agregan las que no llegaron por correo y se marcan las que están en el sistema pero no en el SRI (posibles anuladas).</li></ol>
    <label class="fld"><span>Listado del SRI (TXT)</span><input id="txtSri" type="file" accept=".txt,text/plain"></label>
    <div><button class="btn primary" type="button" data-act="conciliar"${trabajando ? " disabled" : ""}>${trabajando ? "Comparando…" : "Conciliar"}</button></div>
    ${conc ? `<div class="res">
      <div><span class="chip ok">${conc.ya_registradas}</span> de ${conc.en_listado} comprobantes del listado ya estaban en el sistema.</div>
      <div><span class="chip ${conc.nuevas.length ? "aviso" : "ok"}">${conc.nuevas.length}</span> no habían llegado por correo y se agregaron${conc.nuevas.length ? ":" : "."}${conc.nuevas.length ? `<ul>${conc.nuevas.slice(0, 30).map((n) => `<li>${esc(n.proveedor || n.ruc)} · ${esc(n.numero)} · ${fmtF(n.fecha)}</li>`).join("")}</ul>` : ""}</div>
      <div><span class="chip ${conc.en_sistema_no_en_listado.length ? "aviso" : "ok"}">${conc.en_sistema_no_en_listado.length}</span> están en el sistema pero no en el listado${conc.en_sistema_no_en_listado.length ? " (revisa si fueron anuladas):" : "."}${conc.en_sistema_no_en_listado.length ? `<ul>${conc.en_sistema_no_en_listado.slice(0, 30).map((n) => `<li>${esc(n.proveedor || "")} · ${esc(n.numero)}${n.total != null ? " · " + money(num(n.total)) : ""}</li>`).join("")}</ul>` : ""}</div>
    </div>` : ""}</section>
  <section class="obracard"><div class="listhead"><h2 class="h2">Sugerir la obra</h2></div>
    <span class="code">Si la información adicional de la factura o el asunto del correo contiene esta palabra, se sugiere la obra (sin tildes ni mayúsculas). También puedes fijar la obra por defecto de un proveedor en Compras → Proveedores.</span>
    <div class="mini">${reglas.map((g) => `<div><span>«${esc(g.patron)}» → ${esc(obraNom(g.obra_id))}</span><button class="x" type="button" data-delregla="${esc(g.id)}" aria-label="Quitar">×</button></div>`).join("") || `<span class="code">Sin reglas todavía.</span>`}</div>
    <div class="grid3"><label class="fld"><span>Palabra</span><input id="rPat" type="text" placeholder="turi"></label><label class="fld"><span>Obra</span><select id="rObra">${obras.map((o) => `<option value="${esc(o.id)}">${esc(o.nombre)}</option>`).join("")}</select></label><div style="align-self:end"><button class="btn" type="button" data-act="regla">Agregar</button></div></div></section>`;
}

/* ---------- materiales por rubro ---------- */
const porRevisar = (x) => !x.rubro_id || x.rubro_confianza === "baja" || x.rubro_confianza === "sin_rubro";
const rubroTxt = (r) => (r.codigo ? r.codigo + " " : "") + r.descripcion;
async function cargarRubros(obra) {
  if (!obra) return;
  rCargando = true; rError = ""; render();
  try {
    const rb = await sb.from("rubros").select("id,codigo,descripcion,capitulo,orden,tipo").eq("obra_id", obra).order("orden");
    if (rb.error) throw rb.error;
    const rbAll = rb.data || [], rbReal = rbAll.filter((r) => r.tipo === "real");
    rRubros[obra] = rbReal.length ? rbReal : rbAll;   // con presupuesto real, los materiales se controlan contra él
    const fs = facts.filter((f) => f.obra_id === obra && f.estado === "procesada"), claves = fs.map((f) => f.clave_acceso), lin = [];
    for (let i = 0; i < claves.length; i += 40) {
      const { data, error } = await sb.from("facturas_proveedor_detalle").select("id,clave_acceso,linea,codigo,codigo_aux,detalle,descripcion,material,recurso,factor,unidad,cantidad,precio_unitario,subtotal,rubro_id,rubro_confianza,rubro_nota").in("clave_acceso", claves.slice(i, i + 40)).order("clave_acceso").order("linea");
      if (error) throw error;
      lin.push(...(data || []));
    }
    const porClave = Object.fromEntries(fs.map((f) => [f.clave_acceso, f]));
    lin.forEach((x) => { x.f = porClave[x.clave_acceso]; });
    lin.sort((a, b) => String(b.f.fecha_emision).localeCompare(String(a.f.fecha_emision)) || a.clave_acceso.localeCompare(b.clave_acceso) || a.linea - b.linea);
    rLineas[obra] = lin;
  } catch (e) { rError = /rubro_confianza|rubro_nota/.test(e.message || "") ? "Falta actualizar la base: ejecuta supabase/integraciones.sql en Supabase → SQL Editor y recarga." : "No se pudo cargar: " + (e.message || e); }
  rCargando = false; render();
}
function opcionesRubro(obra, actual) {
  const rs = rRubros[obra] || [], caps = [];
  rs.forEach((r) => { const c = r.capitulo || "Sin capítulo"; let g = caps.find((x) => x.c === c); if (!g) caps.push(g = { c, rs: [] }); g.rs.push(r); });
  return `<option value="">Sin rubro</option>` + caps.map((g) => `<optgroup label="${esc(g.c)}">${g.rs.map((r) => `<option value="${esc(r.id)}"${r.id === actual ? " selected" : ""}>${esc(rubroTxt(r))}</option>`).join("")}</optgroup>`).join("");
}
// Materiales por rubro en tres trabajos: clasificar lo pendiente, consultar lo cargado y mantener el catálogo
const RMODO = { revisar: "clasificar", tabla: "consultar", resumen: "consultar", catalogo: "catalogo", precios: "catalogo" };
function gruposRevisar(lin) {
  const g = new Map();
  lin.forEach((x) => { if (!porRevisar(x)) return; const k = x.f.ruc_emisor + "|" + x.descripcion.trim().toUpperCase(); let o = g.get(k); if (!o) g.set(k, (o = { rep: x, n: 0, s: 0 })); o.n++; o.s += signo(x.f) * num(x.subtotal); });
  return [...g.values()].sort((a, b) => Math.abs(b.s) - Math.abs(a.s));
}
function htmlRubros() {
  if (rVer === "todos") rVer = "revisar";
  const conFact = obras.filter((o) => facts.some((f) => f.obra_id === o.id && f.estado === "procesada"));
  if (!conFact.length) return `<div class="empty"><b>Todavía no hay facturas asignadas a una obra.</b><span>Asigna las facturas en «Por asignar» y aquí se reparten sus materiales por rubro.</span></div>`;
  if (!rObra || !conFact.some((o) => o.id === rObra)) rObra = conFact[0].id;
  const modo = RMODO[rVer] || "clasificar";
  const todo = rLineas[rObra], nPend = todo ? gruposRevisar(todo).length : null;
  const tb = (v, m, t) => `<button type="button" role="tab" aria-selected="${modo === m}" class="${modo === m ? "on" : ""}" data-rver="${v}">${t}</button>`;
  const tabs = `<div class="rtabs" role="tablist">${tb("revisar", "clasificar", "Clasificar" + (nPend === null ? "" : " (" + nPend + ")"))}${tb("tabla", "consultar", "Consultar")}${tb("catalogo", "catalogo", "Catálogo")}</div>`;
  const sub = (ops) => `<div class="rsub">${ops.map(([v, t]) => `<button type="button" class="${rVer === v ? "on" : ""}" data-rver="${v}">${t}</button>`).join("")}</div>`;
  if (modo === "catalogo") {
    return tabs + `<div class="filtros uno"><label class="fld"><span>Buscar en el catálogo</span><input id="rBus" type="search" placeholder="Código o descripción" value="${esc(rBus)}"></label></div>`
      + sub([["catalogo", "Materiales"], ["precios", "Precios de compra"]]) + (rVer === "precios" ? htmlPrecios() : htmlCatalogo());
  }
  // proveedores con facturas en esta obra, para la lista desplegable
  const pv = {}; facts.forEach((f) => { if (f.obra_id === rObra && f.estado === "procesada") pv[f.ruc_emisor] = f.razon_social || f.ruc_emisor; });
  const provOps = Object.entries(pv).sort((a, b) => a[1].localeCompare(b[1], "es"));
  if (rProv && !pv[rProv]) rProv = "";
  const cab = tabs + `<div class="filtros"><label class="fld"><span>Buscar material</span><input id="rBus" type="search" placeholder="Varilla, cemento, código…" value="${esc(rBus)}"></label>
    <label class="fld"><span>Obra</span><select id="rObra">${conFact.map((o) => `<option value="${esc(o.id)}"${rObra === o.id ? " selected" : ""}>${esc(o.nombre)}</option>`).join("")}</select></label>
    <label class="fld"><span>Proveedor</span><select id="rProv"><option value="">Todos (${provOps.length})</option>${provOps.map(([r, n]) => `<option value="${esc(r)}"${rProv === r ? " selected" : ""}>${esc(n)}</option>`).join("")}</select></label></div>
    <details class="rfechas"${fDesde || fHasta ? " open" : ""}><summary>Fechas${fDesde || fHasta ? ": " + [fDesde, fHasta].filter(Boolean).join(" a ") : ""}</summary><div class="filtros">${filtroFechas()}</div></details>`;
  if (rError) return cab + `<div class="empty"><span>${esc(rError)}</span></div>`;
  const lin = todo && todo.filter((x) => enRango(x.f) && (!rProv || x.f.ruc_emisor === rProv));
  if (!lin) { if (!rCargando) setTimeout(() => cargarRubros(rObra), 0); return cab + `<div class="empty"><span>Cargando materiales…</span></div>`; }
  if (!cat && lin.some((x) => x.recurso)) setTimeout(cargarCatalogo, 0);
  const rs = rRubros[rObra] || [], sinPres = rs.length ? "" : `<span class="code">Esta obra no tiene presupuesto cargado: carga los rubros en Estado de pago para poder clasificar.</span>`;
  if (modo === "consultar") {
    const pend = lin.filter(porRevisar), tot = lin.reduce((t, x) => t + signo(x.f) * num(x.subtotal), 0);
    const kp = `<section class="obracard"><div class="kpis"><div><small>Materiales</small><b>${lin.length}</b></div><div><small>Por revisar</small><b>${pend.length}</b></div>
      <div><small>Valor por revisar</small><b>${money(pend.reduce((t, x) => t + signo(x.f) * num(x.subtotal), 0))}</b></div><div><small>Total sin IVA</small><b>${money(tot)}</b></div></div>${sinPres}</section>`;
    const s2 = sub([["tabla", "Tabla"], ["resumen", "Resumen por rubro"]]);
    if (rVer === "resumen") {
      const g = {};
      lin.forEach((x) => { const k = x.rubro_id || ""; (g[k] = g[k] || { n: 0, s: 0, rev: 0 }); g[k].n++; g[k].s += signo(x.f) * num(x.subtotal); if (porRevisar(x)) g[k].rev++; });
      const filas = [...rs.filter((r) => g[r.id]).map((r) => [rubroTxt(r), g[r.id]]), ...(g[""] ? [["Sin rubro", g[""]]] : [])];
      return cab + kp + s2 + `<div class="tblw"><table><thead><tr><th>Rubro</th><th>Materiales</th><th>Por revisar</th><th>Subtotal</th></tr></thead><tbody>${filas.map(([n, v]) => `<tr><td>${esc(n)}</td><td>${v.n}</td><td>${v.rev || 0}</td><td>${money(v.s)}</td></tr>`).join("")}</tbody></table></div>`;
    }
    return cab + kp + s2 + htmlTabla(lin);
  }
  // Clasificar: un material a la vez (las líneas iguales del mismo proveedor van juntas), primero lo de más valor
  const q = sinTilde(rBus).trim();
  const grupos = gruposRevisar(lin).filter((g) => !q || [g.rep.descripcion, g.rep.material, g.rep.codigo, g.rep.detalle, g.rep.f.razon_social].some((v) => sinTilde(v).includes(q)));
  const ver = grupos.slice(0, 60), valor = grupos.reduce((t, g) => t + g.s, 0), adm = esAdmin();
  if (!grupos.length) return cab + `<div class="empty"><b>${q || rProv || fDesde || fHasta ? "Nada por clasificar con ese filtro." : "Todo clasificado en esta obra."}</b><span>En «Consultar» puedes ver y corregir lo ya clasificado.</span></div>`;
  return cab + `<div class="totline"><span>${grupos.length} ${grupos.length === 1 ? "material" : "materiales"} por clasificar</span><b>${money(valor)}</b><span>sin IVA</span></div>${sinPres}
    <div class="list">${ver.map((g) => { const x = g.rep, abierto = rNom && String(rNom.id) === String(x.id); return `<article class="fac clas${x.rubro_id ? "" : " sinrubro"}">
      <div class="fh"><span class="pr">${esc(x.descripcion)}</span><b class="tt">${money(g.s)}</b></div>
      <div class="meta"><span>${esc(x.f.razon_social || x.f.ruc_emisor)}</span><span>${g.n === 1 ? "1 línea" : g.n + " líneas iguales"}</span>${codLinea(x) ? `<span>${esc(codLinea(x))}</span>` : ""}</div>
      <div class="clgrid">
        <div class="fld"><span>Material del catálogo</span>${adm ? `<button type="button" class="btn sm pick${x.recurso ? " listo" : ""}" data-nombrar="${esc(x.id)}">${x.recurso ? esc(x.material || x.recurso) : "Elegir del catálogo"}</button>` : `<span>${esc(x.material || "Sin asignar")}</span>`}${avisoUnidad(x)}</div>
        <label class="fld"><span>Unidad de la factura</span>${adm ? `<input class="uin${x.unidad ? "" : " falta"}" type="text" data-uni="${esc(x.id)}" value="${esc(x.unidad || "")}" placeholder="u, kg, m3…" list="uniLista" autocapitalize="off">` : `<span>${esc(x.unidad || "—")}</span>`}</label>
        <label class="fld rb"><span>Rubro${x.rubro_id ? " sugerido" : ""}</span>${selRubro(x)}</label>
      </div>
      ${x.rubro_id ? `<div class="clact"><button class="btn sm primary" type="button" data-okrubro="${esc(x.id)}">Confirmar rubro${g.n > 1 ? " en las " + g.n : ""}</button><span class="code">O elige otro rubro en la lista: se guarda al elegir.</span></div>` : `<span class="code">Sin rubro: elige uno en la lista y se guarda.</span>`}
      ${abierto ? htmlNombrar() : ""}</article>`; }).join("")}</div>
    <datalist id="uniLista">${["u", "kg", "m", "m2", "m3", "saco", "gal", "l", "varilla 12 m", "rollo", "caja", "día", "mes", "viaje", "global"].map((u) => `<option value="${u}">`).join("")}</datalist>
    ${grupos.length > ver.length ? `<span class="code">Se muestran los 60 de más valor de ${grupos.length}. Al confirmar, aparecen los siguientes.</span>` : ""}`;
}

// La lista completa de rubros se llena recién al tocar el selector: con cientos de filas la pantalla sigue liviana
function selRubro(x) {
  const r = (rRubros[rObra] || []).find((k) => k.id === x.rubro_id);
  return `<select data-rubro="${esc(x.id)}" data-lazy="1"><option value="${esc(x.rubro_id || "")}">${r ? esc(rubroTxt(r)) : "Sin rubro"}</option></select>`;
}
function llenarLazy(t) {
  if (!t || !t.dataset || !t.dataset.lazy) return;
  const x = (rLineas[rObra] || []).find((l) => String(l.id) === t.dataset.rubro);
  t.innerHTML = opcionesRubro(rObra, x ? x.rubro_id : ""); delete t.dataset.lazy;
}
function renderKeep() { const el = $(".tblw.xl"), st = el ? el.scrollTop : 0, sl = el ? el.scrollLeft : 0, wy = window.scrollY; render(); const e2 = $(".tblw.xl"); if (e2) { e2.scrollTop = st; e2.scrollLeft = sl; } window.scrollTo(0, wy); }
function filasTabla(lin) {
  const q = rBus.trim().toLowerCase(), rs = rRubros[rObra] || [], cod = (x) => ((rs.find((r) => r.id === x.rubro_id) || {}).codigo || "~");
  const val = { fecha: (x) => String(x.f.fecha_emision), prov: (x) => String(x.f.razon_social || ""), fac: (x) => String(x.f.numero || ""), mat: (x) => x.material || x.descripcion, cant: (x) => num(x.cantidad), sub: (x) => num(x.subtotal), rubro: (x) => cod(x) }[rOrd.k];
  return lin.filter((x) => enRango(x.f) && (!rProv || x.f.ruc_emisor === rProv) && (!rSolo || porRevisar(x)) && (!q || [x.descripcion, x.material, x.codigo, x.codigo_aux, x.detalle, x.f.razon_social, x.f.numero].some((v) => String(v || "").toLowerCase().includes(q))))
    .sort((a, b) => { const va = val(a), vb = val(b); return (typeof va === "number" ? va - vb : String(va).localeCompare(String(vb), "es", { numeric: true })) * rOrd.d; });
}
function htmlTabla(lin) {
  if (!cat && lin.some((x) => x.recurso)) setTimeout(cargarCatalogo, 0);
  const lista = filasTabla(lin), ver = lista.slice(0, 400), th = (k, t) => `<th><button type="button" class="thb" data-rord="${k}">${t}${rOrd.k === k ? (rOrd.d > 0 ? " ▲" : " ▼") : ""}</button></th>`;
  const tot = lista.reduce((t, x) => t + signo(x.f) * num(x.subtotal), 0);
  const ed = rEdit && esAdmin(), rb = (x) => { const r = (rRubros[rObra] || []).find((k) => k.id === x.rubro_id); return r ? esc(rubroTxt(r)) : "Sin rubro"; };
  return `<div class="xlbar">
      <label class="chk"><input type="checkbox" id="rSolo"${rSolo ? " checked" : ""}>Solo por revisar</label>
      ${esAdmin() ? `<label class="chk"><input type="checkbox" id="rEdit"${rEdit ? " checked" : ""}>Editar en la tabla</label>` : ""}
      ${ed ? `<label class="chk"><input type="checkbox" id="rIgual"${rIgual ? " checked" : ""}>Al cambiar uno, cambiar todos los de igual descripción</label>` : ""}
      <button class="btn sm" type="button" data-act="rcsv">Descargar para Excel</button></div>
    <div class="xlbar"${ed ? "" : " hidden"}><span class="code" id="rCnt">${rSel.size} seleccionados</span><select id="rMasivo"><option value="">Elegir rubro…</option>${opcionesRubro(rObra, rMasivo).replace('<option value="">Sin rubro</option>', '<option value="_sin">Sin rubro</option>')}</select>
      <button class="btn sm primary" type="button" id="rBtnAsig" data-act="rasignar"${rSel.size ? "" : " disabled"}>Asignar a los seleccionados</button></div>
    ${rNom && ed ? htmlNombrar() : ""}
    <div class="totline"><span>${lista.length} materiales</span><b>${money(tot)}</b><span>sin IVA</span></div>
    <div class="tblw xl"><table><thead><tr>${ed ? `<th><input type="checkbox" data-rtodos="1" aria-label="Seleccionar todos"${ver.length && ver.every((x) => rSel.has(x.id)) ? " checked" : ""}></th>` : ""}${th("fecha", "Fecha")}${th("prov", "Proveedor")}${th("fac", "N.° factura")}${th("mat", "Material")}${th("cant", "Cant.")}<th>Unidad</th><th>P. unit.</th>${th("sub", "Subtotal")}${th("rubro", "Rubro")}</tr></thead>
    <tbody>${ver.map((x) => `<tr class="${porRevisar(x) ? "rev" : ""}">${ed ? `<td><input type="checkbox" data-rchk="${esc(x.id)}"${rSel.has(x.id) ? " checked" : ""}></td>` : ""}<td>${fmtF(x.f.fecha_emision)}</td><td>${esc(String(x.f.razon_social || x.f.ruc_emisor).slice(0, 22))}</td><td class="nf">${esc(x.f.numero || "")}</td>
      <td class="ds" title="${esc(x.rubro_nota || "")}">${x.material ? `<b>${esc(x.material)}</b><small>${x.recurso ? `<span class="ccod">${esc(x.recurso)}</span> ` : ""}${esc(x.descripcion)}</small>` : esc(x.descripcion)}${codLinea(x) ? `<small class="ccod">${esc(codLinea(x))}</small>` : ""}${avisoUnidad(x)}${ed ? ` <button type="button" class="thb nom" data-nombrar="${esc(x.id)}">${x.recurso ? "cambiar material" : "asignar material"}</button>` : ""}</td><td>${num(x.cantidad).toLocaleString("es-EC", { maximumFractionDigits: 3 })}</td><td>${ed ? `<input class="uin${x.unidad ? "" : " falta"}" type="text" data-uni="${esc(x.id)}" value="${esc(x.unidad || "")}" placeholder="unidad" list="uniLista" autocapitalize="off">` : esc(x.unidad || "—")}</td><td>${money(num(x.precio_unitario))}</td><td>${money(signo(x.f) * num(x.subtotal))}</td><td>${ed ? selRubro(x) : rb(x)}</td></tr>`).join("") || `<tr><td colspan="10">Sin materiales con ese filtro.</td></tr>`}</tbody></table></div>
    <datalist id="uniLista">${["u", "kg", "m", "m2", "m3", "saco", "gal", "l", "varilla 12 m", "rollo", "caja", "día", "mes", "viaje", "global"].map((u) => `<option value="${u}">`).join("")}</datalist>
    ${lista.length > 400 ? `<span class="code">Se muestran 400 de ${lista.length}: usa el buscador o «Solo por revisar» para acotar. La asignación a iguales sí alcanza a todos.</span>` : ""}`;
}

/* ---------- catálogo de materiales: cada línea de factura se asigna a un material del catálogo (clase › subclase › grupo) ---------- */
const sinTilde = (v) => String(v || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const UNI_EQ = { und: "u", unidad: "u", un: "u", pza: "u", galo: "gal", galon: "gal", lt: "l", ltr: "l", ml: "m", roll: "rollo", dia: "día" };
const uniNorm = (u) => { const k = sinTilde(u).trim(); return UNI_EQ[k] || k; };
async function cargarCatalogo() {
  if (cat || catCargando || catFallo) return;
  catCargando = true;
  try {
    const [cl, sc, gr, rc] = await Promise.all([sb.from("cat_clase").select("codigo,descripcion"), sb.from("cat_subclase").select("codigo,clase,descripcion"), sb.from("cat_grupo").select("codigo,subclase,descripcion").order("codigo"),
      todasPag(() => sb.from("cat_recurso").select("codigo,grupo,descripcion,unidad,precio_ref").eq("activo", true).order("codigo"))]);
    const err = cl.error || sc.error || gr.error || rc.error; if (err) throw err;
    const C = Object.fromEntries(cl.data.map((c) => [c.codigo, c.descripcion])), S = Object.fromEntries(sc.data.map((c) => [c.codigo, c]));
    const grupos = gr.data.map((g) => { const s = S[g.subclase] || {}; return { codigo: g.codigo, nombre: g.descripcion, sub: g.subclase, clase: s.clase || "", ruta: [C[s.clase], s.descripcion, g.descripcion].filter(Boolean).join(" › ") }; });
    const G = Object.fromEntries(grupos.map((g) => [g.codigo, g]));
    cat = { grupos, rec: rc.data.map((r) => { const g = G[r.grupo] || {}; return { ...r, sub: g.sub || "", clase: g.clase || "", ruta: g.ruta || "", k: sinTilde(r.codigo + " " + r.descripcion) }; }) };
    // solo las clases, subclases y grupos que tienen materiales
    const usaC = new Set(cat.rec.map((r) => r.clase)), usaS = new Set(cat.rec.map((r) => r.sub)), usaG = new Set(cat.rec.map((r) => r.grupo));
    cat.clases = cl.data.filter((c) => usaC.has(c.codigo)).sort((a, b) => a.codigo.localeCompare(b.codigo));
    cat.subs = sc.data.filter((c) => usaS.has(c.codigo)).sort((a, b) => a.codigo.localeCompare(b.codigo));
    cat.gUso = grupos.filter((g) => usaG.has(g.codigo));
    cat.por = Object.fromEntries(cat.rec.map((r) => [r.codigo, r]));
  } catch (e) { catFallo = true; toast("No se pudo cargar el catálogo: " + (e.message || e)); }
  catCargando = false; if (rNom || rVer !== "resumen") renderKeep();
}
function avisoUnidad(x) {
  if (!x.recurso || !cat || !x.unidad) return "";
  const r = cat.por[x.recurso]; if (!r || !r.unidad || uniNorm(r.unidad) === uniNorm(x.unidad) || num(x.factor) > 0) return "";
  return `<span class="uav" title="La factura viene en ${esc(x.unidad)} y el catálogo en ${esc(r.unidad)}: falta el factor de conversión">unidad distinta</span>`;
}
// Materiales que cumplen clase › subclase › grupo y el texto buscado (primero los que más palabras comparten)
function catFiltrados() {
  const ps = [...new Set(sinTilde(rNom.q).split(/[^a-z0-9/.]+/).filter((p) => p.length > 1))];
  const base = cat.rec.filter((r) => (!rNom.fClase || r.clase === rNom.fClase) && (!rNom.fSub || r.sub === rNom.fSub) && (!rNom.fGrupo || r.grupo === rNom.fGrupo));
  return ps.length ? base.map((r) => ({ r, n: ps.filter((p) => r.k.includes(p)).length })).filter((m) => m.n).sort((x, y) => y.n - x.n).map((m) => m.r) : base;
}
const codLinea = (x) => [x.codigo ? "cód. " + x.codigo : "", x.codigo_aux && x.codigo_aux !== x.codigo ? "aux. " + x.codigo_aux : "", x.detalle || ""].filter(Boolean).join(" · ");
function htmlResultados() {
  if (!cat) return `<option value="">${catFallo ? "No se pudo cargar el catálogo: recarga la página" : "Cargando catálogo…"}</option>`;
  const todos = catFiltrados(), res = todos.slice(0, 400), sel = rNom.recurso && cat.por[rNom.recurso];
  return `<option value="">${todos.length ? "Elegir material (" + todos.length + (todos.length > res.length ? ", se muestran " + res.length : "") + ")…" : "Ningún material con ese filtro"}</option>`
    + (sel && !res.includes(sel) ? `<option value="${esc(sel.codigo)}" selected>${esc(sel.descripcion)} · ${esc(sel.unidad || "")} · ${esc(sel.codigo)}</option>` : "")
    + res.map((r) => `<option value="${esc(r.codigo)}"${rNom.recurso === r.codigo ? " selected" : ""}>${esc(r.descripcion)} · ${esc(r.unidad || "")} · ${esc(r.codigo)}</option>`).join("");
}
function htmlNombrar() {
  const x = (rLineas[rObra] || []).find((l) => String(l.id) === String(rNom.id)); if (!x) return "";
  const r = cat && rNom.recurso ? cat.por[rNom.recurso] : null, distinta = r && r.unidad && x.unidad && uniNorm(r.unidad) !== uniNorm(x.unidad);
  return `<div class="nombox"><span class="code">Proveedor: <b>${esc(x.f.razon_social || x.f.ruc_emisor)}</b> · en la factura dice «${esc(x.descripcion)}»${x.codigo ? ` (código ${esc(x.codigo)})` : ""}${x.unidad ? ` · unidad ${esc(x.unidad)}` : ""}</span>
    <div class="filtros"><label class="fld"><span>Clase</span><select id="nFClase"><option value="">Todas</option>${(cat ? cat.clases : []).map((c) => `<option value="${esc(c.codigo)}"${rNom.fClase === c.codigo ? " selected" : ""}>${esc(c.descripcion)}</option>`).join("")}</select></label>
      <label class="fld"><span>Subclase</span><select id="nFSub"><option value="">Todas</option>${(cat ? cat.subs : []).filter((c) => !rNom.fClase || c.clase === rNom.fClase).map((c) => `<option value="${esc(c.codigo)}"${rNom.fSub === c.codigo ? " selected" : ""}>${esc(c.descripcion)}</option>`).join("")}</select></label>
      <label class="fld"><span>Grupo</span><select id="nFGrupo"><option value="">Todos</option>${(cat ? cat.gUso : []).filter((g) => (!rNom.fClase || g.clase === rNom.fClase) && (!rNom.fSub || g.sub === rNom.fSub)).map((g) => `<option value="${esc(g.codigo)}"${rNom.fGrupo === g.codigo ? " selected" : ""}>${esc(g.nombre)}</option>`).join("")}</select></label></div>
    <div class="filtros"><label class="fld"><span>Buscar por palabra o código (opcional)</span><input id="nBus" type="search" placeholder="cemento, varilla, C07003016…" value="${esc(rNom.q)}"></label>
      <label class="fld"><span>Material</span><select id="nRes">${htmlResultados()}</select></label></div>
    ${r ? `<span class="code">Elegido: <b>${esc(r.descripcion)}</b> · ${esc(r.codigo)} · ${esc(r.unidad || "sin unidad")}${num(r.precio_ref) ? " · ref. " + money(num(r.precio_ref)) : ""} · ${esc(r.ruta)}</span>` : `<span class="code">Elige clase, subclase y grupo, y luego el material.</span>`}
    ${distinta ? `<label class="fld"><span>La factura viene en ${esc(x.unidad)} y el catálogo en ${esc(r.unidad)}: ¿cuántos ${esc(r.unidad)} tiene 1 ${esc(x.unidad)}?</span><input id="nFactor" type="number" inputmode="decimal" step="any" min="0" placeholder="Factor de conversión" value="${esc(rNom.factor)}"></label>` : ""}
    <label class="fld"><span>Se aplica a las líneas que digan (si lo dejas igual, solo a esta descripción exacta)</span><input id="nTexto" type="text" value="${esc(rNom.texto)}"></label>
    <label class="chk"><input type="checkbox" id="nProv"${rNom.soloProv ? " checked" : ""}>Solo cuando lo facture este proveedor</label>
    <div class="xlbar"><button class="btn sm primary" type="button" data-act="nomOk"${r ? "" : " disabled"}>Asignar y aplicar a todas las facturas</button><button class="btn sm" type="button" data-act="nomNuevo">${rNom.nuevo ? "No crear" : "No está: crear material nuevo"}</button><button class="btn sm" type="button" data-act="nomNo">Cancelar</button></div>
    ${rNom.nuevo ? `<div class="filtros"><label class="fld"><span>Categoría (clase › subclase › grupo)</span><select id="nGrupo"><option value="">Elegir…</option>${(cat ? cat.grupos : []).map((g) => `<option value="${esc(g.codigo)}"${rNom.nGrupo === g.codigo ? " selected" : ""}>${esc(g.ruta)}</option>`).join("")}</select></label>
      <label class="fld"><span>Descripción</span><input id="nDesc" type="text" value="${esc(rNom.nDesc)}"></label>
      <label class="fld"><span>Unidad</span><input id="nUni" type="text" value="${esc(rNom.nUni)}" placeholder="U, KG, M2…"></label></div>
      <div class="xlbar"><button class="btn sm primary" type="button" data-act="nomCrear">Crear en el catálogo</button><span class="code">El código se genera solo dentro del grupo.</span></div>` : ""}</div>`;
}
async function crearMaterial() {
  if (!rNom.nGrupo) return toast("Elige la categoría del material nuevo.");
  if (!rNom.nDesc.trim()) return toast("Escribe la descripción del material.");
  const { data, error } = await sb.rpc("cat_recurso_nuevo", { p_grupo: rNom.nGrupo, p_descripcion: rNom.nDesc, p_unidad: rNom.nUni || null, p_precio: null });
  if (error) return toast("No se pudo crear: " + error.message);
  const g = cat.grupos.find((k) => k.codigo === rNom.nGrupo) || {}, r = { codigo: data, grupo: rNom.nGrupo, descripcion: rNom.nDesc.trim().toUpperCase(), unidad: (rNom.nUni || "").trim().toUpperCase() || null, precio_ref: null, ruta: g.ruta || "" };
  r.k = sinTilde(r.codigo + " " + r.descripcion); cat.rec.push(r); cat.por[r.codigo] = r;
  rNom.recurso = data; rNom.nuevo = false; rNom.q = r.descripcion; toast("Material creado: " + data); render();
}
async function guardarAsignacion() {
  const x = (rLineas[rObra] || []).find((l) => String(l.id) === String(rNom.id)), r = cat && cat.por[rNom.recurso], texto = rNom.texto.trim(), escR = (v) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!x || !r) return toast("Elige el material del catálogo.");
  if (texto.length < 3) return toast("El texto que identifica al material debe tener al menos 3 caracteres.");
  const distinta = r.unidad && x.unidad && uniNorm(r.unidad) !== uniNorm(x.unidad), factor = num(rNom.factor);
  if (distinta && !(factor > 0)) return toast("Las unidades son distintas: escribe el factor de conversión.");
  // misma descripción exacta (cualquier código del proveedor) o cualquier línea que contenga el texto
  const exacta = texto === x.descripcion.trim(), patron = exacta ? "^\\s*" + escR(texto) + (/\s/.test(x.codigo || "") ? "\\s+" + escR(x.codigo.trim()) + "$" : "\\s+[^ ]*$") : escR(texto);
  const ruc = rNom.soloProv ? x.f.ruc_emisor : null;
  let q = sb.from("material_equivalencias").delete().eq("patron", patron); q = ruc ? q.eq("ruc_emisor", ruc) : q.is("ruc_emisor", null);
  const d = await q; if (d.error) return toast("No se pudo guardar: " + d.error.message);
  const { error } = await sb.from("material_equivalencias").insert({ ruc_emisor: ruc, patron, material: r.descripcion.replace(/\\/g, ""), recurso: r.codigo, factor: distinta ? factor : null });
  if (error) return toast("No se pudo guardar: " + error.message);
  const a = await sb.rpc("materiales_aplicar");
  rNom = null; catPrecios = null; toast(a.error ? "Guardado, pero no se pudo aplicar: " + a.error.message : "Material asignado en " + (a.data || 0) + " facturas");
  rLineas = {}; render();
}
// Catálogo editable: nombre, unidad y precio de referencia de cada material, filtrado por clase › subclase › grupo
function htmlCatalogo() {
  if (!cat) { cargarCatalogo(); return `<div class="empty"><span>${catFallo ? "No se pudo cargar el catálogo. Recarga la página." : "Cargando catálogo…"}</span></div>`; }
  const ps = sinTilde(rBus).split(/\s+/).filter(Boolean), adm = esAdmin();
  const lista = cat.rec.filter((r) => (!cF.clase || r.clase === cF.clase) && (!cF.sub || r.sub === cF.sub) && (!cF.grupo || r.grupo === cF.grupo) && ps.every((p) => r.k.includes(p))), ver = lista.slice(0, 300);
  const op = (arr, v, nom) => arr.map((c) => `<option value="${esc(c.codigo)}"${v === c.codigo ? " selected" : ""}>${esc(c[nom])}</option>`).join("");
  return `<div class="filtros"><label class="fld"><span>Clase</span><select id="cFClase"><option value="">Todas</option>${op(cat.clases, cF.clase, "descripcion")}</select></label>
      <label class="fld"><span>Subclase</span><select id="cFSub"><option value="">Todas</option>${op(cat.subs.filter((c) => !cF.clase || c.clase === cF.clase), cF.sub, "descripcion")}</select></label>
      <label class="fld"><span>Grupo</span><select id="cFGrupo"><option value="">Todos</option>${op(cat.gUso.filter((g) => (!cF.clase || g.clase === cF.clase) && (!cF.sub || g.sub === cF.sub)), cF.grupo, "nombre")}</select></label></div>
    <div class="totline"><span>${lista.length} materiales</span>${adm ? `<span>Cambia el nombre, la unidad o el precio en la celda: se guarda al salir de ella.</span>` : ""}</div>
    <div class="tblw xl"><table><thead><tr><th>Código</th><th>Nombre</th><th>Unidad</th><th>Precio ref.</th><th>Categoría</th></tr></thead><tbody>${ver.map((r) => `<tr><td class="nf">${esc(r.codigo)}</td>
      <td class="ds">${adm ? `<input class="cin" type="text" data-cdesc="${esc(r.codigo)}" value="${esc(r.descripcion)}">` : esc(r.descripcion)}</td>
      <td>${adm ? `<input class="uin" type="text" data-cuni="${esc(r.codigo)}" value="${esc(r.unidad || "")}" autocapitalize="characters">` : esc(r.unidad || "")}</td>
      <td>${adm ? `<input class="uin" type="number" inputmode="decimal" step="any" min="0" data-cpre="${esc(r.codigo)}" value="${r.precio_ref ?? ""}">` : (num(r.precio_ref) ? money(num(r.precio_ref)) : "—")}</td>
      <td class="ds"><small>${esc(r.ruta)}</small></td></tr>`).join("") || `<tr><td colspan="5">Sin materiales con ese filtro.</td></tr>`}</tbody></table></div>
    ${lista.length > ver.length ? `<span class="code">Se muestran ${ver.length} de ${lista.length}: elige un grupo o usa «Buscar material» para acotar.</span>` : ""}`;
}
async function guardarCat(t) {
  const cod = t.dataset.cdesc || t.dataset.cuni || t.dataset.cpre, r = cat && cat.por[cod]; if (!r) return;
  const campo = t.dataset.cdesc ? "descripcion" : t.dataset.cuni ? "unidad" : "precio_ref";
  let v = t.value.trim();
  if (campo === "descripcion") { v = v.replace(/\\/g, "").replace(/\s+/g, " "); if (v.length < 3) { t.value = r.descripcion; return toast("El nombre debe tener al menos 3 caracteres."); } }
  else if (campo === "unidad") v = v.toUpperCase() || null;
  else { v = v === "" ? null : Number(v); if (v !== null && !(v >= 0)) { t.value = r.precio_ref ?? ""; return toast("El precio no es válido."); } }
  if ((r[campo] ?? null) === v) return;
  const { error } = await sb.from("cat_recurso").update({ [campo]: v }).eq("codigo", cod);
  if (error) { t.value = r[campo] ?? ""; return toast("No se pudo guardar: " + error.message); }
  r[campo] = v; let extra = "";
  if (campo === "descripcion") {   // el nombre también se copia a las asignaciones y a las facturas que ya usan este material
    r.k = sinTilde(r.codigo + " " + v);
    const e = await sb.from("material_equivalencias").update({ material: v }).eq("recurso", cod), d = e.error ? e : await sb.from("facturas_proveedor_detalle").update({ material: v }).eq("recurso", cod);
    if (d.error) extra = ", pero no se pudo actualizar en las facturas: " + d.error.message;
    Object.values(rLineas).forEach((l) => l.forEach((y) => { if (y.recurso === cod) y.material = v; }));
  }
  t.value = v ?? ""; toast("Guardado" + extra);
}
// Precio real de compra de cada material ya asignado, contra el precio de referencia del catálogo
function htmlPrecios() {
  if (!cat) { cargarCatalogo(); return `<div class="empty"><span>Cargando catálogo…</span></div>`; }
  if (!catPrecios) { sb.from("cat_recurso_precios").select("*").then(({ data, error }) => { catPrecios = error ? [] : data || []; if (error) toast("No se pudieron leer los precios: " + error.message); if (rVer === "precios") render(); }); return `<div class="empty"><span>Calculando precios…</span></div>`; }
  const q = sinTilde(rBus), filas = catPrecios.map((p) => ({ p, r: cat.por[p.recurso] || { codigo: p.recurso, descripcion: p.recurso, k: sinTilde(p.recurso) } })).filter((f) => !q || f.r.k.includes(q)).sort((a, b) => num(b.p.subtotal) - num(a.p.subtotal));
  if (!catPrecios.length) return `<div class="empty"><b>Todavía no hay materiales asignados al catálogo.</b><span>En «Tabla tipo Excel» usa «asignar material» en cada línea; aquí aparece el precio promedio, mínimo, máximo y último de cada uno.</span></div>`;
  const dif = (f) => { const ref = num(f.r.precio_ref), pr = num(f.p.precio_prom); return ref > 0 && pr > 0 ? (pr / ref - 1) * 100 : null; };
  return `<div class="totline"><span>${filas.length} materiales asignados (todas las obras)</span></div><div class="tblw xl"><table><thead><tr><th>Código</th><th>Material</th><th>Unidad</th><th>Compras</th><th>Prov.</th><th>Promedio</th><th>Mínimo</th><th>Máximo</th><th>Último</th><th>Ref. catálogo</th><th>Dif.</th></tr></thead><tbody>${filas.map((f) => { const d = dif(f); return `<tr class="${num(f.p.precio_max) > num(f.p.precio_min) * 3 ? "rev" : ""}"><td class="nf">${esc(f.r.codigo)}</td><td class="ds">${esc(f.r.descripcion)}<small>${esc(f.r.ruta || "")}</small></td><td>${esc(f.r.unidad || "")}</td><td>${f.p.lineas}</td><td>${f.p.proveedores}</td><td><b>${money(num(f.p.precio_prom))}</b></td><td>${money(num(f.p.precio_min))}</td><td>${money(num(f.p.precio_max))}</td><td>${money(num(f.p.precio_ultimo))}</td><td>${num(f.r.precio_ref) ? money(num(f.r.precio_ref)) : "—"}</td><td>${d === null ? "—" : (d > 0 ? "+" : "") + d.toFixed(0) + " %"}</td></tr>`; }).join("")}</tbody></table></div>
    <span class="code">Promedio ponderado por cantidad, sin IVA. En rojo: el precio máximo es más de 3 veces el mínimo (revisar unidad o factor).</span>`;
}
// Unidad en que factura el proveedor: se guarda para todas las líneas con la misma descripción
async function guardarUnidad(t) {
  const x = (rLineas[rObra] || []).find((l) => String(l.id) === t.dataset.uni), u = t.value.trim().toLowerCase() || null; if (!x || (x.unidad || null) === u) return;
  const { error } = await sb.from("facturas_proveedor_detalle").update({ unidad: u }).eq("descripcion", x.descripcion);
  if (error) { t.value = x.unidad || ""; return toast("No se pudo guardar: " + error.message); }
  let n = 0; Object.values(rLineas).forEach((l) => l.forEach((y) => { if (y.descripcion === x.descripcion) { y.unidad = u; n++; } }));
  toast("Unidad guardada" + (n > 1 ? " en " + n + " líneas iguales" : "")); renderKeep();
}
async function guardarRubros(ids, rubroId) {
  const lin = rLineas[rObra] || [], patch = { rubro_id: rubroId || null, rubro_confianza: rubroId ? "alta" : "sin_rubro", rubro_nota: "Revisado por " + ((perfil && perfil.nombre) || user.email) };
  for (let i = 0; i < ids.length; i += 200) {
    const { error } = await sb.from("facturas_proveedor_detalle").update(patch).in("id", ids.slice(i, i + 200));
    if (error) { toast("No se pudo guardar: " + error.message); return render(); }
  }
  const set = new Set(ids.map(String)); lin.forEach((x) => { if (set.has(String(x.id))) Object.assign(x, patch); });
  toast(ids.length + (ids.length === 1 ? " material actualizado" : " materiales actualizados")); renderKeep();
}
function descargarCsv() {
  const lin = filasTabla(rLineas[rObra] || []), rs = rRubros[rObra] || [], c = (v) => '"' + String(v ?? "").replace(/"/g, '""') + '"', n = (v) => String(num(v)).replace(".", ",");
  const filas = [["Fecha", "Proveedor", "RUC", "Factura", "Material", "Descripción del proveedor", "Cantidad", "Unidad", "P. unitario", "Subtotal", "Código rubro", "Rubro", "Capítulo", "Confianza", "Nota", "Código catálogo", "Factor", "Código proveedor", "Código auxiliar", "Detalle adicional"].map(c).join(";")]
    .concat(lin.map((x) => { const r = rs.find((k) => k.id === x.rubro_id) || {}; return [c(fmtF(x.f.fecha_emision)), c(x.f.razon_social), c(x.f.ruc_emisor), c(x.f.numero), c(x.material || x.descripcion), c(x.descripcion), n(x.cantidad), c(x.unidad), n(x.precio_unitario), n(signo(x.f) * num(x.subtotal)), c(r.codigo), c(r.descripcion), c(r.capitulo), c(x.rubro_confianza), c(x.rubro_nota), c(x.recurso), x.factor ? n(x.factor) : "", c(x.codigo), c(x.codigo_aux), c(x.detalle)].join(";"); }));
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["﻿" + filas.join("\r\n")], { type: "text/csv;charset=utf-8" }));
  a.download = "Materiales por rubro - " + obraNom(rObra) + ".csv"; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
async function guardarRubro(id, rubroId) {
  const x = (rLineas[rObra] || []).find((l) => String(l.id) === String(id)); if (!x) return;
  // En Clasificar el cambio alcanza a las líneas por revisar del mismo proveedor con igual descripción (las que muestra la tarjeta)
  if (rVer === "revisar") { const d = x.descripcion.trim().toUpperCase(); return guardarRubros((rLineas[rObra] || []).filter((l) => porRevisar(l) && l.f.ruc_emisor === x.f.ruc_emisor && l.descripcion.trim().toUpperCase() === d).map((l) => l.id), rubroId); }
  if (rVer === "tabla" && rIgual) { const d = x.descripcion.trim().toUpperCase(); return guardarRubros((rLineas[rObra] || []).filter((l) => l.descripcion.trim().toUpperCase() === d).map((l) => l.id), rubroId); }
  const patch = { rubro_id: rubroId || null, rubro_confianza: rubroId ? "alta" : "sin_rubro", rubro_nota: "Revisado por " + ((perfil && perfil.nombre) || user.email) };
  const { error } = await sb.from("facturas_proveedor_detalle").update(patch).eq("id", x.id);
  if (error) { toast("No se pudo guardar: " + error.message); return render(); }
  Object.assign(x, patch); toast(rubroId ? "Rubro guardado" : "Quedó sin rubro"); render();
}

/* ---------- acciones ---------- */
async function verDetalle(clave) {
  abierto = abierto === clave ? null : clave; render();
  if (abierto && !detalle[clave]) { const { data } = await sb.from("facturas_proveedor_detalle").select("linea,descripcion,cantidad,precio_unitario,subtotal").eq("clave_acceso", clave).order("linea"); detalle[clave] = data || []; render(); }
}
async function asignar(clave) {
  const f = facts.find((x) => x.clave_acceso === clave), s = sel[clave], quien = (perfil && perfil.nombre) || user.email, ahora = new Date().toISOString();
  const sub = r2(signo(f) * num(f.subtotal));
  if (s.oc) {
    const oc = ocs.find((o) => o.id === s.oc);
    const g = await crearGasto({ obra_id: oc.obra_id, fecha: f.fecha_emision, categoria: oc.categoria || "materiales", capitulo: oc.capitulo || null, orden_id: oc.id, descripcion: oc.numero || "Orden de compra" }, f, sub);
    const { error } = await sb.from("compras_orden_facturas").insert({ orden_id: oc.id, clave_acceso: f.clave_acceso, numero: f.numero, fecha: f.fecha_emision, subtotal: sub, iva: r2(signo(f) * num(f.iva)), total: r2(signo(f) * num(f.total)), gasto_id: g ? g.id : null });
    if (error) return toast("No se pudo vincular: " + error.message);
    links.push({ orden_id: oc.id, clave_acceso: f.clave_acceso, numero: f.numero, gasto_id: g ? g.id : null });
    await actualizarFactura(f, { obra_id: oc.obra_id, gasto_id: g ? g.id : null, asignada_por: quien, asignada_en: ahora });
    return toast("Vinculada a " + (oc.numero || "la orden") + (g ? " · gasto cargado a " + obraNom(oc.obra_id) : ""));
  }
  if (!s.obra) return toast("Elige la obra.");
  const g = await crearGasto({ obra_id: s.obra, fecha: f.fecha_emision, categoria: s.cat }, f, sub);
  await actualizarFactura(f, { obra_id: s.obra, categoria: s.cat, gasto_id: g ? g.id : null, asignada_por: quien, asignada_en: ahora });
  toast(money(sub) + " cargados a " + obraNom(s.obra) + (g ? "" : " (activa Control de costos para crear el gasto)"));
}
async function crearGasto(base, f, sub) {
  let desc = base.descripcion || "";
  if (!desc) { if (!detalle[f.clave_acceso]) { const { data } = await sb.from("facturas_proveedor_detalle").select("descripcion").eq("clave_acceso", f.clave_acceso).order("linea").limit(3); detalle[f.clave_acceso] = data || []; } desc = detalle[f.clave_acceso].slice(0, 2).map((x) => x.descripcion).join(", "); }
  const g = { obra_id: base.obra_id, fecha: base.fecha, categoria: base.categoria, proveedor: f.razon_social || f.ruc_emisor, documento: f.numero, descripcion: (TIPOS[f.tipo] && f.cod_doc !== "01" ? TIPOS[f.tipo] + ": " : "") + (desc || "Factura de proveedor"), capitulo: base.capitulo || null, monto: sub, pagado: false, origen: "factura", orden_id: base.orden_id || null };
  let { data, error } = await sb.from("gastos").insert(g).select().single();
  if (error && /orden_id/.test(error.message || "")) { delete g.orden_id; ({ data, error } = await sb.from("gastos").insert(g).select().single()); }
  return error ? null : data;
}
async function actualizarFactura(f, patch) {
  const { data, error } = await sb.from("facturas_proveedor").update(patch).eq("clave_acceso", f.clave_acceso).select().single();
  if (error) { toast("No se pudo guardar: " + error.message); return; }
  Object.assign(f, data || patch); delete sel[f.clave_acceso]; rLineas = {}; render();
}
async function desasignar(clave) {
  const f = facts.find((x) => x.clave_acceso === clave);
  if (enOC(f)) return toast("Está vinculada a una orden: quítala desde Compras.");
  if (f.gasto_id) await sb.from("gastos").delete().eq("id", f.gasto_id);
  await actualizarFactura(f, { obra_id: null, categoria: null, gasto_id: null, asignada_por: null, asignada_en: null });
  toast("Asignación quitada");
}
async function abrirArchivo(ruta) {
  const w = window.open("", "_blank");
  try { const r = await integra("facturas/archivo/" + ruta); const u = URL.createObjectURL(await r.blob()); if (w) w.location = u; else location.href = u; setTimeout(() => URL.revokeObjectURL(u), 60000); }
  catch (e) { if (w) w.close(); toast(e.message); }
}

/* ---------- eventos ---------- */
["pointerdown", "focusin"].forEach((ev) => document.addEventListener(ev, (e) => llenarLazy(e.target)));
document.addEventListener("input", (e) => {
  const t = e.target;
  if (t.id === "fBus") { fBus = t.value; const p = t.selectionStart; render(); const b = $("#fBus"); b.focus(); b.setSelectionRange(p, p); }
  if (rNom && t.id === "nBus") { rNom.q = t.value; const r = $("#nRes"); if (r) r.innerHTML = htmlResultados(); return; }
  if (rNom && { nTexto: "texto", nFactor: "factor", nDesc: "nDesc", nUni: "nUni" }[t.id]) { rNom[{ nTexto: "texto", nFactor: "factor", nDesc: "nDesc", nUni: "nUni" }[t.id]] = t.value; return; }
  if (t.id === "rBus") { rBus = t.value; const p = t.selectionStart; render(); const b = $("#rBus"); b.focus(); b.setSelectionRange(p, p); }
});
document.addEventListener("change", (e) => {
  const t = e.target;
  if (t.id === "fMes") { fMes = t.value; render(); return; }
  if (t.id === "fObra") { fObra = t.value; render(); return; }
  if (t.id === "fDesde" || t.id === "fHasta") { if (t.id === "fDesde") fDesde = t.value; else fHasta = t.value; if (t.value) fMes = ""; rSel = new Set(); render(); return; }
  if (t.id === "rObra") { rObra = t.value; rProv = ""; rError = ""; rSel = new Set(); rMasivo = ""; render(); return; }
  if (t.id === "rProv") { rProv = t.value; rSel = new Set(); render(); return; }
  if (t.dataset.uni) return guardarUnidad(t);
  if (t.dataset.cdesc || t.dataset.cuni || t.dataset.cpre) return guardarCat(t);
  if (t.id === "cFClase") { cF = { clase: t.value, sub: "", grupo: "" }; render(); return; }
  if (t.id === "cFSub") { const c = cat.subs.find((k) => k.codigo === t.value); cF = { clase: c ? c.clase : cF.clase, sub: t.value, grupo: "" }; render(); return; }
  if (t.id === "cFGrupo") { const g = cat.gUso.find((k) => k.codigo === t.value); cF = g ? { clase: g.clase, sub: g.sub, grupo: g.codigo } : { ...cF, grupo: "" }; render(); return; }
  if (t.id === "nProv" && rNom) { rNom.soloProv = t.checked; return; }
  if (t.id === "nGrupo" && rNom) { rNom.nGrupo = t.value; return; }
  if (t.id === "nFClase" && rNom) { rNom.fClase = t.value; rNom.fSub = ""; rNom.fGrupo = ""; renderKeep(); return; }
  if (t.id === "nFSub" && rNom) { rNom.fSub = t.value; rNom.fGrupo = ""; const c = cat && cat.subs.find((k) => k.codigo === t.value); if (c) rNom.fClase = c.clase; renderKeep(); return; }
  if (t.id === "nFGrupo" && rNom) { rNom.fGrupo = t.value; const g = cat && cat.gUso.find((k) => k.codigo === t.value); if (g) { rNom.fClase = g.clase; rNom.fSub = g.sub; } renderKeep(); return; }
  if (t.id === "nRes" && rNom) { rNom.recurso = t.value; renderKeep(); return; }
  if (t.id === "rSolo") { rSolo = t.checked; renderKeep(); return; }
  if (t.id === "rIgual") { rIgual = t.checked; return; }
  if (t.id === "rMasivo") { rMasivo = t.value; return; }
  if (t.dataset.rchk) { const x = (rLineas[rObra] || []).find((l) => String(l.id) === t.dataset.rchk); if (x) { t.checked ? rSel.add(x.id) : rSel.delete(x.id); $("#rCnt").textContent = rSel.size + " seleccionados"; $("#rBtnAsig").disabled = !rSel.size; } return; }
  if (t.dataset.rtodos) { filasTabla(rLineas[rObra] || []).slice(0, 400).forEach((x) => (t.checked ? rSel.add(x.id) : rSel.delete(x.id))); renderKeep(); return; }
  if (t.id === "rEdit") { rEdit = t.checked; rNom = null; rSel = new Set(); renderKeep(); return; }
  if (t.dataset.rubro) { guardarRubro(t.dataset.rubro, t.value); return; }
  if (t.dataset.sobra) { sel[t.dataset.sobra].obra = t.value; return; }
  if (t.dataset.scat) { sel[t.dataset.scat].cat = t.value; return; }
  if (t.dataset.soc) { sel[t.dataset.soc].oc = t.value; render(); return; }
});
document.addEventListener("click", async (e) => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.tab) { tab = b.dataset.tab; abierto = null; render(); return; }
  if (b.dataset.ver) return verDetalle(b.dataset.ver);
  if (b.dataset.rord) { rOrd = { k: b.dataset.rord, d: rOrd.k === b.dataset.rord ? -rOrd.d : 1 }; renderKeep(); return; }
  if (b.dataset.act === "rcsv") return descargarCsv();
  if (b.dataset.rver) { if (RMODO[b.dataset.rver] !== RMODO[rVer]) rBus = ""; rVer = b.dataset.rver; rNom = null; rSel = new Set(); render(); return; }
  if (b.dataset.nombrar) { const x = (rLineas[rObra] || []).find((l) => String(l.id) === b.dataset.nombrar); if (!x) return; rNom = { id: x.id, texto: x.descripcion.trim(), q: "", fClase: "", fSub: "", fGrupo: "", recurso: x.recurso || "", factor: x.factor || "", soloProv: true, nuevo: false, nGrupo: "", nDesc: x.descripcion.trim(), nUni: x.unidad || "" }; const ya = cat && x.recurso && cat.por[x.recurso]; if (ya) { rNom.fClase = ya.clase; rNom.fSub = ya.sub; rNom.fGrupo = ya.grupo; } cargarCatalogo(); if (rVer === "revisar") renderKeep(); else { render(); window.scrollTo(0, 0); } return; }
  if (b.dataset.act === "nomNo") { rNom = null; renderKeep(); return; }
  if (b.dataset.act === "nomOk") return guardarAsignacion();
  if (b.dataset.act === "nomNuevo" && rNom) { rNom.nuevo = !rNom.nuevo; if (rNom.nuevo && !rNom.nGrupo) rNom.nGrupo = rNom.fGrupo; renderKeep(); return; }
  if (b.dataset.act === "nomCrear") return crearMaterial();
  if (b.dataset.act === "rasignar") { if (!rMasivo) return toast("Elige el rubro para los seleccionados."); const ids = [...rSel]; rSel = new Set(); await guardarRubros(ids, rMasivo === "_sin" ? "" : rMasivo); return; }
  if (b.dataset.okrubro) { const x = (rLineas[rObra] || []).find((l) => String(l.id) === b.dataset.okrubro); if (x) await guardarRubro(x.id, x.rubro_id); return; }
  if (b.dataset.arch) return abrirArchivo(b.dataset.arch);
  if (b.dataset.asignar) { b.disabled = true; try { await asignar(b.dataset.asignar); } finally { b.disabled = false; } return; }
  if (b.dataset.noobra) { const f = facts.find((x) => x.clave_acceso === b.dataset.noobra); await actualizarFactura(f, { categoria: "oficina", asignada_por: (perfil && perfil.nombre) || user.email, asignada_en: new Date().toISOString() }); toast("Marcada como gasto de oficina (no entra a ninguna obra)"); return; }
  if (b.dataset.desasignar) return desasignar(b.dataset.desasignar);
  if (b.dataset.delregla) { const { error } = await sb.from("reglas_obra").delete().eq("id", b.dataset.delregla); if (!error) reglas = reglas.filter((x) => String(x.id) !== b.dataset.delregla); render(); return; }
  const a = b.dataset.act;
  if (a === "regla") {
    const pat = ($("#rPat").value || "").trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, ""); if (!pat) return toast("Escribe la palabra.");
    const { data, error } = await sb.from("reglas_obra").insert({ patron: pat, obra_id: $("#rObra").value }).select().single();
    if (error) return toast("No se pudo guardar: " + error.message); reglas.push(data); render(); return;
  }
  if (a === "conciliar") {
    const f = $("#txtSri").files[0]; if (!f) return toast("Elige el TXT del SRI.");
    trabajando = true; render();
    try { conc = await integra("facturas/conciliar", { method: "POST", headers: { "Content-Type": "text/plain" }, body: await f.text() }); toast("Conciliación lista"); await cargar(); }
    catch (err) { toast(err.message); } finally { trabajando = false; render(); }
    return;
  }
  if (a === "clave") {
    const c = ($("#clave").value || "").replace(/\D/g, ""); if (c.length !== 49) return toast("La clave de acceso tiene 49 dígitos.");
    trabajando = true; render();
    try { const r = await integra("facturas/clave", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ clave: c }) }); toast("Consultada: " + (Object.values(r || {})[0] || "lista")); await cargar(); }
    catch (err) { toast(err.message); } finally { trabajando = false; render(); }
    return;
  }
  if (a === "procesar") {
    trabajando = true; render();
    try { const r = await integra("facturas/procesar", { method: "POST" }); toast(Object.keys(r || {}).length + " consultadas al SRI"); await cargar(); }
    catch (err) { toast(err.message); } finally { trabajando = false; render(); }
  }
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
  if (!esAdmin()) return render();
  await cargar();
})();
})();

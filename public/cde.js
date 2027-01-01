// DLV Plataforma — CDE (entorno común de datos) por obra: planos vigentes, revisión y aprobación, archivo de contratos
// y oficios, y acceso de proyectistas externos. Las reglas viven en supabase/cde.sql; aquí solo se muestran.
(function () {
"use strict";
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const local = (f) => new Date(String(f).length === 10 ? f + "T12:00:00" : f);
const fmtF = (f) => f ? local(f).toLocaleDateString("es-EC", { day: "2-digit", month: "2-digit", year: "numeric" }) : "";
const fmtH = (f) => f ? local(f).toLocaleString("es-EC", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
const hoy = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
const peso = (b) => !b ? "" : b < 1048576 ? Math.max(1, Math.round(b / 1024)) + " KB" : (b / 1048576).toLocaleString("es-EC", { maximumFractionDigits: 1 }) + " MB";
let toastT;
function toast(m) { const t = $("#toast"); t.textContent = m; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 4500); }

const CLASES = { plano: "Plano", tecnico: "Documento técnico", contrato: "Contrato", oficio: "Oficio o carta" };
const ESP = { Arquitectura: "ARQ", Estructura: "EST", Hidrosanitario: "HID", Eléctrico: "ELE", Mecánico: "MEC", "Contra incendios": "INC", Topografía: "TOP", Geotecnia: "GEO", General: "GEN" };
const EST = { trabajo: "En trabajo", revision: "Por aprobar", observado: "Con observaciones", vigente: "Vigente", reemplazado: "Reemplazada", retirado: "Retirada" };
const ACEPTA = ".pdf,.png,.jpg,.jpeg,.webp,.dwg,.dxf,.dwf,.dwfx,.ifc,.ifczip,.rvt,.pln,.pla,.skp,.nwd,.nwc,.db1,.edb,.e2k,.xlsx,.xls,.csv,.docx,.doc,.pptx,.txt,.zip,.rar,.7z,.p7m";

let sb = null, user = null, perfil = null, obras = [], obra = null, docs = [], recib = new Set(), oficios = [], sinTablas = false, falla = "";
let accesos = [], gente = [], equipo = new Set();
let view = "lista", tab = "vigentes", doc = null, eventos = [], leidos = [], editar = null, sube = null, pide = "", ocupado = false;
let fBus = "", fEsp = "";
const esAdmin = () => !!perfil && perfil.rol === "admin", esExterno = () => !!perfil && perfil.rol === "externo";
const legal = (d) => d.clase === "contrato" || d.clase === "oficio";
const vig = (d) => d.revs.find((r) => r.estado === "vigente");
const con = (e) => docs.filter((d) => !d.archivado).flatMap((d) => d.revs.filter((r) => e.includes(r.estado)).map((r) => ({ d, r })));
const mia = (r) => r.autor_id === user.id;

/* ---------- datos ---------- */
async function cargar() {
  const [a, b, c] = await Promise.all([
    sb.from("cde_documentos").select("*,cde_revisiones(*)").eq("obra_id", obra.id).order("codigo"),
    sb.from("cde_recibidos").select("revision_id").eq("user_id", user.id).order("fecha", { ascending: false }),
    esExterno() ? { data: [] } : sb.from("oficios").select("id,codigo,asunto,destinatario_nombre,estado,fecha_emision,pdf_key").eq("obra_id", obra.id).in("estado", ["firmado", "pendiente_firma"]).order("fecha_emision", { ascending: false })
  ]);
  if (a.error) { falla = a.error.message; return; }
  falla = "";
  docs = (a.data || []).map((d) => ({ ...d, revs: (d.cde_revisiones || []).sort((x, y) => String(y.creado).localeCompare(String(x.creado))) }));
  recib = new Set((b.data || []).map((x) => x.revision_id)); oficios = c.data || [];
  if (doc) doc = docs.find((d) => d.id === doc.id) || null;
}
async function cargarAccesos() {
  const [a, p, m] = await Promise.all([sb.from("cde_accesos").select("*").eq("obra_id", obra.id), sb.from("perfiles").select("id,nombre,email,rol").order("nombre"), sb.from("obra_miembros").select("user_id").eq("obra_id", obra.id)]);
  accesos = a.data || []; gente = p.data || []; equipo = new Set((m.data || []).map((x) => x.user_id));
}
async function abrirDoc(id) {
  doc = docs.find((d) => d.id === id); if (!doc) return toast("No tienes acceso a ese documento.");
  const v = vig(doc);
  editar = null; sube = null; pide = ""; view = "doc"; eventos = []; leidos = []; render(); window.scrollTo(0, 0);
  const [e, l] = await Promise.all([
    esExterno() ? { data: [] } : sb.from("cde_eventos").select("*").eq("documento_id", id).order("creado", { ascending: false }).limit(60),
    v ? sb.from("cde_recibidos").select("*").eq("revision_id", v.id).order("fecha") : { data: [] }]);
  if (!doc || doc.id !== id || view !== "doc" || editar || sube || pide) return;
  eventos = e.data || []; leidos = l.data || []; render();
}
async function irObra(id) {
  obra = obras.find((o) => o.id === id) || obras[0]; docs = []; oficios = []; accesos = []; sube = null; doc = null; view = "lista";
  try { localStorage.setItem("dlv-cde-obra", obra.id); } catch (_) {}
  await cargar(); if (tab === "accesos") await cargarAccesos(); render();
}
async function tok() { const { data: { session } } = await sb.auth.getSession(); return session ? session.access_token : ""; }
async function abrirArchivo(id, nombre) {
  const seVe = /\.(pdf|png|jpe?g|webp)$/i.test(nombre || "");
  const w = seVe ? window.open("", "_blank") : null;     // se abre antes de esperar para que Safari no la bloquee
  if (!seVe) toast("Descargando…");
  try {
    const r = await fetch("/api/cde?rev=" + id, { headers: { Authorization: "Bearer " + (await tok()) } });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "No se pudo abrir");
    const url = URL.createObjectURL(await r.blob());
    if (w) w.location = url; else { const a = document.createElement("a"); a.href = url; a.download = nombre || "archivo"; document.body.append(a); a.click(); a.remove(); }
    setTimeout(() => URL.revokeObjectURL(url), 120000);
  } catch (e) { if (w) w.close(); toast(e.message); }
}
async function rpc(fn, args, ok) {
  if (ocupado) return false; ocupado = true;
  const { error } = await sb.rpc(fn, args); ocupado = false;
  if (error) { toast(error.message); return false; }
  await cargar(); if (ok) toast(ok); return true;
}

/* ---------- carga de archivos ---------- */
const sigRev = (r) => !r ? "0" : /^\d+$/.test(r) ? String(+r + 1) : /^[A-Y]$/.test(r) ? String.fromCharCode(r.charCodeAt(0) + 1) : "";
const prefijo = () => (obra.codigo || obra.nombre.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/^(edificio|casa|condominio|hotel)\s+/i, "").replace(/[^A-Za-z0-9]/g, "").slice(0, 6)).toUpperCase() || "OBRA";
function sugCodigo(s) {
  const pre = [prefijo(), s.clase === "contrato" ? "CON" : s.clase === "oficio" ? "OFI" : ESP[s.especialidad] || "GEN", ""].join("-");
  const n = [...docs.map((d) => d.codigo), ...s.filas.map((f) => f.auto ? "" : f.codigo)].filter((c) => c.startsWith(pre)).map((c) => parseInt(c.slice(pre.length), 10) || 0);
  let i = n.length ? Math.max(...n) : 0;
  return () => pre + String(++i).padStart(3, "0");
}
// "MOMA-EST-012 Rev B Planta nivel 3.pdf" → código, revisión y título
function delNombre(nombre) {
  let n = nombre.replace(/\.[^.]+$/, "").replace(/_/g, " ").trim(), revision = "", codigo = "";
  n = n.replace(/(?:^|[\s\-(.])rev(?:isi[oó]n)?[\s.\-]*([0-9]{1,3}|[A-Z])(?=$|[\s\-).])\)?/i, (_, r) => { revision = r.toUpperCase().replace(/^0+(?=\d)/, ""); return " "; }).trim();
  const m = n.match(/^([A-Za-z0-9]+(?:[-.][A-Za-z0-9]+)+)(?=\s|$)/);
  if (m && /\d/.test(m[1])) { codigo = m[1].toUpperCase(); n = n.slice(m[1].length); }
  n = n.replace(/^[\s\-–.]+|[\s\-–.]+$/g, "").replace(/\s+/g, " ");
  return { codigo, revision, titulo: n };
}
const previo = (f) => docs.find((d) => d.codigo === f.codigo.trim().toUpperCase());
function completar() {
  const sig = sugCodigo(sube);
  for (const f of sube.filas) {
    if (f.hecho) continue;
    if (f.auto) f.codigo = sig();
    const p = sube.doc || previo(f), v = p && (vig(p) || p.revs.find((r) => r.estado !== "retirado"));
    if (f.revAuto) f.revision = v ? sigRev(v.revision) : "0";
    if (p && !f.titulo) f.titulo = p.titulo;
  }
}
function agregarArchivos(lista) {
  for (const file of lista) {
    const x = delNombre(file.name);
    sube.filas.push({ file, codigo: x.codigo, titulo: x.titulo, revision: x.revision, auto: !x.codigo, revAuto: !x.revision, es: file.size > 95 * 1048576 ? "Pesa más de 95 MB" : "", mal: file.size > 95 * 1048576 });
  }
  completar(); render();
}
function nuevaCarga(d) {
  const clase = d ? d.clase : tab === "archivo" ? "contrato" : "plano";
  return { doc: d || null, clase, especialidad: d ? d.especialidad : fEsp || "Arquitectura", nivel: "", contraparte: "", fecha: "", vence: "", reservado: clase === "contrato" && esAdmin(), cambios: "", destino: esAdmin() && (clase === "contrato" || clase === "oficio") ? "vigente" : "revision", filas: [] };
}
async function subirTodo() {
  const s = sube, pend = s.filas.filter((f) => !f.hecho);
  if (!pend.length) return toast("Elige al menos un archivo.");
  const cods = new Set();
  for (const f of pend) {
    f.codigo = f.codigo.trim().toUpperCase(); f.revision = f.revision.trim().toUpperCase(); f.mal = false; f.es = "";
    const falta = f.file.size > 95 * 1048576 ? "Pesa más de 95 MB" : !f.file.size ? "El archivo está vacío"
      : !s.doc && !/^[A-Z0-9][A-Z0-9._-]{0,59}$/.test(f.codigo) ? "Código: solo letras sin tilde, números, punto y guion"
      : !s.doc && !f.titulo.trim() ? "Falta el título" : !/^[A-Z0-9][A-Z0-9._-]{0,11}$/.test(f.revision) ? "Falta la revisión"
      : !s.doc && cods.has(f.codigo) ? "Código repetido en esta carga"
      : !s.doc && previo(f) && previo(f).archivado ? "Ese código es de un documento archivado: reactívalo primero" : "";
    cods.add(f.codigo);
    if (falta) { f.mal = true; f.es = falta; }
  }
  if (pend.some((f) => f.mal)) { render(); return toast("Revisa los archivos marcados."); }
  ocupado = true;
  for (const f of pend) {
    f.es = "Subiendo…"; render();
    try {
      let id = s.doc ? s.doc.id : (previo(f) || {}).id;
      if (!id) {
        const { data, error } = await sb.rpc("cde_guardar", { p_id: null, p_obra: obra.id, p: { codigo: f.codigo, titulo: f.titulo, clase: s.clase, especialidad: s.especialidad, nivel: s.nivel, contraparte: s.contraparte, fecha: s.fecha, vence: s.vence, reservado: s.reservado } });
        if (error) throw new Error(/duplicate|unique/i.test(error.message) ? "El código " + f.codigo + " ya existe en esta obra" : error.message);
        id = data; docs.push({ id, codigo: f.codigo, titulo: f.titulo, clase: s.clase, especialidad: s.especialidad, revs: [] });   // si falla el archivo, el reintento usa este mismo
      }
      const r = await fetch("/api/cde?doc=" + id, { method: "POST", body: f.file, headers: { Authorization: "Bearer " + (await tok()), "Content-Type": "application/octet-stream", "X-CDE": encodeURIComponent(JSON.stringify({ revision: f.revision, cambios: s.cambios, nombre: f.file.name, destino: s.destino })) } });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "No se pudo subir");
      f.hecho = true; f.es = "Cargado";
    } catch (e) { f.mal = true; f.es = e.message; }
  }
  ocupado = false;
  fetch("/api/push?accion=enviar", { method: "POST", headers: { Authorization: "Bearer " + (await tok()) } }).catch(() => {});   // avisos a quien aprueba
  await cargar();
  const mal = s.filas.filter((f) => !f.hecho).length;
  if (mal) { render(); return toast(mal === 1 ? "1 archivo no se cargó." : mal + " archivos no se cargaron."); }
  sube = null;
  toast(pend.length === 1 ? "Archivo cargado" : pend.length + " archivos cargados");
  if (s.doc) return abrirDoc(s.doc.id);
  view = "lista"; tab = s.clase === "contrato" || s.clase === "oficio" ? (s.destino === "vigente" ? "archivo" : "aprobar") : { vigente: "vigentes", revision: "aprobar", trabajo: "proceso" }[s.destino];
  if (s.destino === "trabajo") tab = "proceso";
  render(); window.scrollTo(0, 0);
}

/* ---------- pantallas ---------- */
function render() {
  const m = $("#main"); $("#top").hidden = !user;
  if (!user) { m.innerHTML = `<div class="empty"><b>Inicia sesión</b><span>Entra desde el menú de DLV.</span><a class="btn primary" href="/">Ir al menú</a></div>`; return; }
  if (sinTablas) { m.innerHTML = `<div class="empty"><b>Falta activar el CDE.</b><span>Ejecuta <b>supabase/cde.sql</b> en Supabase → SQL Editor y recarga.</span></div>`; return; }
  if (!obra) { m.innerHTML = `<div class="empty"><b>Todavía no tienes obras en el CDE.</b><span>Un administrador debe darte acceso.</span></div>`; return; }
  if (falla) { m.innerHTML = `<div class="empty"><b>No se pudieron cargar los documentos.</b><span>${esc(falla)}</span><button class="btn" type="button" data-act="recargar">Reintentar</button></div>`; return; }
  if (view === "subir") return pantSubir(m);
  if (view === "doc" && doc) return pantDoc(m);
  view = "lista"; pantLista(m);
}
const opc = (lista, v) => lista.map((x) => { const [k, t] = Array.isArray(x) ? x : [x, x]; return `<option value="${esc(k)}"${k === v ? " selected" : ""}>${esc(t)}</option>`; }).join("");
function pantLista(m) {
  const pa = con(["revision"]), pr = con(["trabajo", "observado"]).filter(({ r }) => esAdmin() || mia(r) || r.estado === "observado");
  const tabs = [["vigentes", "Vigentes"], ["aprobar", "Por aprobar" + (pa.length ? " (" + pa.length + ")" : "")], ["proceso", "En proceso" + (pr.length ? " (" + pr.length + ")" : "")]];
  if (!esExterno()) tabs.push(["archivo", "Archivo"]);
  if (esAdmin()) tabs.push(["accesos", "Accesos"]);
  m.innerHTML = `
  <div class="obra-row"><label class="fld" for="selObra"><span>Obra</span><select id="selObra">${opc(obras.map((o) => [o.id, o.nombre]), obra.id)}</select></label>
    ${obra.puede_subir && tab !== "accesos" ? `<button class="btn primary" type="button" data-act="subir">Subir archivos</button>` : ""}</div>
  <div class="segtabs" role="tablist" style="grid-template-columns:repeat(${tabs.length},1fr)">${tabs.map(([k, t]) => `<button type="button" role="tab" data-tab="${k}" aria-selected="${tab === k}">${t}</button>`).join("")}</div>
  ${tab === "aprobar" ? listaAprobar(pa) : tab === "proceso" ? listaProceso(pr) : tab === "archivo" ? listaArchivo() : tab === "accesos" ? listaAccesos() : listaVigentes()}`;
  const act = m.querySelector('[aria-selected="true"]'), caja = act.parentElement;
  caja.scrollLeft = act.offsetLeft - (caja.clientWidth - act.offsetWidth) / 2;     // en celular, la pestaña activa siempre a la vista
}
const busca = (d) => { const q = fBus.trim().toLowerCase(); return !q || [d.codigo, d.titulo, d.nivel, d.contraparte, d.especialidad].some((x) => String(x || "").toLowerCase().includes(q)); };
function filaDoc(d, r, extra) {
  const nuevo = r && r.estado === "vigente" && !legal(d) && !recib.has(r.id);
  return `<div class="cdp"><button class="ir" type="button" data-doc="${d.id}"><span class="rv"><small>Rev.</small><b>${r ? esc(r.revision) : "–"}</b></span>
    <span class="tx"><span class="c">${esc(d.codigo)}</span><span class="t">${esc(d.titulo)}</span>${extra || `<span class="d">${esc([d.nivel, r && fmtF(r.resuelto_en || r.creado), nuevo && !mia(r) ? "sin confirmar" : ""].filter(Boolean).join(" · "))}</span>`}</span></button>
    <div class="fin">${r ? `<button class="btn sm" type="button" data-file="${r.id}" data-name="${esc(r.archivo_nombre)}" aria-label="Abrir ${esc(d.codigo)}">Abrir</button>` : ""}</div></div>`;
}
function listaVigentes() {
  const base = docs.filter((d) => !d.archivado && !legal(d) && vig(d)), l = base.filter((d) => (!fEsp || d.especialidad === fEsp) && busca(d));
  const esp = [...new Set(base.map((d) => d.especialidad))].sort();
  if (!base.length) return `<div class="empty"><b>Aún no hay planos vigentes en esta obra.</b><span>Aparecen aquí cuando se aprueba su primera revisión.</span></div>`;
  return `<div class="filtros"><label class="fld" for="fBus"><span>Buscar</span><input id="fBus" type="search" placeholder="Código, título o nivel" value="${esc(fBus)}"></label>
    <label class="fld" for="fEsp"><span>Especialidad</span><select id="fEsp">${opc([["", "Todas"], ...esp], fEsp)}</select></label></div>
    ${esp.map((e) => { const x = l.filter((d) => d.especialidad === e); return x.length ? `<div class="capt">${esc(e)}</div><div class="list">${x.map((d) => filaDoc(d, vig(d))).join("")}</div>` : ""; }).join("") || `<div class="empty"><span>Ningún plano coincide con la búsqueda.</span></div>`}
    <div><button class="btn sm" type="button" data-act="pdf">PDF del listado vigente</button></div>`;
}
const cajaResolver = (r) => pide === "obs" + r.id
  ? `<label class="fld" for="com"><span>Qué hay que corregir</span><textarea id="com" rows="3"></textarea></label><div class="acts"><button class="btn primary" type="button" data-res="observar" data-rev="${r.id}">Devolver con observaciones</button><button class="btn ghost" type="button" data-act="nada">Cancelar</button></div>`
  : `<div class="acts"><button class="btn primary" type="button" data-res="aprobar" data-rev="${r.id}">Aprobar rev. ${esc(r.revision)}</button><button class="btn" type="button" data-pide="obs${r.id}">Observar</button></div>`;
const resuelve = (r) => obra.puede_aprobar && (esAdmin() || !mia(r));
function listaAprobar(pa) {
  if (!pa.length) return `<div class="empty"><b>Nada por aprobar.</b></div>`;
  return `<div class="noconst">Estos archivos todavía no son válidos para construir.</div>` + pa.map(({ d, r }) => { const v = vig(d); return `<section class="obracard">
    ${filaDoc(d, r, `<span class="d">${esc([r.autor, fmtH(r.enviado_en)].filter(Boolean).join(" · "))}</span><span class="d">${v ? "Reemplaza a la rev. " + esc(v.revision) : "Primera revisión"}</span>`)}
    ${r.cambios ? `<span>${esc(r.cambios)}</span>` : ""}${resuelve(r) ? cajaResolver(r) : ""}</section>`; }).join("");
}
function listaProceso(pr) {
  if (!pr.length) return `<div class="empty"><b>No tienes archivos en trabajo ni devueltos.</b></div>`;
  return pr.map(({ d, r }) => `<section class="obracard">${filaDoc(d, r, `<span class="d">${esc([EST[r.estado], r.autor, fmtF(r.creado)].filter(Boolean).join(" · "))}</span>`)}
    ${r.estado === "observado" ? `<div class="obsv">${esc(r.comentario)}</div>` : ""}
    <div class="acts">${r.estado === "trabajo" ? `<button class="btn primary" type="button" data-res="enviar" data-rev="${r.id}">Enviar a aprobación</button>` : obra.puede_subir ? `<button class="btn primary" type="button" data-corr="${d.id}">Subir corrección</button>` : ""}
    ${mia(r) || esAdmin() ? `<button class="btn ghost" type="button" data-res="retirar" data-rev="${r.id}">Retirar</button>` : ""}</div></section>`).join("");
}
function listaArchivo() {
  const l = docs.filter((d) => !d.archivado && legal(d) && busca(d)), arch = docs.filter((d) => d.archivado && busca(d));
  const q = fBus.trim().toLowerCase(), of = oficios.filter((o) => !q || [o.codigo, o.asunto, o.destinatario_nombre].some((x) => String(x || "").toLowerCase().includes(q)));
  const info = (d) => { const mal = d.vence && d.vence < hoy(); return `<span class="d">${esc([d.contraparte, fmtF(d.fecha), d.reservado ? "reservado" : ""].filter(Boolean).join(" · "))}</span>${d.vence ? `<span class="d ${mal ? "mal" : ""}">${mal ? "Venció" : "Vence"} el ${fmtF(d.vence)}</span>` : ""}`; };
  const g = (t, x) => x.length ? `<div class="capt">${t}</div><div class="list">${x.join("")}</div>` : "";
  return `<label class="fld" for="fBus"><span>Buscar</span><input id="fBus" type="search" placeholder="Código, asunto o contraparte" value="${esc(fBus)}"></label>
    ${g("Contratos", l.filter((d) => d.clase === "contrato").map((d) => filaDoc(d, vig(d), info(d))))}
    ${g("Oficios y cartas cargados", l.filter((d) => d.clase === "oficio").map((d) => filaDoc(d, vig(d), info(d))))}
    ${g("Oficios emitidos en la plataforma", of.map((o) => `<div class="cdp"><div class="tx"><span class="c">${esc(o.codigo)}</span><span class="t">${esc(o.asunto)}</span><span class="d">${esc([o.destinatario_nombre, fmtF(o.fecha_emision), o.estado === "firmado" ? "firmado" : "pendiente de firma"].filter(Boolean).join(" · "))}</span></div>${o.pdf_key ? `<button class="btn sm" type="button" data-ofi="${o.id}">Abrir</button>` : ""}</div>`))}
    ${g("Fuera de circulación", arch.map((d) => filaDoc(d, vig(d), `<span class="d">${CLASES[d.clase]} archivado</span>`)))}
    ${l.length || of.length || arch.length ? "" : `<div class="empty"><b>${q ? "Nada coincide con la búsqueda." : "Aún no hay contratos ni oficios en esta obra."}</b></div>`}`;
}
function listaAccesos() {
  const de = (id) => gente.find((g) => g.id === id) || {}, nom = (g) => g.nombre || g.email || "Usuario";
  const puesto = (g) => g.rol === "externo" ? "Externo" : "Equipo DLV";
  const eq = gente.filter((g) => equipo.has(g.id) && g.rol !== "externo" && !accesos.some((a) => a.user_id === g.id));
  const libres = gente.filter((g) => g.rol !== "admin" && !accesos.some((a) => a.user_id === g.id));
  return `<section class="obracard"><h2 class="h2">Quién entra al CDE de ${esc(obra.nombre)}</h2>
    <div class="mini">${gente.filter((g) => g.rol === "admin").map((g) => `<div><span>${esc(nom(g))}</span><span class="code">Administrador</span></div>`).join("")}
    ${eq.filter((g) => g.rol !== "admin").map((g) => `<div><span>${esc(nom(g))}</span><span class="code">Equipo de la obra · ve y sube</span></div>`).join("")}
    ${accesos.map((a) => `<div><span>${esc(nom(de(a.user_id)))}<br><span class="code">${puesto(de(a.user_id))} · ${["ve", a.puede_subir && "sube", a.puede_aprobar && "aprueba"].filter(Boolean).join(", ")}</span></span><button class="btn sm ghost" type="button" data-quita="${a.user_id}">Quitar</button></div>`).join("")}</div></section>
  <section class="obracard"><h2 class="h2">Dar acceso</h2>
    ${libres.length ? `<label class="fld" for="aUser"><span>Persona</span><select id="aUser">${opc(libres.map((g) => [g.id, nom(g) + (g.email && g.nombre ? " · " + g.email : "")]), "")}</select></label>
    <label class="fld" for="aTipo"><span>Tipo</span><select id="aTipo"><option value="ext">Externo: solo ve planos y documentos técnicos de esta obra</option><option value="int">Equipo DLV: ve y sube</option><option value="apr">Equipo DLV: ve, sube y aprueba</option></select></label>
    <label class="chk"><input type="checkbox" id="aSube" checked> Puede subir archivos</label>
    <div><button class="btn primary" type="button" data-act="darAcceso">Dar acceso</button></div>` : `<span class="code">No hay más usuarios.</span>`}
    <span class="code">Si la persona aún no tiene usuario, créala en Supabase → Authentication → Users y vuelve aquí enseguida: hasta marcarla como externa, entra como parte del equipo.</span></section>`;
}
function pantSubir(m) {
  const s = sube, d = s.doc, leg = s.clase === "contrato" || s.clase === "oficio", listo = s.filas.length && s.filas.every((f) => f.hecho);
  const inp = (k, t, tipo = "text") => `<label class="fld" for="s_${k}"><span>${t}</span><input id="s_${k}" type="${tipo}" data-s="${k}" value="${esc(s[k])}"></label>`;
  const dest = [["revision", "Enviar a aprobación"], ["trabajo", "Guardar en trabajo (solo yo)"]]; if (esAdmin()) dest.push(["vigente", "Publicar como vigente"]);
  m.innerHTML = `<div class="listhead"><h1>${d ? "Nueva revisión" : "Subir archivos"}</h1><button class="btn ghost" type="button" data-act="volver"${ocupado ? " disabled" : ""}>Cancelar</button></div>
  <section class="obracard">${d ? `<div><b>${esc(d.codigo)}</b> · ${esc(d.titulo)}</div>` : `
    <div class="grid2"><label class="fld" for="s_clase"><span>Tipo</span><select id="s_clase" data-s="clase">${opc(Object.entries(CLASES).filter(([k]) => !esExterno() || k === "plano" || k === "tecnico"), s.clase)}</select></label>
      ${leg ? inp("contraparte", "Con quién") : `<label class="fld" for="s_esp"><span>Especialidad</span><select id="s_esp" data-s="especialidad">${opc(Object.keys(ESP), s.especialidad)}</select></label>`}</div>
    ${leg ? `<div class="grid2">${inp("fecha", "Fecha del documento", "date")}${inp("vence", "Vence (opcional)", "date")}</div>` : inp("nivel", "Nivel o sector (opcional)")}
    ${esAdmin() ? `<label class="chk"><input type="checkbox" data-s="reservado"${s.reservado ? " checked" : ""}> Reservado: solo lo ven los administradores</label>` : ""}`}
    <label class="fld" for="s_dest"><span>Al subir</span><select id="s_dest" data-s="destino">${opc(dest, s.destino)}</select></label>
    <label class="fld" for="s_cam"><span>Qué cambió (opcional)</span><textarea id="s_cam" rows="2" data-s="cambios">${esc(s.cambios)}</textarea></label></section>
  ${d && s.filas.length ? "" : `<label class="sueltos"><b>${d ? "Elegir archivo" : "Elegir archivos"}</b><span>PDF, DWG, IFC, PLN, Word, Excel e imágenes, hasta 95 MB cada uno</span><input class="vh" id="s_files" type="file"${d ? "" : " multiple"} accept="${ACEPTA}"></label>`}
  ${s.filas.map((f, i) => { const p = !d && previo(f); return `<div class="cdf"><div class="n"><b>${esc(f.file.name)}</b>${f.hecho || ocupado ? "" : `<button class="x" type="button" data-saca="${i}" aria-label="Quitar ${esc(f.file.name)}">×</button>`}</div>
    <div class="g">${d ? "" : `<label class="fld"><span>Código</span><input type="text" autocapitalize="characters" data-f="codigo" data-i="${i}" value="${esc(f.codigo)}"${f.hecho ? " disabled" : ""}></label>`}
      <label class="fld"><span>Revisión</span><input type="text" autocapitalize="characters" data-f="revision" data-i="${i}" value="${esc(f.revision)}"${f.hecho ? " disabled" : ""}></label>
      ${d ? "" : `<label class="fld"><span>Título</span><input type="text" data-f="titulo" data-i="${i}" value="${esc(f.titulo)}"${p || f.hecho ? " disabled" : ""}></label>`}</div>
    <span class="es ${f.mal ? "mal" : f.hecho ? "ok" : ""}">${esc(f.es || (p ? "Nueva revisión de un documento que ya existe" : peso(f.file.size)))}</span></div>`; }).join("")}
  ${s.filas.length && !listo ? `<div><button class="btn primary" type="button" data-act="subirYa"${ocupado ? " disabled" : ""}>${ocupado ? "Subiendo…" : s.filas.filter((f) => !f.hecho).length === 1 ? "Subir archivo" : "Subir " + s.filas.filter((f) => !f.hecho).length + " archivos"}</button></div>` : ""}`;
}
// Comparador de planos (/comparar): solo para PDF y para el equipo de DLV
const esPDF = (r) => !!r && /\.pdf$/i.test(r.archivo_nombre || "");
const enlaceComparar = (a, b, t, cl) => esPDF(a) && esPDF(b) && !esExterno() && !legal(doc) ? `<a class="${cl || "lnk"}" href="/comparar?a=${a.id}&b=${b.id}&doc=${doc.id}">${t} frente a la rev. ${esc(a.revision)}</a>` : "";
function pantDoc(m) {
  const d = doc, v = vig(d), ab = d.revs.find((r) => r.estado === "revision"), ob = d.revs.find((r) => r.estado === "observado");
  const puedeEd = esAdmin() || (d.creado_por === user.id && !v && obra.puede_subir), hist = d.revs.filter((r) => r.estado !== "retirado" || esAdmin() || mia(r));
  const e = editar, inp = (k, t, tipo = "text") => `<label class="fld" for="e_${k}"><span>${t}</span><input id="e_${k}" type="${tipo}" data-e="${k}" value="${esc(e[k])}"></label>`;
  m.innerHTML = `<div><button class="btn ghost" type="button" data-act="volver">← ${esc(obra.nombre)}</button></div>
  <section class="obracard"><div class="acts"><b>${esc(d.codigo)}</b>${d.archivado ? `<span class="pill">Fuera de circulación</span>` : ""}${d.reservado ? `<span class="pill">Reservado</span>` : ""}</div>
    <h1 class="titulo">${esc(d.titulo)}</h1>
    <span class="code">${esc([CLASES[d.clase], legal(d) ? d.contraparte : d.especialidad, d.nivel, d.fecha && fmtF(d.fecha), d.vence && "vence " + fmtF(d.vence)].filter(Boolean).join(" · "))}</span>
    ${v ? `<div class="acts"><span class="pill e-vigente">Vigente</span><span>Rev. <b>${esc(v.revision)}</b> desde ${fmtF(v.resuelto_en)}${v.resuelto_por ? ", " + esc(v.resuelto_por) : ""}</span></div>
      <div class="acts"><button class="btn primary" type="button" data-file="${v.id}" data-name="${esc(v.archivo_nombre)}">Abrir rev. ${esc(v.revision)}${v.archivo_tamano ? " · " + peso(v.archivo_tamano) : ""}</button>
      ${legal(d) || d.archivado ? "" : recib.has(v.id) ? `<span class="okline">✓ Confirmaste que la recibiste</span>` : `<button class="btn" type="button" data-act="recibir">Confirmo que la recibí</button>`}</div>`
    : `<div class="noconst">Todavía no tiene una revisión aprobada.</div>`}</section>
  ${ab ? `<section class="obracard"><div class="acts"><span class="pill e-revision">Por aprobar</span><span>Rev. <b>${esc(ab.revision)}</b> · ${esc(ab.autor)}</span></div>${ab.cambios ? `<span>${esc(ab.cambios)}</span>` : ""}
    <div class="noconst">No construir con esta revisión hasta que se apruebe.</div><div><button class="btn" type="button" data-file="${ab.id}" data-name="${esc(ab.archivo_nombre)}">Abrir rev. ${esc(ab.revision)}</button> ${enlaceComparar(v, ab, "Ver qué cambió", "btn")}</div>${resuelve(ab) ? cajaResolver(ab) : ""}</section>` : ""}
  ${ob ? `<section class="obracard"><div class="acts"><span class="pill e-observado">Con observaciones</span><span>Rev. <b>${esc(ob.revision)}</b></span></div><div class="obsv">${esc(ob.comentario)}</div></section>` : ""}
  ${obra.puede_subir && !d.archivado && !ab ? `<div><button class="btn" type="button" data-corr="${d.id}">${ob ? "Subir corrección" : "Subir nueva revisión"}</button></div>` : ""}
  <details class="sec" open><summary><h2>Revisiones</h2><span class="sum">${hist.length}</span></summary><div class="body"><div class="hist">${hist.map((r, i) => `<div class="hv ${r.estado === "vigente" ? "vig" : ""}">
    <div class="h"><b>Rev. ${esc(r.revision)}</b><span class="pill e-${r.estado}">${EST[r.estado]}</span><span class="code">${fmtF(r.creado)} · ${esc(r.autor)}</span></div>
    ${r.cambios ? `<span>${esc(r.cambios)}</span>` : ""}${r.comentario ? `<span class="code">${esc(r.resuelto_por)}: ${esc(r.comentario)}</span>` : ""}
    <button class="lnk" type="button" data-file="${r.id}" data-name="${esc(r.archivo_nombre)}">${esc(r.archivo_nombre)}</button>${enlaceComparar(hist.slice(i + 1).find(esPDF), r, "Ver qué cambió")}</div>`).join("") || `<span class="code">Sin revisiones.</span>`}</div></div></details>
  ${v && !legal(d) && !esExterno() ? `<details class="sec"><summary><h2>Recibieron la rev. ${esc(v.revision)}</h2><span class="sum">${leidos.length}</span></summary><div class="body"><div class="mini">${leidos.map((l) => `<div><span>${esc(l.nombre)}</span><span class="code">${fmtH(l.fecha)}</span></div>`).join("") || "Nadie lo ha confirmado todavía."}</div></div></details>` : ""}
  ${eventos.length ? `<details class="sec"><summary><h2>Historial</h2><span class="sum">${eventos.length}</span></summary><div class="body"><div class="mini">${eventos.map((x) => `<div><span>${esc(x.accion.charAt(0).toUpperCase() + x.accion.slice(1))}${x.detalle ? " · " + esc(x.detalle) : ""}<br><span class="code">${esc(x.usuario)}</span></span><span class="code">${fmtH(x.creado)}</span></div>`).join("")}</div></div></details>` : ""}
  ${e ? `<section class="obracard"><h2 class="h2">Datos del documento</h2><div class="grid2">${inp("codigo", "Código")}<label class="fld" for="e_clase"><span>Tipo</span><select id="e_clase" data-e="clase">${opc(Object.entries(CLASES).filter(([k]) => !esExterno() || k === "plano" || k === "tecnico"), e.clase)}</select></label></div>
    ${inp("titulo", "Título")}<div class="grid2"><label class="fld" for="e_esp"><span>Especialidad</span><select id="e_esp" data-e="especialidad">${opc([...new Set([...Object.keys(ESP), e.especialidad])], e.especialidad)}</select></label>${inp("nivel", "Nivel o sector")}</div>
    <div class="grid2">${inp("contraparte", "Con quién")}${inp("fecha", "Fecha", "date")}</div>${inp("vence", "Vence", "date")}
    ${esAdmin() ? `<label class="chk"><input type="checkbox" data-e="reservado"${e.reservado ? " checked" : ""}> Reservado: solo lo ven los administradores</label>` : ""}
    <div class="acts"><button class="btn primary" type="button" data-act="guardar">Guardar</button><button class="btn ghost" type="button" data-act="nada">Cancelar</button></div></section>`
  : `<div class="acts">${puedeEd ? `<button class="btn sm ghost" type="button" data-act="editar">Editar datos</button>` : ""}${esAdmin() ? (pide === "arch" ? `<span>¿Sacar ${esc(d.codigo)} de circulación? No se borra.</span><button class="btn sm" type="button" data-act="archivar">Sí, archivar</button><button class="btn sm ghost" type="button" data-act="nada">Cancelar</button>` : `<button class="btn sm ghost" type="button" ${d.archivado ? `data-act="archivar">Volver a circulación` : `data-pide="arch">Archivar`}</button>`) : ""}</div>`}`;
}

/* ---------- PDF: listado de documentos vigentes ---------- */
async function pdf() {
  try { await Membrete.cargando; } catch (_) {}
  const l = docs.filter((d) => !d.archivado && !legal(d) && vig(d) && (!fEsp || d.especialidad === fEsp) && busca(d)).sort((a, b) => a.especialidad.localeCompare(b.especialidad) || a.codigo.localeCompare(b.codigo));
  const p = new window.jspdf.jsPDF({ unit: "mm", format: "a4", orientation: "portrait" }), M = 12, W = 186; let pag = 1;
  const cab = () => Membrete.encabezado(p, { titulo: "PLANOS Y DOCUMENTOS VIGENTES", sub: obra.nombre, meta: [["FECHA", fmtF(hoy())]], pagina: pag, izq: M, der: M + W });
  const cols = [["CÓDIGO", 40], ["TÍTULO", 78], ["NIVEL", 24], ["REV.", 14], ["VIGENTE DESDE", 30]];
  const head = (y) => { let x = M; p.setFillColor(58, 61, 64); p.rect(M, y, W, 6, "F"); p.setFont("helvetica", "bold"); p.setFontSize(7); p.setTextColor(255, 255, 255); for (const [t, w] of cols) { p.text(t, x + 1.5, y + 4); x += w; } return y + 6; };
  let y = head(cab()), esp = "";
  const salto = (h) => { if (y + h > Membrete.fin(p)) { p.addPage("a4", "portrait"); pag++; y = head(cab()); } };
  for (const d of l) {
    p.setFont("helvetica", "normal"); p.setFontSize(8);
    const v = vig(d), celdas = [d.codigo, d.titulo, d.nivel || "", v.revision, fmtF(v.resuelto_en)].map((t, i) => p.splitTextToSize(t, cols[i][1] - 3)), h = Math.max(...celdas.map((c) => c.length)) * 3.6 + 2.4;
    if (d.especialidad !== esp) { salto(h + 6); esp = d.especialidad; p.setFillColor(236, 235, 231); p.rect(M, y, W, 5.6, "F"); p.setFont("helvetica", "bold"); p.setFontSize(8); p.setTextColor(40, 40, 40); p.text(esp, M + 1.5, y + 3.9); y += 5.6; } else salto(h);
    let x = M; p.setTextColor(40, 40, 40); p.setFontSize(8);
    celdas.forEach((c, i) => { p.setFont("helvetica", i === 0 || i === 3 ? "bold" : "normal"); p.text(c, x + 1.5, y + 4); x += cols[i][1]; });
    y += h; p.setDrawColor(210, 210, 210); p.line(M, y, M + W, y);
  }
  const n = "Planos vigentes " + obra.nombre.replace(/[^\wÀ-ÿ .-]/g, "") + " " + hoy() + ".pdf", f = new File([p.output("blob")], n, { type: "application/pdf" });
  if (navigator.canShare && navigator.canShare({ files: [f] })) navigator.share({ files: [f], title: n }).catch((e) => { if (e.name !== "AbortError") p.save(n); }); else p.save(n);
}
async function abrirOficio(id) {
  const w = window.open("", "_blank");
  try { const r = await fetch("/api/oficios?accion=archivo&id=" + id, { headers: { Authorization: "Bearer " + (await tok()) } }); if (!r.ok) throw new Error("No se pudo abrir el oficio"); w.location = URL.createObjectURL(await r.blob()); }
  catch (e) { if (w) w.close(); toast(e.message); }
}

/* ---------- eventos ---------- */
document.addEventListener("input", (e) => {
  const t = e.target;
  if (t.id === "fBus") { fBus = t.value; const p = t.selectionStart; render(); const b = $("#fBus"); if (b) { b.focus(); b.setSelectionRange(p, p); } return; }
  if (t.dataset.f && sube) { const f = sube.filas[+t.dataset.i]; f[t.dataset.f] = t.value; if (t.dataset.f === "codigo") f.auto = false; if (t.dataset.f === "revision") f.revAuto = false; return; }
  const v = t.type === "checkbox" ? t.checked : t.value;
  if (t.dataset.s && sube) sube[t.dataset.s] = v;
  if (t.dataset.e && editar) editar[t.dataset.e] = v;
});
document.addEventListener("change", async (e) => {
  const t = e.target;
  if (t.id === "selObra") return irObra(t.value);
  if (t.id === "fEsp") { fEsp = t.value; return render(); }
  if (t.id === "s_files") return agregarArchivos([...t.files]);
  if (t.id === "s_clase") { const leg = t.value === "contrato" || t.value === "oficio"; sube.reservado = t.value === "contrato" && esAdmin(); if (esAdmin()) sube.destino = leg ? "vigente" : "revision"; completar(); return render(); }
  if (t.id === "s_esp") { completar(); return render(); }
  if (t.dataset.f === "codigo" && sube) { completar(); render(); }
});
document.addEventListener("click", async (e) => {
  const b = e.target.closest("button"); if (!b || !$("#main").contains(b)) return;
  const x = b.dataset, a = x.act;
  if (x.tab) { tab = x.tab; pide = ""; if (tab === "accesos") await cargarAccesos(); return render(); }
  if (x.doc) return abrirDoc(x.doc);
  if (x.file) return abrirArchivo(x.file, x.name);
  if (x.ofi) return abrirOficio(x.ofi);
  if (x.pide) { pide = x.pide; render(); const c = $("#com"); if (c) c.focus(); return; }
  if (x.saca) { sube.filas.splice(+x.saca, 1); completar(); return render(); }
  if (x.corr) { const d = docs.find((y) => y.id === x.corr); sube = nuevaCarga(d); view = "subir"; render(); return window.scrollTo(0, 0); }
  if (x.res) {
    const com = $("#com") ? $("#com").value : null;
    if (x.res === "observar" && !(com || "").trim()) return toast("Escribe qué hay que corregir.");
    b.disabled = true;
    const ok = await rpc("cde_resolver", { p_rev: x.rev, p_accion: x.res, p_comentario: x.res === "observar" ? com : null }, { aprobar: "Aprobada: ya es la revisión vigente", observar: "Devuelta con observaciones", enviar: "Enviada a aprobación", retirar: "Revisión retirada" }[x.res]);
    if (!ok) { b.disabled = false; return; }
    pide = ""; return view === "doc" && doc ? abrirDoc(doc.id) : render();
  }
  if (x.quita) { if (await rpc("cde_quitar_acceso", { p_obra: obra.id, p_user: x.quita }, "Acceso retirado")) { await cargarAccesos(); render(); } return; }
  if (a === "recargar") { await cargar(); return render(); }
  if (a === "subir") { sube = nuevaCarga(null); view = "subir"; render(); return window.scrollTo(0, 0); }
  if (a === "subirYa") return subirTodo();
  if (a === "volver") { if (view === "subir" && sube.doc) return abrirDoc(sube.doc.id); view = "lista"; doc = null; sube = null; editar = null; render(); return window.scrollTo(0, 0); }
  if (a === "nada") { pide = ""; editar = null; return render(); }
  if (a === "pdf") return pdf().catch((x2) => { console.error(x2); toast("No se pudo generar el PDF."); });
  if (a === "recibir") { if (await rpc("cde_recibir", { p_rev: vig(doc).id }, "Recepción registrada")) abrirDoc(doc.id); return; }
  if (a === "editar") { editar = Object.fromEntries(["codigo", "titulo", "clase", "especialidad", "nivel", "contraparte", "fecha", "vence"].map((k) => [k, doc[k] || ""])); editar.reservado = doc.reservado; render(); return $("#e_codigo").focus(); }
  if (a === "guardar") { if (await rpc("cde_guardar", { p_id: doc.id, p_obra: obra.id, p: editar }, "Datos guardados")) abrirDoc(doc.id); return; }
  if (a === "archivar") { if (await rpc("cde_archivar", { p_doc: doc.id, p_si: !doc.archivado }, doc.archivado ? "De vuelta en circulación" : "Documento archivado")) abrirDoc(doc.id); return; }
  if (a === "darAcceso") {
    const tp = $("#aTipo").value;
    if (await rpc("cde_dar_acceso", { p_obra: obra.id, p_user: $("#aUser").value, p_externo: tp === "ext", p_subir: $("#aSube").checked, p_aprobar: tp === "apr" }, "Acceso dado")) { await cargarAccesos(); render(); }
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
  const o = await sb.rpc("cde_obras", {}, { get: true });       // por GET, para que se pueda consultar sin señal
  if (o.error) { sinTablas = true; return render(); }
  obras = o.data || []; if (!obras.length) return render();
  const quiere = new URLSearchParams(location.search).get("doc");
  let id = null; try { id = localStorage.getItem("dlv-cde-obra"); } catch (_) {}
  if (quiere) { const { data } = await sb.from("cde_documentos").select("obra_id").eq("id", quiere).maybeSingle(); if (data) id = data.obra_id; }
  await irObra(id);
  if (quiere) abrirDoc(quiere);
})();
})();

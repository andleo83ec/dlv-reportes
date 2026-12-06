// DLV Plataforma — registro de maquinaria SIN iniciar sesión (el permiso es el enlace, como la marcación).
//   /maq#<enlace>  el bodeguero, el residente o quien controla los volquetes registra:
//     · viajes de volquete: foto de la placa (Claude la lee) o «+1 viaje» por placa
//     · horas de máquina: foto de la hoja firmada (Claude la lee) o botones; sin hoja quedan POR CONFIRMAR
// El enlace lo crea el administrador o el residente en Maquinaria → Enlaces. Se instala como app con «Agregar a pantalla de inicio».
// Sin señal: los «+1 viaje» y las horas con botones se guardan en el teléfono y se envían solos al volver la conexión.
(function () {
"use strict";
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = (v) => { const n = Number(String(v ?? "").replace(",", ".")); return Number.isFinite(n) ? n : 0; };
const nh = (n) => (Math.round(num(n) * 100) / 100).toLocaleString("es-EC", { maximumFractionDigits: 2 });
const hora = (d) => new Date(d).toLocaleTimeString("es-EC", { timeZone: "America/Guayaquil", hour: "2-digit", minute: "2-digit", hour12: false });
const fmtF = (f) => { const [y, m, d] = String(f).split("-"); return `${d}/${m}`; };
const DIAS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
const diaS = (f) => DIAS[new Date(f + "T12:00:00").getDay()];
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (+c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (+c / 4)))).toString(16)));
const guarda = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (_) { return null; } };
const normPlaca = (p) => { const s = String(p || "").toUpperCase().replace(/[^A-Z0-9]/g, ""); const m = s.match(/^([A-Z]{3})(\d{3,4})$/); return m ? m[1] + "-" + m[2] : String(p || "").toUpperCase().trim(); };
const sinGuion = (p) => String(p || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const restaDias = (f, n) => { const d = new Date(f + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };

let token = "", ctx = null, error = "", dia = "", hoja = null, cola = [], enviando = false;
let rubro = guarda("dlv-maqx-rubro") || "";

/* ---------- enlace ---------- */
const sacaToken = (txt) => { const m = String(txt || "").toLowerCase().match(/(?:^|[^0-9a-f])([0-9a-f]{32})(?![0-9a-f])/); return m ? m[1] : ""; };
function leerToken() {
  const t = sacaToken(location.hash) || sacaToken(new URLSearchParams(location.search).get("t"));
  if (t) { guarda("dlv-maqx", t); return t; }
  return sacaToken(guarda("dlv-maqx"));
}

/* ---------- servidor ---------- */
async function api(metodo, query, cuerpo, tipo, ms) {
  const ctl = new AbortController(), reloj = setTimeout(() => ctl.abort(), ms || 30000);
  try {
    const r = await fetch("/api/maq" + (query || ""), { method: metodo, headers: { "X-Maq-Token": token, ...(cuerpo ? { "Content-Type": tipo || "application/json" } : {}) },
      body: cuerpo && !tipo ? JSON.stringify(cuerpo) : cuerpo, signal: ctl.signal, cache: "no-store" });
    let d = null; try { d = await r.json(); } catch (_) {}
    if (!r.ok) throw Object.assign(new Error((d && d.error) || "El servidor no respondió bien."), { status: r.status });
    return d;
  } catch (e) {
    if (e.status) throw e;
    throw Object.assign(new Error("Sin conexión. Revisa la señal."), { red: true });
  } finally { clearTimeout(reloj); }
}
async function cargar() {
  try {
    const d = await api("GET", "?fecha=" + (dia || ""), null, null, 15000);
    ctx = d; error = ""; if (!dia) dia = d.hoy;
    if (!d.rubros.some((r) => r.id === rubro)) rubro = (d.rubros[0] || {}).id || "";
    guarda("dlv-maqx-ctx", JSON.stringify({ token, ctx: d }));
  } catch (e) {
    if (e.red) { if (!ctx) { try { const g = JSON.parse(guarda("dlv-maqx-ctx") || "null"); if (g && g.token === token) { ctx = g.ctx; dia = dia || g.ctx.hoy; } } catch (_) {} } if (!ctx) error = e.message; }
    else { error = e.message; ctx = null; }
  }
  render();
}

/* ---------- cola sin señal ---------- */
const leerCola = () => { try { return JSON.parse(guarda("dlv-maqx-cola") || "[]"); } catch (_) { return []; } };
const guardarCola = () => guarda("dlv-maqx-cola", JSON.stringify(cola));
async function enviar(accion, datos) {
  try { return await api("POST", "?accion=" + accion, datos); }
  catch (e) {
    if (!e.red) throw e;
    cola.push({ token, accion, datos }); guardarCola();
    toast("Sin señal: quedó guardado en el teléfono y se enviará solo.");
    return { cola: true };
  }
}
async function vaciarCola() {
  if (enviando || !navigator.onLine) return;
  enviando = true; let n = 0;
  try {
    for (const it of cola.slice()) {
      if (it.token !== token) continue;
      try { await api("POST", "?accion=" + it.accion, it.datos); } catch (e) { if (e.red) break; it.error = e.message; }
      cola = cola.filter((x) => x !== it); n++;
    }
  } finally { enviando = false; guardarCola(); }
  if (n) { toast(`${n} registro(s) guardados sin señal ya se enviaron.`); cargar(); }
}
const misPendientes = () => cola.filter((x) => x.token === token && x.datos.fecha === dia);

/* ---------- foto ---------- */
function achicar(file, max) {
  return new Promise((res, rej) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement("canvas");
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      c.toBlob((b) => (b ? res(b) : rej(new Error("No se pudo preparar la foto"))), "image/jpeg", 0.88);
    };
    img.onerror = () => rej(new Error("No se pudo abrir la foto"));
    img.src = url;
  });
}
function ubicacion() {
  return new Promise((res) => { if (!navigator.geolocation) return res(null); navigator.geolocation.getCurrentPosition((p) => res({ lat: p.coords.latitude, lng: p.coords.longitude }), () => res(null), { timeout: 5000, maximumAge: 120000 }); });
}
function tomarFoto(tipo) {
  if (!navigator.onLine) return toast(tipo === "placa" ? "Sin señal: usa «+1 viaje» en la placa del volquete." : "Sin señal: usa los botones de horas.");
  const inp = $("#cam"); inp.value = "";
  inp.onchange = async () => {
    const file = inp.files && inp.files[0]; if (!file) return;
    const blob = await achicar(file, tipo === "placa" ? 2400 : 1600).catch((e) => (toast(e.message), null)); if (!blob) return;
    hoja = { tipo, estado: "leyendo", url: URL.createObjectURL(blob) }; pintarHoja();
    const pos = tipo === "placa" ? ubicacion() : null;
    try {
      const { key } = await api("POST", "?accion=foto", blob, "image/jpeg", 45000);
      hoja.key = key;
      const r = await api("POST", "?accion=" + tipo, { key }, null, 60000).catch((e) => ({ _error: e.message }));
      if (tipo === "placa") {
        const leida = r.placa ? normPlaca(r.placa) : "";
        const reg = (r.registrada && ctx.volquetes.find((v) => sinGuion(v.placa) === sinGuion(r.registrada))) || parecida(leida);
        Object.assign(hoja, { leida, placa: reg ? reg.placa : leida, sugerida: !!reg && sinGuion(reg.placa) !== sinGuion(leida), nota: r._error || r.nota || "", pos: await pos });
      } else {
        const eq = buscarEquipo(r.equipo);
        Object.assign(hoja, { leido: r.equipo || "", equipo_id: (eq || ctx.equipos[0] || {}).id || "", nota: r._error || "",
          filas: (r.filas || []).filter((x) => x && x.fecha && num(x.horas) > 0).map((x) => ({ fecha: String(x.fecha).slice(0, 10), horas: num(x.horas), firmada: x.firmada })) });
        if (!hoja.filas.length) hoja.filas = [{ fecha: dia, horas: 0 }];
      }
      hoja.estado = "ok";
    } catch (e) { hoja = null; toast("No se pudo subir la foto: " + e.message); }
    pintarHoja();
  };
  inp.click();
}
function parecida(leida) {
  if (!leida) return null;
  const eq = { O: "0", D: "0", Q: "0", I: "1", L: "1", B: "8", S: "5", Z: "2", G: "6" };
  const canon = (p) => sinGuion(p).split("").map((c) => eq[c] || c).join("");
  const dist = (a, b) => { const m = a.length, n = b.length, d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]); for (let j = 1; j <= n; j++) d[0][j] = j;
    for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[m][n]; };
  let mejor = null, md = 9;
  for (const v of ctx.volquetes) { const dd = Math.min(dist(canon(v.placa), canon(leida)), dist(sinGuion(v.placa), sinGuion(leida))); if (dd < md) { md = dd; mejor = v; } }
  return md <= 2 ? mejor : null;
}
function buscarEquipo(txt) {
  const t = String(txt || "").toLowerCase(); if (!t) return null;
  return ctx.equipos.find((e) => t.includes(e.nombre.toLowerCase()) || (e.alias && t.includes(e.alias.toLowerCase())) || e.nombre.toLowerCase().includes(t) || (e.alias && e.alias.toLowerCase().includes(t))) || null;
}

/* ---------- vistas ---------- */
function toast(t) { const el = $("#toast"); el.textContent = t; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (el.hidden = true), 3800); }
const eqNombre = (id) => (ctx.equipos.find((e) => e.id === id) || {}).nombre || "Máquina";
const horasDe = (eqId) => ctx.horas.filter((h) => h.equipo_id === eqId);

function render() {
  const m = $("#main");
  if (!token) {
    m.innerHTML = `<div class="tarjeta"><h2>Falta tu enlace</h2><p class="sub">Pega aquí el enlace que te envió el residente de la obra por WhatsApp.</p>
      <div class="campo"><input id="pega" placeholder="https://…/maq#…" autocomplete="off"></div><button class="btn pri" type="button" data-act="pegar">Abrir</button></div>`;
    return;
  }
  if (error && !ctx) { m.innerHTML = `<div class="tarjeta"><h2>No se pudo abrir</h2><p class="aviso mal">${esc(error)}</p><button class="btn" type="button" data-act="reintentar">Intentar de nuevo</button><button class="btn" type="button" data-act="otro">Usar otro enlace</button></div>`; return; }
  if (!ctx) { m.innerHTML = `<p class="vacio">Abriendo tu enlace…</p>`; return; }
  $("#titulo").textContent = ctx.obra.nombre;
  const ayer = restaDias(ctx.hoy, 1), pend = misPendientes();
  const vPend = pend.filter((x) => x.accion === "viaje"), hPend = pend.filter((x) => x.accion === "horas");
  const viajes = ctx.viajes, m3 = viajes.reduce((t, v) => t + num(v.m3), 0) + vPend.reduce((t, x) => t + num(x.datos.m3), 0);
  m.innerHTML = `
  <div class="tarjeta">
    <div><b>${esc(ctx.sub.contratista)}</b><div class="sub">SC-${String(ctx.sub.numero || "").padStart(2, "0")} · ${esc(ctx.sub.alcance || "Maquinaria y volquetes")}</div></div>
    <div class="sub">Registra: <b>${esc(ctx.enlace.nombre)}</b>${ctx.enlace.rol ? " · " + esc(ctx.enlace.rol) : ""}</div>
    <div class="dia"><button type="button" data-dia="${ctx.hoy}" aria-pressed="${dia === ctx.hoy}">Hoy</button><button type="button" data-dia="${ayer}" aria-pressed="${dia === ayer}">Ayer</button>
      <input type="date" id="fDia" value="${esc(dia)}" min="${restaDias(ctx.hoy, ctx.dias_atras)}" max="${ctx.hoy}" aria-label="Otro día"></div>
    ${dia !== ctx.hoy ? `<p class="aviso">Estás registrando el ${diaS(dia)} ${fmtF(dia)}, no hoy.</p>` : ""}
  </div>
  ${ctx.rubros.length ? `<div class="tarjeta">
    <h2>Viajes de volquete</h2>
    <div class="sub">${viajes.length + vPend.length} viaje(s) · ${nh(m3)} m³ registrados por ti este día</div>
    <div class="campo"><span class="etq">Los viajes son de</span><select id="fRubro">${ctx.rubros.map((r) => `<option value="${esc(r.id)}"${r.id === rubro ? " selected" : ""}>${esc(r.descripcion)}</option>`).join("")}</select></div>
    <button class="btn pri" type="button" data-foto="placa">📷 Foto de la placa</button>
    ${ctx.volquetes.map((v) => { const n = viajes.filter((x) => sinGuion(x.placa) === sinGuion(v.placa)).length + vPend.filter((x) => sinGuion(x.datos.placa) === sinGuion(v.placa)).length; return `
      <div class="renglon"><span class="placa">${esc(v.placa)}</span><div><small>${nh(v.capacidad)} m³${n ? ` · ${n} viaje(s)` : ""}</small></div><button class="btn chico" type="button" data-mas="${esc(v.id)}">+1 viaje</button></div>`; }).join("")}
  </div>` : ""}
  ${ctx.equipos.length ? `<div class="tarjeta">
    <h2>Horas de máquina</h2>
    <button class="btn pri" type="button" data-foto="hoja">📋 Foto de la hoja firmada</button>
    <p class="sub">Con la foto de la hoja firmada las horas quedan con respaldo. Con los botones quedan <b>por confirmar</b> hasta que la oficina las apruebe.</p>
    ${ctx.equipos.map((e) => { const hs = horasDe(e.id), t = hs.reduce((s, h) => s + num(h.horas), 0), hp = hPend.filter((x) => x.datos.equipo_id === e.id).pop();
      const estado = hp ? `${nh(hp.datos.horas)} h · guardado sin señal` : hs.length ? `${nh(t)} h · ${hs.some((h) => h.foto) ? "con hoja firmada" : hs.every((h) => h.confirmado) ? "confirmadas" : '<span class="porconf">por confirmar</span>'}${hs.some((h) => !h.mia) ? " · registradas por la oficina" : ""}` : "Sin horas este día";
      return `<div class="maqb"><div class="top"><b>${esc(e.nombre)}</b><small class="sub">${estado}</small></div>
        <div class="chips">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => `<button type="button" class="chip" data-hr="${esc(e.id)}" data-n="${n}">${n}</button>`).join("")}<button type="button" class="chip" data-hr="${esc(e.id)}" data-n="0.5">+½</button></div></div>`; }).join("")}
  </div>` : ""}
  ${!ctx.rubros.length && !ctx.equipos.length ? `<div class="tarjeta"><p class="aviso">La oficina todavía no configura las máquinas ni los volquetes de este subcontrato.</p></div>` : ""}
  ${viajes.length || vPend.length || ctx.horas.some((h) => h.mia) ? `<div class="tarjeta"><h2>Lo que registraste</h2>
    ${vPend.map((x) => `<div class="renglon"><span class="placa">${esc(normPlaca(x.datos.placa))}</span><div><small>${nh(x.datos.m3)} m³ · guardado sin señal</small></div></div>`).join("")}
    ${viajes.map((v) => `<div class="renglon"><span class="placa">${esc(v.placa)}</span><div><small>${hora(v.hora)} · ${nh(v.m3)} m³${v.foto_key ? " · con foto" : ""}</small></div><button class="lnk" type="button" data-quitar="viaje" data-id="${esc(v.id)}">Quitar</button></div>`).join("")}
    ${ctx.horas.filter((h) => h.mia).map((h) => `<div class="renglon"><span class="placa">${nh(h.horas)} h</span><div><b>${esc(eqNombre(h.equipo_id))}</b><small>${h.foto ? "Con hoja firmada" : h.confirmado ? "Confirmadas" : '<span class="porconf">Por confirmar</span>'}</small></div><button class="lnk" type="button" data-quitar="horas" data-id="${esc(h.id)}">Quitar</button></div>`).join("")}
  </div>` : ""}
  <p class="legal">${nativo ? "" : "Instálala: en el navegador elige «Agregar a pantalla de inicio»." + lineaApp() + " · "}<button class="lnk" type="button" data-act="otro">Usar otro enlace</button></p>`;
}

function pintarHoja() {
  const h = $("#hoja");
  if (!hoja) { h.hidden = true; h.innerHTML = ""; return; }
  h.hidden = false;
  let c = "";
  if (hoja.estado === "leyendo") c = `<img class="foto" src="${hoja.url}" alt=""><p class="grande">Leyendo la foto…</p><p class="sub">Claude está leyendo ${hoja.tipo === "placa" ? "la placa" : "la hoja de trabajo"}.</p>`;
  else if (hoja.tipo === "placa") {
    const vq = ctx.volquetes.find((v) => sinGuion(v.placa) === sinGuion(hoja.placa));
    c = `<img class="foto" src="${hoja.url}" alt="">
      <p class="grande">Viaje de volquete</p>
      ${hoja.sugerida ? `<p class="aviso">Se leyó «${esc(hoja.leida)}»: se eligió ${esc(hoja.placa)}, la registrada más parecida. Confirma.</p>` : !hoja.placa ? `<p class="aviso">No se pudo leer la placa${hoja.nota ? " (" + esc(hoja.nota) + ")" : ""}. Elígela o escríbela.</p>` : ""}
      <div class="campo"><span class="etq">Placa</span><input id="hPlaca" value="${esc(hoja.placa || "")}" autocapitalize="characters" autocomplete="off"></div>
      ${ctx.volquetes.length ? `<div class="chips">${ctx.volquetes.map((v) => `<button type="button" class="chip${vq && vq.id === v.id ? " on" : ""}" data-elige="${esc(v.placa)}">${esc(v.placa)}</button>`).join("")}</div>` : ""}
      <div class="campo"><span class="etq">m³ del viaje</span><input id="hM3" inputmode="decimal" value="${esc(nh(hoja.m3 || (vq ? vq.capacidad : 14)))}"></div>
      ${hoja.placa && !vq ? `<p class="aviso">Esta placa no está registrada: el viaje se guarda y la oficina lo revisa.</p>` : ""}
      <button class="btn pri" type="button" data-act="okPlaca">Registrar viaje</button><button class="btn" type="button" data-act="cerrar">Cancelar</button>`;
  } else if (hoja.tipo === "hoja") {
    c = `<img class="foto" src="${hoja.url}" alt="">
      <p class="grande">Horas de la hoja firmada</p>
      ${hoja.nota ? `<p class="aviso">${esc(hoja.nota)}. Revisa y corrige las horas.</p>` : `<p class="sub">Revisa que las fechas y horas coincidan con la hoja.</p>`}
      <div class="campo"><span class="etq">Máquina${hoja.leido ? ` (en la hoja: «${esc(hoja.leido)}»)` : ""}</span><select id="hEq">${ctx.equipos.map((e) => `<option value="${esc(e.id)}"${e.id === hoja.equipo_id ? " selected" : ""}>${esc(e.nombre)}</option>`).join("")}</select></div>
      ${hoja.filas.map((r, i) => `<div class="filah${r.quitar ? " off" : ""}"><input type="date" data-ff="${i}" value="${esc(r.fecha)}" min="${restaDias(ctx.hoy, ctx.dias_atras)}" max="${ctx.hoy}"><input inputmode="decimal" data-fh="${i}" value="${esc(nh(r.horas))}" aria-label="Horas"><button class="lnk" type="button" data-fq="${i}">${r.quitar ? "Volver" : "Quitar"}</button></div>`).join("")}
      <button class="btn chico" type="button" data-act="filaMas">+ Otra fila</button>
      <button class="btn pri" type="button" data-act="okHoja">Guardar horas</button><button class="btn" type="button" data-act="cerrar">Cancelar</button>`;
  } else if (hoja.tipo === "horas") {
    const t = horasDe(hoja.eq).filter((x) => x.mia).reduce((s, x) => s + num(x.horas), 0), total = hoja.mas ? t + 0.5 : hoja.n;
    hoja.total = total;
    c = `<p class="grande">¿Registrar ${nh(total)} h de ${esc(eqNombre(hoja.eq))} el ${diaS(dia)} ${fmtF(dia)}?</p>
      ${t && !hoja.mas ? `<p class="sub">Reemplaza las ${nh(t)} h que registraste ese día.</p>` : ""}
      <div class="campo"><span class="etq">¿Quién confirma las horas? (operador o residente)</span><input id="hNota" value="${esc(guarda("dlv-maqx-quien") || "")}" placeholder="Ej.: Juan Pérez, operador" autocomplete="off"></div>
      <p class="aviso">Sin la hoja firmada quedan <b>por confirmar</b>: no se pagan hasta que la oficina las apruebe.</p>
      <button class="btn pri" type="button" data-act="okHoras">Guardar</button><button class="btn" type="button" data-act="cerrar">Cancelar</button>`;
  }
  h.innerHTML = `<div class="dentro">${c}</div>`;
}

/* ---------- acciones ---------- */
document.addEventListener("click", async (ev) => {
  const b = ev.target.closest("button"); if (!b) return;
  try {
    if (b.dataset.dia) { dia = b.dataset.dia; ctx.viajes = []; ctx.horas = []; render(); return cargar(); }
    if (b.dataset.foto) return tomarFoto(b.dataset.foto);
    if (b.dataset.mas) {
      const v = ctx.volquetes.find((x) => x.id === b.dataset.mas); if (!rubro) return toast("Elige de qué rubro son los viajes.");
      b.disabled = true;
      const pos = dia === ctx.hoy ? await ubicacion() : null;
      const r = await enviar("viaje", { id: uuid(), placa: v.placa, m3: v.capacidad, item_id: rubro, fecha: dia, lat: pos && pos.lat, lng: pos && pos.lng });
      if (!r.cola) { ctx.viajes.unshift(r.viaje); toast(`Viaje registrado: ${v.placa} · ${nh(v.capacidad)} m³`); }
      return render();
    }
    if (b.dataset.hr) {
      const hs = horasDe(b.dataset.hr);
      if (hs.some((h) => !h.mia && (h.confirmado || h.foto))) return toast("Esa máquina ya tiene horas registradas por la oficina este día.");
      hoja = { tipo: "horas", eq: b.dataset.hr, n: num(b.dataset.n), mas: b.dataset.n === "0.5" }; return pintarHoja();
    }
    if (b.dataset.quitar) {
      if (!confirm("¿Quitar este registro?")) return;
      await api("POST", "?accion=quitar", { tabla: b.dataset.quitar, id: b.dataset.id });
      if (b.dataset.quitar === "viaje") ctx.viajes = ctx.viajes.filter((x) => x.id !== b.dataset.id); else ctx.horas = ctx.horas.filter((x) => x.id !== b.dataset.id);
      toast("Registro quitado."); return render();
    }
    if (b.dataset.elige) { hoja.placa = b.dataset.elige; hoja.sugerida = false; hoja.m3 = 0; return pintarHoja(); }
    if (b.dataset.fq) { const r = hoja.filas[+b.dataset.fq]; r.quitar = !r.quitar; return pintarHoja(); }
    const a = b.dataset.act; if (!a) return;
    if (a === "cerrar") { hoja = null; return pintarHoja(); }
    if (a === "reintentar") { error = ""; render(); return cargar(); }
    if (a === "otro") { if (!confirm("¿Usar otro enlace en este teléfono?")) return; token = ""; ctx = null; guarda("dlv-maqx", null); guarda("dlv-maqx-ctx", null); try { history.replaceState(null, "", "/maq"); } catch (_) {} return render(); }
    if (a === "pegar") { const t = sacaToken($("#pega").value); if (!t) return toast("Ese no parece un enlace válido."); token = t; guarda("dlv-maqx", t); try { history.replaceState(null, "", "/maq#" + t); } catch (_) {} render(); return cargar(); }
    if (a === "filaMas") { hoja.filas.push({ fecha: dia, horas: 0 }); return pintarHoja(); }
    if (a === "okPlaca") {
      const placa = normPlaca($("#hPlaca").value), m3 = num($("#hM3").value);
      if (!sinGuion(placa)) return toast("Escribe la placa."); if (!(m3 > 0)) return toast("Indica los m³ del viaje."); if (!rubro) return toast("Elige de qué rubro es el viaje.");
      b.disabled = true;
      const r = await api("POST", "?accion=viaje", { id: uuid(), placa, m3, item_id: rubro, fecha: dia, foto_key: hoja.key, lat: hoja.pos && hoja.pos.lat, lng: hoja.pos && hoja.pos.lng });
      ctx.viajes.unshift(r.viaje); hoja = null; pintarHoja();
      toast(`Viaje registrado: ${r.viaje.placa} · ${nh(m3)} m³${r.registrada ? "" : " (placa nueva, la oficina la revisa)"}`); return render();
    }
    if (a === "okHoja") {
      const eq = $("#hEq").value, filas = hoja.filas.filter((r) => !r.quitar && r.fecha && num(r.horas) > 0);
      if (!eq) return toast("Elige la máquina."); if (!filas.length) return toast("No hay filas con horas.");
      b.disabled = true; let ok = 0; const errores = [];
      for (const r of filas) { try { await api("POST", "?accion=horas", { id: uuid(), equipo_id: eq, fecha: r.fecha, horas: num(r.horas), foto_key: hoja.key }); ok++; } catch (e) { errores.push(`${fmtF(r.fecha)}: ${e.message}`); } }
      hoja = null; pintarHoja(); await cargar();
      return toast(errores.length ? `${ok} día(s) guardados. No se guardó ${errores.join(" · ")}` : `${ok} día(s) guardados con la hoja firmada.`);
    }
    if (a === "okHoras") {
      const nota = $("#hNota").value.trim(); if (!nota) return toast("Escribe quién confirma las horas.");
      guarda("dlv-maqx-quien", nota); b.disabled = true;
      const d = { id: uuid(), equipo_id: hoja.eq, fecha: dia, horas: hoja.total, nota: "Confirma: " + nota }, n = eqNombre(hoja.eq), tot = hoja.total;
      const r = await enviar("horas", d); hoja = null; pintarHoja();
      if (!r.cola) { toast(`${n}: ${nh(tot)} h · quedan por confirmar`); return cargar(); }
      return render();
    }
  } catch (e) { toast(e.message); b.disabled = false; }
});
document.addEventListener("change", (ev) => {
  const t = ev.target;
  if (t.id === "fRubro") { rubro = t.value; guarda("dlv-maqx-rubro", rubro); return; }
  if (t.id === "fDia") { if (t.value) { dia = t.value; ctx.viajes = []; ctx.horas = []; render(); cargar(); } return; }
  if (t.id === "hEq") { hoja.equipo_id = t.value; return; }
});
document.addEventListener("input", (ev) => {
  const t = ev.target; if (!hoja) return;
  if (t.id === "hPlaca") { hoja.placa = t.value; return; }
  if (t.id === "hM3") { hoja.m3 = num(t.value); return; }
  if (t.dataset.ff != null) { hoja.filas[+t.dataset.ff].fecha = t.value; return; }
  if (t.dataset.fh != null) { hoja.filas[+t.dataset.fh].horas = num(t.value); return; }
});
window.addEventListener("online", () => { vaciarCola(); if (token) cargar(); });
window.addEventListener("hashchange", () => { const t = sacaToken(location.hash); if (t && t !== token) { token = t; guarda("dlv-maqx", t); ctx = null; render(); cargar(); } });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && token && !hoja) { vaciarCola(); cargar(); } });

/* ---------- app Android «Maquinaria DLV» (carpeta app-maq/) ---------- */
const APK = "https://github.com/andleo83ec/dlv-reportes/releases/download/maq-android-ultima/MaquinariaDLV.apk";
const cap = window.Capacitor, nativo = !!(cap && cap.isNativePlatform && cap.isNativePlatform());
const esAndroid = /Android/i.test(navigator.userAgent);
if (nativo && cap.Plugins && cap.Plugins.App) cap.Plugins.App.addListener("appUrlOpen", (d) => { const t = sacaToken(d && d.url); if (t && t !== token) { token = t; guarda("dlv-maqx", t); ctx = null; render(); cargar(); } });
const lineaApp = () => (esAndroid && !nativo && token ? ` · <a href="intent://abrir?t=${token}#Intent;scheme=dlvmaq;package=ec.dlv.maquinaria;S.browser_fallback_url=${encodeURIComponent(APK)};end">Abrir en la app Android</a>` : "");

/* ---------- inicio ---------- */
setInterval(() => { $("#reloj").textContent = hora(new Date()); }, 15000); $("#reloj").textContent = hora(new Date());
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("/sw.js").catch(() => {});
cola = leerCola();
token = leerToken();
if (token && location.hash.indexOf(token) < 0) { try { history.replaceState(null, "", "/maq#" + token); } catch (_) {} }
render();
if (token) { cargar().then(vaciarCola); }
})();

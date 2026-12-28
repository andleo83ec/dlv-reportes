// Pruebas de /api/marcar y /api/marcar/rostro con Supabase, R2 y el servicio de rostros simulados.
//   node --test pruebas/marcar.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import * as marcar from "../functions/api/marcar.js";
import * as rostro from "../functions/api/marcar/rostro.js";

const T1 = "a".repeat(32), TQ = "b".repeat(32), TX = "c".repeat(32);
const OBRA = "11111111-1111-4111-8111-111111111111", W1 = "22222222-2222-4222-8222-222222222222", W2 = "33333333-3333-4333-8333-333333333333", AJENO = "44444444-4444-4444-8444-444444444444";
// clave pública de un "celular" de prueba, para que el cifrado del aviso sea real
const P256 = Buffer.from(await crypto.subtle.exportKey("raw", (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])).publicKey)).toString("base64url");
const JPEG = new Uint8Array(3000); JPEG[0] = 0xff; JPEG[1] = 0xd8;

function mundo({ rostros = null } = {}) {
  const db = {
    obras: [{ id: OBRA, nombre: "Obra Centro", lat: -2.8974, lng: -79.0045, radio_m: 100, activa: true, quiosco_token: TQ }],
    trabajadores: [
      { id: W1, nombres: "Luis Morocho", cargo: "Albañil", obra_id: OBRA, activo: true, marca_token: T1, rostro_fecha: null },
      { id: W2, nombres: "Carlos Guamán", cargo: "Peón", obra_id: OBRA, activo: true, marca_token: null, rostro_fecha: null },
      { id: AJENO, nombres: "De otra obra", cargo: "", obra_id: "55555555-5555-4555-8555-555555555555", activo: true, marca_token: null, rostro_fecha: null },
    ],
    marcaciones: [], trabajador_rostros: [], horarios: [], turnos: [], avisos: [],
    perfiles: [{ id: "aaaaaaaa-0000-4000-8000-000000000001", rol: "admin" }, { id: "aaaaaaaa-0000-4000-8000-000000000002", rol: "residente" }, { id: "aaaaaaaa-0000-4000-8000-000000000003", rol: "residente" }],
    obra_miembros: [{ obra_id: OBRA, user_id: "aaaaaaaa-0000-4000-8000-000000000002" }],
    push_suscripciones: [{ user_id: "aaaaaaaa-0000-4000-8000-000000000001", endpoint: "https://push.test/a", p256dh: P256, auth: "AAAAAAAAAAAAAAAAAAAAAA" }, { user_id: "aaaaaaaa-0000-4000-8000-000000000003", endpoint: "https://push.test/ajeno", p256dh: P256, auth: "AAAAAAAAAAAAAAAAAAAAAA" }],
  };
  const pushes = [];
  const r2 = new Map(), llamadas = [];
  const env = { SUPABASE_URL: "https://x.supabase.co", SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_KEY: "serv",
    FOTOS: { put: async (k, v) => { r2.set(k, v); return { size: v.length }; }, delete: async (k) => r2.delete(k), get: async (k) => (r2.has(k) ? { text: async () => r2.get(k), json: async () => JSON.parse(r2.get(k)) } : null) } };
  if (rostros) { env.ROSTROS_URL = "https://rostros.test"; env.ROSTROS_CLAVE = "clave-larga-de-prueba"; }
  const hoyEc = () => new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);
  globalThis.fetch = async (u, init = {}) => {
    const url = new URL(u), h = init.headers || {};
    llamadas.push({ url: u, init });
    if (url.host === "push.test") { pushes.push({ url: u, cabeceras: h, bytes: init.body.length }); return new Response(null, { status: 201 }); }
    if (url.host === "rostros.test") {
      assert.equal(h["X-Clave"], env.ROSTROS_CLAVE);
      return Response.json(typeof rostros === "function" ? rostros(url.pathname, init.body ? JSON.parse(init.body) : null) : rostros);
    }
    if (url.pathname === "/auth/v1/user") return h.Authorization === "Bearer usuario" ? Response.json({ id: "99999999-9999-4999-8999-999999999999" }) : new Response("{}", { status: 401 });
    const tabla = url.pathname.replace("/rest/v1/", "");
    const servicio = h.Authorization === "Bearer serv";
    if (!servicio && h.Authorization !== "Bearer usuario") return new Response("[]", { status: 401 });
    const filtra = (f) => [...url.searchParams].every(([k, v]) => {
      if (["select", "order", "on_conflict"].includes(k)) return true;
      const [op, ...resto] = v.split("."), val = resto.join(".");
      if (op === "in") return val.slice(1, -1).split(",").includes(String(f[k]));
      if (op === "not") return val === "is.null" ? f[k] !== null && f[k] !== undefined : true;
      if (k === "limit") return true;
      if (op === "eq") return String(f[k]) === val; if (op === "neq") return String(f[k]) !== val; if (op === "is") return String(f[k]) === val;
      return true;
    });
    const metodo = init.method || "GET";
    if (metodo === "GET") {
      let filas = db[tabla].filter(filtra);
      if (!servicio && tabla === "trabajadores") filas = filas.filter((t) => t.obra_id === OBRA);   // RLS: el usuario solo ve su obra
      return Response.json(filas);
    }
    if (metodo === "POST") {
      const f = JSON.parse(init.body);
      if (tabla === "marcaciones" && Array.isArray(f)) { const gs = f.map((x) => Object.assign({ id: crypto.randomUUID(), diferida: false }, x)); db.marcaciones.push(...gs); db.marcaciones.sort((x, y) => (x.momento < y.momento ? -1 : 1)); return Response.json(gs, { status: 201 }); }
      if (tabla === "marcaciones") { const g = Object.assign({ id: crypto.randomUUID(), momento: new Date().toISOString(), fecha: hoyEc(), diferida: false }, f); db.marcaciones.push(g); db.marcaciones.sort((x, y) => (x.momento < y.momento ? -1 : 1)); return Response.json([g]); }
      if (Array.isArray(f)) { db[tabla].push(...f); return new Response(null, { status: 201 }); }
      db[tabla] = db[tabla].filter((x) => x.trabajador_id !== f.trabajador_id).concat(f); return new Response(null, { status: 201 });
    }
    if (metodo === "PATCH") { for (const f of db[tabla].filter(filtra)) Object.assign(f, JSON.parse(init.body)); return new Response(null, { status: 204 }); }
    if (metodo === "DELETE") { db[tabla] = db[tabla].filter((f) => !filtra(f)); return new Response(null, { status: 204 }); }
  };
  return { db, r2, env, llamadas, pushes };
}
const pide = (metodo, token, query = "", cuerpo, tipo = "image/jpeg") =>
  new Request("https://dlv.test/api/marcar" + query, { method: metodo, headers: { "X-Marca-Token": token, ...(cuerpo ? { "Content-Type": tipo } : {}) }, body: cuerpo });
const EN_OBRA = "?lat=-2.897500&lng=-79.004500&acc=10", LEJOS = "?lat=-2.915400&lng=-79.004500&acc=10";

test("enlace inválido o desconocido", async () => {
  const { env } = mundo();
  assert.equal((await marcar.onRequestGet({ request: pide("GET", "no"), env })).status, 404);
  assert.equal((await marcar.onRequestGet({ request: pide("GET", TX), env })).status, 404);
});
test("sin la clave de servicio avisa qué falta", async () => {
  const { env } = mundo(); delete env.SUPABASE_SERVICE_KEY;
  const r = await marcar.onRequestGet({ request: pide("GET", T1), env });
  assert.equal(r.status, 500); assert.match((await r.json()).error, /SUPABASE_SERVICE_KEY/);
});
test("enlace personal: contexto y entrada dentro de la zona", async () => {
  const { env, db, r2 } = mundo();
  const c = await (await marcar.onRequestGet({ request: pide("GET", T1), env })).json();
  assert.equal(c.modo, "celular"); assert.equal(c.trabajadores.length, 1); assert.equal(c.trabajadores[0].siguiente, "entrada"); assert.equal(c.rostros, false);
  const r = await marcar.onRequestPost({ request: pide("POST", T1, EN_OBRA, JPEG), env });
  const d = await r.json();
  assert.equal(r.status, 200); assert.equal(d.tipo, "entrada"); assert.equal(d.estado, "ok"); assert.equal(d.fuera_zona, false); assert.ok(d.distancia_m < 20);
  const m = db.marcaciones[0];
  assert.equal(m.modo, "celular"); assert.equal(m.rostro_ok, null); assert.ok(m.foto_key.startsWith(`obras/${OBRA}/marcaciones/`)); assert.ok(r2.has(m.foto_key));
});
test("no deja marcar dos veces seguidas y luego toca la salida", async () => {
  const { env, db } = mundo();
  await marcar.onRequestPost({ request: pide("POST", T1, EN_OBRA, JPEG), env });
  const r = await marcar.onRequestPost({ request: pide("POST", T1, EN_OBRA, JPEG), env });
  assert.equal(r.status, 429); assert.equal(db.marcaciones.length, 1);
  db.marcaciones[0].momento = new Date(Date.now() - 4 * 3600000).toISOString();
  const d = await (await marcar.onRequestPost({ request: pide("POST", T1, EN_OBRA, JPEG), env })).json();
  assert.equal(d.tipo, "salida");
});
test("fuera de la zona o sin GPS queda para revisar", async () => {
  let { env, db } = mundo();
  let d = await (await marcar.onRequestPost({ request: pide("POST", T1, LEJOS, JPEG), env })).json();
  assert.equal(d.estado, "revisar"); assert.equal(d.fuera_zona, true); assert.ok(d.distancia_m > 1900 && d.distancia_m < 2100); assert.match(db.marcaciones[0].motivo, /Fuera de la zona/);
  ({ env, db } = mundo());
  d = await (await marcar.onRequestPost({ request: pide("POST", T1, "", JPEG), env })).json();
  assert.equal(d.estado, "revisar"); assert.deepEqual(d.motivos, ["Sin ubicación"]); assert.equal(db.marcaciones[0].lat, null);
});
test("la imprecisión del GPS da tolerancia, hasta 50 m", async () => {
  const { env } = mundo();   // ~133 m al norte del centro, radio 100
  const d = await (await marcar.onRequestPost({ request: pide("POST", T1, "?lat=-2.896200&lng=-79.004500&acc=40", JPEG), env })).json();
  assert.equal(d.fuera_zona, false);
  const { env: e2 } = mundo();
  const d2 = await (await marcar.onRequestPost({ request: pide("POST", T1, "?lat=-2.896200&lng=-79.004500&acc=5", JPEG), env: e2 })).json();
  assert.equal(d2.fuera_zona, true);
});
test("quiosco: lista de la obra, marca sin GPS y rechaza a quien no es de la obra", async () => {
  const { env, db } = mundo();
  const c = await (await marcar.onRequestGet({ request: pide("GET", TQ), env })).json();
  assert.equal(c.modo, "quiosco"); assert.deepEqual(c.trabajadores.map((t) => t.nombre), ["Luis Morocho", "Carlos Guamán"]);
  assert.equal((await marcar.onRequestPost({ request: pide("POST", TQ, "?trabajador=" + AJENO, JPEG), env })).status, 400);
  assert.equal((await marcar.onRequestPost({ request: pide("POST", TQ, "", JPEG), env })).status, 400);
  const d = await (await marcar.onRequestPost({ request: pide("POST", TQ, "?trabajador=" + W2, JPEG), env })).json();
  assert.equal(d.estado, "ok"); assert.equal(d.nombre, "Carlos Guamán"); assert.equal(db.marcaciones[0].modo, "quiosco");
  const c2 = await (await marcar.onRequestGet({ request: pide("GET", TQ), env })).json();
  assert.equal(c2.trabajadores.find((t) => t.id === W2).siguiente, "salida"); assert.equal(c2.trabajadores.find((t) => t.id === W1).siguiente, "entrada");
});
test("solo acepta fotos JPEG", async () => {
  const { env, db } = mundo();
  assert.equal((await marcar.onRequestPost({ request: pide("POST", T1, EN_OBRA, JPEG, "image/png"), env })).status, 415);
  assert.equal((await marcar.onRequestPost({ request: pide("POST", T1, EN_OBRA, new Uint8Array(3000)), env })).status, 415);
  assert.equal(db.marcaciones.length, 0);
});
test("trabajador dado de baja u obra cerrada no marcan", async () => {
  let { env, db } = mundo(); db.trabajadores[0].activo = false;
  assert.equal((await marcar.onRequestGet({ request: pide("GET", T1), env })).status, 403);
  ({ env, db } = mundo()); db.obras[0].activa = false;
  assert.equal((await marcar.onRequestGet({ request: pide("GET", TQ), env })).status, 403);
});
test("rostro: registrar, comparar y borrar", async () => {
  const servicio = (ruta, cuerpo) => ruta === "/salud" ? { ok: true, motor: "sface", yolo: false, epp: false }
    : { caras: 1, vector: [0.1, 0.2], score: cuerpo.vector ? 0.21 : null, coincide: cuerpo.vector ? false : null, personas: null, epp: null, motor: "sface" };
  const { env, db, r2 } = mundo({ rostros: servicio });
  const pr = (metodo, auth, q = "", cuerpo) => new Request("https://dlv.test/api/marcar/rostro" + q, { method: metodo, headers: { ...(auth ? { Authorization: "Bearer " + auth } : {}), ...(cuerpo ? { "Content-Type": "image/jpeg" } : {}) }, body: cuerpo });
  assert.equal((await rostro.onRequestGet({ request: pr("GET", ""), env })).status, 401);
  assert.deepEqual(await (await rostro.onRequestGet({ request: pr("GET", "usuario"), env })).json(), { configurado: true, responde: true, motor: "sface", yolo: false, epp: false });
  assert.equal((await rostro.onRequestPost({ request: pr("POST", "usuario", "?trabajador=" + AJENO, JPEG), env })).status, 403);
  const r = await rostro.onRequestPost({ request: pr("POST", "usuario", "?trabajador=" + W1, JPEG), env });
  assert.equal(r.status, 200); assert.deepEqual(db.trabajador_rostros[0].vector, [0.1, 0.2]); assert.ok(db.trabajadores[0].rostro_fecha); assert.ok(r2.has(`obras/${OBRA}/rostros/${W1}.jpg`));
  // la selfie no coincide con el rostro registrado -> revisar
  const d = await (await marcar.onRequestPost({ request: pide("POST", T1, EN_OBRA, JPEG), env })).json();
  assert.equal(d.estado, "revisar"); assert.equal(d.rostro_ok, false); assert.equal(db.marcaciones[0].rostro_score, 0.21);
  // quien no tiene rostro registrado marca sin comparar
  const d2 = await (await marcar.onRequestPost({ request: pide("POST", TQ, "?trabajador=" + W2, JPEG), env })).json();
  assert.equal(d2.estado, "ok"); assert.equal(d2.rostro_ok, null);
  assert.equal((await rostro.onRequestDelete({ request: pr("DELETE", "usuario", "?trabajador=" + W1), env })).status, 200);
  assert.equal(db.trabajador_rostros.length, 0); assert.equal(db.trabajadores[0].rostro_fecha, null); assert.ok(!r2.has(`obras/${OBRA}/rostros/${W1}.jpg`));
});
test("si el servicio de rostros no responde, la marcación se guarda igual", async () => {
  const { env, db } = mundo({ rostros: () => { throw new Error("caído"); } });
  db.trabajadores[0].rostro_fecha = "2026-12-01T00:00:00Z"; db.trabajador_rostros.push({ trabajador_id: W1, vector: [1] });
  const d = await (await marcar.onRequestPost({ request: pide("POST", T1, EN_OBRA, JPEG), env })).json();
  assert.equal(d.ok, true); assert.equal(d.estado, "ok"); assert.equal(d.rostro_ok, null);
});
test("selfie sin cara queda para revisar", async () => {
  const { env } = mundo({ rostros: { caras: 0, vector: null, score: null, coincide: null } });
  const d = await (await marcar.onRequestPost({ request: pide("POST", T1, EN_OBRA, JPEG), env })).json();
  assert.deepEqual(d.motivos, ["No se ve una cara en la selfie"]);
});

test("marcación sin señal: llega después con la hora del teléfono y queda por revisar", async () => {
  const { env, db } = mundo();
  const hace3h = new Date(Date.now() - 3 * 3600000).toISOString(), hace1h = new Date(Date.now() - 3600000).toISOString();
  const ID = "66666666-6666-4666-8666-666666666666";
  const q = (t, tipo, id) => EN_OBRA + "&tomada=" + encodeURIComponent(t) + "&tipo=" + tipo + (id ? "&id=" + id : "");
  const d = await (await marcar.onRequestPost({ request: pide("POST", T1, q(hace3h, "entrada", ID), JPEG), env })).json();
  assert.equal(d.tipo, "entrada"); assert.equal(d.diferida, true); assert.equal(d.estado, "revisar"); assert.equal(d.momento, hace3h);
  assert.equal(db.marcaciones[0].id, ID); assert.equal(db.marcaciones[0].diferida, true); assert.ok(db.marcaciones[0].recibida); assert.match(db.marcaciones[0].motivo, /sin señal/);
  // el mismo envío repetido no duplica
  const r = await (await marcar.onRequestPost({ request: pide("POST", T1, q(hace3h, "entrada", ID), JPEG), env })).json();
  assert.equal(r.repetida, true); assert.equal(db.marcaciones.length, 1);
  // la salida guardada después respeta el tipo que vio el trabajador
  const d2 = await (await marcar.onRequestPost({ request: pide("POST", T1, q(hace1h, "salida"), JPEG), env })).json();
  assert.equal(d2.tipo, "salida"); assert.equal(db.marcaciones.length, 2);
  // y una marcación en línea posterior vuelve a ser entrada, con la hora del servidor
  const d3 = await (await marcar.onRequestPost({ request: pide("POST", T1, EN_OBRA, JPEG), env })).json();
  assert.equal(d3.tipo, "entrada"); assert.equal(d3.diferida, false); assert.equal(d3.estado, "ok");
});
test("hora recién tomada no cuenta como diferida; muy antigua se rechaza; GPS simulado queda por revisar", async () => {
  const { env, db } = mundo();
  const d = await (await marcar.onRequestPost({ request: pide("POST", T1, EN_OBRA + "&falso=1&tomada=" + encodeURIComponent(new Date(Date.now() - 20000).toISOString()), JPEG), env })).json();
  assert.equal(d.diferida, false); assert.equal(d.estado, "revisar"); assert.deepEqual(d.motivos, ["Ubicación simulada en el teléfono"]); assert.equal(db.marcaciones[0].gps_falso, true);
  const { env: e2 } = mundo();
  const viejo = new Date(Date.now() - 40 * 86400000).toISOString();
  assert.equal((await marcar.onRequestPost({ request: pide("POST", T1, EN_OBRA + "&tomada=" + encodeURIComponent(viejo), JPEG), env: e2 })).status, 410);
  const { env: e3 } = mundo();
  const futuro = new Date(Date.now() + 3600000).toISOString();
  const d3 = await (await marcar.onRequestPost({ request: pide("POST", T1, EN_OBRA + "&tomada=" + encodeURIComponent(futuro), JPEG), env: e3 })).json();
  assert.equal(d3.diferida, false); assert.match(d3.motivos.join(), /adelantado/);
});

// Horario cuyo ingreso fue hace `min` minutos (o será dentro de -min), todos los días
function horarioRelativo(min, tolerancia = 5) {
  const t = new Date(Date.now() - 5 * 3600000 - min * 60000), e = String(t.getUTCHours()).padStart(2, "0") + ":" + String(t.getUTCMinutes()).padStart(2, "0");
  const dias = {}; for (let i = 1; i <= 7; i++) dias[i] = { e, s: "23:59", alm: 60 };
  return { id: "77777777-7777-4777-8777-777777777777", nombre: "Prueba", dias, tolerancia_min: tolerancia };
}
const cruzaMedianoche = (min) => { const ahora = new Date(Date.now() - 5 * 3600000), m = ahora.getUTCHours() * 60 + ahora.getUTCMinutes(); return m - min < 0 || m - min >= 1439; };
test("atraso: se registra en la primera entrada y avisa a administradores y residentes de la obra", async (t) => {
  if (cruzaMedianoche(20)) return t.skip("cerca de la medianoche");
  const { env, db, pushes } = mundo();
  const h = horarioRelativo(20); db.horarios.push(h); db.trabajadores[0].horario_id = h.id;
  const c = await (await marcar.onRequestGet({ request: pide("GET", T1), env })).json();
  assert.equal(c.trabajadores[0].horario.e, h.dias[1].e);
  const tareas = [];
  const d = await (await marcar.onRequestPost({ request: pide("POST", T1, EN_OBRA, JPEG), env, waitUntil: (p) => tareas.push(p) })).json();
  await Promise.all(tareas);
  assert.ok(d.atraso_min >= 20 && d.atraso_min <= 21); assert.equal(d.estado, "ok"); assert.equal(db.marcaciones[0].atraso_min, d.atraso_min);
  assert.equal(db.avisos.length, 2); assert.match(db.avisos[0].titulo, /Atraso: Luis Morocho/); assert.match(db.avisos[0].cuerpo, /min tarde/);
  assert.equal(pushes.length, 1); assert.equal(pushes[0].url, "https://push.test/a"); assert.match(pushes[0].cabeceras.Authorization, /^vapid t=/);
  // la salida y la segunda entrada del día no cuentan como atraso
  db.marcaciones[0].momento = new Date(Date.now() - 3 * 60000).toISOString();
  await marcar.onRequestPost({ request: pide("POST", T1, EN_OBRA, JPEG), env });
  db.marcaciones[1].momento = new Date(Date.now() - 2 * 60000).toISOString();
  const d3 = await (await marcar.onRequestPost({ request: pide("POST", T1, EN_OBRA, JPEG), env })).json();
  assert.equal(d3.tipo, "entrada"); assert.equal(d3.atraso_min, null); assert.equal(pushes.length, 1);
});
test("dentro de la tolerancia o antes de la hora no hay atraso ni aviso", async (t) => {
  if (cruzaMedianoche(4) || cruzaMedianoche(-30)) return t.skip("cerca de la medianoche");
  for (const min of [4, -30]) {
    const { env, db, pushes } = mundo();
    const h = horarioRelativo(min); db.horarios.push(h); db.trabajadores[0].horario_id = h.id;
    const d = await (await marcar.onRequestPost({ request: pide("POST", T1, EN_OBRA, JPEG), env })).json();
    assert.equal(d.atraso_min, null); assert.equal(pushes.length, 0); assert.equal(db.avisos.length, 0);
  }
});

test("turno de la fecha manda sobre el horario fijo: día libre, horas escritas y otra plantilla", async (t) => {
  if (cruzaMedianoche(20) || cruzaMedianoche(-60)) return t.skip("cerca de la medianoche");
  const hoy = new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10), hhmm = (min) => horarioRelativo(min).dias[1].e;
  // horario fijo con 20 min de atraso, pero hoy tiene turno libre -> sin atraso
  let { env, db } = mundo(); let h = horarioRelativo(20); db.horarios.push(h); db.trabajadores[0].horario_id = h.id;
  db.turnos.push({ trabajador_id: W1, fecha: hoy, libre: true, horario_id: null, e: null, s: null, alm: 0 });
  let d = await (await marcar.onRequestPost({ request: pide("POST", T1, EN_OBRA, JPEG), env })).json();
  assert.equal(d.atraso_min, null);
  assert.equal((await (await marcar.onRequestGet({ request: pide("GET", T1), env })).json()).trabajadores[0].horario, null);
  // sin horario fijo, con turno de horas escritas que empezó hace 15 min -> atraso
  ({ env, db } = mundo()); db.turnos.push({ trabajador_id: W1, fecha: hoy, libre: false, horario_id: null, e: hhmm(15), s: "23:59", alm: 0 });
  assert.equal((await (await marcar.onRequestGet({ request: pide("GET", T1), env })).json()).trabajadores[0].horario.e, hhmm(15));
  d = await (await marcar.onRequestPost({ request: pide("POST", T1, EN_OBRA, JPEG), env })).json();
  assert.ok(d.atraso_min >= 15 && d.atraso_min <= 16);
  // horario fijo atrasado, pero el turno de hoy es otra plantilla que empieza en una hora -> sin atraso
  ({ env, db } = mundo()); h = horarioRelativo(20); const tarde = { ...horarioRelativo(-60), id: "88888888-8888-4888-8888-888888888888" };
  db.horarios.push(h, tarde); db.trabajadores[0].horario_id = h.id; db.turnos.push({ trabajador_id: W1, fecha: hoy, libre: false, horario_id: tarde.id, e: null, s: null, alm: 0 });
  d = await (await marcar.onRequestPost({ request: pide("POST", T1, EN_OBRA, JPEG), env })).json();
  assert.equal(d.atraso_min, null);
});


/* ---------- mejoras dic 2026: personal móvil, prueba de vida y tareas automáticas ---------- */
import { tareas, datosDia, cerrarOlvidadas, avisarSinSalida, resumenDiario, vigilarRostros } from "../lib/marcacion-tareas.js";
const OBRA2 = "66666666-6666-4666-8666-666666666666";
const EN_OBRA2 = "?lat=-2.915400&lng=-79.004500&acc=10";     // a 2 km de la obra 1
const DOBLE = (() => { const b = new Uint8Array(5000); b[0] = 0xff; b[1] = 0xd8; b[3000] = 0xff; b[3001] = 0xd8; return b; })();
const ec = (hhmm) => new Date(new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10) + "T" + hhmm + ":00-05:00");
const HOY = () => new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);
const horarioTodos = (db) => { db.horarios.push({ id: "h1", nombre: "Obra", tolerancia_min: 5, dias: Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((i) => [i, { e: "07:00", s: "16:00", alm: 60 }])) }); db.trabajadores.forEach((t) => (t.horario_id = "h1")); };

test("personal móvil: fuera de su obra pero dentro de otra, la marcación queda en esa obra y sin revisar", async () => {
  const { env, db } = mundo();
  db.obras.push({ id: OBRA2, nombre: "Obra Norte", lat: -2.9154, lng: -79.0045, radio_m: 100, activa: true, quiosco_token: null });
  // sin ser móvil queda fuera de zona
  let d = await (await marcar.onRequestPost({ request: pide("POST", T1, EN_OBRA2, JPEG), env })).json();
  assert.equal(d.fuera_zona, true); assert.equal(db.marcaciones[0].obra_id, OBRA);
  db.marcaciones.length = 0; db.trabajadores[0].movil = true;
  const c = await (await marcar.onRequestGet({ request: pide("GET", T1), env })).json();
  assert.equal(c.otras.length, 1); assert.equal(c.otras[0].nombre, "Obra Norte");
  d = await (await marcar.onRequestPost({ request: pide("POST", T1, EN_OBRA2, JPEG), env })).json();
  assert.equal(d.estado, "ok"); assert.equal(d.fuera_zona, false); assert.equal(d.obra, "Obra Norte");
  assert.equal(db.marcaciones[0].obra_id, OBRA2); assert.ok(db.marcaciones[0].foto_key.startsWith(`obras/${OBRA2}/`));
  // la salida, de vuelta en su obra, sigue la secuencia aunque la entrada fue en otra
  db.marcaciones[0].momento = new Date(Date.now() - 3600000).toISOString();
  d = await (await marcar.onRequestPost({ request: pide("POST", T1, EN_OBRA, JPEG), env })).json();
  assert.equal(d.tipo, "salida"); assert.equal(db.marcaciones[1].obra_id, OBRA);
});
test("prueba de vida: la segunda foto va al servicio; si no giró queda por revisar; sin segunda foto también", async () => {
  let visto = null, giro = { ok: true };
  const { env, db, r2 } = mundo({ rostros: (ruta, cuerpo) => { visto = cuerpo; return { caras: 1, score: 0.7, coincide: true, personas: null, epp: null, ...(cuerpo.imagen2 ? { giro } : {}) }; } });
  db.obras[0].prueba_vida = true; db.trabajadores[0].rostro_fecha = "2026-12-01"; db.trabajador_rostros.push({ trabajador_id: W1, vector: [1, 2, 3] });
  const c = await (await marcar.onRequestGet({ request: pide("GET", T1), env })).json();
  assert.equal(c.vida, true);
  let d = await (await marcar.onRequestPost({ request: pide("POST", T1, EN_OBRA + "&corte=3000", DOBLE), env })).json();
  assert.equal(d.estado, "ok"); assert.equal(d.vida, true); assert.ok(visto.imagen2);
  assert.equal(r2.get(db.marcaciones[0].foto_key).length, 3000);          // solo se guarda la selfie de frente
  assert.equal(db.marcaciones[0].vida, true);
  db.marcaciones.length = 0; giro = { ok: false, motivo: "no giró la cabeza" };
  d = await (await marcar.onRequestPost({ request: pide("POST", T1, EN_OBRA + "&corte=3000", DOBLE), env })).json();
  assert.equal(d.estado, "revisar"); assert.match(d.motivos.join(), /prueba de vida/);
  db.marcaciones.length = 0;
  d = await (await marcar.onRequestPost({ request: pide("POST", T1, EN_OBRA, JPEG), env })).json();
  assert.equal(d.estado, "revisar"); assert.deepEqual(d.motivos, ["Sin prueba de vida"]);
  // con la prueba apagada en la obra no se exige
  db.marcaciones.length = 0; db.obras[0].prueba_vida = false;
  d = await (await marcar.onRequestPost({ request: pide("POST", T1, EN_OBRA, JPEG), env })).json();
  assert.equal(d.estado, "ok");
});
test("salidas olvidadas: se cierran con la hora del horario, quedan por revisar y no se repiten", async () => {
  const { env, db } = mundo(); horarioTodos(db);
  db.marcaciones.push({ id: "m1", trabajador_id: W1, obra_id: OBRA, tipo: "entrada", momento: ec("06:50").toISOString(), fecha: HOY(), estado: "ok" });
  db.marcaciones.push({ id: "m2", trabajador_id: W2, obra_id: OBRA, tipo: "entrada", momento: ec("07:00").toISOString(), fecha: HOY(), estado: "ok" });
  db.marcaciones.push({ id: "m3", trabajador_id: W2, obra_id: OBRA, tipo: "salida", momento: ec("16:05").toISOString(), fecha: HOY(), estado: "ok" });
  let D = await datosDia(env, HOY());
  assert.equal(await cerrarOlvidadas(env, D, 17 * 60), 0);                    // aún no pasan 3 horas de su salida
  assert.equal(await cerrarOlvidadas(env, D, 19 * 60), 1);
  const s = db.marcaciones.find((m) => m.auto);
  assert.equal(s.trabajador_id, W1); assert.equal(s.tipo, "salida"); assert.equal(s.estado, "revisar"); assert.equal(s.modo, "manual");
  assert.equal(s.momento, ec("16:00").toISOString()); assert.match(s.motivo, /Salida automática/);
  D = await datosDia(env, HOY());
  assert.equal(await cerrarOlvidadas(env, D, 19 * 60 + 30), 0);
});
test("sin horario la salida automática es 8 horas después de la entrada, al cierre del día", async () => {
  const { env, db } = mundo();
  db.marcaciones.push({ id: "m1", trabajador_id: W1, obra_id: OBRA, tipo: "entrada", momento: ec("09:00").toISOString(), fecha: HOY(), estado: "ok" });
  const D = await datosDia(env, HOY());
  assert.equal(await cerrarOlvidadas(env, D, 20 * 60), 0);
  assert.equal(await cerrarOlvidadas(env, D, 21 * 60), 1);
  assert.equal(db.marcaciones.find((m) => m.auto).momento, ec("17:00").toISOString());
});
test("aviso de quien no marca la salida: media hora después de su hora, una sola vez, al admin y al residente de la obra", async () => {
  const { env, db, pushes } = mundo(); horarioTodos(db);
  db.marcaciones.push({ id: "m1", trabajador_id: W1, obra_id: OBRA, tipo: "entrada", momento: ec("06:50").toISOString(), fecha: HOY(), estado: "ok" });
  const D = await datosDia(env, HOY());
  assert.equal(await avisarSinSalida(env, D, 16 * 60), 0);
  assert.equal(await avisarSinSalida(env, D, 16 * 60 + 30), 1);
  assert.equal(await avisarSinSalida(env, D, 17 * 60), 0);
  assert.equal(db.avisos.length, 2); assert.match(db.avisos[0].titulo, /Sin marcar salida · Obra Centro/); assert.match(db.avisos[0].cuerpo, /Luis Morocho/);
  assert.equal(pushes.length, 1);
});
test("resumen del día por obra: presentes, atrasos, faltas y pendientes", async () => {
  const { env, db } = mundo(); horarioTodos(db);
  db.marcaciones.push({ id: "m1", trabajador_id: W1, obra_id: OBRA, tipo: "entrada", momento: ec("07:20").toISOString(), fecha: HOY(), estado: "revisar", atraso_min: 20 });
  const D = await datosDia(env, HOY());
  assert.equal(await resumenDiario(env, D), 1);
  assert.match(db.avisos[0].titulo, /Marcación de hoy · Obra Centro/);
  assert.match(db.avisos[0].cuerpo, /1 presente · 1 atraso · faltó Carlos Guamán · 1 por revisar/);
});
test("servicio de rostros: avisa a la segunda revisión sin respuesta y cuando vuelve", async () => {
  let vivo = false;
  const { env, db } = mundo({ rostros: () => (vivo ? { ok: true } : null) });
  assert.equal(await vigilarRostros(env), "no responde"); assert.equal(db.avisos.length, 0);
  assert.equal(await vigilarRostros(env), "no responde"); assert.equal(db.avisos.length, 1); assert.match(db.avisos[0].titulo, /no responde/);
  assert.equal(await vigilarRostros(env), "no responde"); assert.equal(db.avisos.length, 1);
  vivo = true;
  assert.equal(await vigilarRostros(env), "activo"); assert.equal(db.avisos.length, 2); assert.match(db.avisos[1].titulo, /activo otra vez/);
});
test("tareas: fuera de horario no hace nada; a las 20:00 cierra y resume", async () => {
  const { env, db } = mundo(); horarioTodos(db);
  db.marcaciones.push({ id: "m1", trabajador_id: W1, obra_id: OBRA, tipo: "entrada", momento: ec("06:50").toISOString(), fecha: HOY(), estado: "ok" });
  assert.deepEqual(await tareas(env, ec("03:10")), {});
  const r = await tareas(env, ec("20:00"));
  assert.equal(r.cerradas, 1); assert.equal(r.resumenes, 1);
  assert.match(db.avisos[db.avisos.length - 1].cuerpo, /1 salida olvidada/);
});

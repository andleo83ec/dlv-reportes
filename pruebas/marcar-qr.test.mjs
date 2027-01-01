// Pruebas de la marcación con QR y PIN, con Supabase simulado.   node --test pruebas/marcar-qr.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import * as marcar from "../functions/api/marcar.js";
import * as vinc from "../functions/api/marcar/vincular.js";
import * as acceso from "../functions/api/marcar/acceso.js";
import { codigosQr, obraDelQr, crearPase, obraDelPase, crearPin } from "../lib/marcacion-qr.js";

const OBRA = "11111111-1111-4111-8111-111111111111", OBRA2 = "66666666-6666-4666-8666-666666666666";
const W1 = "22222222-2222-4222-8222-222222222222", W2 = "33333333-3333-4333-8333-333333333333", W3 = "44444444-4444-4444-8444-444444444444";
const TQ = "b".repeat(32), T1 = "a".repeat(32), T3 = "c".repeat(32);
function mundo() {
  const db = {
    obras: [{ id: OBRA, nombre: "Centro", lat: -2.8974, lng: -79.0045, radio_m: 100, activa: true, quiosco_token: TQ, marca_metodo: "qr" }, { id: OBRA2, nombre: "Norte", lat: null, lng: null, activa: true, quiosco_token: "d".repeat(32), marca_metodo: "qr" }],
    trabajadores: [{ id: W1, nombres: "Luis", cedula: "0101", obra_id: OBRA, activo: true, marca_token: T1 }, { id: W2, nombres: "Carlos", cedula: "01022", obra_id: OBRA, activo: true }, { id: W3, nombres: "Móvil", cedula: "01033", obra_id: OBRA2, activo: true, movil: true, marca_token: T3 }],
    marcaciones: [], marcacion_pines: [], marcacion_equipos: [], horarios: [], turnos: [], avisos: [], perfiles: [{ id: "adm", rol: "admin" }], obra_miembros: [], push_suscripciones: [],
  };
  db.trabajadores[0].cedula = "0101010101";
  const fotos = [];
  const env = { SUPABASE_URL: "https://x.supabase.co", SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_KEY: "serv", ROSTROS_URL: "https://rostros.test", ROSTROS_CLAVE: "k", FOTOS: { put: async (k) => fotos.push(k), delete: async () => {}, get: async () => null } };
  globalThis.fetch = async (u, init = {}) => {
    const url = new URL(u), h = init.headers || {};
    assert.notEqual(url.host, "rostros.test", "con QR no se debe llamar al servicio de rostros");
    if (url.pathname === "/auth/v1/user") return h.Authorization === "Bearer usuario" ? Response.json({ id: "u1" }) : new Response("{}", { status: 401 });
    const tabla = url.pathname.replace("/rest/v1/", ""), servicio = h.Authorization === "Bearer serv";
    const ok = (f) => [...url.searchParams].every(([k, v]) => {
      if (["select", "order", "on_conflict", "limit"].includes(k)) return true;
      const i = v.indexOf("."), op = v.slice(0, i), val = v.slice(i + 1), x = f[k] === undefined ? null : f[k];
      if (op === "in") return val.slice(1, -1).split(",").includes(String(x));
      if (op === "not") return x !== null;
      return op === "neq" ? String(x) !== val : String(x) === val;
    });
    const m = init.method || "GET";
    if (m === "GET") return Response.json(db[tabla].filter(ok).filter((f) => servicio || tabla !== "trabajadores" || f.obra_id === OBRA).map((x) => ({ ...x })));
    if (m === "DELETE") { db[tabla] = db[tabla].filter((f) => !ok(f)); return new Response(null, { status: 204 }); }
    const b = JSON.parse(init.body);
    if (m === "PATCH") { const l = db[tabla].filter(ok); l.forEach((f) => Object.assign(f, b)); return Response.json(l); }
    if (Array.isArray(b)) { db[tabla].push(...b); return new Response(null, { status: 201 }); }
    if (/^marcacion_/.test(tabla)) {
      const ya = db[tabla].find((x) => x.trabajador_id === b.trabajador_id);
      if (ya && !/merge/.test(h.Prefer || "")) return Response.json({ code: "23505" }, { status: 409 });
      if (ya) Object.assign(ya, b); else db[tabla].push(b);
      return new Response(null, { status: 201 });
    }
    const g = { momento: new Date().toISOString(), fecha: new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10), ...b }; db[tabla].push(g); return Response.json([g]);
  };
  return { db, env, fotos };
}
const req = (metodo, h = {}, q = "", body) => new Request("https://dlv.test/api/marcar" + q, { method: metodo, headers: h, body });
const leer = async (env, q, cookie) => { const r = await marcar.onRequestGet({ request: req("GET", { "X-Marca-QR": q, ...(cookie ? { Cookie: cookie } : {}) }), env }); return { s: r.status, d: await r.json() }; };
const vincula = (env, pase, cedula, pin, cookie) => vinc.onRequestPost({ request: req("POST", { "X-Marca-Pase": pase, ...(cookie ? { Cookie: cookie } : {}) }, "/vincular", JSON.stringify({ cedula, pin })), env });
const post = async (env, h, q) => { const r = await marcar.onRequestPost({ request: req("POST", h, q), env }); return { s: r.status, d: await r.json() }; };
const galleta = (r) => r.headers.get("Set-Cookie").split(";")[0];
const otroPin = (p) => (p === "5827" ? "5828" : "5827");

test("el código cambia, vence y no sirve si se renueva el quiosco o se cambia la obra", async () => {
  const { env, db } = mundo(), o = db.obras[0], t = Math.floor(Date.now() / 30000) * 30000 + 1000, l = await codigosQr(env, o, t);
  assert.equal(l.length, 20); assert.notEqual(l[0].q, l[1].q);
  assert.ok(await obraDelQr(env, l[0].q, t)); assert.ok(await obraDelQr(env, l[0].q, t + 30000)); assert.equal(await obraDelQr(env, l[0].q, t + 60000), null);
  assert.equal(await obraDelQr(env, l[0].q.replace(OBRA, OBRA2), t), null); assert.equal(await obraDelQr(env, OBRA + ".", t), null); assert.equal(await obraDelQr(env, "x", t), null);
  const p = await crearPase(env, o, t);
  assert.ok(await obraDelPase(env, p, t + 299000)); assert.equal(await obraDelPase(env, p, t + 302000), null);
  const [a, exp, f] = p.split("."); assert.equal(await obraDelPase(env, [a, +exp + 9999, f].join("."), t), null);
  o.quiosco_token = "e".repeat(32); assert.equal(await obraDelQr(env, l[0].q, t), null); assert.equal(await obraDelPase(env, p, t), null);
});
test("flujo completo: escanea, vincula, marca entrada y salida sin foto ni ubicación", async () => {
  const { env, db, fotos } = mundo(), pin = await crearPin(env, W1, "u1");
  assert.ok(!JSON.stringify(db.marcacion_pines).includes(`"${pin}"`));
  const k = await (await marcar.onRequestGet({ request: req("GET", { "X-Marca-Token": TQ }), env })).json();
  assert.equal(k.metodo, "qr"); assert.equal(k.rostros, false); assert.equal(k.vida, false); assert.equal(k.qr.base, "https://dlv.test/marcar?q=");
  let r = await leer(env, k.qr.codigos[0].q); assert.equal(r.d.vinculado, false); assert.deepEqual(r.d.trabajadores, []); assert.ok(!("quiosco_token" in r.d.obra));
  const v = await vincula(env, r.d.pase, "010101010-1", pin); assert.equal(v.status, 200);
  assert.match(v.headers.get("Set-Cookie"), /HttpOnly; Secure; SameSite=Lax/); const c = galleta(v);
  r = await leer(env, k.qr.codigos[0].q, c); assert.equal(r.d.vinculado, true); assert.equal(r.d.trabajadores[0].siguiente, "entrada");
  const viejo = encodeURIComponent(new Date(Date.now() - 3 * 3600000).toISOString());
  const m = await post(env, { "X-Marca-Pase": r.d.pase, Cookie: c }, "?lat=-2.9&lng=-79&tomada=" + viejo + "&tipo=salida");
  assert.equal(m.s, 200); assert.equal(m.d.tipo, "entrada"); assert.equal(m.d.diferida, false); assert.equal(m.d.estado, "ok");      // no puede elegir la hora
  const f = db.marcaciones[0]; assert.equal(f.modo, "qr"); assert.equal(f.foto_key, null); assert.equal(f.lat, null); assert.equal(fotos.length, 0);
  assert.equal((await post(env, { "X-Marca-Pase": r.d.pase, Cookie: c })).s, 429);
  f.momento = new Date(Date.now() - 120000).toISOString();
  assert.equal((await post(env, { "X-Marca-Pase": r.d.pase, Cookie: c })).d.tipo, "salida");
});
test("sin celular vinculado o con pase falso no marca", async () => {
  const { env, db } = mundo(), p = await crearPase(env, db.obras[0]);
  assert.equal((await post(env, { "X-Marca-Pase": p })).s, 401);
  assert.equal((await post(env, { "X-Marca-Pase": OBRA + ".9999999999." + "0".repeat(64) })).s, 410); assert.equal(db.marcaciones.length, 0);
});
test("un celular por trabajador, un trabajador por celular, y aviso", async () => {
  const { env, db } = mundo(), p1 = await crearPin(env, W1), p2 = await crearPin(env, W2), pase = await crearPase(env, db.obras[0]);
  const c = galleta(await vincula(env, pase, "0101010101", p1));
  assert.equal((await vincula(env, pase, "0101010101", p1)).status, 409);                    // otro celular
  assert.equal((await vincula(env, pase, "01022", p2, c)).status, 409);                      // otro trabajador, mismo celular
  assert.equal(db.avisos.length, 1); assert.match(db.avisos[0].cuerpo, /Luis.*Carlos/); assert.equal(db.marcacion_equipos.length, 1);
  const d = await acceso.onRequestDelete({ request: req("DELETE", { Authorization: "Bearer usuario" }, "/acceso?trabajador=" + W1), env }); assert.equal(d.status, 200);
  assert.equal((await post(env, { "X-Marca-Pase": pase, Cookie: c })).s, 401);
  assert.equal((await vincula(env, pase, "0101010101", p1)).status, 200);
});
test("PIN: cinco fallos bloquean, también en paralelo, y el correcto reinicia la cuenta", async () => {
  const { env, db } = mundo(), pin = await crearPin(env, W1), h = (p) => ({ "X-Marca-Token": TQ, "X-Marca-Pin": p }), q = "?trabajador=" + W1;
  assert.equal((await post(env, { "X-Marca-Token": TQ }, q)).s, 403);
  assert.equal((await post(env, h(otroPin(pin)), q)).s, 403);
  const m = await post(env, h(pin), q + "&lat=-2.9&lng=-79"); assert.equal(m.s, 200); assert.equal(m.d.estado, "ok"); assert.equal(db.marcaciones[0].modo, "quiosco"); assert.equal(db.marcaciones[0].lat, null);
  assert.equal(db.marcacion_pines[0].intentos, 0);
  const rs = await Promise.all(Array.from({ length: 30 }, () => post(env, h(otroPin(pin)), q)));
  assert.ok(rs.filter((r) => r.s === 403).length <= 4);
  while (!db.marcacion_pines[0].bloqueado_hasta) await post(env, h(otroPin(pin)), q);
  assert.equal((await post(env, h(pin), q)).s, 423);
  db.marcacion_pines[0].bloqueado_hasta = new Date(Date.now() - 1000).toISOString(); db.marcaciones.length = 0;
  assert.equal((await post(env, h(pin), q)).s, 200);
  assert.equal((await post(env, h("0000"), "?trabajador=" + W2)).s, 403);                     // no tiene PIN
});
test("PIN marcado sin señal: con PIN malo no se pierde, queda por revisar", async () => {
  const { env, db } = mundo(), pin = await crearPin(env, W1), t = encodeURIComponent(new Date(Date.now() - 600000).toISOString());
  const r = await post(env, { "X-Marca-Token": TQ, "X-Marca-Pin": otroPin(pin) }, `?trabajador=${W1}&tomada=${t}&tipo=entrada`);
  assert.equal(r.s, 200); assert.equal(r.d.estado, "revisar"); assert.match(db.marcaciones[0].motivo, /PIN no era correcto/);
});
test("enlace personal: la cuadrilla pasa al QR; el móvil sigue con GPS, sin selfie, y puede usar el QR de otra obra", async () => {
  const { env, db } = mundo();
  assert.equal((await marcar.onRequestGet({ request: req("GET", { "X-Marca-Token": T1 }), env })).status, 403);
  assert.equal((await post(env, { "X-Marca-Token": T1 })).s, 403);
  const m = await post(env, { "X-Marca-Token": T3 }, "?lat=-2.8974&lng=-79.0045&acc=10"); assert.equal(m.s, 200); assert.equal(m.d.obra, "Centro"); assert.equal(db.marcaciones[0].lat, -2.8974);
  const p = await crearPin(env, W3), pase = await crearPase(env, db.obras[0]); assert.equal((await vincula(env, pase, "01033", p)).status, 200);
  const p1 = await crearPin(env, W1), pase2 = await crearPase(env, db.obras[1]); assert.equal((await vincula(env, pase2, "0101010101", p1)).status, 403);
});
test("acceso: pide sesión, respeta la obra del usuario y entrega el PIN una vez", async () => {
  const { env } = mundo(), A = { Authorization: "Bearer usuario" };
  const crear = (ids, h = A) => acceso.onRequestPost({ request: req("POST", h, "/acceso", JSON.stringify({ trabajadores: ids })), env });
  assert.equal((await crear([W1], {})).status, 401); assert.equal((await crear([W1, W3])).status, 403); assert.equal((await crear(["x"])).status, 400);
  const d = await (await crear([W1])).json(); assert.match(d.pines[0].pin, /^\d{4}$/);
  const e = await (await acceso.onRequestGet({ request: req("GET", A, "/acceso?obra=" + OBRA), env })).json();
  assert.deepEqual(e, { [W1]: { pin: true, celular: null }, [W2]: { pin: false, celular: null } });
});

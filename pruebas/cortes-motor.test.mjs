// node --test pruebas/cortes-motor.test.mjs
import test from "node:test"; import assert from "node:assert/strict"; import { createRequire } from "node:module";
import { readFileSync } from "node:fs"; import vm from "node:vm";
const ctx = { window: {} , Date, Math }; vm.runInNewContext(readFileSync(new URL("../public/cortes-motor.js", import.meta.url), "utf8"), ctx);
const { optimizar } = ctx.window.CortesMotor;
export function revisar(piezas, op, r) {
  const bar = op.barra || 12, k = (op.perdida || 0) / 1000, pide = {}, da = {};
  for (const z of piezas) if (z.largo <= bar) pide[z.marca] = (pide[z.marca] || 0) + z.cant;
  for (const p of r.patrones) {
    const n = p.cortes.reduce((a, c) => a + c.cant, 0), u = p.cortes.reduce((a, c) => a + c.cant * c.largo, 0);
    assert.ok(u + k * (n - 1) <= p.largo + 1e-9, "no cabe"); 
    for (const c of p.cortes) { assert.equal(c.marcas.reduce((a, m) => a + m.cant, 0), c.cant * p.n); for (const m of c.marcas) { da[m.marca] = (da[m.marca] || 0) + m.cant; } }
  }
  assert.deepEqual(da, pide); assert.ok(r.varillas >= r.minimo);
}
test("exacto: 3 de 4 m por varilla", () => { const z = [{ largo: 4, cant: 9, marca: "A" }], r = optimizar(z); revisar(z, {}, r); assert.equal(r.varillas, 3); assert.equal(r.chatarra, 0); });
test("combina largos", () => { const z = [{ largo: 7, cant: 10, marca: "A" }, { largo: 5, cant: 10, marca: "B" }], r = optimizar(z); revisar(z, {}, r); assert.equal(r.varillas, 10); assert.equal(r.sinCombinar, 15); });
test("usa primero los retazos", () => { const z = [{ largo: 5, cant: 3, marca: "A" }], r = optimizar(z, { retazos: [{ id: "r1", largo: 5.2, cant: 1 }] }); revisar(z, {}, r); assert.equal(r.varillas, 1); assert.equal(r.retazosUsados, 1); });
test("pérdida por corte", () => { const z = [{ largo: 4, cant: 3, marca: "A" }], op = { perdida: 5 }, r = optimizar(z, op); revisar(z, op, r); assert.equal(r.varillas, 2); });
test("piezas más largas que la varilla se avisan", () => { const r = optimizar([{ largo: 13, cant: 2, marca: "A" }]); assert.equal(r.varillas, 0); assert.equal(r.fuera.length, 1); });
test("vacío", () => { const r = optimizar([]); assert.equal(r.varillas, 0); });
test("aleatorios: siempre válido y cerca del mínimo", () => {
  let s = 7; const R = () => (s = (s * 16807) % 2147483647) / 2147483647; let dif = 0;
  for (let t = 0; t < 40; t++) { const z = Array.from({ length: 2 + Math.floor(R() * 25) }, (_, i) => ({ largo: Math.round((0.5 + R() * 11) * 100) / 100, cant: 1 + Math.floor(R() * 60), marca: "M" + i }));
    const op = { perdida: t % 4 === 0 ? 3 : 0, ms: 300, retazos: t % 3 ? [] : [{ id: "x", largo: 4.37, cant: 5 }] }, r = optimizar(z, op); revisar(z, op, r); dif = Math.max(dif, r.varillas - r.minimo); }
  assert.ok(dif <= 2, "diferencia " + dif);
});

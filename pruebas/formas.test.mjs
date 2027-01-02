// node --test pruebas/formas.test.mjs
import test from "node:test"; import assert from "node:assert/strict"; import { createRequire } from "node:module"; import { readFileSync } from "node:fs";
const mod = { exports: {} }; new Function("module", "window", readFileSync(new URL("../public/formas.js", import.meta.url), "utf8"))(mod, undefined); const F = mod.exports;
const pag = [{ pagina: 1, texto: "LÁMINA L\nCapa / zona Marca Ø Forma Croquis (cm) L (m) N.º long. Piezas\n331\nSuperior Y Mc.8 12 C (2 patas) 3.43 – 4.04 29 121 450.6 400.1\n22 22\n1134\n30\nSuperior Y Mc.9 20 C (2 patas) 20 7.30 – 11.80 3 4 38.5 95.0\n42x32\nVigas E8 10 Estribo 1.62 1 1 068 1 730.2 1 067.5" }];
const c = (marca, diametro, longitud) => F.asignar([{ id: 1, marca, diametro, longitud }], F.leer(pag))[0]?.croquis;
test("ajusta el tramo al largo real", () => assert.deepEqual([c("Mc.8", 12, 3.724).tr, c("Mc.8", 12, 3.724).ok], [[331], true]));
test("barra con quiebre queda por confirmar y sin la medida del tramo mayor", () => { const x = c("Mc.9", 20, 9); assert.equal(x.ok, false); assert.equal(F.medidas(x), "20 + 30 + ?"); });
test("estribo", () => assert.deepEqual([c("E8", 10, 1.62).a, c("E8", 10, 1.62).b], [42, 32]));
test("largo fuera de rango: sin croquis", () => assert.equal(c("Mc.8", 12, 6), undefined));
test("bayoneta y escalonada se doblan en obra", () => { const x = { t: "bayoneta", i: 18, tr: [566], d: 18, ok: false }; assert.equal(F.pendiente(x), false); assert.equal(F.nota(x), "Quiebre: doblar en obra"); });
test("losa con varios largos: promedio, no cortar", () => { const x = F.asignar([{ id: 1, marca: "Mc.8", diametro: 12, longitud: 3.724, piezas: 121, grupo: "Losas" }], F.leer(pag))[0].croquis; assert.equal(F.pendiente(x), true); assert.match(F.nota(x), /promedio/); });
test("gancho de 180", () => assert.equal(F.medidas({ t: "I", i: 18, ir: 9, tr: [1078], d: 18, dr: 9, g180: 1, ok: true }), "gancho 180° + 1078 + gancho 180°"));
const varios = () => ({ id: "a", marca: "Mc.1", diametro: 10, longitud: 3, piezas: 5, croquis: { t: "L", i: 15, d: null, tr: [200], ok: true, fte: "tekla", largos: [{ l: 4, n: 2, t: "L", i: 15, tr: [388] }, { l: 2.333, n: 3, t: "recta", tr: [233] }] } });
test("marca con varios largos: se abre en sus largos reales", () => { const a = F.desplegar([varios()], {}); assert.deepEqual(a.map((x) => [x.longitud, x.piezas, x.croquis.t, x.parcial]), [[2.333, 3, "recta", false], [4, 2, "L", false]]); assert.deepEqual(F.rango(varios()), [2.333, 4]); });
test("lo colocado se descuenta desde el más corto", () => { const p = { a: 4 }, a = F.desplegar([varios()], p); assert.deepEqual(a.map((x) => p[x.id]), [3, 1]); assert.equal(a[0].parcial, true); });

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

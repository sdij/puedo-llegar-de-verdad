import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { planTransport, rankHealth, carePlan } from "../src/calc.mjs";

const load = async (n) => JSON.parse(await readFile(new URL(`../data/current/${n}.json`, import.meta.url), "utf8"));
const data = { manifest: await load("manifest"), transporte: await load("transporte"),
  salud: await load("salud"), cuidados: await load("cuidados") };

test("Cerceda → Fundación Jiménez Díaz, estar 9:00 laborable", () => {
  const r = planTransport(data, { origin: "cerceda", destination: "fjd", arriveBy: "09:00" });
  assert.equal(r.recommended.dep, "7:28");
  assert.equal(r.recommended.line, "672A");
  assert.equal(r.recommended.arr, "8:33");
  assert.equal(r.verdict, "llegas-y-vuelves");
});
test("Colmenar Viejo → La Paz, estar 10:00 laborable", () => {
  const r = planTransport(data, { origin: "colmenar-viejo", destination: "la-paz", arriveBy: "10:00" });
  assert.equal(r.recommended.dep, "9:10");
  assert.equal(r.recommended.line, "726");
  assert.equal(r.recommended.arr, "9:39");
});
test("Salud traumatología desde Cerceda: Villalba primero", () => {
  const rows = rankHealth(data, { origin: "cerceda", healthCase: "traumatologia" });
  assert.equal(rows[0].hospital, "villalba");
  assert.equal(rows[0].score, 25.6);
  assert.equal(rows.length, 12);
});
test("Cuidados sin solicitar, vive sola, desde Cerceda", () => {
  const r = carePlan(data, { origin: "cerceda", phase: "sin-solicitar", livesAlone: true });
  assert.match(r.entity, /Mancomunidad Las Cañadas/);
  assert.ok(r.steps.some((s) => /teleasistencia/i.test(s)));
  assert.ok(r.steps.some((s) => /S13/.test(s)));
  assert.equal(r.centers.length, 8);
});
test("Hospital lejano marcado poco razonable", () => {
  const r = planTransport(data, { origin: "cerceda", destination: "infanta-elena", arriveBy: "10:00" });
  assert.equal(r.pocoRazonable, true);
});

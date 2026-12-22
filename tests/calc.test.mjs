import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fmt, parseTime, planTransport, rankHealth, carePlan } from "../src/calc.mjs";

const load = async (n) => JSON.parse(await readFile(new URL(`../data/current/${n}.json`, import.meta.url), "utf8"));
const data = { manifest: await load("manifest"), transporte: await load("transporte"),
  salud: await load("salud"), cuidados: await load("cuidados") };

test("Cerceda → Fundación Jiménez Díaz, estar 9:00 laborable", () => {
  const r = planTransport(data, { origin: "cerceda", destination: "fjd", arriveBy: "09:00" });
  assert.equal(r.recommended.dep, "7:28");
  assert.equal(r.recommended.line, "672A");
  assert.equal(r.recommended.arr, "8:33");
  assert.equal(r.verdict, "llegas-y-vuelves");
  assert.equal(r.returnVerified, true);
  assert.equal(r.firstReturn.line, "672");
  assert.equal(r.firstReturn.dep, "10:20");
  assert.equal(r.firstReturn.arr, "11:18");
});
test("Colmenar Viejo → La Paz, estar 10:00 laborable", () => {
  const r = planTransport(data, { origin: "colmenar-viejo", destination: "la-paz", arriveBy: "10:00" });
  assert.equal(r.recommended.dep, "9:10");
  assert.equal(r.recommended.line, "726");
  assert.equal(r.recommended.arr, "9:39");
  assert.equal(r.verdict, "ida-verificada");
  assert.equal(r.returnVerified, false);
  assert.equal(r.firstReturn.estimated, true);
  assert.ok(r.warnings.some((w) => /vuelta no tiene expedición verificada/.test(w)));
});
test("Cerceda → Fundación Jiménez Díaz sin vuelta tras la cita devuelve sin-vuelta", () => {
  const r = planTransport(data, { origin: "cerceda", destination: "fjd", arriveBy: "22:00", durationMin: 120 });
  assert.equal(r.verdict, "sin-vuelta");
  assert.equal(r.noReturn, true);
  assert.equal(r.firstReturn.available, false);
  assert.equal(r.firstReturn.dep, null);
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
  assert.equal(r.centers.length, 6);
  assert.ok(r.centers.every((c) => ["Collado Villalba", "Moralzarzal", "Colmenar Viejo"].includes(c.town)));
  assert.ok(r.amounts.pecef);
  assert.ok(r.homeHelpHours.II);
  const publicPref = carePlan(data, { origin: "cerceda", preference: "publica", phase: "valorado", grade: "II" });
  assert.ok(publicPref.steps.some((s) => /financiación pública/i.test(s)));
  assert.match(publicPref.steps[0], /II/);
});
test("Hospital lejano marcado poco razonable", () => {
  const r = planTransport(data, { origin: "cerceda", destination: "infanta-elena", arriveBy: "10:00" });
  assert.equal(r.pocoRazonable, true);
});
test("margen insuficiente devuelve no-llegas aunque llegue a la hora exacta", () => {
  const r = planTransport(data, { origin: "cerceda", destination: "fjd", arriveBy: "06:40", marginMin: 15 });
  assert.equal(r.verdict, "no-llegas");
  assert.match(r.headline, /margen/);
});
test("corredor sin expediciones verificadas devuelve por-verificar", () => {
  const r = planTransport(data, { origin: "cerceda", destination: "la-paz", arriveBy: "10:00" });
  assert.equal(r.verdict, "por-verificar");
  assert.equal(r.exact, false);
  assert.match(r.headline, /Sin expedición verificada/);
  assert.ok(r.warnings.some((w) => /orientativa/.test(w)));
});
test("entradas de transporte inválidas lanzan errores en español", () => {
  assert.throws(() => planTransport(data, { origin: "nope", destination: "fjd" }), /Origen desconocido/);
  assert.throws(() => planTransport(data, { origin: "cerceda", destination: "nope" }), /Destino desconocido/);
  assert.throws(() => planTransport(data, { origin: "cerceda", destination: "fjd", arriveBy: "25:00" }), /Hora inválida/);
  assert.throws(() => planTransport(data, { origin: "cerceda", destination: "fjd", durationMin: -1 }), /duración/);
  assert.throws(() => planTransport(data, { origin: "cerceda", destination: "fjd", marginMin: -1 }), /margen/);
});
test("fmt y parseTime validan y normalizan horas", () => {
  assert.equal(parseTime("09:05"), 545);
  assert.equal(parseTime("7:28"), 448);
  assert.equal(parseTime("24:00"), 1440);
  assert.throws(() => parseTime("24:01"), /Hora inválida/);
  assert.throws(() => parseTime("9:60"), /Hora inválida/);
  assert.throws(() => parseTime("9:5"), /Hora inválida/);
  assert.equal(fmt(448), "7:28");
  assert.equal(fmt(1440), "0:00");
});

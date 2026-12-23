import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { candidateFromLayout, extractClockTimes, extractFrequencyRules, parseHourGrids } from "../scripts/lib/extract-transport.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("extrae y ordena horas normalizando 24:xx", () => {
  assert.deepEqual(extractClockTimes("Salida 7:05 y 24:15; también 7:05x"), ["0:15", "7:05"]);
});

test("extrae reglas de frecuencia", () => {
  const rules = extractFrequencyRules("De 7:00 a 10:00 cada 15 minutos.\nLos sábados entre 8 y 12 cada 30 minutos.\nTexto normal.");
  assert.equal(rules.length, 2);
  assert.match(rules[0], /cada 15 minutos/);
});

test("parsea rejilla por horas y filas de continuación", () => {
  const text = [
    "7: 8: 9: 10:",
    "00 30 00 15",
    "        45",
  ].join("\n");
  const { grids, warnings } = parseHourGrids(text);
  assert.equal(warnings.length, 0);
  assert.equal(grids.length, 1);
  assert.deepEqual(grids[0].rows.map((r) => r.cells.map((c) => c.clock)), [
    ["7:00", "8:30", "9:00", "10:15"],
    ["10:45"],
  ]);
});

test("el candidato marca revisión humana, frecuencias y hash", () => {
  const text = "Horarios de salida\n7: 8: 9:\n00 15 30\nDe 7:00 a 9:00 cada 15 minutos.";
  const c = candidateFromLayout({ id: "8999H1", label: "Prueba", url: "https://www.crtm.es/x.pdf" }, text, { hashOk: false, sizeOk: true });
  assert.equal(c.reviewRequired, true);
  assert.equal(c.summary.hourGrids, 1);
  assert.equal(c.summary.frequencyRules, 1);
  assert.ok(c.warnings.some((w) => /sha256/.test(w)));
  assert.match(c.scheduleText, /Horarios de salida/);
});

test("el informe de cobertura coincide con config/coverage.json", () => {
  const r = spawnSync(process.execPath, [path.join(root, "scripts/coverage.mjs"), "--json"], { cwd: root, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const report = JSON.parse(r.stdout);
  assert.deepEqual(report.countDiffs, []);
  assert.equal(report.counts.corridors, 28);
  assert.ok(report.pendingPdfs.some((s) => s.id === "8653H1"));
  assert.ok(report.scenarios > 0);
});

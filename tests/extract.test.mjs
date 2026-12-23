import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { candidateFromLayout, extractClockTimes, extractFrequencyRules, fetchPdf, flattenGrid, parseHourGrids, strictFailures } from "../scripts/lib/extract-transport.mjs";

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
  assert.deepEqual(c.normalizedGrids, [{ line: 2, clocks: ["7:00", "8:00", "8:15", "9:15", "9:30"] }]);
});

test("normaliza rejillas y detecta fallos estrictos de integridad", () => {
  assert.deepEqual(flattenGrid({ rows: [{ cells: [{ clock: "10:30" }] }, { cells: [{ clock: "8:00" }, { clock: "10:30" }] }] }), ["8:00", "10:30"]);
  assert.deepEqual(strictFailures([{ id: "A", hashOk: true, sizeOk: true }, { id: "B", hashOk: false, sizeOk: true }, { id: "C", hashOk: true, sizeOk: false }]), ["B", "C"]);
});

test("fetchPdf limita tamaño y tiempo de descarga", async () => {
  const tooBig = { ok: true, headers: { get: () => "11" }, arrayBuffer: async () => new ArrayBuffer(11) };
  await assert.rejects(() => fetchPdf("https://www.crtm.es/x.pdf", { fetchImpl: async () => tooBig, maxBytes: 10 }), /demasiado grande/);
  const hang = (_url, { signal }) => new Promise((_resolve, reject) => {
    const fail = () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
    if (signal.aborted) return fail();
    signal.addEventListener("abort", fail, { once: true });
  });
  await assert.rejects(() => fetchPdf("https://www.crtm.es/x.pdf", { fetchImpl: hang, timeoutMs: 10 }), /Tiempo de descarga agotado/);
});

test("el informe de cobertura coincide con config/coverage.json", () => {
  const r = spawnSync(process.execPath, [path.join(root, "scripts/coverage.mjs"), "--json"], { cwd: root, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const report = JSON.parse(r.stdout);
  assert.deepEqual(report.countDiffs, []);
  assert.equal(report.counts.corridors, 29);
  assert.deepEqual(report.pendingPdfs.map((s) => s.id).sort(), ["8224H1", "8224H2"]);
  assert.ok(report.scenarios > 0);
});

test("coverage --json devuelve código 1 si hay discrepancias con la config", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "coverage-"));
  try {
    for (const item of ["scripts", "src", "data/current", "config"])
      await cp(path.join(root, item), path.join(dir, item), { recursive: true });
    const cfgPath = path.join(dir, "config/coverage.json");
    const cfg = JSON.parse(await readFile(cfgPath, "utf8"));
    cfg.transporte.corridors += 1;
    await writeFile(cfgPath, JSON.stringify(cfg));
    const r = spawnSync(process.execPath, [path.join(dir, "scripts/coverage.mjs"), "--json"], { cwd: dir, encoding: "utf8" });
    assert.equal(r.status, 1);
    const report = JSON.parse(r.stdout);
    assert.ok(report.countDiffs.some((d) => d.field === "corridors"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

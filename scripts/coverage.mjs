// Informe de cobertura de datos y de trayectos verificados/parciales/estimados.
// Uso: node scripts/coverage.mjs [--json]
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { planTransport } from "../src/calc.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const json = process.argv.includes("--json");
const read = async (p) => JSON.parse(await readFile(path.join(root, p), "utf8"));
const [transporte, salud, config] = await Promise.all([
  read("data/current/transporte.json"),
  read("data/current/salud.json"),
  read("config/coverage.json"),
]);
const data = { transporte, salud };
const t = transporte;
const counts = {
  origins: Object.keys(t.origins ?? {}).length,
  corridors: (t.corridors ?? []).length,
  lineTables: Object.keys(t.schedules?.lines ?? {}).length,
  matrixTables: Object.keys(t.schedules?.matrixLines ?? {}).length,
  pdfSources: (t.pdfSources ?? []).length,
};
const expected = {
  origins: config.transporte?.origins,
  corridors: config.transporte?.corridors,
  lineTables: config.transporte?.lineTables,
  matrixTables: config.transporte?.matrixTables,
  pdfSources: config.transporte?.pdfSources,
};
const countDiffs = Object.keys(expected)
  .filter((k) => Number.isInteger(expected[k]) && counts[k] !== expected[k])
  .map((k) => ({ field: k, expected: expected[k], actual: counts[k] }));

const scenario = [
  ["laborable", "oct-jun"], ["laborable", "jul-sep"], ["laborable", "agosto"],
  ["sabado", "oct-jun"], ["domingo", "oct-jun"],
];
const scheduleTotals = { verificado: 0, parcial: 0, estimado: 0 };
const verdictTotals = {};
const gaps = [];
let combos = 0;
for (const [originId, origin] of Object.entries(t.origins ?? {})) {
  for (const destination of origin.destinations ?? []) {
    for (const [dayType, season] of scenario) {
      combos += 1;
      const plan = planTransport(data, { origin: originId, destination, dayType, season, arriveBy: "10:00" });
      scheduleTotals[plan.scheduleConfidence] = (scheduleTotals[plan.scheduleConfidence] ?? 0) + 1;
      verdictTotals[plan.verdict] = (verdictTotals[plan.verdict] ?? 0) + 1;
      if (plan.verdict === "por-verificar") gaps.push({ origin: originId, destination, dayType, season, reason: plan.estimateReason });
    }
  }
}
const customById = {
  "8672H2": "cercedaMoncloa672", "8672H1": "moncloaCerceda672",
  "8672AH2": "cercedaMoncloa672A", "8672AH1": "moncloaCerceda672A",
  "8720H1": "colmenarCollado720", "8720H2": "colladoColmenar720",
};
const pdfStatus = (t.pdfSources ?? []).map((src) => {
  const key = String(src.id).slice(1);
  const custom = customById[src.id];
  const where = custom && t.schedules?.[custom] ? `schedules.${custom}`
    : t.schedules?.lines?.[key] ? `schedules.lines.${key}`
      : t.schedules?.matrixLines?.[key] ? `schedules.matrixLines.${key}` : null;
  return { id: src.id, label: src.label, extracted: Boolean(where), where };
});
const pending = pdfStatus.filter((s) => !s.extracted);
const report = { counts, expected, countDiffs, scenarios: combos, scheduleTotals, verdictTotals, pendingPdfs: pending, gaps };
if (json) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log("# Cobertura de datos\n");
  console.log("## Capas");
  console.log(`- Orígenes de transporte: ${counts.origins}`);
  console.log(`- Corredores de transporte: ${counts.corridors}`);
  console.log(`- Tablas de líneas: ${counts.lineTables}`);
  console.log(`- Tablas matriciales: ${counts.matrixTables}`);
  console.log(`- Fuentes PDF: ${counts.pdfSources}`);
  console.log(`- Casos de salud: ${Object.keys(salud.cases ?? {}).length}`);
  console.log(`- Hospitales: ${Object.keys(salud.hospitals ?? {}).length}`);
  if (countDiffs.length) {
    console.log("\n## Discrepancias con config/coverage.json");
    for (const d of countDiffs) console.log(`- ${d.field}: esperado ${d.expected}, actual ${d.actual}`);
  }
  console.log("\n## Horarios por escenario (origen × destino × día/temporada, llegada 10:00)");
  console.log(`- Combinaciones: ${combos}`);
  console.log(`- Salida verificada: ${scheduleTotals.verificado ?? 0}`);
  console.log(`- Salida parcial (verificada + llegada estimada): ${scheduleTotals.parcial ?? 0}`);
  console.log(`- Salida estimada: ${scheduleTotals.estimado ?? 0}`);
  for (const [v, n] of Object.entries(verdictTotals).sort()) console.log(`- Veredicto ${v}: ${n}`);
  if (gaps.length) {
    console.log(`\n## Trayectos sin expedición verificada (${gaps.length} combinaciones)`);
    const byReason = {};
    const byTrip = new Map();
    for (const g of gaps) {
      byReason[g.reason] = (byReason[g.reason] ?? 0) + 1;
      const key = `${g.origin} → ${g.destination}`;
      byTrip.set(key, (byTrip.get(key) ?? 0) + 1);
    }
    for (const [reason, n] of Object.entries(byReason).sort()) console.log(`- Motivo ${reason}: ${n}`);
    for (const [trip, n] of [...byTrip.entries()].sort()) console.log(`- ${trip}: ${n} escenarios`);
  }
  console.log("\n## PDFs de transporte");
  for (const s of pdfStatus) console.log(`- ${s.id} ${s.extracted ? `extraído en ${s.where}` : "pendiente de extracción/revisión"}`);
  console.log(`\nPendientes: ${pending.map((s) => s.id).join(", ") || "ninguno"}`);
}
if (countDiffs.length && !json) process.exitCode = 1;

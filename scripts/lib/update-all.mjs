// Ejecuta la comprobación de varias capas en orden, compartiendo state/manifest.
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { VALID_LAYERS, runUpdate } from "./update-core.mjs";

const failReport = (layer, now, error, reason) => ({
  layer,
  at: now,
  changes: [],
  failures: [{ url: "", source: "actualizacion", error }],
  promoted: false,
  quarantined: true,
  normative: false,
  recovered: false,
  outcome: "error",
  reason,
});

export async function runUpdateAll({
  root,
  layers = VALID_LAYERS,
  candidateRoot = null,
  dryRun = false,
  reportDir = null,
  fetchImpl = globalThis.fetch,
  now = new Date().toISOString(),
  validatorPath = null,
}) {
  if (!Array.isArray(layers) || layers.length === 0 || layers.some((layer) => !VALID_LAYERS.includes(layer))) {
    throw new Error(`Capas no válidas: ${Array.isArray(layers) ? layers.join(", ") : layers}`);
  }
  if (new Set(layers).size !== layers.length) throw new Error("Capas duplicadas en la actualización.");
  if (reportDir) await mkdir(reportDir, { recursive: true });

  const reports = [];
  for (const layer of layers) {
    const candidateDir = candidateRoot && existsSync(path.join(candidateRoot, layer))
      ? path.join(candidateRoot, layer)
      : null;
    const reportPath = reportDir ? path.join(reportDir, `${layer}.json`) : null;
    let report;
    try {
      report = await runUpdate({
        root, layer, candidateDir, dryRun, reportPath, fetchImpl, now, validatorPath,
      });
    } catch (e) {
      const error = String(e?.message ?? e);
      report = failReport(layer, now, error, `Fallo inesperado del actualizador de ${layer}: ${error}`);
      if (reportPath) await writeFile(reportPath, JSON.stringify(report, null, 2) + "\n");
    }
    reports.push(report);
  }

  return {
    at: now,
    layers,
    reports,
    promoted: reports.some((r) => r.promoted),
    quarantined: reports.some((r) => r.quarantined),
    failures: reports.reduce((total, r) => total + (r.failures?.length ?? 0), 0),
    firstCheck: reports.some((r) => r.outcome === "first-check"),
  };
}

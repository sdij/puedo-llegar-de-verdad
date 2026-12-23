// Pipeline de actualización por capa o para todas las capas.
//   node scripts/update.mjs transporte|salud|cuidados [--candidate DIR] [--dry-run] [--report FILE | --report-dir DIR]
//   node scripts/update.mjs todas [--candidate-root DIR] [--dry-run] [--report-dir DIR]
// - Descarga las fuentes oficiales de cada capa y compara hash/ETag con data/state.json.
// - Si no hay cambios: registra la comprobación y sale 0.
// - Si hay cambios y NO hay candidato: marca la capa stale en el manifest,
//   deja informe en data/quarantine/ y NO sustituye datos (extracción asistida).
// - Si hay candidato (JSON ya extraído): valida esquema/rangos y política de la
//   capa; si pasa, promueve atómicamente con copia de la versión buena.
// - Cambios normativos de Cuidados (cuantías/copagos/plazos/derechos) nunca se
//   autoaplican: quedan en cuarentena para revisión humana.
// - Si una fuente cae: la última versión buena queda intacta y se marca stale.
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { VALID_LAYERS, runUpdate } from "./lib/update-core.mjs";
import { runUpdateAll } from "./lib/update-all.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const layer = args[0];
const valueFor = (flag) => {
  const index = args.indexOf(flag);
  return index > -1 && index + 1 < args.length ? args[index + 1] : null;
};
const candidateArg = valueFor("--candidate");
const candidateRootArg = valueFor("--candidate-root");
const reportArg = valueFor("--report");
const reportDirArg = valueFor("--report-dir");
const dryRun = args.includes("--dry-run");
const usage = "Uso: node scripts/update.mjs transporte|salud|cuidados|todas [--candidate DIR | --candidate-root DIR] [--dry-run] [--report FILE | --report-dir DIR]";

if (![...VALID_LAYERS, "todas"].includes(layer)) {
  console.error(usage);
  process.exit(2);
}

if (layer === "todas") {
  if (candidateArg) {
    console.error("Con 'todas' usa --candidate-root (carpeta con subcarpetas por capa).");
    process.exit(2);
  }
  if (reportArg) {
    console.error("Con 'todas' usa --report-dir (un JSON por capa).");
    process.exit(2);
  }
  try {
    const summary = await runUpdateAll({
      root,
      candidateRoot: candidateRootArg ? path.resolve(candidateRootArg) : null,
      dryRun,
      reportDir: reportDirArg ? path.resolve(reportDirArg) : null,
    });
    console.log(JSON.stringify(summary, null, 2));
    process.exit(summary.failures ? 1 : 0);
  } catch (e) {
    console.error(String(e?.stack ?? e));
    process.exit(1);
  }
}

if (candidateRootArg) {
  console.error("Con una sola capa usa --candidate.");
  process.exit(2);
}
if (reportArg && reportDirArg) {
  console.error("Usa --report o --report-dir, no ambos.");
  process.exit(2);
}

const candidateDir = candidateArg ? path.resolve(candidateArg) : null;
const reportPath = reportArg
  ? path.resolve(reportArg)
  : reportDirArg
    ? path.join(path.resolve(reportDirArg), `${layer}.json`)
    : null;

try {
  if (reportDirArg && reportPath) await mkdir(path.dirname(reportPath), { recursive: true });
  const report = await runUpdate({ root, layer, candidateDir, dryRun, reportPath });
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.failures.length ? 1 : 0);
} catch (e) {
  console.error(String(e?.stack ?? e));
  process.exit(1);
}

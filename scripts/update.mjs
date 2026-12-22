// Pipeline de actualización por capa.
//   node scripts/update.mjs transporte|salud|cuidados [--candidate DIR] [--dry-run] [--report FILE]
// - Descarga las fuentes oficiales de la capa y compara hash/ETag con data/state.json.
// - Si no hay cambios: registra la comprobación y sale 0.
// - Si hay cambios y NO hay candidato: marca la capa stale en el manifest,
//   deja informe en data/quarantine/ y NO sustituye datos (extracción asistida).
// - Si hay candidato (JSON ya extraído): valida esquema/rangos y política de la
//   capa; si pasa, promueve atómicamente con copia de la versión buena.
// - Cambios normativos de Cuidados (cuantías/copagos/plazos/derechos) nunca se
//   autoaplican: quedan en cuarentena para revisión humana.
// - Si una fuente cae: la última versión buena queda intacta y se marca stale.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runUpdate } from "./lib/update-core.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const layer = process.argv[2];
const candidateArg = process.argv.indexOf("--candidate");
const candidateDir = candidateArg > -1 ? path.resolve(process.argv[candidateArg + 1]) : null;
const dryRun = process.argv.includes("--dry-run");
const reportArg = process.argv.indexOf("--report");
const reportPath = reportArg > -1 ? path.resolve(process.argv[reportArg + 1]) : null;

if (!["transporte", "salud", "cuidados"].includes(layer)) {
  console.error("Uso: node scripts/update.mjs transporte|salud|cuidados [--candidate DIR] [--dry-run] [--report FILE]");
  process.exit(2);
}

try {
  const report = await runUpdate({ root, layer, candidateDir, dryRun, reportPath });
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.failures.length && !report.changes.some((c) => c.from) ? 1 : 0);
} catch (e) {
  console.error(String(e?.stack ?? e));
  process.exit(1);
}

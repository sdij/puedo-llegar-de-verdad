// Pipeline de actualización por capa.
//   node scripts/update.mjs transporte|salud|cuidados [--candidate DIR] [--dry-run]
// - Descarga las fuentes oficiales de la capa y compara hash/ETag con data/state.json.
// - Si no hay cambios: registra y sale 0.
// - Si hay cambios y NO hay candidato: marca la capa stale en el manifest,
//   deja informe en data/quarantine/ y NO sustituye datos (extracción asistida).
// - Si hay candidato (JSON ya extraído): valida esquema/rangos; si pasa y la
//   capa no es normativa, promueve atómicamente con copia de la versión buena.
// - Cambios normativos (cuidados: cuantías/copagos/plazos/derechos) nunca se
//   autoaplican: quedan en cuarentena para revisión humana.
// - Si una fuente cae: la última versión buena queda intacta y se marca stale.
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const layer = process.argv[2];
const candidateArg = process.argv.indexOf("--candidate");
const candidateDir = candidateArg > -1 ? path.resolve(process.argv[candidateArg + 1]) : null;
const dryRun = process.argv.includes("--dry-run");
const reportArg = process.argv.indexOf("--report");
const reportPath = reportArg > -1 ? path.resolve(process.argv[reportArg + 1]) : null;
if (!["transporte", "salud", "cuidados"].includes(layer)) {
  console.error("Uso: node scripts/update.mjs transporte|salud|cuidados [--candidate DIR] [--dry-run]");
  process.exit(2);
}
const config = JSON.parse(await readFile(path.join(root, "config/sources.json"), "utf8"));
const sources = config.sources.filter((s) => s.layer === layer);
const statePath = path.join(root, "data/state.json");
const state = existsSync(statePath) ? JSON.parse(await readFile(statePath, "utf8")) : { sources: {} };
const manifestPath = path.join(root, "data/current/manifest.json");
const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
const now = new Date().toISOString();
const report = { layer, at: now, changes: [], failures: [], promoted: false, quarantined: false, normative: false, outcome: "no-change" };

async function checkSource(src) {
  const urls = src.url ? [src.url, ...(src.also ?? [])] : [];
  if (src.urlTemplate) {
    const t = JSON.parse(await readFile(path.join(root, "data/current/transporte.json"), "utf8"));
    for (const pdf of t.pdfSources) urls.push(pdf.url);
  }
  for (const url of urls) {
    try {
      const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(30000),
        headers: { "user-agent": "puedo-llegar-beta/1.0 (actualizacion datos abiertos)" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      const hash = createHash("sha256").update(buf).digest("hex");
      const prev = state.sources[url];
      const changed = prev && prev.sha256 !== hash;
      state.sources[url] = { sha256: hash, etag: res.headers.get("etag"), size: buf.length, checkedAt: now };
      if (changed) report.changes.push({ url, from: prev.sha256, to: hash });
      if (!prev) report.changes.push({ url, note: "primera comprobación registrada" });
    } catch (e) {
      report.failures.push({ url, error: String(e.message ?? e) });
    }
  }
}
for (const src of sources) await checkSource(src);

const realChanges = report.changes.filter((c) => c.from);
const normative = sources.some((s) => s.normative);
report.normative = normative;

async function quarantine(reason) {
  report.quarantined = true; report.reason = reason;
  const dir = path.join(root, "data/quarantine");
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, `${layer}-${now.slice(0, 10)}.json`), JSON.stringify(report, null, 2));
  manifest.layers[layer].stale = true;
  manifest.layers[layer].staleReason = reason;
  manifest.status = "stale";
}

if (report.failures.length && !realChanges.length) {
  await quarantine(`Fuente no disponible (${report.failures.length} fallo/s): se sirve la última versión buena.`);
} else if (realChanges.length && !candidateDir) {
  await quarantine("Cambio detectado en la fuente oficial sin JSON candidato extraído: extracción asistida pendiente.");
} else if (candidateDir) {
  if (normative) {
    await quarantine("Candidato normativo en cuarentena: cuantías/copagos/plazos/derechos requieren revisión humana.");
  } else {
    const v = spawnSync(process.execPath, [path.join(root, "scripts/validate.mjs"), candidateDir], { encoding: "utf8" });
    if (v.status !== 0) {
      await quarantine(`Candidato rechazado por validación: ${(v.stderr || v.stdout).slice(0, 500)}`);
    } else if (!dryRun) {
      const backup = path.join(root, "data/versions", `backup-${now.slice(0, 10)}-${layer}`);
      await mkdir(backup, { recursive: true });
      await cp(path.join(root, "data/current"), backup, { recursive: true });
      const tmp = path.join(root, "data/.current.tmp");
      await cp(candidateDir, tmp, { recursive: true });
      await rename(tmp, path.join(root, "data/current.new"));
      await rename(path.join(root, "data/current"), path.join(root, "data/current.old"));
      await rename(path.join(root, "data/current.new"), path.join(root, "data/current"));
      report.promoted = true;
    }
  }
}

if (!dryRun) {
  state.updatedAt = now;
  await writeFile(statePath, JSON.stringify(state, null, 2));
  const currentManifest = JSON.parse(await readFile(manifestPath, "utf8").catch(() => JSON.stringify(manifest)));
  if (report.quarantined) await writeFile(manifestPath, JSON.stringify(manifest, null, 2));
  else if (!report.promoted) await writeFile(manifestPath, JSON.stringify(currentManifest, null, 2));
  const logDir = path.join(root, "data");
  const logPath = path.join(logDir, "changelog.json");
  const log = existsSync(logPath) ? JSON.parse(await readFile(logPath, "utf8")) : [];
  log.push(report);
  await writeFile(logPath, JSON.stringify(log.slice(-200), null, 2));
}
report.outcome = report.promoted ? "promoted"
  : report.failures.length && !realChanges.length ? "source-failure"
  : report.quarantined ? "quarantine"
  : realChanges.length ? "changed"
  : report.changes.length ? "first-check" : "no-change";
if (reportPath) await writeFile(reportPath, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 2));
process.exit(report.failures.length && !realChanges.length ? 1 : 0);

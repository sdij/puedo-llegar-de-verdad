// Prepara un candidato de horarios para revisión humana a partir de pdfSources.
// Uso: node scripts/extract-transport.mjs [--id 8653H1] [--pdf-dir DIR] [--out FILE] [--no-download]
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { candidateFromLayout, fetchPdf, strictFailures, MAX_PDF_BYTES } from "./lib/extract-transport.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const valueOf = (name) => { const i = args.indexOf(name); return i > -1 ? args[i + 1] : null; };
const outPath = valueOf("--out") ? path.resolve(valueOf("--out")) : null;
const pdfDir = valueOf("--pdf-dir") ? path.resolve(valueOf("--pdf-dir")) : path.join(tmpdir(), "puedo-llegar-crtm");
const noDownload = args.includes("--no-download");
const strict = args.includes("--strict");
const ids = [];
for (let i = 0; i < args.length; i++) if (args[i] === "--id" && args[i + 1]) ids.push(args[i + 1]);

const transporte = JSON.parse(await readFile(path.join(root, "data/current/transporte.json"), "utf8"));
const manifest = JSON.parse(await readFile(path.join(root, "data/current/manifest.json"), "utf8")).version;
const selected = transporte.pdfSources.filter((s) => !ids.length || ids.includes(s.id));
if (!selected.length) { console.error("No hay pdfSources seleccionados."); process.exit(2); }
if (spawnSync("pdftotext", ["-v"], { encoding: "utf8" }).error) {
  console.error("Falta pdftotext (poppler-utils). Instálalo y vuelve a intentarlo.");
  process.exit(2);
}
await mkdir(pdfDir, { recursive: true });
const candidates = [];
for (const src of selected) {
  const file = path.join(pdfDir, `${src.id}.pdf`);
  let bytes;
  try { bytes = await readFile(file); }
  catch {
    if (noDownload) { console.error(`Falta ${file} y se pidió --no-download.`); process.exit(1); }
    try { bytes = await fetchPdf(src.url); }
    catch (e) { console.error(`${src.id}: ${e?.message ?? "descarga fallida"}`); process.exit(1); }
    await writeFile(file, bytes);
  }
  if (bytes.length > MAX_PDF_BYTES) {
    console.error(`${src.id}: PDF demasiado grande (${bytes.length} bytes; límite ${MAX_PDF_BYTES})`);
    process.exit(1);
  }
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const pdf = { path: file, size: bytes.length, expectedSize: src.size, sizeOk: bytes.length === src.size,
    sha256, expectedSha256: src.sha256, hashOk: sha256 === src.sha256 };
  const r = spawnSync("pdftotext", ["-layout", "-enc", "UTF-8", file, "-"], { encoding: "utf8", maxBuffer: 20 * 1024 * 1024 });
  if (r.status !== 0) { console.error(`${src.id}: pdftotext falló: ${r.stderr}`); process.exit(1); }
  const candidate = candidateFromLayout(src, r.stdout, pdf);
  candidates.push(candidate);
  console.error(`${src.id}: ${candidate.summary.clocks} horas, ${candidate.summary.hourGrids} rejillas, ${candidate.summary.frequencyRules} reglas de frecuencia${candidate.hashOk ? "" : " [SHA256 NO COINCIDE]"}`);
}
if (strict) {
  const failed = strictFailures(candidates);
  if (failed.length) {
    console.error(`Extracción estricta fallida: SHA-256 o tamaño no coinciden en ${failed.join(", ")}.`);
    process.exit(1);
  }
}
const output = {
  generatedAt: new Date().toISOString().slice(0, 10),
  dataVersion: manifest,
  note: "Candidato para revisión humana. No modifica data/current; revisa las tablas y promociónalas con el flujo de actualización o editando data/current tras validar.",
  sources: candidates,
};
const json = JSON.stringify(output, null, 2) + "\n";
if (outPath) { await mkdir(path.dirname(outPath), { recursive: true }); await writeFile(outPath, json); console.error(`Candidato escrito en ${outPath}`); }
else process.stdout.write(json);

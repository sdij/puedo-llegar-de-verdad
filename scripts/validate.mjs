// Validación de esquema y rangos antes de promover datos nuevos.
// Uso: node scripts/validate.mjs [directorio]  (por defecto data/current)
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = process.argv[2] ? path.resolve(process.argv[2]) : path.join(root, "data/current");
const errors = [];
const read = async (n) => JSON.parse(await readFile(path.join(dir, n), "utf8"));
const manifest = await read("manifest.json").catch((e) => { errors.push(`manifest: ${e.message}`); return null; });
const t = await read("transporte.json").catch((e) => { errors.push(`transporte: ${e.message}`); return null; });
const s = await read("salud.json").catch((e) => { errors.push(`salud: ${e.message}`); return null; });
const c = await read("cuidados.json").catch((e) => { errors.push(`cuidados: ${e.message}`); return null; });

if (manifest) {
  if (!["ok", "stale"].includes(manifest.status)) errors.push("manifest: status inválido");
  if (!manifest.version || Number.isNaN(Date.parse(manifest.version))) errors.push("manifest: version inválida");
  for (const layer of ["transporte", "salud", "cuidados"]) {
    const l = manifest.layers?.[layer];
    if (!l?.dataDate || !l?.source) errors.push(`manifest.${layer}: falta dataDate/source`);
    if (l && Number.isNaN(Date.parse(l.dataDate))) errors.push(`manifest.${layer}: dataDate inválida`);
    if (l && typeof l.stale !== "boolean") errors.push(`manifest.${layer}: stale debe ser booleano`);
    if (l?.stale && !l.staleReason) errors.push(`manifest.${layer}: stale sin staleReason`);
  }
  const anyStale = Object.values(manifest.layers ?? {}).some((l) => l?.stale);
  if (manifest.status !== (anyStale ? "stale" : "ok")) errors.push("manifest: status incoherente con layers.stale");
}
if (t) {
  if (Object.keys(t.origins ?? {}).length !== 10) errors.push("transporte: deben ser 10 orígenes");
  for (const src of t.pdfSources ?? []) {
    if (!/^https:\/\/www\.crtm\.es\//.test(src.url)) errors.push(`transporte.pdfSources ${src.id}: URL no oficial`);
    if (!/^[a-f0-9]{64}$/.test(src.sha256 ?? "")) errors.push(`transporte.pdfSources ${src.id}: sha256 inválido`);
  }
}
if (s) {
  if (Object.keys(s.cases ?? {}).length !== 8) errors.push("salud: deben ser 8 casos");
  if (Object.keys(s.hospitals ?? {}).length !== 12) errors.push("salud: deben ser 12 hospitales");
  for (const r of s.waits ?? []) {
    if (!(r.meanWaitDays >= 0 && r.meanWaitDays <= 1500)) errors.push(`salud.waits ${r.healthCase}/${r.hospital}: demora fuera de rango`);
    if (!(r.patients >= 0 && r.patients <= 2000000)) errors.push(`salud.waits ${r.healthCase}/${r.hospital}: pacientes fuera de rango`);
    if (!s.hospitals[r.hospital]) errors.push(`salud.waits: hospital desconocido ${r.hospital}`);
  }
}
if (c) {
  if (!Array.isArray(c.waitingLists) || c.waitingLists.length === 0) errors.push("cuidados: sin listas de espera");
  for (const l of c.waitingLists ?? []) {
    if (!l.id || !l.label) errors.push("cuidados.waitingLists: falta id/label");
    if (typeof l.people !== "number" || !(l.people >= 0 && l.people <= 500000)) errors.push(`cuidados.waitingLists ${l.id}: fuera de rango`);
  }
  for (const [k, grades] of Object.entries(c.amounts ?? {}))
    for (const [g, v] of Object.entries(grades))
      if (!(v.min >= 0 && v.max >= v.min && v.max <= 20000)) errors.push(`cuidados.amounts ${k}/${g}: rango inválido`);
  if ((c.centers ?? []).length < 1) errors.push("cuidados: sin centros");
}
if (errors.length) { console.error("VALIDACIÓN FALLIDA:\n- " + errors.join("\n- ")); process.exit(1); }
console.log(`Datos válidos en ${dir} (versión ${manifest?.version ?? "?"})`);

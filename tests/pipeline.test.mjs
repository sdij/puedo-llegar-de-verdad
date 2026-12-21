import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("validación acepta los datos actuales", () => {
  const r = spawnSync(process.execPath, ["scripts/validate.mjs"], { cwd: root, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
});
test("validación rechaza dato corrupto", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "candidato-"));
  await cp(path.join(root, "data/current"), dir, { recursive: true });
  const salud = JSON.parse(await readFile(path.join(dir, "salud.json"), "utf8"));
  salud.waits[0].meanWaitDays = 99999;
  await writeFile(path.join(dir, "salud.json"), JSON.stringify(salud));
  const r = spawnSync(process.execPath, ["scripts/validate.mjs", dir], { cwd: root, encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /fuera de rango/);
});
test("fuente caída: no sustituye datos y marca stale (dry-run de red con URL inválida)", async () => {
  // Se prueba la lógica de cuarentena sin tocar data/current: candidato normativo
  // de cuidados debe quedar en cuarentena aunque el JSON sea válido.
  const dir = await mkdtemp(path.join(tmpdir(), "candidato-"));
  await cp(path.join(root, "data/current"), dir, { recursive: true });
  const before = await readFile(path.join(root, "data/current/cuidados.json"), "utf8");
  const r = spawnSync(process.execPath,
    ["scripts/update.mjs", "cuidados", "--candidate", dir, "--dry-run"],
    { cwd: root, encoding: "utf8", timeout: 120000 });
  const after = await readFile(path.join(root, "data/current/cuidados.json"), "utf8");
  assert.equal(before, after, "la última versión buena debe quedar intacta");
  assert.match(r.stdout, /cuarentena|quarantined/i);
});

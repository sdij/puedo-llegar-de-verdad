import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const validatorPath = path.join(root, "scripts/validate.mjs");

async function validateMutated(mutate) {
  const dir = await mkdtemp(path.join(tmpdir(), "valida-"));
  try {
    await cp(path.join(root, "data/current"), dir, { recursive: true });
    const p = path.join(dir, "transporte.json");
    const t = JSON.parse(await readFile(p, "utf8"));
    mutate(t);
    await writeFile(p, JSON.stringify(t, null, 2));
    return spawnSync(process.execPath, [validatorPath, dir], { encoding: "utf8" });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const listCorridor = (t) => t.corridors.find((c) => c.outbound);
const matrixCorridor = (t) => t.corridors.find((c) => c.matrix);

test("los datos actuales pasan la validación", () => {
  const r = spawnSync(process.execPath, [validatorPath], { cwd: root, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

test("validate rechaza corredores y gateways mal definidos", async () => {
  const cases = [
    ["sin corridors", (t) => { delete t.corridors; }, /transporte\.corridors: falta/],
    ["origen desconocido", (t) => { listCorridor(t).origin = "sitio-inexistente"; }, /origen desconocido/],
    ["destino desconocido", (t) => { listCorridor(t).destinations.push("hospital-inexistente"); }, /destino desconocido hospital-inexistente/],
    ["rideMin obligatorio", (t) => { delete listCorridor(t).rideMin; }, /rideMin: obligatorio/],
    ["tabla outbound inexistente", (t) => { listCorridor(t).outbound[0].table = "noExiste"; }, /outbound: entrada inválida/],
    ["zeroWalkDestinations fuera de destinos", (t) => { listCorridor(t).zeroWalkDestinations.push("inventado"); }, /zeroWalkDestinations\.inventado: destino no cubierto/],
    ["matrix inexistente", (t) => { matrixCorridor(t).matrix = "999X"; }, /matrix: tabla inexistente/],
    ["arrivalAdjust fuera de destinos", (t) => { matrixCorridor(t).arrivalAdjust = { fjd: 5 }; }, /arrivalAdjust\.fjd: destino no cubierto/],
    ["arrivalAdjust fuera de rango", (t) => { matrixCorridor(t).arrivalAdjust = { "la-paz": 99 }; }, /arrivalAdjust\.la-paz: ajuste fuera de rango/],
    ["directHospitalGateways hospital desconocido", (t) => { t.directHospitalGateways["creencias"] = "x"; }, /directHospitalGateways\.creencias: hospital desconocido/],
  ];
  for (const [name, mutate, re] of cases) {
    const r = await validateMutated(mutate);
    assert.notEqual(r.status, 0, `${name}: la validación debía fallar`);
    assert.match(r.stderr + r.stdout, re, name);
  }
});

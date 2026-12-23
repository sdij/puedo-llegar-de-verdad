import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const validatorPath = path.join(root, "scripts/validate.mjs");

async function validateMutated(layer, mutate) {
  const dir = await mkdtemp(path.join(tmpdir(), "valida-"));
  try {
    await cp(path.join(root, "data/current"), dir, { recursive: true });
    const p = path.join(dir, `${layer}.json`);
    const json = JSON.parse(await readFile(p, "utf8"));
    mutate(json);
    await writeFile(p, JSON.stringify(json, null, 2));
    return spawnSync(process.execPath, [validatorPath, dir], { encoding: "utf8" });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function assertRejected(layer, cases) {
  for (const [name, mutate, re] of cases) {
    const r = await validateMutated(layer, mutate);
    assert.notEqual(r.status, 0, `${name}: la validación debía fallar`);
    assert.match(r.stderr + r.stdout, re, name);
  }
}

const listCorridor = (t) => t.corridors.find((c) => c.outbound && c.rideMin);
const matrixCorridor = (t) => t.corridors.find((c) => c.outbound?.some((e) => e.matrix));
const matrixEntry = (c) => c.outbound.find((e) => e.matrix);
const adjustCorridor = (t) => t.corridors.find((c) => c.arrivalAdjust && c.destinations.includes("la-paz") && c.destinations.length === 2);

test("los datos actuales pasan la validación", () => {
  const r = spawnSync(process.execPath, [validatorPath], { cwd: root, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

test("validate rechaza corredores y gateways mal definidos", async () => {
  await assertRejected("transporte", [
    ["sin corridors", (t) => { delete t.corridors; }, /transporte\.corridors: falta/],
    ["origen desconocido", (t) => { listCorridor(t).origin = "sitio-inexistente"; }, /origen desconocido/],
    ["destino desconocido", (t) => { listCorridor(t).destinations.push("hospital-inexistente"); }, /destino desconocido hospital-inexistente/],
    ["rideMin obligatorio", (t) => { delete listCorridor(t).rideMin; }, /rideMin: obligatorio/],
    ["tabla outbound inexistente", (t) => { listCorridor(t).outbound[0].table = "noExiste"; }, /tabla inexistente noExiste/],
    ["direct no booleano", (t) => { listCorridor(t).outbound[1].direct = "sí"; }, /direct debe ser booleano/],
    ["id duplicado", (t) => { t.corridors[1].id = t.corridors[0].id; }, /id duplicado/],
    ["corredor solapado", (t) => { t.corridors.push({ ...structuredClone(listCorridor(t)), id: "otro-corredor" }); }, /ya cubierto por/],
    ["fuentes PDF de menos", (t) => { t.pdfSources.pop(); }, /pdfSources: deben ser 18 fuentes/],
    ["corredores de menos", (t) => { t.corridors.pop(); }, /corridors: deben ser 29 corredores/],
    ["zeroWalkDestinations fuera de destinos", (t) => { listCorridor(t).zeroWalkDestinations.push("inventado"); }, /zeroWalkDestinations\.inventado: destino no cubierto/],
    ["matrix inexistente", (t) => { matrixEntry(matrixCorridor(t)).table = "999X"; }, /tabla matricial inexistente 999X/],
    ["matrix sin columnas", (t) => { matrixEntry(matrixCorridor(t)).matrix.depCol = "x"; }, /matrix: debe tener depCol\/arrCol enteros/],
    ["arrivalAdjust fuera de destinos", (t) => { adjustCorridor(t).arrivalAdjust = { fjd: 5 }; }, /arrivalAdjust\.fjd: destino no cubierto/],
    ["arrivalAdjust fuera de rango", (t) => { adjustCorridor(t).arrivalAdjust = { "la-paz": 99 }; }, /arrivalAdjust\.la-paz: ajuste fuera de rango/],
    ["returnDestinations fuera de destinos", (t) => { t.corridors.find((c) => c.returnDestinations).returnDestinations = ["inventado"]; }, /returnDestinations\.inventado: destino no cubierto/],
    ["onwardKey desconocido", (t) => { listCorridor(t).onwardKey = "inventado"; }, /onwardKey: intercambiador desconocido inventado/],
    ["returnOffset fuera de rango", (t) => { listCorridor(t).returnOffset = { moncloa: 999 }; }, /returnOffset\.moncloa: ajuste fuera de rango/],
    ["directHospitalGateways hospital desconocido", (t) => { t.directHospitalGateways["creencias"] = "x"; }, /directHospitalGateways\.creencias: hospital desconocido/],
    ["directHospitalGateways gateway inexistente", (t) => { t.directHospitalGateways.villalba = "villalvba"; }, /gateway villalvba no existe en gatewayTravel/],
  ]);
});

test("validate rechaza datos de salud mal definidos", async () => {
  await assertRejected("salud", [
    ["demora fuera de rango", (s) => { s.waits[0].meanWaitDays = -5; }, /demora fuera de rango/],
    ["falta combinación caso/hospital", (s) => { s.waits.pop(); }, /salud\.waits: falta/],
    ["hospital desconocido", (s) => { s.waits[0].hospital = "hospital-inexistente"; }, /hospital desconocido/],
  ]);
});

test("validate rechaza datos de cuidados mal definidos", async () => {
  await assertRejected("cuidados", [
    ["pueblo sin centros", (c) => { c.nearbyTowns[Object.keys(c.nearbyTowns)[0]].push("Inventado"); }, /sin centros en cuidados\.centers/],
    ["falta origen en nearbyTowns", (c) => { delete c.nearbyTowns[Object.keys(c.nearbyTowns)[0]]; }, /falta el origen/],
    ["cuantía invertida", (c) => {
      const k = Object.keys(c.amounts)[0];
      const g = Object.keys(c.amounts[k])[0];
      c.amounts[k][g] = { min: 100, max: 50 };
    }, /rango inválido/],
    ["falta lista de privados", (c) => { delete c.privateCenters; }, /privateCenters: falta la lista/],
    ["privado malformado", (c) => { delete c.privateCenters[0].name; }, /cuidados\.privateCenters: estructura inválida/],
    ["privado duplicado", (c) => { c.privateCenters.push(structuredClone(c.privateCenters[0])); }, /cuidados\.privateCenters: duplicado/],
    ["privado repetido en centros públicos", (c) => {
      c.privateCenters.push({ ...structuredClone(c.centers[0]), url: "https://example.org/ficha" });
    }, /cuidados\.privateCenters: duplicado/],
  ]);
});

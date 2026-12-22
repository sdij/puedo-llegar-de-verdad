import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { access, cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runUpdate } from "../scripts/lib/update-core.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const validatorPath = path.join(root, "scripts/validate.mjs");

async function makeRoot() {
  const dir = await mkdtemp(path.join(tmpdir(), "puedo-root-"));
  await cp(path.join(root, "config"), path.join(dir, "config"), { recursive: true });
  await cp(path.join(root, "data"), path.join(dir, "data"), { recursive: true });
  await rm(path.join(dir, "data/quarantine"), { recursive: true, force: true });
  return dir;
}

async function makeCandidate(layer, mutate, mutateManifest) {
  const dir = await mkdtemp(path.join(tmpdir(), "candidato-"));
  await cp(path.join(root, "data/current"), dir, { recursive: true });
  const layerPath = path.join(dir, `${layer}.json`);
  const layerJson = JSON.parse(await readFile(layerPath, "utf8"));
  mutate?.(layerJson);
  await writeFile(layerPath, JSON.stringify(layerJson, null, 2));
  if (mutateManifest) {
    const manifestPath = path.join(dir, "manifest.json");
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    mutateManifest(manifest);
    await writeFile(manifestPath, JSON.stringify(manifest, null, 2));
  }
  return dir;
}

function fakeFetch(version = "v1") {
  return async (url) => new Response(Buffer.from(`${version}:${url}`), {
    status: 200,
    headers: { etag: `"${version}"` },
  });
}

async function baselineState(layer, version = "v1") {
  const config = JSON.parse(await readFile(path.join(root, "config/sources.json"), "utf8"));
  const sources = {};
  for (const src of config.sources.filter((s) => s.layer === layer)) {
    for (const url of [src.url, ...(src.also ?? [])].filter(Boolean)) {
      const body = Buffer.from(`${version}:${url}`);
      sources[url] = { sha256: createHash("sha256").update(body).digest("hex"), etag: `"${version}"`, size: body.length, checkedAt: "2026-12-21T00:00:00.000Z" };
    }
  }
  return { updatedAt: "2026-12-21T00:00:00.000Z", sources };
}

async function snapshot(rootDir) {
  const files = ["data/state.json", "data/changelog.json", "data/current/manifest.json", "data/current/transporte.json", "data/current/salud.json", "data/current/cuidados.json"];
  return Object.fromEntries(await Promise.all(files.map(async (f) => [f, await readFile(path.join(rootDir, f), "utf8")])));
}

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

test("validación rechaza fechas imposibles y horas con sufijo inválido", async () => {
  const dateDir = await makeCandidate("salud", undefined, (m) => {
    m.version = "2026-02-30";
    m.layers.salud.dataDate = "1";
  });
  const dateResult = spawnSync(process.execPath, ["scripts/validate.mjs", dateDir], { cwd: root, encoding: "utf8" });
  assert.equal(dateResult.status, 1);
  assert.match(dateResult.stderr, /manifest: version inválida/);
  assert.match(dateResult.stderr, /manifest\.salud: dataDate inválida/);

  const clockDir = await makeCandidate("transporte", (t) => {
    const line = Object.keys(t.schedules.lines)[0];
    t.schedules.lines[line].laborable["oct-jun"] += " 7:28A";
  });
  const clockResult = spawnSync(process.execPath, ["scripts/validate.mjs", clockDir], { cwd: root, encoding: "utf8" });
  assert.equal(clockResult.status, 1);
  assert.match(clockResult.stderr, /hora inválida 7:28A/);
});

test("first-check persiste baseline y no-change no modifica datos", async () => {
  const rootDir = await makeRoot();
  await writeFile(path.join(rootDir, "data/state.json"), JSON.stringify({ sources: {} }, null, 2));
  const first = await runUpdate({ root: rootDir, layer: "salud", fetchImpl: fakeFetch("v1"), validatorPath, now: "2026-12-22T00:00:00.000Z" });
  assert.equal(first.outcome, "first-check");
  const state = JSON.parse(await readFile(path.join(rootDir, "data/state.json"), "utf8"));
  assert.equal(Object.keys(state.sources).length, 4);

  const before = await snapshot(rootDir);
  const second = await runUpdate({ root: rootDir, layer: "salud", fetchImpl: fakeFetch("v1"), validatorPath, now: "2026-12-22T01:00:00.000Z" });
  assert.equal(second.outcome, "no-change");
  const after = await snapshot(rootDir);
  assert.deepEqual(after, before, "no-change no debe alterar datos ni changelog");
});

test("cuarentena guarda outcome, marca stale y se limpia al volver la fuente buena", async () => {
  const rootDir = await makeRoot();
  await writeFile(path.join(rootDir, "data/state.json"), JSON.stringify(await baselineState("salud", "v1"), null, 2));
  const reportPath = path.join(rootDir, "report.json");
  const report = await runUpdate({
    root: rootDir, layer: "salud", fetchImpl: fakeFetch("v2"), validatorPath,
    reportPath, now: "2026-12-22T00:00:00.000Z",
  });
  assert.equal(report.outcome, "quarantine");
  assert.equal(report.quarantined, true);
  const quarantineFile = path.join(rootDir, "data/quarantine/salud-2026-12-22.json");
  const quarantined = JSON.parse(await readFile(quarantineFile, "utf8"));
  assert.equal(quarantined.outcome, "quarantine");
  assert.equal(JSON.parse(await readFile(reportPath, "utf8")).outcome, "quarantine");
  const manifest = JSON.parse(await readFile(path.join(rootDir, "data/current/manifest.json"), "utf8"));
  assert.equal(manifest.layers.salud.stale, true);
  assert.equal(manifest.status, "stale");
  const state = JSON.parse(await readFile(path.join(rootDir, "data/state.json"), "utf8"));
  const baseline = await baselineState("salud", "v1");
  assert.deepEqual(state.sources, baseline.sources);

  const cleared = await runUpdate({
    root: rootDir, layer: "salud", fetchImpl: fakeFetch("v1"), validatorPath,
    now: "2026-12-22T02:00:00.000Z",
  });
  assert.equal(cleared.outcome, "no-change");
  const cleanedManifest = JSON.parse(await readFile(path.join(rootDir, "data/current/manifest.json"), "utf8"));
  assert.equal(cleanedManifest.layers.salud.stale, false);
  assert.equal(cleanedManifest.status, "ok");
});

test("dry-run no escribe archivos ni cuarentena", async () => {
  const rootDir = await makeRoot();
  await writeFile(path.join(rootDir, "data/state.json"), JSON.stringify(await baselineState("cuidados", "v1"), null, 2));
  const candidate = await makeCandidate("cuidados", (c) => { c.waitingLists[0].people += 1; });
  const before = await snapshot(rootDir);
  const report = await runUpdate({
    root: rootDir, layer: "cuidados", candidateDir: candidate, dryRun: true,
    fetchImpl: fakeFetch("v1"), validatorPath, now: "2026-12-22T00:00:00.000Z",
  });
  assert.equal(report.wouldPromote, true);
  assert.deepEqual(await snapshot(rootDir), before);
  await assert.rejects(access(path.join(rootDir, "data/quarantine")));
});

test("Cuidados promueve cambio solo de waitingLists y normaliza el manifiesto", async () => {
  const rootDir = await makeRoot();
  await writeFile(path.join(rootDir, "data/state.json"), JSON.stringify(await baselineState("cuidados", "v1"), null, 2));
  const candidate = await makeCandidate("cuidados", (c) => { c.waitingLists[0].people += 1; }, (m) => {
    m.layers.cuidados.stale = true;
    m.layers.cuidados.staleReason = "prueba";
    m.status = "stale";
  });
  const report = await runUpdate({
    root: rootDir, layer: "cuidados", candidateDir: candidate,
    fetchImpl: fakeFetch("v1"), validatorPath, now: "2026-12-22T00:00:00.000Z",
  });
  assert.equal(report.outcome, "promoted");
  assert.equal(report.promoted, true);
  const manifest = JSON.parse(await readFile(path.join(rootDir, "data/current/manifest.json"), "utf8"));
  assert.equal(manifest.layers.cuidados.stale, false);
  assert.equal(manifest.status, "ok");
  const changelog = JSON.parse(await readFile(path.join(rootDir, "data/changelog.json"), "utf8"));
  assert.equal(changelog.at(-1).outcome, "promoted");
});

test("Cuidados pone en cuarentena cambios en cuantías y otros campos no promocionables", async () => {
  const rootDir = await makeRoot();
  await writeFile(path.join(rootDir, "data/state.json"), JSON.stringify(await baselineState("cuidados", "v1"), null, 2));
  const candidate = await makeCandidate("cuidados", (c) => { c.amounts.pecef.I.min += 1; c.amounts.pecef.I.max += 1; });
  const report = await runUpdate({
    root: rootDir, layer: "cuidados", candidateDir: candidate,
    fetchImpl: fakeFetch("v1"), validatorPath, now: "2026-12-22T00:00:00.000Z",
  });
  assert.equal(report.outcome, "quarantine");
  assert.match(report.reason, /amounts/);
  const current = JSON.parse(await readFile(path.join(rootDir, "data/current/cuidados.json"), "utf8"));
  assert.equal(current.amounts.pecef.I.min, 180);
  const manifest = JSON.parse(await readFile(path.join(rootDir, "data/current/manifest.json"), "utf8"));
  assert.equal(manifest.layers.cuidados.stale, true);
});

test("fuente normativa cambiada queda en cuarentena aunque el candidato solo cambie listas", async () => {
  const rootDir = await makeRoot();
  await writeFile(path.join(rootDir, "data/state.json"), JSON.stringify(await baselineState("cuidados", "v1"), null, 2));
  const candidate = await makeCandidate("cuidados", (c) => { c.waitingLists[0].people += 1; });
  const config = JSON.parse(await readFile(path.join(rootDir, "config/sources.json"), "utf8"));
  const normativeUrl = config.sources.find((s) => s.layer === "cuidados" && s.normative).url;
  const fetch = async (url) => new Response(Buffer.from(`${url === normativeUrl ? "v2" : "v1"}:${url}`), { status: 200 });
  const report = await runUpdate({
    root: rootDir, layer: "cuidados", candidateDir: candidate,
    fetchImpl: fetch, validatorPath, now: "2026-12-22T00:00:00.000Z",
  });
  assert.equal(report.outcome, "quarantine");
  assert.equal(report.normative, true);
});

test("un fallo de fuente bloquea la promoción aunque otra fuente cambie y haya candidato", async () => {
  const rootDir = await makeRoot();
  await writeFile(path.join(rootDir, "data/state.json"), JSON.stringify(await baselineState("salud", "v1"), null, 2));
  const candidate = await makeCandidate("salud", (c) => { c.waits[0].meanWaitDays += 1; });
  const config = JSON.parse(await readFile(path.join(rootDir, "config/sources.json"), "utf8"));
  const brokenUrl = config.sources.find((s) => s.layer === "salud").url;
  const fetch = async (url) => url === brokenUrl
    ? new Response("error", { status: 500 })
    : new Response(Buffer.from(`v2:${url}`), { status: 200 });
  const report = await runUpdate({
    root: rootDir, layer: "salud", candidateDir: candidate,
    fetchImpl: fetch, validatorPath, now: "2026-12-22T00:00:00.000Z",
  });
  assert.equal(report.promoted, false);
  assert.equal(report.quarantined, true);
  assert.equal(report.outcome, "quarantine");
  const current = JSON.parse(await readFile(path.join(rootDir, "data/current/salud.json"), "utf8"));
  const original = JSON.parse(await readFile(path.join(root, "data/current/salud.json"), "utf8"));
  assert.deepEqual(current, original);
});

test("promoción ignora el manifest candidato, no copia otras capas y registra solo la capa validada", async () => {
  const rootDir = await makeRoot();
  await writeFile(path.join(rootDir, "data/state.json"), JSON.stringify(await baselineState("salud", "v1"), null, 2));
  const originalTransporte = JSON.parse(await readFile(path.join(root, "data/current/transporte.json"), "utf8"));
  const originalManifest = JSON.parse(await readFile(path.join(root, "data/current/manifest.json"), "utf8"));
  const candidate = await makeCandidate("salud", (c) => { c.waits[0].meanWaitDays += 1; }, (m) => {
    m.version = "1999-01-01";
    m.layers.salud.source = "Fuente falsificada";
    m.layers.transporte.source = "Fuente falsificada";
  });
  const candidateTransportePath = path.join(candidate, "transporte.json");
  const candidateTransporte = JSON.parse(await readFile(candidateTransportePath, "utf8"));
  candidateTransporte.origins.cerceda.name = "Nombre falsificado";
  await writeFile(candidateTransportePath, JSON.stringify(candidateTransporte, null, 2));
  await writeFile(path.join(candidate, "archivo-extra.txt"), "no debe copiarse");
  const report = await runUpdate({
    root: rootDir, layer: "salud", candidateDir: candidate,
    fetchImpl: fakeFetch("v1"), validatorPath, now: "2026-12-22T00:00:00.000Z",
  });
  assert.equal(report.outcome, "promoted");
  const manifest = JSON.parse(await readFile(path.join(rootDir, "data/current/manifest.json"), "utf8"));
  assert.equal(manifest.version, "2026-12-22");
  assert.equal(manifest.layers.salud.source, originalManifest.layers.salud.source);
  assert.equal(manifest.layers.transporte.source, originalManifest.layers.transporte.source);
  const transporte = JSON.parse(await readFile(path.join(rootDir, "data/current/transporte.json"), "utf8"));
  assert.deepEqual(transporte, originalTransporte);
  await assert.rejects(access(path.join(rootDir, "data/current/archivo-extra.txt")));
});

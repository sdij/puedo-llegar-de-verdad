import test from "node:test";
import assert from "node:assert/strict";
import { access, cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runUpdateAll } from "../scripts/lib/update-all.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const validatorPath = path.join(root, "scripts/validate.mjs");

async function makeRoot() {
  const dir = await mkdtemp(path.join(tmpdir(), "puedo-all-"));
  await cp(path.join(root, "config"), path.join(dir, "config"), { recursive: true });
  await cp(path.join(root, "data"), path.join(dir, "data"), { recursive: true });
  await rm(path.join(dir, "data/quarantine"), { recursive: true, force: true });
  const manifestPath = path.join(dir, "data/current/manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  manifest.version = "2026-12-22";
  manifest.generatedAt = "2026-12-22";
  manifest.status = "ok";
  for (const layer of Object.values(manifest.layers)) {
    layer.stale = false;
    delete layer.staleReason;
  }
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2));
  await writeFile(path.join(dir, "data/state.json"), JSON.stringify({ sources: {} }, null, 2));
  return dir;
}

async function makeCandidate(layer, mutate) {
  const dir = await mkdtemp(path.join(tmpdir(), "candidato-all-"));
  await cp(path.join(root, "data/current"), dir, { recursive: true });
  const layerPath = path.join(dir, `${layer}.json`);
  const layerJson = JSON.parse(await readFile(layerPath, "utf8"));
  mutate?.(layerJson);
  await writeFile(layerPath, JSON.stringify(layerJson, null, 2));
  return dir;
}

function fakeFetch(version = "v1", changedUrl = null, changedVersion = "v2") {
  return async (url) => new Response(
    Buffer.from(`${url === changedUrl ? changedVersion : version}:${url}`),
    { status: 200, headers: { etag: `"${version}"` } },
  );
}

async function snapshot(rootDir) {
  const files = ["data/state.json", "data/changelog.json", "data/current/manifest.json",
    "data/current/transporte.json", "data/current/salud.json", "data/current/cuidados.json"];
  return Object.fromEntries(await Promise.all(files.map(async (f) => [f, await readFile(path.join(rootDir, f), "utf8")])));
}

async function primeBaseline(rootDir) {
  await writeFile(path.join(rootDir, "data/state.json"), JSON.stringify({ sources: {} }, null, 2));
  const first = await runUpdateAll({
    root: rootDir, fetchImpl: fakeFetch("v1"), validatorPath, now: "2026-12-22T00:00:00.000Z",
  });
  assert.ok(first.reports.every((r) => r.outcome === "first-check"));
}

test("runUpdateAll ejecuta las tres capas, guarda informes y no cambia datos en no-change", async () => {
  const rootDir = await makeRoot();
  await writeFile(path.join(rootDir, "data/state.json"), JSON.stringify({ sources: {} }, null, 2));
  const reportDir = path.join(rootDir, "reports");
  const first = await runUpdateAll({
    root: rootDir, reportDir, fetchImpl: fakeFetch("v1"), validatorPath, now: "2026-12-22T00:00:00.000Z",
  });
  assert.deepEqual(first.reports.map((r) => r.layer), ["transporte", "salud", "cuidados"]);
  assert.ok(first.reports.every((r) => r.outcome === "first-check"));
  assert.equal(first.promoted, false);
  assert.equal(first.quarantined, false);
  assert.equal(first.failures, 0);
  assert.equal(first.firstCheck, true);
  for (const layer of ["transporte", "salud", "cuidados"]) {
    const saved = JSON.parse(await readFile(path.join(reportDir, `${layer}.json`), "utf8"));
    assert.equal(saved.layer, layer);
    assert.equal(saved.outcome, "first-check");
  }
  const state = JSON.parse(await readFile(path.join(rootDir, "data/state.json"), "utf8"));
  assert.ok(Object.keys(state.sources).length > 10, "el estado debe incluir fuentes de las tres capas");

  const before = await snapshot(rootDir);
  const second = await runUpdateAll({
    root: rootDir, fetchImpl: fakeFetch("v1"), validatorPath, now: "2026-12-22T01:00:00.000Z",
  });
  assert.ok(second.reports.every((r) => r.outcome === "no-change"));
  assert.deepEqual(await snapshot(rootDir), before);
});

test("runUpdateAll promueve una capa y pone otra en cuarentena sin mezclar candidatos", async () => {
  const rootDir = await makeRoot();
  await primeBaseline(rootDir);
  const candidate = await makeCandidate("cuidados", (c) => { c.waitingLists[0].people += 1; });
  const candidateRoot = await mkdtemp(path.join(tmpdir(), "candidatos-root-"));
  await cp(candidate, path.join(candidateRoot, "cuidados"), { recursive: true });
  const config = JSON.parse(await readFile(path.join(rootDir, "config/sources.json"), "utf8"));
  const saludUrl = config.sources.find((s) => s.layer === "salud").url;
  const summary = await runUpdateAll({
    root: rootDir, candidateRoot, fetchImpl: fakeFetch("v1", saludUrl, "v2"),
    validatorPath, reportDir: path.join(rootDir, "reports"), now: "2026-12-22T01:00:00.000Z",
  });
  const byLayer = Object.fromEntries(summary.reports.map((r) => [r.layer, r]));
  assert.equal(byLayer.transporte.outcome, "no-change");
  assert.equal(byLayer.salud.outcome, "quarantine");
  assert.equal(byLayer.cuidados.outcome, "promoted");
  assert.equal(summary.promoted, true);
  assert.equal(summary.quarantined, true);
  assert.equal(summary.failures, 0);

  const manifest = JSON.parse(await readFile(path.join(rootDir, "data/current/manifest.json"), "utf8"));
  assert.equal(manifest.layers.cuidados.stale, false);
  assert.equal(manifest.layers.salud.stale, true);
  const cuidados = JSON.parse(await readFile(path.join(rootDir, "data/current/cuidados.json"), "utf8"));
  const current = JSON.parse(await readFile(path.join(root, "data/current/cuidados.json"), "utf8"));
  assert.equal(cuidados.waitingLists[0].people, current.waitingLists[0].people + 1);
  const saved = JSON.parse(await readFile(path.join(rootDir, "reports/cuidados.json"), "utf8"));
  assert.equal(saved.outcome, "promoted");
  await rm(candidateRoot, { recursive: true, force: true });
});

test("runUpdateAll aísla un fallo de fuente y sigue comprobando las demás capas", async () => {
  const rootDir = await makeRoot();
  await primeBaseline(rootDir);
  const config = JSON.parse(await readFile(path.join(rootDir, "config/sources.json"), "utf8"));
  const saludUrl = config.sources.find((s) => s.layer === "salud").url;
  const summary = await runUpdateAll({
    root: rootDir,
    fetchImpl: async (url) => url === saludUrl
      ? new Response("error", { status: 500 })
      : new Response(Buffer.from(`v1:${url}`), { status: 200 }),
    validatorPath, now: "2026-12-22T01:00:00.000Z",
  });
  const byLayer = Object.fromEntries(summary.reports.map((r) => [r.layer, r]));
  assert.equal(byLayer.salud.outcome, "source-failure");
  assert.equal(byLayer.salud.quarantined, true);
  assert.equal(byLayer.transporte.outcome, "no-change");
  assert.equal(byLayer.cuidados.outcome, "no-change");
  assert.equal(summary.failures, 1);
  assert.equal(summary.quarantined, true);
});

test("runUpdateAll en dry-run informa wouldPromote sin escribir datos", async () => {
  const rootDir = await makeRoot();
  await primeBaseline(rootDir);
  const candidate = await makeCandidate("cuidados", (c) => { c.waitingLists[0].people += 1; });
  const candidateRoot = await mkdtemp(path.join(tmpdir(), "candidatos-dry-"));
  await cp(candidate, path.join(candidateRoot, "cuidados"), { recursive: true });
  const before = await snapshot(rootDir);
  const summary = await runUpdateAll({
    root: rootDir, candidateRoot, dryRun: true, fetchImpl: fakeFetch("v1"),
    validatorPath, now: "2026-12-22T01:00:00.000Z",
  });
  const byLayer = Object.fromEntries(summary.reports.map((r) => [r.layer, r]));
  assert.equal(byLayer.cuidados.wouldPromote, true);
  assert.equal(summary.promoted, false);
  assert.deepEqual(await snapshot(rootDir), before);
  await assert.rejects(access(path.join(rootDir, "data/quarantine")));
  await rm(candidateRoot, { recursive: true, force: true });
});

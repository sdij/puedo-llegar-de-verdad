import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { access, cp, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runUpdate, semanticPayload } from "../scripts/lib/update-core.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const validatorPath = path.join(root, "scripts/validate.mjs");

async function makeRoot() {
  const dir = await mkdtemp(path.join(tmpdir(), "puedo-root-"));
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

async function fullBaselineState(layer, version = "v1") {
  const config = JSON.parse(await readFile(path.join(root, "config/sources.json"), "utf8"));
  const sources = {};
  for (const src of config.sources.filter((s) => s.layer === layer)) {
    if (src.urlTemplate) {
      const transporte = JSON.parse(await readFile(path.join(root, "data/current/transporte.json"), "utf8"));
      for (const pdf of transporte.pdfSources ?? []) {
        const body = Buffer.from(`${version}:${pdf.url}`);
        sources[pdf.url] = { sha256: createHash("sha256").update(body).digest("hex"), etag: `"${version}"`, size: body.length, checkedAt: "2026-12-21T00:00:00.000Z" };
      }
    }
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

async function layerUrls(rootDir, layer) {
  const config = JSON.parse(await readFile(path.join(rootDir, "config/sources.json"), "utf8"));
  return config.sources
    .filter((s) => s.layer === layer)
    .flatMap((s) => [s.url, ...(s.also ?? [])])
    .filter(Boolean);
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

test("validación exige avisos legales con fuente, fecha y vigencia", async () => {
  const dir = await makeCandidate("salud", (s) => {
    delete s.notices.guarantee180.source;
    s.notices.guarantee180.validFrom = "2026-02-30";
  });
  const r = spawnSync(process.execPath, ["scripts/validate.mjs", dir], { cwd: root, encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /salud\.notices\.guarantee180: falta source/);
  assert.match(r.stderr, /salud\.notices\.guarantee180\.validFrom inválida/);
});

test("extracción semántica de HTML ignora scripts, estilos y espacios", () => {
  const plain = semanticPayload(
    Buffer.from("<html><head><style>.x{color:red}</style><script>nonce=1</script></head><body><p>Hola   mundo</p></body></html>"),
    "text/html; charset=utf-8",
  ).toString("utf8");
  const noisy = semanticPayload(
    Buffer.from("<html><head><style>.y{color:blue}</style><script>nonce=2</script></head><body><p>Hola mundo</p></body></html>"),
    "text/html; charset=utf-8",
  ).toString("utf8");
  const changed = semanticPayload(Buffer.from("<html><body><p>Adiós mundo</p></body></html>"), "text/html").toString("utf8");
  assert.equal(plain, noisy);
  assert.equal(plain, "Hola mundo");
  assert.notEqual(plain, changed);
  assert.equal(semanticPayload(Buffer.from("pdf-bytes"), "application/pdf").toString("utf8"), "pdf-bytes");
});

test("peticiones condicionales: envía If-None-Match y 304 no es cambio ni fallo", async () => {
  const rootDir = await makeRoot();
  await writeFile(path.join(rootDir, "data/state.json"), JSON.stringify(await baselineState("salud", "v1"), null, 2));
  const seen = [];
  const fetch = async (url, options) => {
    seen.push(options.headers);
    return new Response(null, { status: 304, headers: { etag: '"v1"' } });
  };
  const before = await snapshot(rootDir);
  const report = await runUpdate({ root: rootDir, layer: "salud", fetchImpl: fetch, validatorPath, now: "2026-12-22T00:00:00.000Z" });
  assert.equal(report.outcome, "no-change");
  assert.equal(report.changes.length, 0);
  assert.equal(report.failures.length, 0);
  assert.ok(seen.length === (await layerUrls(rootDir, "salud")).length);
  assert.ok(seen.every((h) => h["if-none-match"] === '"v1"'));
  assert.deepEqual(await snapshot(rootDir), before);
});

test("HTML con solo cambios de script no se considera cambio; el texto visible sí", async () => {
  const rootDir = await makeRoot();
  const urlCount = (await layerUrls(rootDir, "salud")).length;
  const htmlFetch = (body) => async (url) => new Response(body(url), {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", etag: '"h1"' },
  });
  const first = await runUpdate({
    root: rootDir, layer: "salud",
    fetchImpl: htmlFetch((url) => `<html><script>nonce=${url.length}</script><p>Datos ${url}</p></html>`),
    validatorPath, now: "2026-12-22T00:00:00.000Z",
  });
  assert.equal(first.outcome, "first-check");
  const noisy = await runUpdate({
    root: rootDir, layer: "salud",
    fetchImpl: htmlFetch((url) => `<html><script>nonce=${url.length + 999}</script><p>Datos ${url}</p></html>`),
    validatorPath, now: "2026-12-22T01:00:00.000Z",
  });
  assert.equal(noisy.outcome, "no-change");
  assert.equal(noisy.changes.length, 0);
  const changed = await runUpdate({
    root: rootDir, layer: "salud",
    fetchImpl: htmlFetch((url) => `<html><script>nonce=${url.length}</script><p>Nuevos datos ${url}</p></html>`),
    validatorPath, now: "2026-12-22T02:00:00.000Z",
  });
  assert.equal(changed.outcome, "quarantine");
  assert.equal(changed.changes.length, urlCount);
});

test("con cobertura incompleta no se comparan cambios parciales", async () => {
  const rootDir = await makeRoot();
  await writeFile(path.join(rootDir, "data/state.json"), JSON.stringify(await baselineState("salud", "v1"), null, 2));
  const config = JSON.parse(await readFile(path.join(rootDir, "config/sources.json"), "utf8"));
  const brokenUrl = config.sources.find((s) => s.layer === "salud").url;
  const fetch = async (url) => url === brokenUrl
    ? new Response("error", { status: 500 })
    : new Response(Buffer.from(`v2:${url}`), { status: 200 });
  const report = await runUpdate({ root: rootDir, layer: "salud", fetchImpl: fetch, validatorPath, now: "2026-12-22T00:00:00.000Z" });
  assert.equal(report.outcome, "source-failure");
  assert.equal(report.changes.length, 0);
  assert.equal(report.quarantined, true);
});

test("first-check persiste baseline y no-change no modifica datos", async () => {
  const rootDir = await makeRoot();
  await writeFile(path.join(rootDir, "data/state.json"), JSON.stringify({ sources: {} }, null, 2));
  const first = await runUpdate({ root: rootDir, layer: "salud", fetchImpl: fakeFetch("v1"), validatorPath, now: "2026-12-22T00:00:00.000Z" });
  assert.equal(first.outcome, "first-check");
  const state = JSON.parse(await readFile(path.join(rootDir, "data/state.json"), "utf8"));
  assert.equal(Object.keys(state.sources).length, (await layerUrls(rootDir, "salud")).length);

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
  // El config real ya no monitoriza páginas normativas (rotan contenido), así
  // que se inyecta una fuente normativa sintética para probar la compuerta.
  const configPath = path.join(rootDir, "config/sources.json");
  const config = JSON.parse(await readFile(configPath, "utf8"));
  const normativeUrl = "https://example.com/normativa-dependencia";
  config.sources.push({ id: "cuidados-normativo", layer: "cuidados", cadence: "monthly", kind: "detector", url: normativeUrl, normative: true });
  await writeFile(configPath, JSON.stringify(config, null, 2));
  const baseline = await baselineState("cuidados", "v1");
  const normativeBody = Buffer.from(`v1:${normativeUrl}`);
  baseline.sources[normativeUrl] = { sha256: createHash("sha256").update(normativeBody).digest("hex"), etag: '"v1"', size: normativeBody.length, checkedAt: "2026-12-21T00:00:00.000Z" };
  await writeFile(path.join(rootDir, "data/state.json"), JSON.stringify(baseline, null, 2));
  const candidate = await makeCandidate("cuidados", (c) => { c.waitingLists[0].people += 1; });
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
  assert.equal(report.outcome, "source-failure");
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
  assert.equal(manifest.version, "2026-12-22.2");
  assert.equal(manifest.layers.salud.source, originalManifest.layers.salud.source);
  assert.equal(manifest.layers.transporte.source, originalManifest.layers.transporte.source);
  const transporte = JSON.parse(await readFile(path.join(rootDir, "data/current/transporte.json"), "utf8"));
  assert.deepEqual(transporte, originalTransporte);
  await assert.rejects(access(path.join(rootDir, "data/current/archivo-extra.txt")));
});

test("fallo parcial no pierde cambios: baseline intacto en lo que cambió y el cambio se re-detecta entero", async () => {
  const rootDir = await makeRoot();
  await writeFile(path.join(rootDir, "data/state.json"), JSON.stringify(await baselineState("salud", "v1"), null, 2));
  const config = JSON.parse(await readFile(path.join(rootDir, "config/sources.json"), "utf8"));
  const brokenUrl = config.sources.find((s) => s.layer === "salud").url;
  const fetch = async (url) => url === brokenUrl
    ? new Response("error", { status: 500 })
    : new Response(Buffer.from(`v2:${url}`), { status: 200 });
  const report = await runUpdate({ root: rootDir, layer: "salud", fetchImpl: fetch, validatorPath, now: "2026-12-22T00:00:00.000Z" });
  assert.equal(report.outcome, "source-failure");
  assert.equal(report.changes.length, 0);
  const state = JSON.parse(await readFile(path.join(rootDir, "data/state.json"), "utf8"));
  const baseline = await baselineState("salud", "v1");
  for (const [url, prev] of Object.entries(baseline.sources)) {
    assert.equal(state.sources[url].sha256, prev.sha256, "con cobertura incompleta no se avanza el hash de lo que cambió");
    assert.equal(state.sources[url].checkedAt, url === brokenUrl ? prev.checkedAt : "2026-12-22T00:00:00.000Z");
  }
  // Cuando la fuente caída vuelve, el cambio pendiente se detecta completo.
  const second = await runUpdate({ root: rootDir, layer: "salud", fetchImpl: fakeFetch("v2"), validatorPath, now: "2026-12-22T01:00:00.000Z" });
  assert.equal(second.outcome, "quarantine");
  assert.equal(second.changes.filter((c) => c.from).length, (await layerUrls(rootDir, "salud")).length);
});

test("una reedición conocida (hash alternativo) no es cambio y no mueve el baseline", async () => {
  const rootDir = await makeRoot();
  const configPath = path.join(rootDir, "config/sources.json");
  const config = JSON.parse(await readFile(configPath, "utf8"));
  const crtm = config.sources.find((s) => s.id === "crtm-pdfs");
  const transporte = JSON.parse(await readFile(path.join(rootDir, "data/current/transporte.json"), "utf8"));
  const pdf = transporte.pdfSources.find((p) => p.id === "8224H1");
  // El hash real de la reedición no es precalculable en el test: se inyecta
  // uno sintético con la misma mecánica que usa la configuración real.
  const altBody = Buffer.from(`alt:${pdf.url}`);
  crtm.alternateSha256 = { "8224H1": [createHash("sha256").update(altBody).digest("hex")] };
  await writeFile(configPath, JSON.stringify(config, null, 2));
  const baseline = await fullBaselineState("transporte", "v1");
  await writeFile(path.join(rootDir, "data/state.json"), JSON.stringify(baseline, null, 2));

  const alternateFetch = async (url) => new Response(Buffer.from(`${url === pdf.url ? "alt" : "v1"}:${url}`), { status: 200, headers: { etag: '"alt"' } });
  const report = await runUpdate({ root: rootDir, layer: "transporte", fetchImpl: alternateFetch, validatorPath, now: "2026-12-22T00:00:00.000Z" });
  assert.equal(report.outcome, "no-change");
  assert.equal(report.changes.length, 0);

  // Un hash que no es ni canónico ni alternativo sí es un cambio real, y la
  // cuarentena no avanza el baseline.
  const thirdFetch = async (url) => new Response(Buffer.from(`${url === pdf.url ? "v3" : "v1"}:${url}`), { status: 200, headers: { etag: '"v3"' } });
  const third = await runUpdate({ root: rootDir, layer: "transporte", fetchImpl: thirdFetch, validatorPath, now: "2026-12-22T01:00:00.000Z" });
  assert.equal(third.outcome, "quarantine");
  assert.equal(third.changes.filter((c) => c.from).length, 1);
  const state = JSON.parse(await readFile(path.join(rootDir, "data/state.json"), "utf8"));
  assert.equal(state.sources[pdf.url].sha256, baseline.sources[pdf.url].sha256);
});

test("dos promociones el mismo día numeran la versión y al día siguiente reinicia", async () => {
  const rootDir = await makeRoot();
  await writeFile(path.join(rootDir, "data/state.json"), JSON.stringify(await baselineState("cuidados", "v1"), null, 2));
  const candidate1 = await makeCandidate("cuidados", (c) => { c.waitingLists[0].people += 1; });
  const first = await runUpdate({ root: rootDir, layer: "cuidados", candidateDir: candidate1, fetchImpl: fakeFetch("v1"), validatorPath, now: "2026-12-22T00:00:00.000Z" });
  assert.equal(first.outcome, "promoted");
  let manifest = JSON.parse(await readFile(path.join(rootDir, "data/current/manifest.json"), "utf8"));
  assert.equal(manifest.version, "2026-12-22.2");
  const candidate2 = await makeCandidate("cuidados", (c) => { c.waitingLists[0].people += 2; });
  const second = await runUpdate({ root: rootDir, layer: "cuidados", candidateDir: candidate2, fetchImpl: fakeFetch("v1"), validatorPath, now: "2026-12-22T06:00:00.000Z" });
  assert.equal(second.outcome, "promoted");
  manifest = JSON.parse(await readFile(path.join(rootDir, "data/current/manifest.json"), "utf8"));
  assert.equal(manifest.version, "2026-12-22.3");
  const candidate3 = await makeCandidate("cuidados", (c) => { c.waitingLists[0].people += 3; });
  const third = await runUpdate({ root: rootDir, layer: "cuidados", candidateDir: candidate3, fetchImpl: fakeFetch("v1"), validatorPath, now: "2026-12-23T00:00:00.000Z" });
  assert.equal(third.outcome, "promoted");
  manifest = JSON.parse(await readFile(path.join(rootDir, "data/current/manifest.json"), "utf8"));
  assert.equal(manifest.version, "2026-12-23");
});

test("recupera data/current desde current.old si una promoción murió a medias", async () => {
  const rootDir = await makeRoot();
  await writeFile(path.join(rootDir, "data/state.json"), JSON.stringify(await baselineState("salud", "v1"), null, 2));
  const current = path.join(rootDir, "data/current");
  const old = path.join(rootDir, "data/current.old");
  await rename(current, old);
  const report = await runUpdate({ root: rootDir, layer: "salud", fetchImpl: fakeFetch("v1"), validatorPath, now: "2026-12-22T00:00:00.000Z" });
  assert.equal(report.recovered, true);
  assert.ok(report.outcome);
  const manifest = JSON.parse(await readFile(path.join(rootDir, "data/current/manifest.json"), "utf8"));
  assert.equal(manifest.status, "ok");
  await assert.rejects(access(old));
});

import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
test("build estático con rutas relativas para subruta de GitHub Pages", async () => {
  const out = await mkdtemp(path.join(tmpdir(), "dist-"));
  const r = spawnSync(process.execPath, ["scripts/build.mjs", "--out", out], { cwd: root, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  for (const f of ["index.html","app.js","styles.css","sw.js","manifest.webmanifest","icon.svg","icon-192.png","icon-512.png","icon-maskable-512.png","src/calc.mjs","src/share.mjs","data/current/manifest.json","data/current/transporte.json","data/manifest.json",".nojekyll"])
    await access(path.join(out, f));
  const html = await readFile(path.join(out, "index.html"), "utf8");
  const js = await readFile(path.join(out, "app.js"), "utf8");
  assert.doesNotMatch(html, /(?:href|src)="\//);
  assert.match(html, /http-equiv="Content-Security-Policy"/);
  assert.match(html, /name="referrer" content="no-referrer"/);
  assert.doesNotMatch(html, /180 días/);
  assert.match(js, /notices\?\.guarantee180/);
  assert.doesNotMatch(js, /from "\/|fetch\(`\//);
  assert.match(js, /data\/current\//);
  assert.match(js, /src\/share\.mjs/);
  assert.match(js, /retry-load/);
  const css = await readFile(path.join(out, "styles.css"), "utf8");
  assert.match(css, /prefers-color-scheme:\s*dark/);
  assert.match(css, /@media print/);
  assert.match(html, /id="t-dur"[^>]*max="720"/);
  const sw = await readFile(path.join(out, "sw.js"), "utf8");
  assert.doesNotMatch(sw, /__BUILD_VERSION__/);
  assert.match(sw, /puedo-llegar-/);
  const info = JSON.parse(await readFile(path.join(out, "build-info.json"), "utf8"));
  assert.equal(info.cacheVersion, info.dataVersion);
  assert.doesNotMatch(sw, /CACHE = CACHE_PREFIX \+ \("dev"\)/);

  // Cache busting: URL versionadas en HTML e imports, y caché del SW por build.
  assert.match(html, /src="app\.js\?v=[a-f0-9]{8}"/);
  assert.match(html, /href="styles\.css\?v=[a-f0-9]{8}"/);
  assert.match(js, /from "\.\/src\/calc\.mjs\?v=[a-f0-9]{8}"/);
  assert.match(js, /from "\.\/src\/share\.mjs\?v=[a-f0-9]{8}"/);
  assert.match(js, /register\("sw\.js"\)/); // registro estable, sin versionar
  assert.ok(sw.includes(`const BUILD_VERSION = "${info.dataVersion}-${info.buildId}";`),
    "la caché del SW debe combinar versión de datos y buildId");
  assert.ok(sw.includes(`"app.js?v=${info.buildId}"`), "el precache debe usar las URL versionadas reales");
  assert.ok(sw.includes('"icon-192.png"') && sw.includes('"icon-maskable-512.png"'), "el precache debe incluir los iconos PNG");
  assert.match(info.buildId, /^[a-f0-9]{8}$/);
});

test("el build es reproducible: mismos inputs, mismo buildId y mismos ficheros", async () => {
  const out1 = await mkdtemp(path.join(tmpdir(), "dist-a-"));
  const out2 = await mkdtemp(path.join(tmpdir(), "dist-b-"));
  const r1 = spawnSync(process.execPath, ["scripts/build.mjs", "--out", out1], { cwd: root, encoding: "utf8" });
  const r2 = spawnSync(process.execPath, ["scripts/build.mjs", "--out", out2], { cwd: root, encoding: "utf8" });
  assert.equal(r1.status, 0, r1.stderr);
  assert.equal(r2.status, 0, r2.stderr);
  const i1 = JSON.parse(await readFile(path.join(out1, "build-info.json"), "utf8"));
  const i2 = JSON.parse(await readFile(path.join(out2, "build-info.json"), "utf8"));
  assert.equal(i1.buildId, i2.buildId);
  for (const f of ["index.html", "app.js", "sw.js", "build-info.json"]) {
    assert.equal(await readFile(path.join(out1, f), "utf8"), await readFile(path.join(out2, f), "utf8"), `${f} difiere entre builds`);
  }
});

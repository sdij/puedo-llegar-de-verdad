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
  for (const f of ["index.html","app.js","styles.css","sw.js","manifest.webmanifest","icon.svg","src/calc.mjs","data/current/manifest.json","data/current/transporte.json","data/manifest.json",".nojekyll"])
    await access(path.join(out, f));
  const html = await readFile(path.join(out, "index.html"), "utf8");
  const js = await readFile(path.join(out, "app.js"), "utf8");
  assert.doesNotMatch(html, /(?:href|src)="\//);
  assert.doesNotMatch(js, /from "\/|fetch\(`\//);
  assert.match(js, /data\/current\//);
});

// Build estático reproducible para GitHub Pages: dist/ sin servidor Node.
// Uso: node scripts/build.mjs [--out DIR]
//
// Cache busting: un buildId (hash de contenido del shell) versiona las URL de
// los assets (app.js?v=…, imports incluidos) y se suma al nombre de caché del
// service worker. Un despliegue solo de código invalida las cachés antiguas;
// inputs iguales producen el mismo buildId (build reproducible).
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outArg = process.argv.indexOf("--out");
const out = outArg > -1 ? path.resolve(process.argv[outArg + 1]) : path.join(root, "dist");

const v = spawnSync(process.execPath, [path.join(root, "scripts/validate.mjs")], { encoding: "utf8" });
if (v.status !== 0) { console.error(v.stderr || v.stdout); process.exit(1); }

await rm(out, { recursive: true, force: true });
await mkdir(path.join(out, "data"), { recursive: true });
await cp(path.join(root, "public"), out, { recursive: true });
await cp(path.join(root, "src"), path.join(out, "src"), { recursive: true });
await cp(path.join(root, "data/current"), path.join(out, "data/current"), { recursive: true });
await cp(path.join(root, "data/current/manifest.json"), path.join(out, "data/manifest.json"));
await writeFile(path.join(out, ".nojekyll"), "");
if (existsSync(path.join(root, "CNAME"))) await cp(path.join(root, "CNAME"), path.join(out, "CNAME"));
const manifest = JSON.parse(await readFile(path.join(root, "data/current/manifest.json"), "utf8"));
const cacheVersion = String(manifest.version).replace(/[^a-zA-Z0-9._-]/g, "-");

const shellFiles = ["index.html", "app.js", "styles.css", "sw.js", "src/calc.mjs", "src/share.mjs",
  "manifest.webmanifest", "icon-192.png", "icon-512.png", "icon-maskable-512.png"];
const hash = createHash("sha256");
for (const f of shellFiles) { hash.update(f); hash.update(await readFile(path.join(out, f))); }
const buildId = hash.digest("hex").slice(0, 8);

const V = `?v=${buildId}`;
const rewrite = async (file, pairs) => {
  let content = await readFile(path.join(out, file), "utf8");
  for (const [from, to] of pairs) content = content.replaceAll(from, to);
  await writeFile(path.join(out, file), content);
};
// El registro del service worker mantiene URL estable (sw.js): el navegador
// ya lo revalida sin caché; versionarlo crearía registros duplicados.
await rewrite("index.html", [
  ['"styles.css"', `"styles.css${V}"`],
  ['"app.js"', `"app.js${V}"`],
  ['"manifest.webmanifest"', `"manifest.webmanifest${V}"`],
]);
await rewrite("app.js", [
  ['"./src/calc.mjs"', `"./src/calc.mjs${V}"`],
  ['"./src/share.mjs"', `"./src/share.mjs${V}"`],
]);

const swPath = path.join(out, "sw.js");
const shellPaths = ["index.html", `app.js${V}`, `styles.css${V}`, `src/calc.mjs${V}`, `src/share.mjs${V}`, `manifest.webmanifest${V}`, "icon.svg", "icon-192.png", "icon-512.png", "icon-maskable-512.png"];
let sw = await readFile(swPath, "utf8");
sw = sw.replaceAll("__BUILD_VERSION__", `${cacheVersion}-${buildId}`);
sw = sw.replace(/const SHELL_PATHS = \[[^\]]*\];/, `const SHELL_PATHS = ${JSON.stringify(shellPaths)};`);
await writeFile(swPath, sw);
await writeFile(path.join(out, "build-info.json"), JSON.stringify({ dataVersion: manifest.version, cacheVersion, buildId, status: manifest.status }, null, 2) + "\n");
console.log(`Build estático listo en ${path.relative(root, out) || out} (datos ${manifest.version}, build ${buildId})`);

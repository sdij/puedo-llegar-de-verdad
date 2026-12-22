// Build estático reproducible para GitHub Pages: dist/ sin servidor Node.
// Uso: node scripts/build.mjs [--out DIR]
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
await mkdir(path.join(out, "src"), { recursive: true });
await mkdir(path.join(out, "data"), { recursive: true });
await cp(path.join(root, "public"), out, { recursive: true });
await cp(path.join(root, "src/calc.mjs"), path.join(out, "src/calc.mjs"));
await cp(path.join(root, "data/current"), path.join(out, "data/current"), { recursive: true });
await cp(path.join(root, "data/current/manifest.json"), path.join(out, "data/manifest.json"));
await writeFile(path.join(out, ".nojekyll"), "");
if (existsSync(path.join(root, "CNAME"))) await cp(path.join(root, "CNAME"), path.join(out, "CNAME"));
const manifest = JSON.parse(await readFile(path.join(root, "data/current/manifest.json"), "utf8"));
const cacheVersion = String(manifest.version).replace(/[^a-zA-Z0-9._-]/g, "-");
const swPath = path.join(out, "sw.js");
await writeFile(swPath, (await readFile(swPath, "utf8")).replaceAll("__BUILD_VERSION__", cacheVersion));
await writeFile(path.join(out, "build-info.json"), JSON.stringify({ dataVersion: manifest.version, cacheVersion, status: manifest.status }, null, 2) + "\n");
console.log(`Build estático listo en ${path.relative(root, out) || out} (datos ${manifest.version})`);

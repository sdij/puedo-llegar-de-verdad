// Servidor Node sin dependencias: UI + datos versionados + healthcheck.
// Variables: PORT (3000), HOST (0.0.0.0)
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || "0.0.0.0";
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png",
  ".webmanifest": "application/manifest+json" };

async function serve(res, file, cache = "no-cache") {
  try {
    const body = await readFile(file);
    res.writeHead(200, { "content-type": MIME[path.extname(file)] ?? "application/octet-stream",
      "cache-control": cache, "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "content-security-policy": "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'" });
    res.end(body);
  } catch { res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }); res.end("No encontrado"); }
}

const server = createServer(async (req, res) => {
  let p;
  try {
    const url = new URL(req.url, "http://localhost");
    p = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400, { "content-type": "text/plain; charset=utf-8" });
    return res.end("Petición inválida");
  }
  if (p === "/healthz") {
    try {
      const m = JSON.parse(await readFile(path.join(root, "data/current/manifest.json"), "utf8"));
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ ok: true, version: m.version, status: m.status,
        layers: Object.fromEntries(Object.entries(m.layers).map(([k, v]) => [k, { dataDate: v.dataDate, stale: !!v.stale }])) }));
    } catch { res.writeHead(500); return res.end("sin datos"); }
  }
  if (p.startsWith("/data/")) {
    const name = path.basename(p);
    if (!["manifest.json", "transporte.json", "salud.json", "cuidados.json"].includes(name)) {
      res.writeHead(404); return res.end("No encontrado");
    }
    return serve(res, path.join(root, "data/current", name));
  }
  if (p.startsWith("/src/")) {
    const name = path.basename(p);
    if (!["calc.mjs", "share.mjs"].includes(name)) { res.writeHead(404); return res.end("No encontrado"); }
    return serve(res, path.join(root, "src", name));
  }
  const file = p === "/" ? "index.html" : p.slice(1);
  if (file.includes("..")) { res.writeHead(400); return res.end("Petición inválida"); }
  return serve(res, path.join(root, "public", file));
});
server.listen(port, host, () => {
  const actual = server.address();
  console.log(`¿Puedo llegar de verdad? en http://${host}:${actual?.port ?? port}`);
});

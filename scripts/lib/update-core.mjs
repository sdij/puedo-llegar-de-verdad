// Lógica pura y ejecutable del pipeline de actualización, sin depender de la CLI.
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

export const VALID_LAYERS = ["transporte", "salud", "cuidados"];
const MANIFEST_META_KEYS = ["dataDate", "cut", "checkedOn", "source"];

export function classifyOutcome({ promoted, failures, realChanges, quarantined, changes }) {
  if (promoted) return "promoted";
  if (failures.length && !realChanges.length) return "source-failure";
  if (quarantined) return "quarantine";
  if (realChanges.length) return "changed";
  if (changes.length) return "first-check";
  return "no-change";
}

export function markLayerStale(manifest, layer, stale, reason = null) {
  const next = structuredClone(manifest);
  if (!next.layers?.[layer]) throw new Error(`Capa desconocida en manifest: ${layer}`);
  next.layers[layer].stale = Boolean(stale);
  if (stale && reason) next.layers[layer].staleReason = reason;
  else delete next.layers[layer].staleReason;
  next.status = Object.values(next.layers).some((l) => l.stale) ? "stale" : "ok";
  return next;
}

export function normalizePromotedManifest(manifest, layer) {
  return markLayerStale(manifest, layer, false);
}

export function buildPromotedManifest(currentManifest, layer, layerMeta, now = new Date().toISOString()) {
  const next = normalizePromotedManifest(currentManifest, layer);
  if (layerMeta && typeof layerMeta === "object") {
    for (const key of MANIFEST_META_KEYS) {
      if (typeof layerMeta[key] === "string" && layerMeta[key].trim()) next.layers[layer][key] = layerMeta[key];
    }
  }
  const date = String(now).slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    // Versión única por día: si ya hubo una promoción hoy, se numera (.2, .3…)
    // para que la caché del service worker cambie en cada promoción.
    const prev = /^(\d{4}-\d{2}-\d{2})(?:\.(\d+))?$/.exec(String(currentManifest?.version ?? ""));
    next.version = prev && prev[1] === date ? `${date}.${Number(prev[2] ?? 1) + 1}` : date;
    next.generatedAt = date;
  }
  return next;
}

export function diffJson(a, b, base = "") {
  if (Object.is(a, b)) return [];
  if (Array.isArray(a) || Array.isArray(b)) {
    return JSON.stringify(a) === JSON.stringify(b) ? [] : [base || "$"];
  }
  if (a && b && typeof a === "object" && typeof b === "object") {
    const paths = [];
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      paths.push(...diffJson(a[key], b[key], base ? `${base}.${key}` : key));
    }
    return paths;
  }
  return [base || "$"];
}

function pathAllowed(path, allowedPaths) {
  return allowedPaths.some((allowed) => path === allowed || path.startsWith(`${allowed}.`));
}

export function findDisallowedCandidateChanges(candidate, current, policy) {
  if (!policy?.promotablePaths?.length) return [];
  return diffJson(candidate, current).filter((p) => !pathAllowed(p, policy.promotablePaths));
}

async function readJson(file) {
  return JSON.parse(await readFile(file, "utf8"));
}

function sourceUrls(src, transporte) {
  const urls = src.url ? [src.url, ...(src.also ?? [])] : [];
  if (src.urlTemplate) {
    for (const pdf of transporte?.pdfSources ?? []) urls.push(pdf.url);
  }
  return urls;
}

export function semanticPayload(buf, contentType = "") {
  if (!/(?:text\/html|application\/xhtml\+xml)/i.test(String(contentType))) return buf;
  const text = buf.toString("utf8")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
  return Buffer.from(text, "utf8");
}

export async function runUpdate({
  root,
  layer,
  candidateDir = null,
  dryRun = false,
  reportPath = null,
  fetchImpl = globalThis.fetch,
  now = new Date().toISOString(),
  validatorPath = null,
}) {
  if (!VALID_LAYERS.includes(layer)) throw new Error(`Capa no válida: ${layer}`);

  // Recuperación ante corte: si una promoción murió entre renames, data/current
  // puede faltar y current.old conserva la versión buena; se restaura antes de leer.
  const currentDir = path.join(root, "data/current");
  const oldDir = path.join(root, "data/current.old");
  let recovered = false;
  if (!existsSync(currentDir) && existsSync(oldDir)) {
    await rename(oldDir, currentDir);
    recovered = true;
  }

  const config = await readJson(path.join(root, "config/sources.json"));
  const sources = config.sources.filter((s) => s.layer === layer);
  const statePath = path.join(root, "data/state.json");
  const initialState = existsSync(statePath) ? await readJson(statePath) : { sources: {} };
  const state = structuredClone(initialState);
  const manifestPath = path.join(root, "data/current/manifest.json");
  let manifest = await readJson(manifestPath);
  const transportePath = path.join(root, "data/current/transporte.json");
  const transporte = existsSync(transportePath) ? await readJson(transportePath) : null;
  const pdfIdByUrl = new Map((transporte?.pdfSources ?? []).map((pdf) => [pdf.url, pdf.id]));

  const report = {
    layer,
    at: now,
    changes: [],
    failures: [],
    promoted: false,
    quarantined: false,
    normative: false,
    recovered,
    outcome: null,
  };
  const changedSourceIds = new Set();

  const fetched = [];
  for (const src of sources) {
    const urls = sourceUrls(src, transporte);
    for (const url of urls) {
      const prev = state.sources[url];
      const headers = { "user-agent": "Mozilla/5.0 (compatible; puedo-llegar-beta/1.0; +https://github.com/sdij/puedo-llegar-de-verdad)" };
      if (prev?.etag) headers["if-none-match"] = prev.etag;
      if (prev?.lastModified) headers["if-modified-since"] = prev.lastModified;
      try {
        const res = await fetchImpl(url, {
          redirect: "follow",
          signal: AbortSignal.timeout(30000),
          headers,
        });
        if (res.status === 304) {
          if (!prev) throw new Error("HTTP 304 sin comprobación previa");
          fetched.push({ url, src, notModified: true, prev, etag: res.headers.get("etag") ?? prev.etag });
          continue;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const buf = Buffer.from(await res.arrayBuffer());
        fetched.push({ url, src, buf, contentType: res.headers.get("content-type") ?? "",
          etag: res.headers.get("etag"), lastModified: res.headers.get("last-modified"), prev });
      } catch (e) {
        report.failures.push({ url, source: src.id, error: String(e.message ?? e) });
      }
    }
  }

  // Estado por-URL: las fuentes sanas refrescan su validador aunque otra haya
  // fallado. Con cobertura incompleta no se reportan cambios parciales ni se
  // avanza el hash de lo que cambió: la línea buena se re-detecta entera en la
  // próxima comprobación (si no, el cambio se perdería en silencio).
  const completeCoverage = report.failures.length === 0;
  for (const item of fetched) {
    if (item.notModified) {
      state.sources[item.url] = { ...item.prev, etag: item.etag ?? item.prev.etag ?? null, checkedAt: now };
      continue;
    }
    const hash = createHash("sha256").update(semanticPayload(item.buf, item.contentType)).digest("hex");
    const prev = item.prev;
    // Algunas fuentes alternan reediciones equivalentes del mismo contenido
    // (p. ej. el CDN de CRTM sirve dos versiones del cartel de la 224). Un
    // hash declarado en alternateSha256 no es un cambio y no mueve el baseline
    // canónico; cualquier otro hash sí se detecta.
    const knownAlternate = prev && prev.sha256 !== hash
      && item.src.alternateSha256?.[pdfIdByUrl.get(item.url)]?.includes(hash);
    if (knownAlternate) {
      state.sources[item.url] = { ...prev, etag: item.etag ?? prev.etag ?? null, checkedAt: now };
      continue;
    }
    const changed = prev && prev.sha256 !== hash;
    if (changed && !completeCoverage) {
      state.sources[item.url] = { ...prev, checkedAt: now };
      continue;
    }
    state.sources[item.url] = {
      sha256: hash,
      etag: item.etag,
      lastModified: item.lastModified ?? prev?.lastModified ?? null,
      size: item.buf.length,
      checkedAt: now,
    };
    if (completeCoverage) {
      if (changed) {
        report.changes.push({ url: item.url, source: item.src.id, from: prev.sha256, to: hash });
        changedSourceIds.add(item.src.id);
      }
      if (!prev) report.changes.push({ url: item.url, source: item.src.id, note: "primera comprobación registrada" });
    }
  }

  const realChanges = report.changes.filter((c) => c.from);
  report.normative = sources.some((s) => s.normative && changedSourceIds.has(s.id));

  let quarantineReason = null;
  let promotionPrepared = false;
  const currentManifest = manifest;

  if (report.failures.length) {
    quarantineReason = `Fuente no disponible (${report.failures.length} fallo/s): se sirve la última versión buena.`;
  } else if (realChanges.length && !candidateDir) {
    quarantineReason = "Cambio detectado en la fuente oficial sin JSON candidato extraído: extracción asistida pendiente.";
  } else if (candidateDir) {
    if (report.normative) {
      quarantineReason = "Candidato normativo en cuarentena: cuantías/copagos/plazos/derechos requieren revisión humana.";
    } else {
      const validator = validatorPath ?? path.join(root, "scripts/validate.mjs");
      const v = spawnSync(process.execPath, [validator, candidateDir], { encoding: "utf8" });
      if (v.status !== 0) {
        quarantineReason = `Candidato rechazado por validación: ${(v.stderr || v.stdout).slice(0, 500)}`;
      } else {
        const fileName = `${layer}.json`;
        const candidateLayerPath = path.join(candidateDir, fileName);
        const currentLayerPath = path.join(root, "data/current", fileName);
        const candidateLayer = await readJson(candidateLayerPath);
        const currentLayer = await readJson(currentLayerPath);
        const policy = config.candidatePolicies?.[layer] ?? null;
        if (policy) {
          const disallowed = findDisallowedCandidateChanges(candidateLayer, currentLayer, policy);
          if (disallowed.length) {
            quarantineReason = `Candidato con cambios no promocionables en ${layer}: ${disallowed.join(", ")}. Requiere revisión humana.`;
          }
        }
        if (!quarantineReason) {
          promotionPrepared = true;
          if (dryRun) {
            report.wouldPromote = true;
          } else {
            const backup = path.join(root, "data/versions", `backup-${now.slice(0, 10)}-${layer}`);
            const tmp = path.join(root, "data/.current.tmp");
            const fresh = path.join(root, "data/current.new");
            const old = path.join(root, "data/current.old");
            const nextManifest = buildPromotedManifest(currentManifest, layer, candidateLayer.meta, now);
            await rm(backup, { recursive: true, force: true });
            await mkdir(backup, { recursive: true });
            await cp(currentDir, backup, { recursive: true });
            await rm(tmp, { recursive: true, force: true });
            await rm(fresh, { recursive: true, force: true });
            await rm(old, { recursive: true, force: true });
            await cp(currentDir, tmp, { recursive: true });
            await cp(path.join(candidateDir, fileName), path.join(tmp, fileName));
            await writeFile(path.join(tmp, "manifest.json"), JSON.stringify(nextManifest, null, 2));
            await rename(currentDir, old);
            try {
              await rename(tmp, fresh);
              await rename(fresh, currentDir);
            } catch (error) {
              if (!existsSync(currentDir) && existsSync(old)) await rename(old, currentDir);
              throw error;
            }
            await rm(old, { recursive: true, force: true });
            manifest = await readJson(manifestPath);
            report.promoted = true;
          }
        }
      }
    }
  }

  if (quarantineReason) {
    report.quarantined = true;
    report.reason = quarantineReason;
    manifest = markLayerStale(manifest, layer, true, quarantineReason);
  } else if (!promotionPrepared && !report.quarantined) {
    manifest = markLayerStale(manifest, layer, false);
  }

  report.outcome = classifyOutcome({
    promoted: report.promoted,
    failures: report.failures,
    realChanges,
    quarantined: report.quarantined,
    changes: report.changes,
  });

  if (!dryRun) {
    if (report.quarantined || !report.promoted) {
      await writeFile(manifestPath, JSON.stringify(manifest, null, 2));
    }
    if (report.quarantined) {
      const dir = path.join(root, "data/quarantine");
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, `${layer}-${now.slice(0, 10)}.json`), JSON.stringify(report, null, 2));
    }
    if (report.promoted || report.outcome === "first-check" || report.failures.length > 0) {
      state.updatedAt = now;
      await writeFile(statePath, JSON.stringify(state, null, 2));
    }
    if (report.promoted || report.quarantined || report.outcome === "first-check") {
      const logPath = path.join(root, "data/changelog.json");
      const log = existsSync(logPath) ? await readJson(logPath) : [];
      log.push(report);
      await writeFile(logPath, JSON.stringify(log.slice(-200), null, 2));
    }
  }

  if (reportPath) await writeFile(reportPath, JSON.stringify(report, null, 2) + "\n");
  return report;
}

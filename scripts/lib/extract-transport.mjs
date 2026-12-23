// Utilidades para preparar un candidato de horarios a partir de un PDF CRTM.
// No modifica data/current: extrae evidencia y deja la revisión en manos de una persona.
export const MAX_PDF_BYTES = 10 * 1024 * 1024;
export const DOWNLOAD_TIMEOUT_MS = 30000;
const reClock = /\b([01]?\d|2[0-4]):([0-5]\d)[a-z]?\b/g;
const reHourHeader = /\b([01]?\d|2[0-4]):(?!\d)/g;
const reMinuteToken = /\b([0-5]\d)[a-z]?\b/g;
const pad = (n) => String(n).padStart(2, "0");
const fmt = (total) => {
  const m = ((total % 1440) + 1440) % 1440;
  return `${Math.floor(m / 60)}:${pad(m % 60)}`;
};

export function flattenGrid(grid) {
  const clocks = (grid?.rows ?? []).flatMap((row) => (row.cells ?? []).map((cell) => cell.clock));
  const minutes = (clock) => {
    const match = /^(\d{1,2}):(\d{2})/.exec(String(clock));
    return match ? Number(match[1]) * 60 + Number(match[2]) : Number.POSITIVE_INFINITY;
  };
  return [...new Set(clocks)].sort((a, b) => minutes(a) - minutes(b));
}

export async function fetchPdf(url, { fetchImpl = fetch, timeoutMs = DOWNLOAD_TIMEOUT_MS, maxBytes = MAX_PDF_BYTES } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const declared = Number(res.headers?.get?.("content-length") ?? 0);
    if (Number.isFinite(declared) && declared > maxBytes)
      throw new Error(`PDF demasiado grande (${declared} bytes; límite ${maxBytes})`);
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > maxBytes)
      throw new Error(`PDF demasiado grande (${bytes.length} bytes; límite ${maxBytes})`);
    return bytes;
  } catch (e) {
    if (e?.name === "AbortError") throw new Error(`Tiempo de descarga agotado (${timeoutMs} ms)`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export function strictFailures(candidates) {
  return (candidates ?? []).filter((c) => c.hashOk === false || c.sizeOk === false).map((c) => c.id);
}

export function extractClockTimes(text) {
  const set = new Set();
  for (const match of String(text).matchAll(reClock)) {
    const h = Number(match[1]); const m = Number(match[2]);
    if (h > 24 || (h === 24 && m > 0)) set.add(fmt(h * 60 + m));
    else if (h < 24) set.add(fmt(h * 60 + m));
  }
  return [...set].sort((a, b) => {
    const [ah, am] = a.split(":").map(Number); const [bh, bm] = b.split(":").map(Number);
    return ah * 60 + am - (bh * 60 + bm);
  });
}

export function extractFrequencyRules(text) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    const clean = line.replace(/\s+/g, " ").trim();
    if (/(?:cada|entre)\s+\d+(?:\s*-\s*\d+)?\s*minutos?/i.test(clean)) out.push(clean);
  }
  return out;
}

export function parseHourGrids(text) {
  const lines = String(text).split(/\r?\n/);
  const grids = [];
  const warnings = [];
  for (let i = 0; i < lines.length; i++) {
    const headers = [...lines[i].matchAll(reHourHeader)].map((m) => ({ pos: m.index, hour: Number(m[1]) }));
    if (headers.length < 3) continue;
    const rows = [];
    for (let j = i + 1; j < Math.min(lines.length, i + 7); j++) {
      const line = lines[j];
      if (!line.trim()) break;
      if ([...line.matchAll(reHourHeader)].length >= 3) break;
      const matches = [...line.matchAll(reMinuteToken)];
      const assigned = [];
      if (matches.length === headers.length) {
        matches.forEach((match, idx) => {
          const h = headers[idx];
          assigned.push({ pos: match.index, text: match[0], clock: `${fmt(h.hour * 60 + Number(match[1]))}${match[0].replace(/\d/g, "")}`, hour: h.hour, hourPos: h.pos });
        });
      } else {
        const used = new Set();
        for (const match of matches) {
          const pos = match.index;
          let nearest = null;
          for (const h of headers) {
            if (used.has(h.pos)) continue;
            if (!nearest || Math.abs(h.pos - pos) < Math.abs(nearest.pos - pos)) nearest = h;
          }
          if (!nearest || Math.abs(nearest.pos - pos) > 5) continue;
          used.add(nearest.pos);
          assigned.push({ pos, text: match[0], clock: `${fmt(nearest.hour * 60 + Number(match[1]))}${match[0].replace(/\d/g, "")}`, hour: nearest.hour, hourPos: nearest.pos });
        }
      }
      if (!assigned.length) break;
      rows.push({ line: j + 1, cells: assigned.map(({ hour, text: token, clock }) => ({ hour, token, clock })) });
    }
    if (rows.length) {
      if (headers.some((h) => h.hour === 24)) warnings.push("El PDF usa horas 24:xx; se normalizan a 0:xx del día siguiente.");
      grids.push({ line: i + 1, hours: headers.map((h) => h.hour), rows });
    }
  }
  return { grids, warnings };
}

export function candidateFromLayout(source, layoutText, pdf = {}) {
  const { grids, warnings: gridWarnings } = parseHourGrids(layoutText);
  const frequencyRules = extractFrequencyRules(layoutText);
  const clocks = extractClockTimes(layoutText);
  const warnings = [...gridWarnings];
  if (!grids.length) warnings.push("No se detectaron rejillas de horas; revisar el texto de layout.");
  if (frequencyRules.length) warnings.push("Hay reglas de frecuencia (cada/entre N minutos): no se expanden automáticamente.");
  if (pdf.hashOk === false) warnings.push("El PDF descargado no coincide con el sha256 de pdfSources; no promover sin revisar la fuente.");
  if (pdf.sizeOk === false) warnings.push("El tamaño del PDF no coincide con pdfSources.");
  const start = layoutText.search(/Horarios de salida/i);
  const scheduleText = (start >= 0 ? layoutText.slice(start) : layoutText).trim();
  return {
    id: source.id, label: source.label, url: source.url,
    pdf, hashOk: pdf.hashOk, sizeOk: pdf.sizeOk,
    reviewRequired: true,
    warnings,
    summary: { clocks: clocks.length, hourGrids: grids.length, frequencyRules: frequencyRules.length },
    clocks, frequencyRules, hourGrids: grids,
    normalizedGrids: grids.map((grid) => ({ line: grid.line, clocks: flattenGrid(grid) })),
    scheduleText,
  };
}

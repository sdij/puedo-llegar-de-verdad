// Parámetros compartibles de la UI: serialización y restauración sin DOM,
// testeables en Node. Los selects solo aceptan opciones existentes; hora y
// números se validan por formato para no propagar basura al hash ni romper
// el arranque con un enlace compartido (los <input> no tienen .options).
export const SHARE_FIELDS = [
  ["o", "t-origin"], ["d", "t-dest"], ["day", "t-day"], ["season", "t-season"], ["t", "t-time"], ["dur", "t-dur"], ["m", "t-margin"],
  ["so", "s-origin"], ["sc", "s-case"], ["sp", "s-pref"],
  ["co", "c-origin"], ["cp", "c-phase"], ["cg", "c-grade"], ["ck", "c-alone"], ["cf", "c-pref"],
];

// Valores por defecto de los controles de transporte al limpiar. "" en t-origin
// significa "primera opción" (los selects de origen se pueblan desde los datos).
export const DEFAULT_TRANSPORT_CONTROLS = {
  "t-origin": "",
  "t-dest": "fjd",
  "t-day": "laborable",
  "t-season": "oct-jun",
  "t-time": "10:00",
  "t-dur": "60",
  "t-margin": "15",
};

// Defaults de todos los controles compartibles ("" = primera opción del select).
export const DEFAULT_CONTROLS = {
  ...DEFAULT_TRANSPORT_CONTROLS,
  "s-origin": "",
  "s-case": "",
  "s-pref": "equilibrio",
  "c-origin": "",
  "c-phase": "sin-solicitar",
  "c-grade": "desconocido",
  "c-alone": "1",
  "c-pref": "no-sabe",
};

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export const VERDICT_LABELS = { "llegas-y-vuelves": "Llegas y vuelves", "ida-verificada": "Llegas; vuelta por verificar",
  "ida-parcial": "Salida verificada; llegada estimada",
  "sin-vuelta": "Llegas; sin vuelta verificada", "no-llegas": "No llegas con el margen pedido", "por-verificar": "Por verificar" };
export const CONFIDENCE_LABELS = { verificado: "horario verificado", parcial: "parcial: salida verificada y llegada estimada",
  estimado: "estimación orientativa", "por-verificar": "por verificar" };

export function shareWindowLabel(w) {
  const prefix = w.dayOffset === -1 ? "día anterior " : w.dayOffset === 1 ? "día siguiente " : "";
  return `${prefix}${w.from}–${w.to}`;
}

export function buildShareText(r, inputs, url) {
  return [
    r.headline,
    `Resultado: ${VERDICT_LABELS[r.verdict] ?? r.verdict}`,
    `Fiabilidad: ${CONFIDENCE_LABELS[r.scheduleConfidence] ?? r.scheduleConfidence}${r.departureWindow ? ` · salida orientativa ${shareWindowLabel(r.departureWindow)}` : ""}`,
    `Ruta: ${r.route} · ≈${r.oneWayMin} min por trayecto (${r.oneWayRange[0]}-${r.oneWayRange[1]}), ${r.transfers} transbordo(s).`,
    `Debo estar a las ${inputs.arriveBy} (cita de ${inputs.durationMin} min, margen ${inputs.marginMin} min).`,
    `Verificado con ¿Puedo llegar de verdad? ${url}`,
  ].join("\n");
}

export function buildShareParams(values) {
  const params = new URLSearchParams();
  for (const [key, id] of SHARE_FIELDS) params.set(key, String(values[id] ?? ""));
  return params;
}

// resolve(id) devuelve el elemento real o simulado {options? iterable, type?, value, max?, checked?}.
// Devuelve la lista de ids restaurados; nunca lanza con valores inválidos.
export function applyShareParams(params, resolve) {
  const applied = [];
  for (const [key, id] of SHARE_FIELDS) {
    const value = params.get(key);
    if (!value) continue;
    const el = resolve(id);
    if (!el) continue;
    if (el.options != null) {
      if ([...el.options].some((o) => o && o.value === value)) { el.value = value; applied.push(id); }
    } else if (el.type === "time") {
      if (TIME_RE.test(value)) { el.value = value; applied.push(id); }
    } else if (el.type === "number") {
      const n = Number(value);
      const max = el.max === undefined || el.max === "" ? Infinity : Number(el.max);
      if (Number.isFinite(n) && n >= 0 && n <= max) { el.value = String(n); applied.push(id); }
    } else if (el.type === "checkbox") {
      if (value === "1" || value === "0") { el.checked = value === "1"; applied.push(id); }
    }
  }
  return applied;
}
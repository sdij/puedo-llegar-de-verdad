// Validación de esquema, rangos y cobertura antes de promover datos nuevos.
// Uso: node scripts/validate.mjs [directorio]  (por defecto data/current)
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = process.argv[2] ? path.resolve(process.argv[2]) : path.join(root, "data/current");
const errors = [];
const read = async (n) => JSON.parse(await readFile(path.join(dir, n), "utf8"));

// Cobertura esperada configurable (config/coverage.json); sin archivo, valores por defecto.
const EXPECTED = { origins: 10, corridors: 28, lineTables: 22, matrixTables: 12, pdfSources: 18, cases: 8, hospitals: 12 };
try {
  const coverage = JSON.parse(await readFile(path.join(root, "config/coverage.json"), "utf8"));
  for (const key of ["origins", "corridors", "lineTables", "matrixTables", "pdfSources"])
    if (Number.isInteger(coverage?.transporte?.[key])) EXPECTED[key] = coverage.transporte[key];
  if (Number.isInteger(coverage?.salud?.cases)) EXPECTED.cases = coverage.salud.cases;
  if (Number.isInteger(coverage?.salud?.hospitals)) EXPECTED.hospitals = coverage.salud.hospitals;
} catch { /* sin configuración: se usan los valores por defecto */ }
const manifest = await read("manifest.json").catch((e) => { errors.push(`manifest: ${e.message}`); return null; });
const t = await read("transporte.json").catch((e) => { errors.push(`transporte: ${e.message}`); return null; });
const s = await read("salud.json").catch((e) => { errors.push(`salud: ${e.message}`); return null; });
const c = await read("cuidados.json").catch((e) => { errors.push(`cuidados: ${e.message}`); return null; });

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isText = (v) => typeof v === "string" && v.trim().length > 0;
const isNum = (v, min = -Infinity, max = Infinity) => typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
const isInt = (v, min = 0, max = Infinity) => Number.isInteger(v) && v >= min && v <= max;
const isDate = (v) => {
  if (!isText(v) || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [year, month, day] = v.split("-").map(Number);
  if (month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return day <= daysInMonth;
};
const isUrl = (v) => isText(v) && /^https?:\/\//.test(v);
const clockMinutes = (token) => {
  const m = /^(\d{1,2}):(\d{2})[a-z]?$/.exec(String(token).trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 24 || min > 59 || (h === 24 && min !== 0)) return null;
  return h * 60 + min;
};
const checkClockList = (label, value, separator = " ") => {
  if (typeof value !== "string") { errors.push(`${label}: debe ser texto`); return; }
  for (const token of value.split(separator).filter(Boolean)) {
    if (token === "-") continue;
    if (clockMinutes(token) === null) errors.push(`${label}: hora inválida ${token}`);
  }
};
const checkMeta = (label, meta) => {
  if (!isObj(meta)) { errors.push(`${label}.meta: falta`); return; }
  if (!isDate(meta.dataDate)) errors.push(`${label}.meta.dataDate inválida`);
  if (!isText(meta.source)) errors.push(`${label}.meta.source falta`);
  if (meta.checkedOn !== undefined && !isText(meta.checkedOn)) errors.push(`${label}.meta.checkedOn inválido`);
  if (meta.cut !== undefined && !isText(meta.cut)) errors.push(`${label}.meta.cut inválido`);
  if (meta.stale !== undefined && typeof meta.stale !== "boolean") errors.push(`${label}.meta.stale debe ser booleano`);
};
const checkNotice = (label, notice) => {
  if (!isObj(notice)) { errors.push(`${label}: falta`); return; }
  if (!isText(notice.text)) errors.push(`${label}: falta text`);
  if (!isText(notice.source)) errors.push(`${label}: falta source`);
  if (!isUrl(notice.url)) errors.push(`${label}: URL inválida`);
  if (!isDate(notice.dataDate)) errors.push(`${label}.dataDate inválida`);
  if (!isDate(notice.validFrom)) errors.push(`${label}.validFrom inválida`);
};
const checkScheduleTable = (label, table, requiredKeys = []) => {
  if (!isObj(table)) { errors.push(`${label}: falta`); return; }
  for (const key of requiredKeys) if (!(key in table)) errors.push(`${label}: falta ${key}`);
  for (const [key, list] of Object.entries(table)) {
    if (!Array.isArray(list)) { errors.push(`${label}.${key}: debe ser lista`); continue; }
    let prev = -1;
    for (const v of list) {
      if (!isNum(v, 0, 1440)) errors.push(`${label}.${key}: minuto inválido`);
      if (isNum(v, 0, 1440) && v < prev) errors.push(`${label}.${key}: horas desordenadas`);
      if (isNum(v, 0, 1440)) prev = v;
    }
  }
};

if (manifest) {
  if (!["ok", "stale"].includes(manifest.status)) errors.push("manifest: status inválido");
  const versionMatch = typeof manifest.version === "string" ? /^(\d{4}-\d{2}-\d{2})(?:\.(\d+))?$/.exec(manifest.version) : null;
  if (!versionMatch || !isDate(versionMatch[1])) errors.push("manifest: version inválida");
  if (manifest.generatedAt !== undefined && !isDate(manifest.generatedAt)) errors.push("manifest: generatedAt inválida");
  for (const layer of ["transporte", "salud", "cuidados"]) {
    const l = manifest.layers?.[layer];
    if (!l?.dataDate || !l?.source) errors.push(`manifest.${layer}: falta dataDate/source`);
    if (l && !isDate(l.dataDate)) errors.push(`manifest.${layer}: dataDate inválida`);
    if (l && typeof l.stale !== "boolean") errors.push(`manifest.${layer}: stale debe ser booleano`);
    if (l?.stale && !isText(l.staleReason)) errors.push(`manifest.${layer}: stale sin staleReason`);
    if (l?.staleReason && !l?.stale) errors.push(`manifest.${layer}: staleReason sin stale`);
  }
  const anyStale = Object.values(manifest.layers ?? {}).some((l) => l?.stale);
  if (manifest.status !== (anyStale ? "stale" : "ok")) errors.push("manifest: status incoherente con layers.stale");
}

if (t) {
  checkMeta("transporte", t.meta);
  checkNotice("transporte.notices.holidays", t.notices?.holidays);
  if (!isObj(t.origins) || Object.keys(t.origins).length !== EXPECTED.origins) errors.push(`transporte: deben ser ${EXPECTED.origins} orígenes`);
  else {
    for (const [id, origin] of Object.entries(t.origins)) {
      if (!isObj(origin) || !isText(origin.name) || !isText(origin.municipality) || !Array.isArray(origin.destinations) || !origin.destinations.length)
        errors.push(`transporte.origins.${id}: estructura inválida`);
      if (!isObj(origin.care) || !isText(origin.care.entity) || !isText(origin.care.detail) || !isText(origin.care.phone) || !isUrl(origin.care.url))
        errors.push(`transporte.origins.${id}.care: estructura inválida`);
      for (const dest of origin.destinations ?? []) {
        if (!t.interchanges?.[dest] && !t.originLines?.[id]?.[dest])
          errors.push(`transporte.origins.${id}: destino desconocido ${dest}`);
      }
    }
  }
  if (!isObj(t.interchanges) || Object.keys(t.interchanges).length === 0) errors.push("transporte: sin intercambiadores");
  for (const [id, v] of Object.entries(t.interchanges ?? {})) {
    if (!isText(v?.name) || !isText(v?.detail) || !isText(v?.lines)) errors.push(`transporte.interchanges.${id}: estructura inválida`);
  }
  if (!isObj(t.originLines)) errors.push("transporte.originLines: falta");
  else {
    for (const id of Object.keys(t.origins ?? {})) {
      if (!isObj(t.originLines[id]) || Object.keys(t.originLines[id]).length === 0) errors.push(`transporte.originLines.${id}: falta`);
    }
    for (const [id, lines] of Object.entries(t.originLines)) {
      for (const [dest, line] of Object.entries(lines ?? {})) {
        if (!isText(line)) errors.push(`transporte.originLines.${id}.${dest}: línea inválida`);
      }
    }
  }
  if (!Array.isArray(t.pdfSources) || t.pdfSources.length === 0) errors.push("transporte: sin pdfSources");
  else if (t.pdfSources.length !== EXPECTED.pdfSources) errors.push(`transporte.pdfSources: deben ser ${EXPECTED.pdfSources} fuentes`);
  const pdfIds = new Set();
  for (const src of t.pdfSources ?? []) {
    if (!isText(src.id) || !isText(src.label)) errors.push("transporte.pdfSources: falta id/label");
    if (pdfIds.has(src.id)) errors.push(`transporte.pdfSources ${src.id}: duplicado`);
    pdfIds.add(src.id);
    if (!/^https:\/\/www\.crtm\.es\//.test(src.url ?? "")) errors.push(`transporte.pdfSources ${src.id}: URL no oficial`);
    if (!/^[a-f0-9]{64}$/.test(src.sha256 ?? "")) errors.push(`transporte.pdfSources ${src.id}: sha256 inválido`);
    if (!isInt(src.size, 1)) errors.push(`transporte.pdfSources ${src.id}: tamaño inválido`);
  }
  checkScheduleTable("transporte.schedules.cercedaMoncloa672", t.schedules?.cercedaMoncloa672,
    ["laborable:oct-jun", "laborable:jul-sep", "laborable:agosto", "sabado", "domingo"]);
  checkScheduleTable("transporte.schedules.cercedaMoncloa672A", t.schedules?.cercedaMoncloa672A,
    ["laborable:oct-jun", "laborable:jul-sep", "laborable:agosto", "sabado", "domingo"]);
  checkScheduleTable("transporte.schedules.moncloaCerceda672", t.schedules?.moncloaCerceda672,
    ["laborable:oct-jun", "laborable:jul-sep", "laborable:agosto", "sabado", "domingo"]);
  checkScheduleTable("transporte.schedules.moncloaCerceda672A", t.schedules?.moncloaCerceda672A,
    ["laborable:oct-jun", "laborable:jul-sep", "laborable:agosto", "sabado", "domingo"]);
  for (const key of ["colmenarCollado720", "colladoColmenar720"]) {
    const table = t.schedules?.[key];
    if (!isObj(table)) { errors.push(`transporte.schedules.${key}: falta`); continue; }
    for (const [day, rows] of Object.entries(table)) {
      if (!Array.isArray(rows)) { errors.push(`transporte.schedules.${key}.${day}: debe ser lista`); continue; }
      for (const row of rows) {
        if (!isObj(row) || !isNum(row.dep, 0, 1440) || typeof row.note !== "string")
          errors.push(`transporte.schedules.${key}.${day}: expedición inválida`);
      }
    }
  }
  if (!isObj(t.schedules?.lines) || Object.keys(t.schedules.lines).length === 0) errors.push("transporte.schedules.lines: falta");
  else if (Object.keys(t.schedules.lines).length !== EXPECTED.lineTables) errors.push(`transporte.schedules.lines: deben ser ${EXPECTED.lineTables} tablas`);
  for (const [line, days] of Object.entries(t.schedules?.lines ?? {})) {
    if (!isObj(days)) { errors.push(`transporte.schedules.lines.${line}: estructura inválida`); continue; }
    if (!isObj(days.laborable)) errors.push(`transporte.schedules.lines.${line}.laborable: falta`);
    for (const season of ["oct-jun", "jul-sep", "agosto"])
      checkClockList(`transporte.schedules.lines.${line}.laborable.${season}`, days.laborable?.[season]);
    for (const day of ["sabado", "domingo"]) checkClockList(`transporte.schedules.lines.${line}.${day}`, days[day]);
  }
  if (!isObj(t.schedules?.matrixLines) || Object.keys(t.schedules.matrixLines).length === 0) errors.push("transporte.schedules.matrixLines: falta");
  else if (Object.keys(t.schedules.matrixLines).length !== EXPECTED.matrixTables) errors.push(`transporte.schedules.matrixLines: deben ser ${EXPECTED.matrixTables} tablas`);
  for (const [line, days] of Object.entries(t.schedules?.matrixLines ?? {})) {
    if (!isObj(days)) { errors.push(`transporte.schedules.matrixLines.${line}: estructura inválida`); continue; }
    for (const day of ["laborable", "finde"]) {
      if (typeof days[day] !== "string") { errors.push(`transporte.schedules.matrixLines.${line}.${day}: debe ser texto`); continue; }
      for (const row of days[day].split(";").filter(Boolean)) {
        for (const token of row.split(",")) {
          if (token !== "-" && clockMinutes(token) === null) errors.push(`transporte.schedules.matrixLines.${line}.${day}: hora inválida ${token}`);
        }
      }
    }
  }
  if (!isObj(t.gatewayTravel)) errors.push("transporte.gatewayTravel: falta");
  else {
    for (const id of Object.keys(t.origins ?? {}).filter((id) => id !== "cerceda")) {
      const g = t.gatewayTravel[id];
      if (!isObj(g) || Object.keys(g).length === 0) { errors.push(`transporte.gatewayTravel.${id}: falta`); continue; }
      for (const [gw, v] of Object.entries(g)) {
        if (!isObj(v) || !isNum(v.min, 1) || !isInt(v.transfers, 0, 10) || !isText(v.route))
          errors.push(`transporte.gatewayTravel.${id}.${gw}: estructura inválida`);
      }
    }
  }
  if (!isObj(t.onwardTravel)) errors.push("transporte.onwardTravel: falta");
  else for (const [gw, entries] of Object.entries(t.onwardTravel)) {
    if (!isObj(entries)) { errors.push(`transporte.onwardTravel.${gw}: estructura inválida`); continue; }
    for (const [hospital, v] of Object.entries(entries)) {
      if (!isObj(v) || !isNum(v.min, -60, 600) || !isInt(v.transfers, 0, 10) || !isNum(v.gap, 0) || !isNum(v.uncertainty, 0) || !isText(v.route))
        errors.push(`transporte.onwardTravel.${gw}.${hospital}: estructura inválida`);
    }
  }
  if (!isObj(t.cercedaHospitalTravel)) errors.push("transporte.cercedaHospitalTravel: falta");
  else for (const [hospital, v] of Object.entries(t.cercedaHospitalTravel)) {
    if (!isObj(v) || !isText(v.route) || !isText(v.arrivalStop) || !isText(v.criticalText) || !isText(v.firstArrivalText) || !isText(v.lastReturnText) || !isText(v.forTenText)
      || !isNum(v.oneWayMin, 1) || !isNum(v.walkMin, 0) || !isInt(v.transfers, 0, 10) || !isNum(v.criticalGapMin, 0)
      || !Array.isArray(v.oneWayRange) || v.oneWayRange.length !== 2 || !isNum(v.oneWayRange[0], 0) || !isNum(v.oneWayRange[1], 0) || v.oneWayRange[0] > v.oneWayRange[1]
      || !["verificado", "verificado-poco-razonable"].includes(v.status))
      errors.push(`transporte.cercedaHospitalTravel.${hospital}: estructura inválida`);
  }
  if (t.defaults !== undefined) {
    const d = t.defaults;
    if (!isObj(d)) errors.push("transporte.defaults: debe ser objeto");
    else {
      for (const [key, min, max] of [["defaultWalkMin", 0, 60],
        ["unverifiedOneWayMin", 1, 600], ["directPreferenceMin", 0, 120]]) {
        if (d[key] !== undefined && !isNum(d[key], min, max)) errors.push(`transporte.defaults.${key}: fuera de rango`);
      }
      if (d.interchangeTemplate !== undefined) {
        const it = d.interchangeTemplate;
        if (!isObj(it) || !isNum(it.oneWayMin, 1, 600) || !Array.isArray(it.oneWayRange) || it.oneWayRange.length !== 2
          || !isNum(it.oneWayRange[0], 0) || !isNum(it.oneWayRange[1], 0) || it.oneWayRange[0] > it.oneWayRange[1]
          || !isNum(it.criticalGapMin, 0, 240)) errors.push("transporte.defaults.interchangeTemplate: estructura inválida");
      }
    }
  }
  if (t.directHospitalGateways !== undefined) {
    if (!isObj(t.directHospitalGateways)) errors.push("transporte.directHospitalGateways: debe ser objeto");
    else {
      const gatewayKeys = new Set(Object.values(t.gatewayTravel ?? {})
        .flatMap((g) => (isObj(g) ? Object.keys(g) : [])));
      for (const [hospital, key] of Object.entries(t.directHospitalGateways)) {
        if (!isText(key)) errors.push(`transporte.directHospitalGateways.${hospital}: clave de gateway inválida`);
        else if (gatewayKeys.size && !gatewayKeys.has(key)) errors.push(`transporte.directHospitalGateways.${hospital}: gateway ${key} no existe en gatewayTravel`);
        if (isObj(s?.hospitals) && !s.hospitals[hospital]) errors.push(`transporte.directHospitalGateways.${hospital}: hospital desconocido`);
      }
    }
  }
  if (!Array.isArray(t.corridors)) errors.push("transporte.corridors: falta");
  else {
    if (t.corridors.length !== EXPECTED.corridors) errors.push(`transporte.corridors: deben ser ${EXPECTED.corridors} corredores`);
    const corridorIds = new Set();
    const corridorCoverage = new Map();
    const checkMatrixShape = (label, m) => {
      if (!isObj(m) || !isInt(m.depCol, 0, 20) || !isInt(m.arrCol, 0, 20))
        errors.push(`${label}.matrix: debe tener depCol/arrCol enteros`);
    };
    const checkEntries = (label, list, side) => {
      if (!Array.isArray(list) || !list.length) { errors.push(`${label}.${side}: debe ser lista no vacía`); return false; }
      let needsRide = false;
      for (const e of list) {
        if (!isObj(e) || !isText(e.table) || !isText(e.line)) {
          errors.push(`${label}.${side}: entrada inválida (table/line)`);
          continue;
        }
        if (e.direct !== undefined && typeof e.direct !== "boolean")
          errors.push(`${label}.${side}.${e.line}: direct debe ser booleano`);
        if (e.matrix !== undefined) {
          checkMatrixShape(`${label}.${side}.${e.line}`, e.matrix);
          if (!t.schedules?.matrixLines?.[e.table]) errors.push(`${label}.${side}: tabla matricial inexistente ${e.table}`);
        } else {
          needsRide = true;
          if (!t.schedules?.[e.table] && !t.schedules?.lines?.[e.table])
            errors.push(`${label}.${side}: tabla inexistente ${e.table}`);
        }
      }
      return needsRide;
    };
    const checkDestSubset = (label, field, value, allowEmpty = false) => {
      if (!Array.isArray(value) || (!allowEmpty && !value.length) || !value.every(isText)) {
        errors.push(`${label}.${field}: lista inválida`);
        return;
      }
      for (const d of value) if (!corridor.destinations.includes(d))
        errors.push(`${label}.${field}.${d}: destino no cubierto`);
    };
    let corridor = null;
    for (const [i, c] of t.corridors.entries()) {
      const label = `transporte.corridors[${i}]`;
      corridor = c;
      if (!isObj(c) || !isText(c.id) || !isText(c.origin) || !Array.isArray(c.destinations) || !c.destinations.length || !c.destinations.every(isText)) {
        errors.push(`${label}: estructura inválida`);
        continue;
      }
      if (corridorIds.has(c.id)) errors.push(`${label}: id duplicado ${c.id}`);
      corridorIds.add(c.id);
      for (const d of c.destinations) {
        const key = `${c.origin}→${d}`;
        if (corridorCoverage.has(key)) errors.push(`${label}: ${key} ya cubierto por ${corridorCoverage.get(key)}`);
        else corridorCoverage.set(key, c.id);
      }
      if (!t.origins?.[c.origin]) errors.push(`${label}: origen desconocido ${c.origin}`);
      for (const d of c.destinations) {
        if (!t.interchanges?.[d] && !t.originLines?.[c.origin]?.[d] && !s?.hospitals?.[d])
          errors.push(`${label}: destino desconocido ${d}`);
      }
      if (c.route !== undefined && !isText(c.route)) errors.push(`${label}.route: debe ser texto`);
      if (c.onwardKey !== undefined) {
        if (!isText(c.onwardKey)) errors.push(`${label}.onwardKey: debe ser texto`);
        else if (!isObj(t.onwardTravel?.[c.onwardKey])) errors.push(`${label}.onwardKey: intercambiador desconocido ${c.onwardKey}`);
      }
      if (c.returnDestinations !== undefined) checkDestSubset(label, "returnDestinations", c.returnDestinations, true);
      if (c.zeroWalkDestinations !== undefined) checkDestSubset(label, "zeroWalkDestinations", c.zeroWalkDestinations);
      if (c.arrivalAdjust !== undefined) {
        if (!isObj(c.arrivalAdjust)) errors.push(`${label}.arrivalAdjust: debe ser objeto`);
        else for (const [d, v] of Object.entries(c.arrivalAdjust)) {
          if (!c.destinations.includes(d)) errors.push(`${label}.arrivalAdjust.${d}: destino no cubierto por el corredor`);
          if (!isNum(v, -60, 60)) errors.push(`${label}.arrivalAdjust.${d}: ajuste fuera de rango`);
        }
      }
      if (c.returnOffset !== undefined) {
        if (!isObj(c.returnOffset)) errors.push(`${label}.returnOffset: debe ser objeto`);
        else for (const [d, v] of Object.entries(c.returnOffset)) {
          if (!c.destinations.includes(d)) errors.push(`${label}.returnOffset.${d}: destino no cubierto por el corredor`);
          if (!isNum(v, -120, 120)) errors.push(`${label}.returnOffset.${d}: ajuste fuera de rango`);
        }
      }
      if (c.rideMin !== undefined && !isNum(c.rideMin, 1, 300)) errors.push(`${label}.rideMin: fuera de rango`);
      if (c.matrix !== undefined) {
        if (!isText(c.matrix) || !t.schedules?.matrixLines?.[c.matrix]) errors.push(`${label}.matrix: tabla inexistente`);
        if (!isText(c.line)) errors.push(`${label}.line: falta`);
        if (c.matrixColumns !== undefined) checkMatrixShape(label, c.matrixColumns);
        if (c.returnMatrix !== undefined && (!isText(c.returnMatrix) || !t.schedules?.matrixLines?.[c.returnMatrix]))
          errors.push(`${label}.returnMatrix: tabla inexistente`);
        if (c.returnMatrixColumns !== undefined) checkMatrixShape(label, c.returnMatrixColumns);
      } else {
        let needsRide = false;
        if (c.outbound === undefined) errors.push(`${label}.outbound: falta`);
        else needsRide = checkEntries(label, c.outbound, "outbound") || needsRide;
        if (c.return !== undefined) needsRide = checkEntries(label, c.return, "return") || needsRide;
        if (needsRide && !isNum(c.rideMin, 1, 300)) errors.push(`${label}.rideMin: obligatorio y fuera de rango`);
      }
    }
  }
}

if (s) {
  checkMeta("salud", s.meta);
  checkNotice("salud.notices.guarantee180", s.notices?.guarantee180);
  if (!isObj(s.cases) || Object.keys(s.cases).length !== EXPECTED.cases) errors.push(`salud: deben ser ${EXPECTED.cases} casos`);
  for (const [id, v] of Object.entries(s.cases ?? {})) {
    if (!isObj(v) || !["consulta", "prueba", "cirugia"].includes(v.type) || !isText(v.name) || typeof v.guarantee180 !== "boolean")
      errors.push(`salud.cases.${id}: estructura inválida`);
  }
  if (!isObj(s.hospitals) || Object.keys(s.hospitals).length !== EXPECTED.hospitals) errors.push(`salud: deben ser ${EXPECTED.hospitals} hospitales`);
  for (const [id, v] of Object.entries(s.hospitals ?? {})) {
    if (!isObj(v) || !isText(v.name) || typeof v.travelVerified !== "boolean") errors.push(`salud.hospitals.${id}: estructura inválida`);
  }
  if (!Array.isArray(s.waits) || s.waits.length === 0) errors.push("salud: sin demoras");
  const seen = new Set();
  for (const r of s.waits ?? []) {
    if (!isObj(r) || !isText(r.healthCase) || !isText(r.hospital)) { errors.push("salud.waits: registro inválido"); continue; }
    const key = `${r.healthCase}/${r.hospital}`;
    if (seen.has(key)) errors.push(`salud.waits ${key}: duplicado`);
    seen.add(key);
    if (!isNum(r.meanWaitDays, 0, 1500)) errors.push(`salud.waits ${key}: demora fuera de rango`);
    if (!isInt(r.patients, 0, 2000000)) errors.push(`salud.waits ${key}: pacientes fuera de rango`);
    if (!s.cases?.[r.healthCase]) errors.push(`salud.waits: caso desconocido ${r.healthCase}`);
    if (!s.hospitals?.[r.hospital]) errors.push(`salud.waits: hospital desconocido ${r.hospital}`);
  }
  for (const healthCase of Object.keys(s.cases ?? {}))
    for (const hospital of Object.keys(s.hospitals ?? {}))
      if (!seen.has(`${healthCase}/${hospital}`)) errors.push(`salud.waits: falta ${healthCase}/${hospital}`);
  if (t && isObj(s.hospitals))
    for (const hospital of Object.keys(s.hospitals))
      if (!t.cercedaHospitalTravel?.[hospital]) errors.push(`transporte.cercedaHospitalTravel: falta hospital ${hospital}`);
}

if (c) {
  checkMeta("cuidados", c.meta);
  checkNotice("cuidados.notices.applicationDeadline", c.notices?.applicationDeadline);
  if (!Array.isArray(c.waitingLists) || c.waitingLists.length === 0) errors.push("cuidados: sin listas de espera");
  const waitIds = new Set();
  for (const l of c.waitingLists ?? []) {
    if (!isObj(l) || !isText(l.id) || !isText(l.label)) errors.push("cuidados.waitingLists: falta id/label");
    if (isObj(l) && waitIds.has(l.id)) errors.push(`cuidados.waitingLists ${l.id}: duplicado`);
    if (isObj(l)) waitIds.add(l.id);
    if (!isInt(l?.people, 0, 500000)) errors.push(`cuidados.waitingLists ${l?.id}: fuera de rango`);
  }
  if (!isObj(c.amounts) || Object.keys(c.amounts).length === 0) errors.push("cuidados.amounts: falta");
  for (const [k, grades] of Object.entries(c.amounts ?? {})) {
    if (!isObj(grades) || Object.keys(grades).length === 0) { errors.push(`cuidados.amounts.${k}: estructura inválida`); continue; }
    for (const [g, v] of Object.entries(grades)) {
      if (!isObj(v) || !isNum(v.min, 0, 20000) || !isNum(v.max, 0, 20000) || v.max < v.min)
        errors.push(`cuidados.amounts ${k}/${g}: rango inválido`);
    }
  }
  if (!isObj(c.homeHelpHours) || Object.keys(c.homeHelpHours).length === 0) errors.push("cuidados.homeHelpHours: falta");
  for (const [grade, v] of Object.entries(c.homeHelpHours ?? {})) {
    if (!isObj(v) || !Array.isArray(v.intensive) || v.intensive.length !== 2
      || !isNum(v.intensive[0], 0) || !isNum(v.intensive[1], 0) || v.intensive[0] > v.intensive[1]
      || !(v.nonIntensiveMax === null || isNum(v.nonIntensiveMax, 0)))
      errors.push(`cuidados.homeHelpHours.${grade}: estructura inválida`);
  }
  const centerSeen = new Set();
  const centerKey = (center) => `${center.name}|${center.town}`.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("es");
  const checkCenters = (label, list, required) => {
    if (!Array.isArray(list)) { errors.push(`${label}: falta la lista`); return; }
    if (required && list.length === 0) { errors.push("cuidados: sin centros"); return; }
    for (const center of list) {
      if (!isObj(center) || !isText(center.name) || !isText(center.town) || !isText(center.type) || !isText(center.funding)
        || !isText(center.address) || !(center.phone === null || isText(center.phone)) || !isText(center.travel) || !isText(center.travelStatus) || !isUrl(center.url)) {
        errors.push(`${label}: estructura inválida`);
        continue;
      }
      const key = centerKey(center);
      if (centerSeen.has(key)) errors.push(`${label}: duplicado ${center.name} (${center.town})`);
      centerSeen.add(key);
    }
  };
  checkCenters("cuidados.centers", c.centers, true);
  checkCenters("cuidados.privateCenters", c.privateCenters, false);
  if (!Array.isArray(c.corridors) || c.corridors.length === 0) errors.push("cuidados.corridors: falta");
  for (const row of c.corridors ?? []) {
    if (!Array.isArray(row) || row.length !== 4 || !isText(row[0]) || !isText(row[1]) || !isNum(row[2], 1) || !isText(row[3]))
      errors.push("cuidados.corridors: fila inválida");
    if (isObj(t?.origins) && row?.[0] && !t.origins[row[0]]) errors.push(`cuidados.corridors: origen desconocido ${row[0]}`);
    if (isObj(t?.origins) && row?.[1] && !t.origins[row[1]]) errors.push(`cuidados.corridors: destino desconocido ${row[1]}`);
  }
  if (!isObj(c.nearbyTowns)) errors.push("cuidados: falta nearbyTowns");
  else {
    const centerTowns = new Set((c.centers ?? []).map((x) => x?.town).filter(isText));
    for (const [originId, towns] of Object.entries(c.nearbyTowns)) {
      if (!Array.isArray(towns) || !towns.length || !towns.every(isText)) { errors.push(`cuidados.nearbyTowns.${originId}: lista de pueblos inválida`); continue; }
      if (isObj(t?.origins) && !t.origins[originId]) errors.push(`cuidados.nearbyTowns.${originId}: origen desconocido`);
      for (const town of towns) if (!centerTowns.has(town)) errors.push(`cuidados.nearbyTowns.${originId}: ${town} sin centros en cuidados.centers`);
    }
    if (isObj(t?.origins)) for (const originId of Object.keys(t.origins))
      if (!Array.isArray(c.nearbyTowns[originId])) errors.push(`cuidados.nearbyTowns: falta el origen ${originId}`);
  }
}

if (errors.length) { console.error("VALIDACIÓN FALLIDA:\n- " + errors.join("\n- ")); process.exit(1); }
console.log(`Datos válidos en ${dir} (versión ${manifest?.version ?? "?"})`);

// Motor de cálculo compartido (navegador y tests). Sin dependencias.
// Los datos vienen de data/current/*.json, extraídos de la beta verificada
// el 21-12-2026. Este módulo no inventa horarios: cuando no hay expedición
// concreta verificada, devuelve una estimación orientativa y el veredicto
// queda como "por-verificar".
export const fmt = (min) => {
  const total = ((Math.round(Number(min)) % 1440) + 1440) % 1440;
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
};
export const parseTime = (s) => {
  const match = /^(\d{1,2}):(\d{2})[a-z]?$/.exec(String(s).trim());
  if (!match) throw new Error(`Hora inválida: ${s}. Usa formato HH:MM.`);
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (m > 59 || h > 24 || (h === 24 && m !== 0)) throw new Error(`Hora inválida: ${s}. Usa formato HH:MM.`);
  return h * 60 + m;
};
export const dur = (min) => {
  const total = Math.round(Number(min));
  return total < 60 ? `${total} min` : `${Math.floor(total / 60)} h ${String(total % 60).padStart(2, "0")} min`;
};

const DAY_LABELS = { laborable: "laborable", sabado: "sábado", domingo: "domingo/festivo" };
const SEASONS = ["oct-jun", "jul-sep", "agosto"];
const safeParse = (token) => {
  if (typeof token !== "string" || !token.trim() || token.trim() === "-") return null;
  try { return parseTime(token); } catch { return null; }
};
const clockList = (raw) => typeof raw === "string"
  ? raw.split(/[\s,;]+/).filter(Boolean).map(safeParse).filter((v) => v !== null).sort((a, b) => a - b)
  : [];
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function travelTemplate(t, origin, hospital) {
  if (origin === "cerceda" && t.cercedaHospitalTravel[hospital]) {
    const u = t.cercedaHospitalTravel[hospital];
    return { route: u.route, oneWayMin: u.oneWayMin, oneWayRange: u.oneWayRange, transfers: u.transfers,
      criticalGapMin: u.criticalGapMin, criticalText: u.criticalText, arrivalStop: u.arrivalStop,
      walkMin: u.walkMin, status: u.status, uncertaintyDays: u.uncertaintyDays ?? 0,
      firstArrivalText: u.firstArrivalText, lastReturnText: u.lastReturnText, forTenText: u.forTenText };
  }
  const g = t.gatewayTravel[origin] ?? {};
  const directKey = t.directHospitalGateways?.[hospital] ?? null;
  const options = [];
  if (directKey && g[directKey]) options.push({ ...g[directKey], gap: 45, uncertainty: 0.5 });
  for (const gw of ["moncloa", "plaza"]) {
    const leg = g[gw]; const onward = t.onwardTravel[gw]?.[hospital];
    if (leg && onward) options.push({ min: leg.min + onward.min,
      transfers: leg.transfers + onward.transfers + (leg.transfers > 0 && onward.transfers > 0 ? -1 : 0),
      route: `${leg.route} + ${onward.route}`, gap: onward.gap, uncertainty: onward.uncertainty + 0.5 });
  }
  options.sort((a, b) => a.min - b.min);
  const hasRoute = options.length > 0;
  const best = options[0] ?? { min: t.defaults?.unverifiedOneWayMin ?? 150, transfers: 3, route: "Ruta por verificar", gap: 60, uncertainty: 1 };
  const oneWay = Math.max(10, best.min);
  return { route: best.route, oneWayMin: oneWay, oneWayRange: [Math.round(oneWay * 0.9), Math.round(oneWay * 1.15)],
    transfers: best.transfers, criticalGapMin: best.gap ?? 45,
    criticalText: "El enlace o la frecuencia del tramo principal manda; confirma en CRTM.",
    arrivalStop: "Parada del hospital (verifica la exacta en CRTM)", walkMin: 5,
    status: hasRoute ? (oneWay > 120 || best.transfers >= 3 ? "verificado-poco-razonable" : "estimado") : "por-verificar",
    uncertaintyDays: best.uncertainty ?? 0.5, firstArrivalText: "Por verificar en CRTM",
    lastReturnText: "Por verificar en CRTM", forTenText: "" };
}

// Corredores con expediciones verificadas: viven en transporte.json > corridors.
// Cada dirección (outbound/return) es una lista de entradas de tabla:
// - tablas de minutos (p. ej. cercedaMoncloa672), tablas de líneas (672H2…)
// - tablas matriciales con columnas explícitas { depCol, arrCol }.
// Un corredor con onwardKey se puede componer con onwardTravel para dar una
// ida parcial: salida verificada + enlace estimado al hospital.
function findCorridor(t, origin, destination) {
  return (t.corridors ?? []).find((c) => c?.origin === origin
    && Array.isArray(c.destinations) && c.destinations.includes(destination)) ?? null;
}
function outboundEntries(c) {
  if (Array.isArray(c.outbound)) return c.outbound;
  if (c.matrix) return [{ table: c.matrix, line: c.line, matrix: c.matrixColumns ?? { depCol: 1, arrCol: 0 } }];
  return [];
}
function returnEntries(c) {
  if (Array.isArray(c.return)) return c.return;
  if (c.returnMatrix) return [{ table: c.returnMatrix, line: c.line, matrix: c.returnMatrixColumns ?? c.matrixColumns ?? { depCol: 1, arrCol: 0 } }];
  return [];
}
function corridorRideMin(corridor) {
  return corridor.rideMin ?? 58;
}
function corridorWalk(t, corridor, destination, tpl) {
  if (corridor.zeroWalkDestinations?.includes(destination)) return 0;
  return tpl.walkMin ?? t.defaults?.defaultWalkMin ?? 7;
}
function arrayTableTimes(t, table, dayType, season) {
  const tbl = t.schedules?.[table];
  if (!isObj(tbl) || Array.isArray(tbl)) return null;
  if (Array.isArray(tbl.laborable) || Array.isArray(tbl.finde)) {
    const rows = tbl[dayType === "laborable" ? "laborable" : "finde"];
    if (!Array.isArray(rows)) return [];
    return rows.map((r) => (typeof r === "number" ? r : r?.dep)).filter(Number.isFinite).sort((a, b) => a - b);
  }
  const key = dayType === "laborable" ? `laborable:${season}` : dayType;
  const rows = tbl[key];
  if (!Array.isArray(rows)) return [];
  return rows.map((r) => (typeof r === "number" ? r : r?.dep)).filter(Number.isFinite).sort((a, b) => a - b);
}
function lineTableTimes(t, table, dayType, season) {
  const tbl = t.schedules?.lines?.[table];
  if (!isObj(tbl)) return null;
  const raw = dayType === "laborable" ? tbl.laborable?.[season] : tbl[dayType];
  return clockList(raw);
}
function entryDepartures(t, corridor, entry, { direction, destination, dayType, season, tpl, onward, gatewayDest }) {
  if (entry.matrix) {
    const days = t.schedules?.matrixLines?.[entry.table];
    if (!isObj(days)) return [];
    const raw = days[dayType === "laborable" ? "laborable" : "finde"] ?? "";
    const { depCol, arrCol } = entry.matrix;
    const adjust = direction === "out" ? (corridor.arrivalAdjust?.[destination === gatewayDest ? gatewayDest : destination] ?? 0) : 0;
    const offset = direction === "return" ? (corridor.returnOffset?.[destination] ?? 0) : 0;
    const out = [];
    for (const row of String(raw).split(";").filter(Boolean)) {
      const cols = row.split(",");
      let dep = safeParse(cols[depCol]); const arrBase = safeParse(cols[arrCol]);
      if (dep === null || arrBase === null) continue;
      dep += offset;
      const arr = arrBase - adjust + (onward ? onward.min : 0);
      out.push({ line: entry.line, dep, arr, direct: entry.direct === true });
    }
    return out.sort((a, b) => a.dep - b.dep);
  }
  const times = arrayTableTimes(t, entry.table, dayType, season) ?? lineTableTimes(t, entry.table, dayType, season);
  if (times === null) return [];
  const ride = corridorRideMin(corridor);
  const offset = direction === "return" ? (corridor.returnOffset?.[destination] ?? 0) : 0;
  return times.map((dep) => {
    const depOut = dep + offset;
    const arr = direction === "out"
      ? depOut + ride + (onward ? onward.min : corridorWalk(t, corridor, destination, tpl))
      : dep + ride;
    return { line: entry.line, dep: depOut, arr, direct: entry.direct === true };
  }).sort((x, y) => x.dep - y.dep);
}

function resolveOutbound(t, origin, destination, dayType, season, tpl) {
  const direct = findCorridor(t, origin, destination);
  let corridorSeen = false;
  if (direct) {
    corridorSeen = true;
    const deps = outboundEntries(direct).flatMap((entry) =>
      entryDepartures(t, direct, entry, { direction: "out", destination, dayType, season, tpl }))
      .sort((a, b) => a.dep - b.dep);
    if (deps.length) return { mode: "full", deps, corridor: direct };
  }
  const partial = [];
  for (const corridor of t.corridors ?? []) {
    if (corridor.origin !== origin || !corridor.onwardKey) continue;
    const onward = t.onwardTravel?.[corridor.onwardKey]?.[destination];
    if (!onward) continue;
    corridorSeen = true;
    const gwDest = corridor.destinations?.includes(corridor.onwardKey)
      ? corridor.onwardKey
      : corridor.onwardKey === "plaza" ? "plaza-castilla" : corridor.onwardKey;
    for (const entry of outboundEntries(corridor)) {
      for (const dep of entryDepartures(t, corridor, entry, {
        direction: "out", destination: gwDest, dayType, season, tpl, onward, gatewayDest: gwDest,
      })) partial.push({ ...dep, partial: true, route: `${corridor.route ?? entry.line} + ${onward.route}` });
    }
  }
  if (partial.length) return { mode: "partial", deps: partial.sort((a, b) => a.dep - b.dep) };
  return { mode: "none", reason: corridorSeen ? "sin-servicio-dia" : "sin-corredor" };
}

function returnEligible(corridor, destination) {
  return corridor.returnDestinations === undefined || corridor.returnDestinations.includes(destination);
}
function resolveReturn(t, origin, destination, dayType, season, tpl) {
  const direct = findCorridor(t, origin, destination);
  if (direct && returnEligible(direct, destination)) {
    const deps = returnEntries(direct).flatMap((entry) =>
      entryDepartures(t, direct, entry, { direction: "return", destination, dayType, season, tpl }))
      .sort((a, b) => a.dep - b.dep);
    if (returnEntries(direct).length) return { deps, partial: false, corridor: direct };
  }
  for (const corridor of t.corridors ?? []) {
    if (corridor.origin !== origin || !corridor.onwardKey || !returnEligible(corridor, destination)) continue;
    const onward = t.onwardTravel?.[corridor.onwardKey]?.[destination];
    if (!onward || onward.min < 0) continue;
    const gwDest = corridor.destinations?.includes(corridor.onwardKey)
      ? corridor.onwardKey
      : corridor.onwardKey === "plaza" ? "plaza-castilla" : corridor.onwardKey;
    const entries = returnEntries(corridor);
    if (!entries.length) continue;
    const deps = entries.flatMap((entry) => entryDepartures(t, corridor, entry, {
      direction: "return", destination: gwDest, dayType, season, tpl, gatewayDest: gwDest,
    })).sort((a, b) => a.dep - b.dep);
    return { deps, partial: true, corridor, accessMin: onward.min };
  }
  return null;
}

function estimateWindow(tpl, cutoff) {
  const range = Array.isArray(tpl.oneWayRange) && tpl.oneWayRange.length === 2 ? tpl.oneWayRange : [tpl.oneWayMin, tpl.oneWayMin];
  const fromMin = cutoff - range[1];
  const toMin = cutoff - range[0];
  const dayOffsetFrom = Math.floor(fromMin / 1440);
  const dayOffsetTo = Math.floor(toMin / 1440);
  return { from: fmt(fromMin), to: fmt(toMin), fromMin, toMin,
    dayOffset: dayOffsetFrom === dayOffsetTo ? dayOffsetFrom : null };
}
function windowText(window) {
  const prefix = window.dayOffset === -1 ? "día anterior " : window.dayOffset === 1 ? "día siguiente " : "";
  return `${prefix}${window.from}–${window.to}`;
}

function validateTransportInput(data, t, { origin, destination, dayType, arriveBy, durationMin, marginMin, season }) {
  if (!t?.origins?.[origin]) throw new Error(`Origen desconocido: ${origin}`);
  const isHospital = Boolean(data.salud?.hospitals?.[destination]);
  if (!destination || (!isHospital && !t.interchanges?.[destination] && !t.originLines?.[origin]?.[destination])) {
    throw new Error(`Destino desconocido para ${origin}: ${destination}`);
  }
  if (!["laborable", "sabado", "domingo"].includes(dayType)) throw new Error(`Día no válido: ${dayType}`);
  if (!SEASONS.includes(season)) throw new Error(`Temporada no válida: ${season}. Usa oct-jun, jul-sep o agosto.`);
  if (!Number.isFinite(durationMin) || durationMin < 5 || durationMin > 720) throw new Error("La duración de la cita debe estar entre 5 y 720 minutos.");
  if (!Number.isFinite(marginMin) || marginMin < 0 || marginMin > 240) throw new Error("El margen debe estar entre 0 y 240 minutos.");
  return parseTime(arriveBy);
}

export function planTransport(data, { origin = "cerceda", destination, dayType = "laborable",
  arriveBy = "10:00", durationMin = 60, marginMin = 15, season = "oct-jun" } = {}) {
  const t = data.transporte;
  const target = validateTransportInput(data, t, { origin, destination, dayType, arriveBy, durationMin, marginMin, season });
  const isHospital = Boolean(data.salud?.hospitals?.[destination]);
  const interchange = t.defaults?.interchangeTemplate ?? {};
  const tpl = isHospital ? travelTemplate(t, origin, destination)
    : { route: t.originLines[origin]?.[destination] ?? "Ruta por verificar",
        oneWayMin: interchange.oneWayMin ?? 60, oneWayRange: interchange.oneWayRange ?? [50, 75], transfers: 0,
        criticalGapMin: interchange.criticalGapMin ?? 45,
        criticalText: "Confirma frecuencia y última vuelta en CRTM.",
        arrivalStop: t.interchanges[destination]?.detail ?? destination, walkMin: 0,
        status: "estimado", lastReturnText: "Por verificar en CRTM" };
  const holidayNotice = t.notices?.holidays;
  const cutoff = target - marginMin;
  const outbound = resolveOutbound(t, origin, destination, dayType, season, tpl);
  const hasVerifiedDepartures = outbound.mode !== "none";
  let recommended = null, exact = false, departureExact = false, estimateReason = null, departureWindow = null;

  if (hasVerifiedDepartures) {
    const ok = outbound.deps.filter((d) => d.arr <= cutoff);
    recommended = ok[ok.length - 1] ?? null;
    exact = outbound.mode === "full" && Boolean(recommended);
    departureExact = Boolean(recommended);
    // Si un directo (marcado direct: true en el corredor) sale casi a la vez
    // que la última opción, se prefiere: menos paradas y más colchón.
    const directWindow = t.defaults?.directPreferenceMin ?? 10;
    const direct = ok.filter((d) => d.direct && outbound.mode === "full" && recommended && recommended.dep - d.dep <= directWindow);
    if (direct.length) recommended = direct[direct.length - 1];
    if (!recommended) recommended = outbound.deps[0];
  } else {
    estimateReason = outbound.reason;
    const dep = cutoff - tpl.oneWayMin;
    departureWindow = estimateWindow(tpl, cutoff);
    recommended = { line: null, dep, arr: dep + tpl.oneWayMin, estimated: true };
  }

  const end = target + durationMin;
  const returnInfo = resolveReturn(t, origin, destination, dayType, season, tpl);
  const readyForReturn = end + (tpl.walkMin ?? 0) + (returnInfo?.accessMin ?? 0);
  const returnDeps = returnInfo?.deps ?? null;
  const returnCandidate = returnDeps ? returnDeps.find((d) => d.dep >= readyForReturn) : null;
  const returnVerified = Boolean(returnCandidate);
  const returnPartial = Boolean(returnVerified && returnInfo?.partial);
  const noReturn = Boolean(returnDeps && returnDeps.length && !returnCandidate);
  const firstReturn = returnVerified
    ? { line: returnCandidate.line, dep: fmt(returnCandidate.dep), arr: fmt(returnCandidate.arr), estimated: false, partial: returnPartial, available: true }
    : noReturn
      ? { line: null, dep: null, arr: null, estimated: false, available: false }
      : { line: null, dep: fmt(readyForReturn), arr: fmt(readyForReturn + tpl.oneWayMin), estimated: true, available: true };
  const poco = tpl.oneWayMin > 120 || tpl.transfers >= 3 || tpl.status === "verificado-poco-razonable";
  const missedMargin = hasVerifiedDepartures && recommended.arr > cutoff;
  const scheduleConfidence = outbound.mode === "full" ? "verificado"
    : outbound.mode === "partial" ? "parcial" : "estimado";
  const travelConfidence = outbound.mode === "full" ? "verificado"
    : outbound.mode === "partial" ? "parcial"
      : tpl.status === "por-verificar" ? "por-verificar" : "estimado";
  const verdict = missedMargin ? "no-llegas"
    : !hasVerifiedDepartures ? "por-verificar"
      : outbound.mode === "partial" && !noReturn && !returnVerified ? "ida-parcial"
        : noReturn ? "sin-vuelta"
          : returnVerified ? "llegas-y-vuelves" : "ida-verificada";
  const route = recommended?.route ?? outbound.corridor?.route ?? tpl.route;
  const depMarker = departureExact ? "" : "≈";
  const arrMarker = outbound.mode === "full" && exact ? "" : "≈";
  const dayLabel = DAY_LABELS[dayType];
  let headline;
  if (missedMargin) {
    const estimated = outbound.mode === "full" ? "" : " estimada";
    headline = recommended.arr > target
      ? `No llegas a las ${arriveBy}: la primera llegada${estimated} es ≈${fmt(recommended.arr)}`
      : `No llegas con ${marginMin} min de margen a las ${arriveBy}: la primera llegada${estimated} es ≈${fmt(recommended.arr)}`;
  } else if (!hasVerifiedDepartures) {
    const cause = estimateReason === "sin-servicio-dia"
      ? `Sin expediciones verificadas para ${dayType === "laborable" ? `laborable (${season})` : dayLabel} en este trayecto`
      : "Sin horario verificado para este trayecto";
    headline = `${cause}: salida orientativa entre ${windowText(departureWindow)} (${route}) y llegada ≈${fmt(recommended.arr)}. Confirma en CRTM.`;
  } else if (outbound.mode === "partial") {
    const tail = noReturn ? "No hay vuelta verificada tras la cita."
      : returnVerified && !returnPartial ? `Primera vuelta verificada: ${fmt(returnCandidate.dep)} (${returnCandidate.line}) → ≈${fmt(returnCandidate.arr)}.`
        : "Vuelta por verificar.";
    headline = `Salida verificada ${fmt(recommended.dep)} (${recommended.line}); llegada estimada ≈${fmt(recommended.arr)} (enlace por confirmar). ${tail}`;
  } else if (noReturn) {
    headline = `Llegas a las ${arriveBy} (salida ${depMarker}${fmt(recommended.dep)}, ${recommended.line}), pero no hay vuelta verificada tras la cita.`;
  } else if (!returnVerified) {
    headline = `Sal a las ${depMarker}${fmt(recommended.dep)} (${recommended.line}) y llegas ${arrMarker}${fmt(recommended.arr)}. Vuelta por verificar.`;
  } else if (returnPartial) {
    headline = `Sal a las ${depMarker}${fmt(recommended.dep)} (${recommended.line}) y llegas ${arrMarker}${fmt(recommended.arr)}. Primera vuelta desde el intercambiador: ${fmt(returnCandidate.dep)} (${returnCandidate.line}) → ≈${fmt(returnCandidate.arr)}.`;
  } else {
    headline = `Sal a las ${depMarker}${fmt(recommended.dep)} (${recommended.line}) y llegas ${arrMarker}${fmt(recommended.arr)}. Primera vuelta verificada: ${fmt(returnCandidate.dep)} (${returnCandidate.line}) → ≈${fmt(returnCandidate.arr)}.`;
  }

  const warnings = [
    "Sin tiempo real en interurbanos: confirma en crtm.es antes de viajar.",
    ...(!hasVerifiedDepartures
      ? [`Sin expedición verificada (${estimateReason === "sin-servicio-dia" ? "sin servicio ese día/temporada" : "trayecto sin corredor"}): la hora es orientativa y no hay veredicto firme.`]
      : []),
    ...(outbound.mode === "partial" ? ["Salida verificada; la llegada al destino es estimada desde el intercambiador: confirma el tramo final en CRTM."] : []),
    ...(hasVerifiedDepartures && !returnVerified && !noReturn ? ["La vuelta no tiene expedición verificada: la hora de vuelta es orientativa."] : []),
    ...(returnPartial ? ["La vuelta verificada sale del intercambiador: el tramo desde el destino hasta allí es estimado."] : []),
    ...(noReturn ? ["No hay vuelta verificada tras la cita: revisa la última vuelta y valora otro medio."] : []),
    ...(poco ? ["Verificado, pero poco razonable: más de ~2 h por trayecto o 3+ transbordos."] : []),
    ...(holidayNotice?.text ? [holidayNotice.text] : []),
  ];

  return {
    origin, destination, dayType, season, exact, departureExact, arrivalExact: outbound.mode === "full" && exact,
    verdict,
    headline,
    route, oneWayMin: tpl.oneWayMin, oneWayRange: tpl.oneWayRange,
    transfers: tpl.transfers, status: tpl.status, criticalGapMin: tpl.criticalGapMin,
    uncertaintyDays: tpl.uncertaintyDays ?? 0,
    arrivalStop: tpl.arrivalStop, walkMin: tpl.walkMin,
    criticalText: tpl.criticalText, pocoRazonable: poco, travelConfidence, scheduleConfidence,
    estimateReason, departureWindow,
    notices: holidayNotice ? [holidayNotice] : [],
    recommended: { line: recommended.line, dep: fmt(recommended.dep), arr: fmt(recommended.arr), estimated: Boolean(recommended.estimated) },
    returnVerified, returnPartial, noReturn,
    firstReturn,
    lastReturnText: tpl.lastReturnText ?? "Por verificar en CRTM",
    risk: tpl.criticalGapMin >= 60 ? "alto" : tpl.criticalGapMin >= 35 ? "medio" : "bajo",
    warnings,
  };
}

const WEIGHTS = { espera: { perHour: 0.8, perTransfer: 0.75, gapFactor: 0.5, longFactor: 0.5 },
  equilibrio: { perHour: 2, perTransfer: 2, gapFactor: 1, longFactor: 1 },
  viaje: { perHour: 3.5, perTransfer: 3, gapFactor: 2, longFactor: 2 } };

export function rankHealth(data, { origin = "cerceda", healthCase = "traumatologia", preference = "equilibrio" } = {}) {
  if (!data.transporte?.origins?.[origin]) throw new Error(`Origen desconocido: ${origin}`);
  if (!data.salud?.cases?.[healthCase]) throw new Error(`Caso de salud desconocido: ${healthCase}`);
  if (!Object.keys(WEIGHTS).includes(preference)) throw new Error(`Preferencia no válida: ${preference}`);
  const w = WEIGHTS[preference];
  const gapLoad = (g) => (g <= 15 ? 0 : g <= 30 ? 1 : g <= 45 ? 1.75 : g <= 60 ? 2.5 : 4) * w.gapFactor;
  const longLoad = (m) => (m > 120 ? 6 : m > 105 ? 3 : 0) * w.longFactor;
  return data.salud.waits.filter((r) => r.healthCase === healthCase).map((r) => {
    const plan = planTransport(data, { origin, destination: r.hospital });
    const load = plan.oneWayMin * 2 / 60 * w.perHour + plan.transfers * w.perTransfer
      + gapLoad(plan.criticalGapMin) + longLoad(plan.oneWayMin) + (plan.uncertaintyDays ?? 0);
    return { hospital: r.hospital, hospitalName: data.salud.hospitals[r.hospital]?.name ?? r.hospital,
      patients: r.patients, meanWaitDays: r.meanWaitDays, oneWayMin: plan.oneWayMin,
      transfers: plan.transfers, route: plan.route, status: plan.status,
      travelConfidence: plan.travelConfidence,
      travelLoadDays: Math.round(load * 10) / 10,
      score: Math.round((r.meanWaitDays + load) * 10) / 10 };
  }).sort((a, b) => a.score - b.score);
}

const CARE_PHASES = ["sin-solicitar", "solicitado", "valorado"];
const CARE_GRADES = ["desconocido", "I", "II", "III", "III+"];
const CARE_PREFERENCES = ["no-sabe", "cerca", "publica"];

export function carePlan(data, { origin = "cerceda", phase = "sin-solicitar", grade = "desconocido",
  livesAlone = true, preference = "no-sabe" } = {}) {
  if (!data.transporte?.origins?.[origin]) throw new Error(`Origen desconocido: ${origin}`);
  if (!CARE_PHASES.includes(phase)) throw new Error(`Fase no válida: ${phase}`);
  if (!CARE_GRADES.includes(grade)) throw new Error(`Grado no válido: ${grade}`);
  if (typeof livesAlone !== "boolean") throw new Error("livesAlone debe ser booleano.");
  if (!CARE_PREFERENCES.includes(preference)) throw new Error(`Preferencia no válida: ${preference}`);
  const care = data.transporte.origins[origin]?.care ?? {};
  const deadlineNotice = data.cuidados.notices?.applicationDeadline ?? null;
  const steps = [];
  const knownGrade = ["I", "II", "III", "III+"].includes(grade);
  if (phase === "sin-solicitar") {
    steps.push(`Pide cita en ${care.entity ?? "servicios sociales de tu municipio"} y solicita el reconocimiento de dependencia (trámite S13 en la sede de la Comunidad de Madrid).`);
    if (livesAlone) steps.push("Pide también teleasistencia desde el primer día: no esperes a la resolución completa.");
    steps.push("Prepara DNI, certificado de empadronamiento, informe de salud e IBAN; guarda copia de todo lo presentado.");
  } else if (phase === "solicitado") {
    if (deadlineNotice?.text) steps.push(deadlineNotice.text);
    steps.push(`Pregunta en ${care.entity ?? "servicios sociales"} por el estado del informe social y la visita de valoración.`);
  } else {
    steps.push(`Con grado reconocido${knownGrade ? ` (${grade})` : ""}, revisa el PIA: servicio o prestación concedida, lista de acceso y coste neto tras copago.`);
    steps.push("Si la situación empeora, pide revisión de grado sin esperar a la revisión ordinaria.");
  }
  if (!knownGrade && phase !== "sin-solicitar") steps.push("Si aún no tienes grado reconocido, pide que te confirmen por escrito el estado del expediente.");
  const nearby = data.cuidados.nearbyTowns?.[origin] ?? [];
  let centers = data.cuidados.centers.filter((c) => nearby.includes(c.town));
  if (preference === "cerca") {
    centers = [...centers].sort((a, b) => (a.travelStatus === "corredor-verificado" ? 0 : 1) - (b.travelStatus === "corredor-verificado" ? 0 : 1));
    steps.push("Con preferencia por centro cercano, prioriza los que tienen corredor de transporte verificado y confirma la parada exacta en CRTM.");
  } else if (preference === "publica") {
    const isPublic = (c) => /total|públic/i.test(c.funding);
    centers = [...centers].sort((a, b) => Number(isPublic(b)) - Number(isPublic(a)));
    steps.push("Con preferencia por financiación pública, ordena las opciones con plazas de financiación total o centro público y confirma plazas libres con el centro.");
  }
  const privateCenters = (data.cuidados.privateCenters ?? [])
    .map((c) => ({ ...c, inNearbyTowns: nearby.includes(c.town) }))
    .sort((a, b) => {
      if (a.inNearbyTowns !== b.inNearbyTowns) return Number(b.inNearbyTowns) - Number(a.inNearbyTowns);
      if (preference === "cerca") return (a.travelStatus === "corredor-verificado" ? 0 : 1) - (b.travelStatus === "corredor-verificado" ? 0 : 1);
      return 0;
    });
  return { entity: care.entity, detail: care.detail, phone: care.phone, url: care.url,
    phase, grade, livesAlone, preference, steps, notices: { applicationDeadline: deadlineNotice },
    waitingLists: data.cuidados.waitingLists, amounts: data.cuidados.amounts,
    homeHelpHours: data.cuidados.homeHelpHours,
    centers,
    privateCenters,
    warnings: ["No promete grado ni plaza. Las plazas libres no constan en abierto.",
      "Cuantías y copagos: orientativos según guía oficial; el importe final depende de la capacidad económica."] };
}

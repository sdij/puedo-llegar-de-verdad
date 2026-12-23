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

function travelTemplate(t, origin, hospital) {
  if (origin === "cerceda" && t.cercedaHospitalTravel[hospital]) {
    const u = t.cercedaHospitalTravel[hospital];
    return { route: u.route, oneWayMin: u.oneWayMin, oneWayRange: u.oneWayRange, transfers: u.transfers,
      criticalGapMin: u.criticalGapMin, criticalText: u.criticalText, arrivalStop: u.arrivalStop,
      walkMin: u.walkMin, status: u.status, travelConfidence: "verificado", uncertaintyDays: u.uncertaintyDays ?? 0,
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
    status: hasRoute ? (oneWay > 120 || best.transfers >= 3 ? "verificado-poco-razonable" : "verificado") : "por-verificar",
    travelConfidence: hasRoute ? "estimado" : "por-verificar",
    uncertaintyDays: best.uncertainty ?? 0.5, firstArrivalText: "Por verificar en CRTM",
    lastReturnText: "Por verificar en CRTM", forTenText: "" };
}

// Corredores con expediciones verificadas: viven en transporte.json > corridors.
// kind "list": tablas de salidas (outbound/return) con rideMin; kind "matrix":
// tabla de dobles horas (matrix + line + arrivalAdjust por destino).
function findCorridor(t, origin, destination) {
  return (t.corridors ?? []).find((c) => c?.origin === origin
    && Array.isArray(c.destinations) && c.destinations.includes(destination)) ?? null;
}

function corridorRideMin(t, corridor) {
  return corridor.rideMin ?? t.defaults?.moncloaCercedaRideMin ?? 58;
}

function corridorWalk(t, corridor, destination, tpl) {
  if (corridor.zeroWalkDestinations?.includes(destination)) return 0;
  return tpl.walkMin ?? t.defaults?.defaultWalkMin ?? 7;
}

function knownDepartures(t, origin, destination, dayType, season, tpl) {
  const corridor = findCorridor(t, origin, destination);
  if (!corridor) return null;
  if (corridor.matrix) {
    const table = t.schedules.matrixLines?.[corridor.matrix]?.[dayType === "laborable" ? "laborable" : "finde"] ?? "";
    const adjust = corridor.arrivalAdjust?.[destination] ?? t.defaults?.laPazArrivalAdjustMin ?? 0;
    return table.split(";").map((row) => row.split(",")).filter((c) => c[1] && c[1] !== "-" && c[0] !== "-")
      .map((c) => ({ line: corridor.line, dep: parseTime(c[1]), arr: parseTime(c[0]) - adjust }))
      .sort((x, y) => x.dep - y.dep);
  }
  if (!corridor.outbound?.length) return null;
  const key = dayType === "laborable" ? `laborable:${season}` : dayType;
  const rideMin = corridorRideMin(t, corridor);
  const walk = corridorWalk(t, corridor, destination, tpl);
  return corridor.outbound
    .flatMap(({ table, line }) => (t.schedules[table]?.[key] ?? []).map((dep) => ({ line, dep, arr: dep + rideMin + walk })))
    .sort((x, y) => x.dep - y.dep);
}

function knownReturnDepartures(t, origin, destination, dayType, season, tpl) {
  const corridor = findCorridor(t, origin, destination);
  if (!corridor?.return?.length) return null;
  const key = dayType === "laborable" ? `laborable:${season}` : dayType;
  const rideMin = corridorRideMin(t, corridor);
  const walk = corridorWalk(t, corridor, destination, tpl);
  return corridor.return
    .flatMap(({ table, line }) => (t.schedules[table]?.[key] ?? []).map((dep) => ({ line, dep, arr: dep + rideMin, readyMin: walk })))
    .sort((x, y) => x.dep - y.dep);
}

const SEASONS = ["oct-jun", "jul-sep", "agosto"];

function validateTransportInput(data, t, { origin, destination, dayType, arriveBy, durationMin, marginMin, season }) {
  if (!t?.origins?.[origin]) throw new Error(`Origen desconocido: ${origin}`);
  const isHospital = Boolean(data.salud?.hospitals?.[destination]);
  if (!destination || (!isHospital && !t.interchanges?.[destination] && !t.originLines?.[origin]?.[destination])) {
    throw new Error(`Destino desconocido para ${origin}: ${destination}`);
  }
  if (!["laborable", "sabado", "domingo"].includes(dayType)) throw new Error(`Día no válido: ${dayType}`);
  if (!SEASONS.includes(season)) throw new Error(`Temporada no válida: ${season}. Usa oct-jun, jul-sep o agosto.`);
  if (!Number.isFinite(durationMin) || durationMin < 0) throw new Error("La duración de la cita debe ser un número positivo.");
  if (!Number.isFinite(marginMin) || marginMin < 0) throw new Error("El margen debe ser un número positivo.");
  return parseTime(arriveBy);
}

export function planTransport(data, { origin = "cerceda", destination, dayType = "laborable",
  arriveBy = "10:00", durationMin = 60, marginMin = 15, season = "oct-jun" } = {}) {
  const t = data.transporte;
  const target = validateTransportInput(data, t, { origin, destination, dayType, arriveBy, durationMin, marginMin, season });
  const isHospital = Boolean(data.salud.hospitals[destination]);
  const interchange = t.defaults?.interchangeTemplate ?? {};
  const tpl = isHospital ? travelTemplate(t, origin, destination)
    : { route: t.originLines[origin]?.[destination] ?? "Ruta por verificar",
        oneWayMin: interchange.oneWayMin ?? 60, oneWayRange: interchange.oneWayRange ?? [50, 75], transfers: 0,
        criticalGapMin: interchange.criticalGapMin ?? 45,
        criticalText: "Confirma frecuencia y última vuelta en CRTM.",
        arrivalStop: t.interchanges[destination]?.detail ?? destination, walkMin: 0,
        status: "verificado", travelConfidence: "estimado", uncertaintyDays: 0.5, lastReturnText: "Por verificar en CRTM" };
  const holidayNotice = t.notices?.holidays;
  const cutoff = target - marginMin;
  const deps = knownDepartures(t, origin, destination, dayType, season, tpl);
  const hasVerifiedDepartures = Boolean(deps?.length);
  let recommended = null, exact = false;

  if (hasVerifiedDepartures) {
    const ok = deps.filter((d) => d.arr <= cutoff);
    recommended = ok[ok.length - 1] ?? null;
    exact = Boolean(recommended);
    // Si un directo (672A) sale casi a la vez que la última opción, se prefiere:
    // menos paradas y más colchón, como recomendaba la beta verificada.
    const directWindow = t.defaults?.directPreferenceMin ?? 10;
    const direct = ok.filter((d) => /A$/.test(d.line) && recommended && recommended.dep - d.dep <= directWindow);
    if (direct.length) recommended = direct[direct.length - 1];
    if (!recommended) recommended = deps[0];
  } else {
    const dep = cutoff - tpl.oneWayMin;
    recommended = { line: tpl.route.split(" ")[0], dep, arr: dep + tpl.oneWayMin, estimated: true };
  }

  const end = target + durationMin;
  const readyForReturn = end + (tpl.walkMin ?? 0);
  const returnDeps = knownReturnDepartures(t, origin, destination, dayType, season, tpl);
  const returnCandidate = returnDeps ? returnDeps.find((d) => d.dep >= readyForReturn) : null;
  const returnVerified = Boolean(returnCandidate);
  const noReturn = Boolean(returnDeps && !returnCandidate);
  const firstReturn = returnVerified
    ? { line: returnCandidate.line, dep: fmt(returnCandidate.dep), arr: fmt(returnCandidate.arr), estimated: false, available: true }
    : noReturn
      ? { line: null, dep: null, arr: null, estimated: false, available: false }
      : { line: null, dep: fmt(readyForReturn), arr: fmt(readyForReturn + tpl.oneWayMin), estimated: true, available: true };
  const poco = tpl.oneWayMin > 120 || tpl.transfers >= 3 || tpl.status === "verificado-poco-razonable";
  const missedMargin = hasVerifiedDepartures && recommended.arr > cutoff;
  const weekendUnverified = dayType !== "laborable" && !hasVerifiedDepartures;
  const verdict = missedMargin ? "no-llegas"
    : !hasVerifiedDepartures ? "por-verificar"
      : noReturn ? "sin-vuelta"
        : returnVerified ? "llegas-y-vuelves" : "ida-verificada";
  let headline;
  if (missedMargin) {
    headline = recommended.arr > target
      ? `No llegas a las ${arriveBy}: la primera llegada estimada es ≈${fmt(recommended.arr)}`
      : `No llegas con ${marginMin} min de margen a las ${arriveBy}: la primera llegada es ≈${fmt(recommended.arr)}`;
  } else if (!hasVerifiedDepartures) {
    headline = `Sin expedición verificada para este trayecto/día: estimación orientativa de salida ≈${fmt(recommended.dep)} (${recommended.line}) y llegada ≈${fmt(recommended.arr)}. Confirma en CRTM.`;
  } else if (noReturn) {
    headline = `Llegas a las ${arriveBy} (salida ${exact ? "" : "≈"}${fmt(recommended.dep)}, ${recommended.line}), pero no hay vuelta verificada tras la cita.`;
  } else if (!returnVerified) {
    headline = `Sal a las ${exact ? "" : "≈"}${fmt(recommended.dep)} (${recommended.line}) y llegas ≈${fmt(recommended.arr)}. Vuelta por verificar.`;
  } else {
    headline = `Sal a las ${exact ? "" : "≈"}${fmt(recommended.dep)} (${recommended.line}) y llegas ≈${fmt(recommended.arr)}. Primera vuelta verificada: ${fmt(returnCandidate.dep)} (${returnCandidate.line}) → ≈${fmt(returnCandidate.arr)}.`;
  }

  return {
    origin, destination, dayType, season, exact,
    verdict,
    headline,
    route: tpl.route, oneWayMin: tpl.oneWayMin, oneWayRange: tpl.oneWayRange,
    transfers: tpl.transfers, arrivalStop: tpl.arrivalStop, walkMin: tpl.walkMin,
    criticalText: tpl.criticalText, pocoRazonable: poco, travelConfidence: tpl.travelConfidence ?? "estimado",
    notices: holidayNotice ? [holidayNotice] : [],
    recommended: { line: recommended.line, dep: fmt(recommended.dep), arr: fmt(recommended.arr) },
    returnVerified, noReturn,
    firstReturn,
    lastReturnText: tpl.lastReturnText ?? "Por verificar en CRTM",
    risk: tpl.criticalGapMin >= 60 ? "alto" : tpl.criticalGapMin >= 35 ? "medio" : "bajo",
    warnings: [
      "Sin tiempo real en interurbanos: confirma en crtm.es antes de viajar.",
      ...(!hasVerifiedDepartures ? ["Sin expedición verificada para este trayecto/día: la hora es orientativa y no hay veredicto firme."] : []),
      ...(hasVerifiedDepartures && !returnVerified && !noReturn ? ["La vuelta no tiene expedición verificada: la hora de vuelta es orientativa."] : []),
      ...(noReturn ? ["No hay vuelta verificada tras la cita: revisa la última vuelta y valora otro medio."] : []),
      ...(weekendUnverified ? ["Horario de fin de semana por verificar: estimación ≈, sin veredicto firme."] : []),
      ...(poco ? ["Verificado, pero poco razonable: más de ~2 h por trayecto o 3+ transbordos."] : []),
      ...(holidayNotice?.text ? [holidayNotice.text] : []),
    ],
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
    const tpl = travelTemplate(data.transporte, origin, r.hospital);
    const load = tpl.oneWayMin * 2 / 60 * w.perHour + tpl.transfers * w.perTransfer
      + gapLoad(tpl.criticalGapMin) + longLoad(tpl.oneWayMin) + (tpl.uncertaintyDays ?? 0);
    return { hospital: r.hospital, hospitalName: data.salud.hospitals[r.hospital]?.name ?? r.hospital,
      patients: r.patients, meanWaitDays: r.meanWaitDays, oneWayMin: tpl.oneWayMin,
      transfers: tpl.transfers, route: tpl.route, status: tpl.status,
      travelConfidence: tpl.travelConfidence ?? "estimado",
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
  return { entity: care.entity, detail: care.detail, phone: care.phone, url: care.url,
    phase, grade, livesAlone, preference, steps, notices: { applicationDeadline: deadlineNotice },
    waitingLists: data.cuidados.waitingLists, amounts: data.cuidados.amounts,
    homeHelpHours: data.cuidados.homeHelpHours,
    centers,
    warnings: ["No promete grado ni plaza. Las plazas libres no constan en abierto.",
      "Cuantías y copagos: orientativos según guía oficial; el importe final depende de la capacidad económica."] };
}

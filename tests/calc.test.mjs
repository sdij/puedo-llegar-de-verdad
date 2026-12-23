import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fmt, parseTime, dur, planTransport, rankHealth, carePlan } from "../src/calc.mjs";

const load = async (n) => JSON.parse(await readFile(new URL(`../data/current/${n}.json`, import.meta.url), "utf8"));
const data = { manifest: await load("manifest"), transporte: await load("transporte"),
  salud: await load("salud"), cuidados: await load("cuidados") };

test("Cerceda → Fundación Jiménez Díaz, estar 9:00 laborable", () => {
  const r = planTransport(data, { origin: "cerceda", destination: "fjd", arriveBy: "09:00" });
  assert.equal(r.recommended.dep, "7:28");
  assert.equal(r.recommended.line, "672A");
  assert.equal(r.recommended.arr, "8:33");
  assert.equal(r.verdict, "llegas-y-vuelves");
  assert.equal(r.returnVerified, true);
  assert.equal(r.firstReturn.line, "672");
  assert.equal(r.firstReturn.dep, "10:20");
  assert.equal(r.firstReturn.arr, "11:18");
});
test("Colmenar Viejo → La Paz, estar 10:00 laborable", () => {
  const r = planTransport(data, { origin: "colmenar-viejo", destination: "la-paz", arriveBy: "10:00" });
  assert.equal(r.recommended.dep, "9:10");
  assert.equal(r.recommended.line, "726");
  assert.equal(r.recommended.arr, "9:39");
  assert.equal(r.verdict, "llegas-y-vuelves");
  assert.equal(r.returnVerified, true);
  assert.equal(r.returnPartial, false);
  assert.equal(r.firstReturn.line, "724");
  assert.equal(r.firstReturn.dep, "11:06");
  assert.equal(r.firstReturn.arr, "11:30");
});
test("Cerceda → Fundación Jiménez Díaz sin vuelta tras la cita devuelve sin-vuelta", () => {
  const r = planTransport(data, { origin: "cerceda", destination: "fjd", arriveBy: "22:00", durationMin: 120 });
  assert.equal(r.verdict, "sin-vuelta");
  assert.equal(r.noReturn, true);
  assert.equal(r.firstReturn.available, false);
  assert.equal(r.firstReturn.dep, null);
});
test("Salud traumatología desde Cerceda: Villalba primero", () => {
  const rows = rankHealth(data, { origin: "cerceda", healthCase: "traumatologia" });
  assert.equal(rows[0].hospital, "villalba");
  assert.equal(rows[0].score, 25.6);
  assert.equal(rows.length, 12);
});
test("Cuidados sin solicitar, vive sola, desde Cerceda", () => {
  const r = carePlan(data, { origin: "cerceda", phase: "sin-solicitar", livesAlone: true });
  assert.match(r.entity, /Mancomunidad Las Cañadas/);
  assert.ok(r.steps.some((s) => /teleasistencia/i.test(s)));
  assert.ok(r.steps.some((s) => /S13/.test(s)));
  assert.equal(r.centers.length, 6);
  assert.ok(r.centers.every((c) => ["Collado Villalba", "Moralzarzal", "Colmenar Viejo"].includes(c.town)));
  assert.ok(r.amounts.pecef);
  assert.ok(r.homeHelpHours.II);
  const publicPref = carePlan(data, { origin: "cerceda", preference: "publica", phase: "valorado", grade: "II" });
  assert.ok(publicPref.steps.some((s) => /financiación pública/i.test(s)));
  assert.match(publicPref.steps[0], /II/);
});
test("Hospital lejano marcado poco razonable", () => {
  const r = planTransport(data, { origin: "cerceda", destination: "infanta-elena", arriveBy: "10:00" });
  assert.equal(r.pocoRazonable, true);
});
test("margen insuficiente devuelve no-llegas aunque llegue a la hora exacta", () => {
  const r = planTransport(data, { origin: "cerceda", destination: "fjd", arriveBy: "06:40", marginMin: 15 });
  assert.equal(r.verdict, "no-llegas");
  assert.match(r.headline, /margen/);
});
test("corredor con matriz 724 y ajuste de llegada a La Paz", () => {
  const r = planTransport(data, { origin: "cerceda", destination: "la-paz", arriveBy: "10:00" });
  assert.equal(r.recommended.dep, "8:25");
  assert.equal(r.recommended.line, "724");
  assert.equal(r.recommended.arr, "9:29");
  assert.equal(r.verdict, "llegas-y-vuelves");
  assert.equal(r.scheduleConfidence, "verificado");
  assert.equal(r.returnPartial, false);
  assert.equal(r.firstReturn.line, "724");
  assert.equal(r.firstReturn.dep, "11:06");
  assert.equal(r.firstReturn.arr, "12:00");
  assert.match(r.headline, /Primera vuelta verificada/);
});
test("returnOffset en tablas de líneas solo desplaza la salida, no la llegada", () => {
  const d = structuredClone(data);
  d.transporte.origins["test-origin"] = { name: "Test" };
  d.transporte.schedules.lines.TEST = { laborable: { "oct-jun": "8:00 10:00", "jul-sep": "8:00 10:00", agosto: "8:00 10:00" }, sabado: "8:00", domingo: "8:00" };
  d.transporte.corridors.push({ id: "test-offset", origin: "test-origin", destinations: ["fjd"], rideMin: 20,
    outbound: [{ line: "T", table: "TEST" }], return: [{ line: "T", table: "TEST" }], returnOffset: { fjd: 5 } });
  const r = planTransport(d, { origin: "test-origin", destination: "fjd", arriveBy: "08:50", durationMin: 30, dayType: "laborable", season: "oct-jun" });
  assert.equal(r.firstReturn.dep, "10:05");
  assert.equal(r.firstReturn.arr, "10:20");
});
test("sin corredor verificado devuelve estimación con motivo y franja", () => {
  const r = planTransport(data, { origin: "mataelpino", destination: "moncloa", arriveBy: "10:00" });
  assert.equal(r.verdict, "por-verificar");
  assert.equal(r.exact, false);
  assert.equal(r.recommended.line, null);
  assert.equal(r.scheduleConfidence, "estimado");
  assert.equal(r.estimateReason, "sin-corredor");
  assert.match(r.headline, /Sin horario verificado para este trayecto/);
  assert.ok(r.departureWindow);
  assert.match(r.headline, /salida orientativa entre/);
  assert.ok(r.warnings.some((w) => /orientativa/.test(w)));
});
test("sin servicio verificado ese día devuelve motivo sin servicio y no duplica aviso", () => {
  const r = planTransport(data, { origin: "moralzarzal", destination: "hospital", dayType: "domingo", arriveBy: "10:00" });
  assert.equal(r.verdict, "por-verificar");
  assert.equal(r.estimateReason, "sin-servicio-dia");
  assert.equal(r.recommended.line, null);
  assert.match(r.headline, /Sin expediciones verificadas para domingo/);
  assert.ok(r.departureWindow);
  assert.ok(!r.warnings.some((w) => /Horario de fin de semana por verificar/.test(w)));
});
test("corredor parcial y vuelta parcial se marcan como parciales", () => {
  const r = planTransport(data, { origin: "guadarrama", destination: "fjd", arriveBy: "10:00" });
  assert.equal(r.recommended.line, "682");
  assert.equal(r.scheduleConfidence, "parcial");
  assert.equal(r.exact, false);
  assert.equal(r.departureExact, true);
  assert.equal(r.verdict, "llegas-y-vuelves");
  assert.equal(r.returnPartial, true);
  assert.match(r.headline, /Salida verificada/);
  assert.match(r.headline, /llegada estimada/);
  assert.match(r.route, /682 Guadarrama → Moncloa/);
});
test("ida parcial sin vuelta verificada usa el veredicto ida-parcial", () => {
  const mutated = structuredClone(data);
  const c = mutated.transporte.corridors.find((x) => x.id === "colmenar-plaza");
  delete c.return;
  const r = planTransport(mutated, { origin: "colmenar-viejo", destination: "fjd", arriveBy: "10:00" });
  assert.equal(r.verdict, "ida-parcial");
  assert.equal(r.scheduleConfidence, "parcial");
  assert.equal(r.returnVerified, false);
  assert.equal(r.firstReturn.estimated, true);
});
test("entradas de transporte inválidas lanzan errores en español", () => {
  assert.throws(() => planTransport(data, { origin: "nope", destination: "fjd" }), /Origen desconocido/);
  assert.throws(() => planTransport(data, { origin: "cerceda", destination: "nope" }), /Destino desconocido/);
  assert.throws(() => planTransport(data, { origin: "cerceda", destination: "fjd", season: "invierno" }), /Temporada no válida/);
  assert.throws(() => planTransport(data, { origin: "cerceda", destination: "fjd", arriveBy: "25:00" }), /Hora inválida/);
  assert.throws(() => planTransport(data, { origin: "cerceda", destination: "fjd", durationMin: -1 }), /duración/);
  assert.throws(() => planTransport(data, { origin: "cerceda", destination: "fjd", durationMin: 2000 }), /entre 5 y 720/);
  assert.throws(() => planTransport(data, { origin: "cerceda", destination: "fjd", marginMin: -1 }), /margen/);
  assert.throws(() => planTransport(data, { origin: "cerceda", destination: "fjd", marginMin: 999 }), /entre 0 y 240/);
  assert.throws(() => rankHealth(data, { origin: "nope" }), /Origen desconocido/);
  assert.throws(() => rankHealth(data, { healthCase: "nope" }), /Caso de salud desconocido/);
  assert.throws(() => rankHealth(data, { preference: "nope" }), /Preferencia no válida/);
  assert.throws(() => carePlan(data, { origin: "nope" }), /Origen desconocido/);
  assert.throws(() => carePlan(data, { phase: "nope" }), /Fase no válida/);
  assert.throws(() => carePlan(data, { grade: "IV" }), /Grado no válido/);
  assert.throws(() => carePlan(data, { livesAlone: "si" }), /livesAlone/);
  assert.throws(() => carePlan(data, { preference: "nope" }), /Preferencia no válida/);
});
test("la temporada laborable cambia los horarios recomendados", () => {
  const oct = planTransport(data, { origin: "cerceda", destination: "moncloa", arriveBy: "10:02", season: "oct-jun" });
  const jul = planTransport(data, { origin: "cerceda", destination: "moncloa", arriveBy: "10:02", season: "jul-sep" });
  assert.equal(oct.recommended.dep, "8:10");
  assert.equal(oct.season, "oct-jun");
  assert.equal(jul.recommended.dep, "8:45");
  assert.equal(jul.season, "jul-sep");
});
test("última vuelta 672A a las 23:00 desde Moncloa", () => {
  const r = planTransport(data, { origin: "cerceda", destination: "fjd", arriveBy: "22:00", durationMin: 40 });
  assert.equal(r.verdict, "llegas-y-vuelves");
  assert.equal(r.firstReturn.line, "672A");
  assert.equal(r.firstReturn.dep, "23:00");
  assert.equal(r.firstReturn.arr, "23:58");
});
test("los avisos legales y fechados salen de los datos versionados", () => {
  const transport = planTransport(data, { origin: "cerceda", destination: "fjd", arriveBy: "09:00" });
  assert.ok(transport.warnings.includes(data.transporte.notices.holidays.text));
  assert.equal(transport.notices[0].source, data.transporte.notices.holidays.source);

  const care = carePlan(data, { origin: "cerceda", phase: "solicitado" });
  assert.ok(care.steps.includes(data.cuidados.notices.applicationDeadline.text));
  assert.equal(care.notices.applicationDeadline.validFrom, data.cuidados.notices.applicationDeadline.validFrom);
});

test("rankHealth y planTransport exponen la confianza del viaje", () => {
  const rows = rankHealth(data, { origin: "cerceda", healthCase: "traumatologia" });
  const byHospital = Object.fromEntries(rows.map((r) => [r.hospital, r]));
  assert.equal(byHospital.fjd.travelConfidence, "verificado");
  assert.equal(byHospital["la-paz"].travelConfidence, "verificado");
  assert.equal(byHospital["puerta-hierro"].travelConfidence, "parcial");
  assert.ok(rows.some((r) => r.travelConfidence === "estimado"));

  const withoutCorridor = structuredClone(data);
  withoutCorridor.transporte.corridors = withoutCorridor.transporte.corridors.filter((c) => c.origin !== "guadarrama");
  const estimated = rankHealth(withoutCorridor, { origin: "guadarrama", healthCase: "traumatologia" });
  assert.ok(estimated.every((r) => r.travelConfidence === "estimado"));

  const unknownData = structuredClone(data);
  delete unknownData.transporte.gatewayTravel.mataelpino;
  const unknown = rankHealth(unknownData, { origin: "mataelpino", healthCase: "traumatologia" });
  assert.ok(unknown.some((r) => r.travelConfidence === "por-verificar" && r.status === "por-verificar"));

  assert.equal(planTransport(data, { origin: "cerceda", destination: "fjd", arriveBy: "09:00" }).travelConfidence, "verificado");
  assert.equal(planTransport(data, { origin: "guadarrama", destination: "fjd", arriveBy: "10:00" }).travelConfidence, "parcial");
  assert.equal(planTransport(data, { origin: "guadarrama", destination: "plaza-castilla", arriveBy: "10:00" }).travelConfidence, "estimado");

  for (const row of rows) {
    const plan = planTransport(data, { origin: "cerceda", destination: row.hospital });
    assert.equal(row.route, plan.route);
    assert.equal(row.oneWayMin, plan.oneWayMin);
    assert.equal(row.transfers, plan.transfers);
    assert.equal(row.status, plan.status);
    assert.equal(row.travelConfidence, plan.travelConfidence);
  }
});

test("carePlan filtra centros con nearbyTowns de los datos, no con código", () => {
  const without = structuredClone(data);
  delete without.cuidados.nearbyTowns.guadarrama;
  const r = carePlan(without, { origin: "guadarrama", phase: "sin-solicitar" });
  assert.equal(r.centers.length, 0);
  assert.equal(r.privateCenters.length, data.cuidados.privateCenters.length);
  assert.ok(r.privateCenters.every((c) => !c.inNearbyTowns));
  const withAll = carePlan(data, { origin: "guadarrama", phase: "sin-solicitar" });
  assert.ok(withAll.centers.length > 0);
});

test("carePlan muestra todos los centros privados y ordena primero los de nearbyTowns", () => {
  const r = carePlan(data, { origin: "cerceda", phase: "valorado", grade: "II" });
  assert.equal(r.privateCenters.length, data.cuidados.privateCenters.length);
  assert.equal(r.privateCenters[0].inNearbyTowns, true);
  assert.ok(r.privateCenters.some((c) => c.inNearbyTowns));
  assert.ok(r.privateCenters.some((c) => !c.inNearbyTowns));
  const firstOutside = r.privateCenters.findIndex((c) => !c.inNearbyTowns);
  assert.ok(r.privateCenters.slice(0, firstOutside).every((c) => c.inNearbyTowns));
  assert.ok(r.privateCenters.slice(firstOutside).every((c) => !c.inNearbyTowns));
  assert.ok(r.privateCenters.some((c) => c.town === "Guadarrama" && !c.inNearbyTowns));
  const manzanares = carePlan(data, { origin: "manzanares-el-real", phase: "sin-solicitar" });
  assert.equal(manzanares.privateCenters.length, data.cuidados.privateCenters.length);
  assert.ok(manzanares.privateCenters.filter((c) => c.inNearbyTowns).every((c) => ["Colmenar Viejo", "Collado Villalba"].includes(c.town)));
  assert.ok(manzanares.privateCenters[0].inNearbyTowns);
});

test("con preferencia cerca, los privados con corredor verificado van antes dentro de cada grupo", () => {
  const mutated = structuredClone(data);
  mutated.cuidados.privateCenters = [
    { ...data.cuidados.privateCenters.find((c) => c.town === "Soto del Real"), name: "Privado fuera", travelStatus: "corredor-verificado" },
    { ...data.cuidados.privateCenters.find((c) => c.town === "Guadarrama"), name: "Privado fuera sin corredor", travelStatus: "viaje-por-verificar" },
    { ...data.cuidados.privateCenters.find((c) => c.town === "Moralzarzal"), name: "Privado cerca sin corredor", travelStatus: "viaje-por-verificar" },
    { ...data.cuidados.privateCenters.find((c) => c.town === "Collado Villalba"), name: "Privado cerca con corredor", travelStatus: "corredor-verificado" },
  ];
  const r = carePlan(mutated, { origin: "cerceda", phase: "sin-solicitar", preference: "cerca" });
  assert.deepEqual(r.privateCenters.map((c) => c.name), [
    "Privado cerca con corredor", "Privado cerca sin corredor", "Privado fuera", "Privado fuera sin corredor",
  ]);
});

test("el rideMin del corredor gobierna los tiempos de trayecto", () => {
  const mutated = structuredClone(data);
  mutated.transporte.corridors.find((c) => c.origin === "cerceda").rideMin += 10;
  const r = planTransport(mutated, { origin: "cerceda", destination: "fjd", arriveBy: "09:00" });
  assert.equal(r.recommended.dep, "7:28");
  assert.equal(r.recommended.arr, "8:43");
});

test("el directo se marca en los datos (direct: true), no por el sufijo de la línea", () => {
  const mutated = structuredClone(data);
  const c = mutated.transporte.corridors.find((x) => x.id === "cerceda-moncloa-672");
  for (const e of [...c.outbound, ...c.return]) delete e.direct;
  const r = planTransport(mutated, { origin: "cerceda", destination: "fjd", arriveBy: "09:00" });
  assert.notEqual(r.recommended.line, "672A");
});

test("los corredores viven en los datos: sin corridors no hay expediciones verificadas", () => {
  const without = structuredClone(data);
  without.transporte.corridors = [];
  const r = planTransport(without, { origin: "cerceda", destination: "fjd", arriveBy: "09:00" });
  assert.equal(r.verdict, "por-verificar");
  assert.equal(r.exact, false);
  const m = planTransport(without, { origin: "colmenar-viejo", destination: "la-paz", arriveBy: "10:00" });
  assert.equal(m.verdict, "por-verificar");
});

test("directHospitalGateways gobierna la opción directa estimada", () => {
  const without = structuredClone(data);
  without.transporte.corridors = without.transporte.corridors
    .filter((c) => !(c.origin === "guadarrama" && c.destinations.includes("villalba")));
  const base = planTransport(without, { origin: "guadarrama", destination: "villalba", arriveBy: "12:00" });
  assert.equal(base.oneWayMin, 17);
  assert.match(base.route, /680 directa/);
  delete without.transporte.directHospitalGateways.villalba;
  const mut = planTransport(without, { origin: "guadarrama", destination: "villalba", arriveBy: "12:00" });
  assert.notEqual(mut.route, base.route);
});

test("unverifiedOneWayMin de los datos gobierna la estimación sin rutas verificadas", () => {
  const without = structuredClone(data);
  delete without.transporte.gatewayTravel.guadarrama;
  const base = planTransport(without, { origin: "guadarrama", destination: "fjd", arriveBy: "10:00" });
  assert.equal(base.oneWayMin, 150);
  without.transporte.defaults.unverifiedOneWayMin = 200;
  const mutated = planTransport(without, { origin: "guadarrama", destination: "fjd", arriveBy: "10:00" });
  assert.equal(mutated.oneWayMin, 200);
});

test("fmt, parseTime y dur validan y normalizan horas", () => {
  assert.equal(parseTime("09:05"), 545);
  assert.equal(parseTime("7:28"), 448);
  assert.equal(parseTime("7:28e"), 448);
  assert.equal(parseTime("24:00"), 1440);
  assert.throws(() => parseTime("24:01"), /Hora inválida/);
  assert.throws(() => parseTime("9:60"), /Hora inválida/);
  assert.throws(() => parseTime("9:5"), /Hora inválida/);
  assert.throws(() => parseTime("7:28E"), /Hora inválida/);
  assert.equal(fmt(448), "7:28");
  assert.equal(fmt(1440), "0:00");
  assert.equal(dur(59), "59 min");
  assert.equal(dur(59.6), "1 h 00 min");
  assert.equal(dur(60), "1 h 00 min");
  assert.equal(dur(119.6), "2 h 00 min");
});

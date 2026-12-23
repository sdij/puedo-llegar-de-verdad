import test from "node:test";
import assert from "node:assert/strict";
import { SHARE_FIELDS, DEFAULT_TRANSPORT_CONTROLS, DEFAULT_CONTROLS, buildShareParams, applyShareParams, buildShareText } from "../src/share.mjs";

const selectEl = (values) => ({ options: values.map((v) => ({ value: v })), value: "" });
const inputEl = (type, max) => ({ type, value: "", ...(max === undefined ? {} : { max }) });

test("un enlace compartido completo se restaura sin lanzar (regresión: inputs sin .options)", () => {
  const values = { "t-origin": "cerceda", "t-dest": "fjd", "t-day": "laborable", "t-season": "oct-jun", "t-time": "09:30", "t-dur": "60", "t-margin": "15" };
  const params = buildShareParams(values);
  assert.equal([...params.keys()].length, SHARE_FIELDS.length);
  const els = {
    "t-origin": selectEl(["cerceda", "el-boalo"]), "t-dest": selectEl(["fjd", "la-paz"]),
    "t-day": selectEl(["laborable", "sabado", "domingo"]), "t-season": selectEl(["oct-jun", "jul-sep", "agosto"]),
    "t-time": inputEl("time"), "t-dur": inputEl("number"), "t-margin": inputEl("number"),
  };
  const applied = applyShareParams(params, (id) => els[id]);
  assert.equal(applied.length, 7);
  assert.equal(els["t-origin"].value, "cerceda");
  assert.equal(els["t-dest"].value, "fjd");
  assert.equal(els["t-day"].value, "laborable");
  assert.equal(els["t-season"].value, "oct-jun");
  assert.equal(els["t-time"].value, "09:30");
  assert.equal(els["t-dur"].value, "60");
  assert.equal(els["t-margin"].value, "15");
});

test("valores inválidos del hash no se aplican ni rompen el arranque", () => {
  const params = new URLSearchParams("o=nope&d=fjd&t=25:00&dur=abc&m=-5");
  const els = { "t-origin": selectEl(["cerceda"]), "t-dest": selectEl(["fjd"]), "t-time": inputEl("time"), "t-dur": inputEl("number"), "t-margin": inputEl("number") };
  const applied = applyShareParams(params, (id) => els[id]);
  assert.deepEqual(applied, ["t-dest"]);
  assert.equal(els["t-origin"].value, "");
  assert.equal(els["t-time"].value, "");
  assert.equal(els["t-dur"].value, "");
  assert.equal(els["t-margin"].value, "");
});

test("checkbox y máximos del hash se restauran con validación", () => {
  const alone = { type: "checkbox", checked: false };
  const dur = inputEl("number", "720");
  const resolve = (id) => (id === "c-alone" ? alone : id === "t-dur" ? dur : null);
  assert.deepEqual(applyShareParams(new URLSearchParams("ck=0&dur=9999"), resolve), ["c-alone"]);
  assert.equal(alone.checked, false);
  assert.equal(dur.value, "");
  assert.deepEqual(applyShareParams(new URLSearchParams("ck=1&dur=120"), resolve), ["t-dur", "c-alone"]);
  assert.equal(alone.checked, true);
  assert.equal(dur.value, "120");
  assert.deepEqual(applyShareParams(new URLSearchParams("ck=quizá"), resolve), []);
});

test("elementos ausentes y selects vacíos se ignoran sin lanzar", () => {
  const params = new URLSearchParams("o=cerceda&d=fjd");
  assert.deepEqual(applyShareParams(params, () => null), []);
  assert.deepEqual(applyShareParams(params, () => selectEl([])), []);
});

test("buildShareParams serializa todos los campos de SHARE_FIELDS en orden estable", () => {
  const values = Object.fromEntries(SHARE_FIELDS.map(([key, id]) => [id, `${key}-v`]));
  const params = buildShareParams(values);
  assert.deepEqual([...params.keys()], SHARE_FIELDS.map(([key]) => key));
  assert.equal(params.get("o"), "o-v");
  assert.equal(params.get("m"), "m-v");
  assert.equal(params.get("ck"), "ck-v");
});

test("DEFAULT_TRANSPORT_CONTROLS cubre el transporte y DEFAULT_CONTROLS todo lo compartible", () => {
  for (const [, id] of SHARE_FIELDS.slice(0, 7)) assert.ok(id in DEFAULT_TRANSPORT_CONTROLS, `falta default para ${id}`);
  for (const [, id] of SHARE_FIELDS) assert.ok(id in DEFAULT_CONTROLS, `falta default para ${id}`);
  assert.equal(DEFAULT_TRANSPORT_CONTROLS["t-origin"], "");
  assert.equal(DEFAULT_TRANSPORT_CONTROLS["t-dest"], "fjd");
  assert.equal(DEFAULT_TRANSPORT_CONTROLS["t-day"], "laborable");
  assert.equal(DEFAULT_TRANSPORT_CONTROLS["t-season"], "oct-jun");
  assert.equal(DEFAULT_TRANSPORT_CONTROLS["t-time"], "10:00");
  assert.equal(DEFAULT_TRANSPORT_CONTROLS["t-dur"], "60");
  assert.equal(DEFAULT_TRANSPORT_CONTROLS["t-margin"], "15");
  // Los defaults deben ser valores válidos al restaurarlos por hash también.
  const options = {
    "t-origin": ["cerceda", "el-boalo"], "t-dest": ["fjd", "la-paz"], "t-day": ["laborable", "sabado", "domingo"],
    "t-season": ["oct-jun", "jul-sep", "agosto"], "s-origin": ["cerceda"], "s-case": ["traumatologia"],
    "s-pref": ["equilibrio", "espera", "viaje"], "c-origin": ["cerceda"], "c-phase": ["sin-solicitar", "solicitado", "valorado"],
    "c-grade": ["desconocido", "I"], "c-pref": ["no-sabe", "cerca", "publica"],
  };
  const resolve = (id) => (id === "c-alone" ? { type: "checkbox", checked: false }
    : options[id] ? selectEl(options[id])
      : inputEl(id === "t-time" ? "time" : "number", id === "t-dur" ? "720" : id === "t-margin" ? "240" : undefined));
  const applied = applyShareParams(buildShareParams(DEFAULT_CONTROLS), resolve);
  assert.equal(applied.length, 11);
});

test("buildShareText usa la instantánea de entradas del cálculo, no controles posteriores", () => {
  const result = {
    headline: "Sal a las 8:00 y llegas 9:00.",
    verdict: "llegas-y-vuelves", scheduleConfidence: "verificado",
    route: "672", oneWayMin: 60, oneWayRange: [55, 70], transfers: 0,
    departureWindow: null,
  };
  const text = buildShareText(result, { arriveBy: "09:00", durationMin: 45, marginMin: 10 }, "https://example.test/app/");
  assert.match(text, /Debo estar a las 09:00 \(cita de 45 min, margen 10 min\)/);
  assert.ok(!/10:00/.test(text));
  assert.match(text, /https:\/\/example\.test\/app\/$/m);
});

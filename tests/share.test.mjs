import test from "node:test";
import assert from "node:assert/strict";
import { SHARE_FIELDS, DEFAULT_TRANSPORT_CONTROLS, buildShareParams, applyShareParams } from "../src/share.mjs";

const selectEl = (values) => ({ options: values.map((v) => ({ value: v })), value: "" });
const inputEl = (type) => ({ type, value: "" });

test("un enlace compartido completo se restaura sin lanzar (regresión: inputs sin .options)", () => {
  const values = { "t-origin": "cerceda", "t-dest": "fjd", "t-day": "laborable", "t-season": "oct-jun", "t-time": "09:30", "t-dur": "60", "t-margin": "15" };
  const params = buildShareParams(values);
  assert.equal([...params.keys()].length, 7);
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

test("elementos ausentes y selects vacíos se ignoran sin lanzar", () => {
  const params = new URLSearchParams("o=cerceda&d=fjd");
  assert.deepEqual(applyShareParams(params, () => null), []);
  assert.deepEqual(applyShareParams(params, () => selectEl([])), []);
});

test("buildShareParams serializa los 7 campos de SHARE_FIELDS en orden estable", () => {
  const values = Object.fromEntries(SHARE_FIELDS.map(([key, id]) => [id, `${key}-v`]));
  const params = buildShareParams(values);
  assert.deepEqual([...params.keys()], SHARE_FIELDS.map(([key]) => key));
  assert.equal(params.get("o"), "o-v");
  assert.equal(params.get("m"), "m-v");
});

test("DEFAULT_TRANSPORT_CONTROLS cubre todos los campos compartibles", () => {
  for (const [, id] of SHARE_FIELDS) assert.ok(id in DEFAULT_TRANSPORT_CONTROLS, `falta default para ${id}`);
  assert.equal(DEFAULT_TRANSPORT_CONTROLS["t-origin"], "");
  assert.equal(DEFAULT_TRANSPORT_CONTROLS["t-dest"], "fjd");
  assert.equal(DEFAULT_TRANSPORT_CONTROLS["t-day"], "laborable");
  assert.equal(DEFAULT_TRANSPORT_CONTROLS["t-season"], "oct-jun");
  assert.equal(DEFAULT_TRANSPORT_CONTROLS["t-time"], "10:00");
  assert.equal(DEFAULT_TRANSPORT_CONTROLS["t-dur"], "60");
  assert.equal(DEFAULT_TRANSPORT_CONTROLS["t-margin"], "15");
  // Los defaults deben ser valores válidos al restaurarlos por hash también.
  const applied = applyShareParams(buildShareParams(DEFAULT_TRANSPORT_CONTROLS), (id) =>
    id === "t-origin" ? selectEl(["cerceda", "el-boalo"])
      : id === "t-dest" ? selectEl(["fjd", "la-paz"])
      : id === "t-day" ? selectEl(["laborable", "sabado", "domingo"])
      : id === "t-season" ? selectEl(["oct-jun", "jul-sep", "agosto"])
      : inputEl(id === "t-time" ? "time" : "number"));
  assert.equal(applied.length, 6);
});
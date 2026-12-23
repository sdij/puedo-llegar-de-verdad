import { planTransport, rankHealth, carePlan } from "./src/calc.mjs";
import { SHARE_FIELDS, DEFAULT_TRANSPORT_CONTROLS, buildShareParams, applyShareParams, buildShareText, VERDICT_LABELS, CONFIDENCE_LABELS, shareWindowLabel } from "./src/share.mjs";
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const safeUrl = (value) => {
  const s = String(value ?? "");
  return /^https?:\/\//i.test(s) ? s : "";
};
const telHref = (phone) => String(phone ?? "").replace(/[^\d+]/g, "");
const link = (url, text) => {
  const safe = safeUrl(url);
  return safe ? `<a href="${esc(safe)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>` : "";
};
const eur = (n) => Number(n).toLocaleString("es-ES", { style: "currency", currency: "EUR", maximumFractionDigits: 2 });
const noticeMeta = (notice) => {
  if (!notice) return "";
  const source = link(notice.url, notice.source);
  return `${source ? `Fuente: ${source} · ` : ""}datos a ${esc(notice.dataDate)} · vigente desde ${esc(notice.validFrom)}.`;
};
const noticeBlock = (notice) => notice ? `${esc(notice.text)} <span class="note">${noticeMeta(notice)}</span>` : "";
const confidenceNote = (r) => r.travelConfidence === "verificado" ? ""
  : r.travelConfidence === "parcial" ? "; viaje parcial: salida verificada, llegada estimada"
    : `; ${r.travelConfidence === "estimado" ? "viaje estimado, sin horario verificado" : "viaje por verificar"}`;
const LAYERS = ["manifest", "transporte", "salud", "cuidados"];
const LAYER_LABELS = { manifest: "Manifiesto", transporte: "Transporte", salud: "Salud", cuidados: "Cuidados" };
const TAB_REQUIREMENTS = { transporte: ["transporte", "salud"], salud: ["transporte", "salud"], cuidados: ["transporte", "cuidados"] };
const TAB_OUT = { transporte: "t-out", salud: "s-out", cuidados: "c-out" };
let data = {};
let layerErrors = {};

const VERDICT_CLASS = {
  "llegas-y-vuelves": "verdict-ok",
  "ida-verificada": "verdict-warn",
  "ida-parcial": "verdict-warn",
  "sin-vuelta": "verdict-warn",
  "por-verificar": "verdict-warn",
  "no-llegas": "verdict-bad",
};
const verdictLabel = (v, labels) => esc(labels[v] ?? v);
const REASON_LABELS = { "sin-corredor": "no hay corredor con horarios verificados para este trayecto",
  "sin-servicio-dia": "no hay expediciones verificadas para ese día y temporada" };

// --- Enlace compartible (parámetros en el hash, nunca en el servidor) ---
function clearHash() {
  history.replaceState(null, "", location.pathname + location.search);
}

function controlValue(id) {
  const el = $(id);
  return el.type === "checkbox" ? (el.checked ? "1" : "0") : el.value;
}

function syncHashFromControls() {
  const values = Object.fromEntries(SHARE_FIELDS.map(([, id]) => [id, controlValue(id)]));
  history.replaceState(null, "", `#${buildShareParams(values).toString()}`);
}

function applyControlsFromHash() {
  const params = new URLSearchParams(location.hash.slice(1));
  if (![...params.keys()].length) return null;
  const applied = applyShareParams(params, (id) => $(id));
  return applied.length ? applied : null;
}

async function copyToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function bindShareButtons(r, inputs) {
  const linkBtn = $("share-link");
  const textBtn = $("share-text");
  if (!linkBtn || !textBtn) return;
  linkBtn.addEventListener("click", async () => {
    const ok = await copyToClipboard(location.href);
    linkBtn.textContent = ok ? "Enlace copiado" : "No se pudo copiar";
  });
  textBtn.addEventListener("click", async () => {
    const ok = await copyToClipboard(buildShareText(r, inputs, `${location.origin}${location.pathname}`));
    textBtn.textContent = ok ? "Texto copiado" : "No se pudo copiar";
  });
}

function missingLayers(names) {
  return names.filter((name) => !data?.[name]);
}

function layerErrorDetail(name) {
  return `${name}.json${layerErrors[name] ? ` (${layerErrors[name]})` : ""}`;
}

function requireData(...names) {
  const missing = missingLayers(names);
  if (missing.length) throw new Error(`No se pudieron cargar los datos necesarios: ${missing.map(layerErrorDetail).join(", ")}.`);
  return data;
}

function numberInput(id, label, min, max) {
  const raw = $(id).value.trim();
  if (raw === "") throw new Error(`Indica ${label}.`);
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min) throw new Error(`${label} debe ser un número mayor o igual que ${min}.`);
  if (value > max) throw new Error(`${label} no puede superar ${max}.`);
  return value;
}

async function fetchLayer(name) {
  try {
    const r = await fetch(`data/current/${name}.json`, { cache: "no-cache" });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const parsed = await r.json().catch(() => { throw new Error("JSON inválido"); });
    return { name, ok: true, data: parsed };
  } catch (e) {
    return { name, ok: false, error: e?.message ?? "error de red" };
  }
}

function populateUi() {
  const transporte = data.transporte;
  const salud = data.salud;
  const originOptions = transporte
    ? Object.entries(transporte.origins ?? {}).map(([k, v]) => `<option value="${esc(k)}">${esc(v.name)}</option>`).join("")
    : "";
  for (const id of ["t-origin", "s-origin", "c-origin"]) $(id).innerHTML = originOptions;
  const hospitals = salud
    ? Object.entries(salud.hospitals ?? {}).map(([k, v]) => `<option value="${esc(k)}">${esc(v.name)}</option>`).join("")
    : "";
  const inter = transporte
    ? Object.entries(transporte.interchanges ?? {})
      .filter(([k]) => !["hospital", "escorial"].includes(k))
      .map(([k, v]) => `<option value="${esc(k)}">${esc(v.name)}</option>`).join("")
    : "";
  $("t-dest").innerHTML = (hospitals ? `<optgroup label="Hospitales">${hospitals}</optgroup>` : "")
    + (inter ? `<optgroup label="Intercambiadores y estaciones">${inter}</optgroup>` : "");
  if ([...$("t-dest").options].some((o) => o.value === "fjd")) $("t-dest").value = "fjd";
  $("s-case").innerHTML = salud
    ? Object.entries(salud.cases ?? {}).map(([k, v]) => `<option value="${esc(k)}">${esc(v.name)}</option>`).join("")
    : "";
  $("s-legal").innerHTML = salud ? noticeBlock(salud.notices?.guarantee180) : "";
  const L = data.manifest?.layers;
  $("sources").textContent = L
    ? `Fuentes: ${L.transporte?.source ?? "?"}; ${L.salud?.source ?? "?"}; ${L.cuidados?.source ?? "?"}. Versión de datos ${data.manifest.version}.`
    : "Fuentes no disponibles hasta cargar el manifiesto.";
}

function renderFreshness() {
  const L = data.manifest?.layers;
  const stale = L ? Object.entries(L).filter(([, v]) => v?.stale) : [];
  const staleText = stale.map(([k, v]) => `${k}${v.staleReason ? ` (${v.staleReason})` : ""}`).join("; ");
  let html = L
    ? `Datos: Transporte ${esc(L.transporte?.checkedOn ?? "sin fecha")} · Salud corte ${esc(L.salud?.cut ?? "sin fecha")} · Cuidados ${esc(L.cuidados?.cut ?? "sin fecha")}`
    : "Manifiesto de datos no disponible.";
  if (stale.length) html += `<br><strong>Actualización pendiente:</strong> ${esc(staleText)}. Se muestra la última versión verificada.`;
  const failed = Object.entries(layerErrors);
  if (failed.length) {
    html += `<br><strong>No se pudieron cargar:</strong> ${failed.map(([n, e]) => `${esc(LAYER_LABELS[n] ?? n)} (${esc(e)})`).join("; ")}. Las capas disponibles siguen funcionando. <button type="button" id="retry-load">Reintentar</button>`;
  }
  $("freshness").innerHTML = html;
  $("freshness").classList.toggle("warn", stale.length > 0 || failed.length > 0);
  const retry = $("retry-load");
  if (retry) retry.addEventListener("click", () => { retry.disabled = true; start(); });
}

function applyLayerAvailability() {
  for (const [tab, required] of Object.entries(TAB_REQUIREMENTS)) {
    const missing = missingLayers(required);
    const section = $(`tab-${tab}`);
    section.querySelectorAll("button, select, input").forEach((el) => { el.disabled = missing.length > 0; });
    const out = $(TAB_OUT[tab]);
    if (missing.length) {
      out.dataset.blocked = "1";
      out.className = "out";
      out.innerHTML = `<p class="warn">${esc(LAYER_LABELS[tab] ?? tab)} no está disponible: faltan ${missing.map(layerErrorDetail).map(esc).join(" y ")}. El resto de capas sigue funcionando.</p>`;
    } else if (out.dataset.blocked === "1") {
      out.dataset.blocked = "0";
      out.className = "out";
      out.innerHTML = "";
    }
  }
}

async function load() {
  const results = await Promise.all(LAYERS.map(fetchLayer));
  data = {};
  layerErrors = {};
  for (const result of results) {
    if (result.ok) data[result.name] = result.data;
    else layerErrors[result.name] = result.error;
  }
  populateUi();
  renderFreshness();
  applyLayerAvailability();
}

const tabs = [...document.querySelectorAll(".tab")];
function selectTab(selected, focus = false) {
  for (const tab of tabs) {
    const active = tab === selected;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
    $(`tab-${tab.dataset.tab}`).hidden = !active;
  }
  if (focus) selected.focus();
}
tabs.forEach((tab) => {
  tab.addEventListener("click", () => selectTab(tab));
  tab.addEventListener("keydown", (event) => {
    const index = tabs.indexOf(tab);
    let next = null;
    if (event.key === "ArrowRight") next = tabs[(index + 1) % tabs.length];
    else if (event.key === "ArrowLeft") next = tabs[(index - 1 + tabs.length) % tabs.length];
    else if (event.key === "Home") next = tabs[0];
    else if (event.key === "End") next = tabs[tabs.length - 1];
    if (next) {
      event.preventDefault();
      selectTab(next, true);
    }
  });
});
selectTab(tabs[0]);

$("t-go").addEventListener("click", () => {
  try {
    const inputs = { arriveBy: $("t-time").value,
      durationMin: numberInput("t-dur", "la duración de la cita", 5, 720),
      marginMin: numberInput("t-margin", "el margen", 0, 240) };
    const r = planTransport(requireData("transporte", "salud"), { origin: $("t-origin").value, destination: $("t-dest").value,
      dayType: $("t-day").value, season: $("t-season").value, ...inputs });
    const back = !r.firstReturn.available
      ? "Sin vuelta verificada tras la cita."
      : r.firstReturn.estimated
        ? `salir ≈${esc(r.firstReturn.dep)}, llegar ≈${esc(r.firstReturn.arr)} (orientativo).`
        : `línea ${esc(r.firstReturn.line)}${r.firstReturn.partial ? " desde el intercambiador" : ""}: ${esc(r.firstReturn.dep)} → ≈${esc(r.firstReturn.arr)}.`;
    syncHashFromControls();
    $("t-out").className = `out ${VERDICT_CLASS[r.verdict] ?? ""}`;
    $("t-out").innerHTML = `<h2>${esc(r.headline)}</h2>
      <p class="note"><strong>Resultado:</strong> ${verdictLabel(r.verdict, VERDICT_LABELS)} · <strong>Fiabilidad:</strong> ${esc(CONFIDENCE_LABELS[r.scheduleConfidence] ?? r.scheduleConfidence)}</p>
      ${r.estimateReason ? `<p class="note"><strong>Motivo:</strong> ${esc(REASON_LABELS[r.estimateReason] ?? r.estimateReason)}.</p>` : ""}
      ${r.departureWindow ? `<p><strong>Franja de salida orientativa:</strong> ${esc(shareWindowLabel(r.departureWindow))}${r.departureWindow.dayOffset === -1 ? " (el día anterior)" : ""}.</p>` : ""}
      <p><strong>Ruta:</strong> ${esc(r.route)} · ≈${esc(r.oneWayMin)} min por trayecto (${esc(r.oneWayRange[0])}-${esc(r.oneWayRange[1])}), ${esc(r.transfers)} transbordo(s). Riesgo si pierdes el autobús: ${esc(r.risk)}.</p>
      <p><strong>Llegada:</strong> ${esc(r.arrivalStop)}${r.walkMin ? ` · paseo ≈${esc(r.walkMin)} min` : ""}</p>
      <p><strong>Primera vuelta tras la cita:</strong> ${back} <strong>Última vuelta útil:</strong> ${esc(r.lastReturnText)}</p>
      <p>${esc(r.criticalText)}</p><ul>${r.warnings.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>
      ${(r.notices ?? []).map((n) => `<p class="note">${noticeMeta(n)}</p>`).join("")}
      <p class="share"><button type="button" id="share-link">Copiar enlace</button>
      <button type="button" id="share-text">Copiar resultado</button></p>`;
    bindShareButtons(r, inputs);
  } catch (e) {
    $("t-out").className = "out";
    $("t-out").innerHTML = `<p class="warn">${esc(e?.message ?? "No se pudo calcular el trayecto.")}</p>`;
  }
});

$("s-go").addEventListener("click", () => {
  try {
    const rows = rankHealth(requireData("transporte", "salud"), { origin: $("s-origin").value, healthCase: $("s-case").value, preference: $("s-pref").value });
    syncHashFromControls();
    $("s-out").innerHTML = rows.length
      ? `<ol>${rows.map((r) => `<li><strong>${esc(r.hospitalName)}</strong> — puntuación ${esc(r.score)}
        (demora media ${esc(r.meanWaitDays)} días, ${esc(r.patients)} pacientes; viaje ≈${esc(r.oneWayMin)} min, ${esc(r.transfers)} transbordo(s)${r.status === "verificado-poco-razonable" ? "; poco razonable" : ""}${confidenceNote(r)})<br><span class="note">${esc(r.route)}</span></li>`).join("")}</ol>`
      : `<p class="warn">No hay esperas publicadas para ese caso.</p>`;
  } catch (e) {
    $("s-out").innerHTML = `<p class="warn">${esc(e?.message ?? "No se pudo comparar los hospitales.")}</p>`;
  }
});

$("c-go").addEventListener("click", () => {
  try {
    const r = carePlan(requireData("transporte", "cuidados"), { origin: $("c-origin").value, phase: $("c-phase").value,
      grade: $("c-grade").value, livesAlone: $("c-alone").checked,
      preference: $("c-pref")?.value ?? "no-sabe" });
    syncHashFromControls();
    const amountLabels = { pevsSad: "PEVS ayuda a domicilio", pevsResidencia: "PEVS residencia",
      pevsCentroDia: "PEVS centro de día", pecef: "PECEF", peap: "PEAP" };
    const amountLines = Object.entries(r.amounts ?? {}).flatMap(([key, byGrade]) =>
      Object.entries(byGrade ?? {}).map(([grade, v]) =>
        `<li>${esc(amountLabels[key] ?? key)} · grado ${esc(grade)}: ${esc(eur(v.min))}${v.min === v.max ? "" : `–${esc(eur(v.max))}`}</li>`));
    const hourLines = Object.entries(r.homeHelpHours ?? {}).map(([grade, h]) =>
      `<li>Grado ${esc(grade)}: ${esc(h.intensive?.[0])}–${esc(h.intensive?.[1])} h/semana intensiva${h.nonIntensiveMax != null ? `; no intensiva máx. ${esc(h.nonIntensiveMax)} h` : ""}</li>`);
    const centers = r.centers.length
      ? r.centers.map((c) => `<li><strong>${esc(c.name)}</strong> (${esc(c.town)}) — ${esc(c.type)}. ${esc(c.funding)}<br>${esc(c.travel)}${c.phone ? ` · Teléfono: <a href="tel:${esc(telHref(c.phone))}">${esc(c.phone)}</a>` : ""}${c.url ? ` · ${link(c.url, "Ficha oficial")}` : ""}</li>`).join("")
      : `<li>No hay centros de esta zona en los datos actuales.</li>`;
    const privateItem = (c) => `<li><strong>${esc(c.name)}</strong> (${esc(c.town)}) — ${esc(c.type)}. ${esc(c.funding)}<br>${esc(c.address)} · ${esc(c.travel)}${c.phone ? ` · Teléfono: <a href="tel:${esc(telHref(c.phone))}">${esc(c.phone)}</a>` : ""}${c.url ? ` · ${link(c.url, "Más información")}` : ""}</li>`;
    const privateGroup = (title, list) => list.length ? `<h4>${title}</h4><ul>${list.map(privateItem).join("")}</ul>` : "";
    const privateBlock = `<h3>Centros privados</h3>
      <p class="note">Solo centros privados sin plazas concertadas según el registro oficial de la Comunidad de Madrid; algunos figuran con PEVS. Confirma precio, plazas libres y condiciones con el centro.</p>
      ${r.privateCenters.length
        ? `${privateGroup("En tu zona", r.privateCenters.filter((c) => c.inNearbyTowns))}${privateGroup("Otros municipios cercanos", r.privateCenters.filter((c) => !c.inNearbyTowns))}`
        : `<p class="note">No hay centros privados verificados en los datos actuales.</p>`}`;
    $("c-out").innerHTML = `<h2>${esc(r.entity ?? "Servicios sociales")}</h2><p>${esc(r.detail ?? "")}</p>
      <p class="note">Grado: ${esc(r.grade)} · Preferencia: ${esc(r.preference)}</p>
      ${r.phone ? `<p>Teléfono: <a href="tel:${esc(telHref(r.phone))}">${esc(r.phone)}</a></p>` : ""}
      ${r.url ? `<p>${link(r.url, "Web oficial de servicios sociales")}</p>` : ""}
      <ol>${r.steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>
      ${r.notices?.applicationDeadline ? `<p class="note">${noticeMeta(r.notices.applicationDeadline)}</p>` : ""}
      <h3>Listas oficiales por servicio (${esc(data.manifest?.layers?.cuidados?.cut ?? "sin fecha")})</h3>
      <ul>${r.waitingLists.map((l) => `<li>${esc(l.label)}: ${esc(Number(l.people).toLocaleString("es-ES"))} personas</li>`).join("")}</ul>
      <h3>Centros cercanos con financiación pública o concertada</h3>
      <ul>${centers}</ul>
      <details><summary>Cuantías orientativas y horas de ayuda a domicilio</summary>
        <ul>${amountLines.join("")}</ul>
        <ul>${hourLines.join("")}</ul>
        <p class="note">Según la guía oficial de dependencia de la Comunidad de Madrid; el importe final depende de la capacidad económica.</p>
      </details>
      <ul>${r.warnings.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>
      ${privateBlock}`;
  } catch (e) {
    $("c-out").innerHTML = `<p class="warn">${esc(e?.message ?? "No se pudo preparar la orientación.")}</p>`;
  }
});

// --- Limpiar: controles por defecto, sin hash y panel de resultados vacío ---
$("t-clear").addEventListener("click", () => {
  clearHash();
  for (const [id, value] of Object.entries(DEFAULT_TRANSPORT_CONTROLS)) {
    if (value) $(id).value = value;
    else $(id).selectedIndex = 0;
  }
  $("t-out").className = "out";
  $("t-out").innerHTML = "";
});

$("s-clear").addEventListener("click", () => {
  clearHash();
  $("s-origin").selectedIndex = 0;
  $("s-case").selectedIndex = 0;
  $("s-pref").value = "equilibrio";
  $("s-out").innerHTML = "";
});

$("c-clear").addEventListener("click", () => {
  clearHash();
  $("c-origin").selectedIndex = 0;
  $("c-phase").value = "sin-solicitar";
  $("c-grade").value = "desconocido";
  $("c-alone").checked = true;
  $("c-pref").value = "no-sabe";
  $("c-out").innerHTML = "";
});

// El enlace compartible sigue a los controles: cambiar cualquiera de ellos
// actualiza el hash sin esperar a pulsar el botón de cálculo.
for (const [, id] of SHARE_FIELDS) $(id).addEventListener("change", syncHashFromControls);

// Arranque secuencial: los selects se pueblan en load(), así que el hash
// compartido solo puede restaurarse después (antes, la carrera dejaba los
// selects con valores por defecto). Si falla, «Reintentar» reejecuta start().
const TAB_FOR_PREFIX = [["t-", "tab-btn-transporte"], ["s-", "tab-btn-salud"], ["c-", "tab-btn-cuidados"]];
const GO_FOR_PREFIX = [["t-", "t-go"], ["s-", "s-go"], ["c-", "c-go"]];

async function start() {
  try {
    $("freshness").classList.remove("warn");
    $("freshness").textContent = "Cargando fechas de los datos…";
    await load();
    const applied = applyControlsFromHash();
    if (applied) {
      const tab = TAB_FOR_PREFIX.find(([prefix]) => applied.some((id) => id.startsWith(prefix)));
      if (tab) $(tab[1]).click();
      for (const [prefix, id] of GO_FOR_PREFIX)
        if (applied.some((field) => field.startsWith(prefix)) && !$(id).disabled) $(id).click();
    }
  } catch (e) {
    const detail = e?.message ? ` (${esc(e.message)})` : "";
    $("freshness").innerHTML = `No se pudieron cargar los datos${detail}. <button type="button" id="retry-load">Reintentar</button>`;
    $("freshness").classList.add("warn");
    const retry = $("retry-load");
    if (retry) retry.addEventListener("click", () => { retry.disabled = true; start(); });
  }
}

void start();
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});

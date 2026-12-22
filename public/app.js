import { planTransport, rankHealth, carePlan } from "./src/calc.mjs";
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
let data;
async function load() {
  const [manifest, transporte, salud, cuidados] = await Promise.all(
    ["manifest", "transporte", "salud", "cuidados"].map(async (n) => {
      const r = await fetch(`data/current/${n}.json`, { cache: "no-cache" });
      if (!r.ok) throw new Error(n);
      return r.json();
    }));
  data = { manifest, transporte, salud, cuidados };
  const L = manifest.layers;
  const stale = Object.entries(L).filter(([, v]) => v.stale);
  $("freshness").innerHTML =
    `Datos: Transporte ${esc(L.transporte.checkedOn)} · Salud corte ${esc(L.salud.cut)} · Cuidados ${esc(L.cuidados.cut)}` +
    (stale.length ? `<br><strong>Actualización pendiente en ${stale.map(([k]) => k).join(", ")}:</strong> se muestra la última versión verificada.` : "");
  $("freshness").classList.toggle("warn", stale.length > 0);
  $("sources").textContent = `Fuentes: ${L.transporte.source}; ${L.salud.source}; ${L.cuidados.source}. Versión de datos ${manifest.version}.`;
  const origins = Object.entries(transporte.origins);
  for (const id of ["t-origin", "s-origin", "c-origin"])
    $(id).innerHTML = origins.map(([k, v]) => `<option value="${k}">${esc(v.name)}</option>`).join("");
  const hospitals = Object.entries(salud.hospitals)
    .map(([k, v]) => `<option value="${k}">${esc(v.name)}</option>`).join("");
  const inter = Object.entries(transporte.interchanges)
    .filter(([k]) => !["hospital", "escorial"].includes(k))
    .map(([k, v]) => `<option value="${k}">${esc(v.name)}</option>`).join("");
  $("t-dest").innerHTML = `<optgroup label="Hospitales">${hospitals}</optgroup><optgroup label="Intercambiadores y estaciones">${inter}</optgroup>`;
  $("t-dest").value = "fjd";
  $("s-case").innerHTML = Object.entries(salud.cases)
    .map(([k, v]) => `<option value="${k}">${esc(v.name)}</option>`).join("");
}
document.querySelectorAll(".tab").forEach((b) => b.addEventListener("click", () => {
  document.querySelectorAll(".tab").forEach((x) => x.classList.toggle("active", x === b));
  for (const t of ["transporte", "salud", "cuidados"]) $(`tab-${t}`).hidden = t !== b.dataset.tab;
}));
$("t-go").addEventListener("click", () => {
  try {
    const r = planTransport(data, { origin: $("t-origin").value, destination: $("t-dest").value,
      dayType: $("t-day").value, arriveBy: $("t-time").value,
      durationMin: Number($("t-dur").value), marginMin: Number($("t-margin").value) });
    const verdictLabels = { "llegas-y-vuelves": "Llegas y vuelves", "no-llegas": "No llegas con el margen pedido", "por-verificar": "Por verificar" };
    $("t-out").innerHTML = `<h2>${esc(r.headline)}</h2>
      <p class="note"><strong>Resultado:</strong> ${esc(verdictLabels[r.verdict] ?? r.verdict)}</p>
      <p><strong>Ruta:</strong> ${esc(r.route)} · ≈${esc(r.oneWayMin)} min por trayecto (${esc(r.oneWayRange[0])}-${esc(r.oneWayRange[1])}), ${esc(r.transfers)} transbordo(s). Riesgo si pierdes el autobús: ${esc(r.risk)}.</p>
      <p><strong>Llegada:</strong> ${esc(r.arrivalStop)}${r.walkMin ? ` · paseo ≈${esc(r.walkMin)} min` : ""}</p>
      <p><strong>Primera vuelta tras la cita:</strong> salir ≈${esc(r.firstReturn.dep)}, llegar ≈${esc(r.firstReturn.arr)}. <strong>Última vuelta útil:</strong> ${esc(r.lastReturnText)}</p>
      <p>${esc(r.criticalText)}</p><ul>${r.warnings.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>`;
  } catch (e) {
    $("t-out").innerHTML = `<p class="warn">${esc(e?.message ?? "No se pudo calcular el trayecto.")}</p>`;
  }
});
$("s-go").addEventListener("click", () => {
  const rows = rankHealth(data, { origin: $("s-origin").value, healthCase: $("s-case").value, preference: $("s-pref").value });
  $("s-out").innerHTML = `<ol>${rows.map((r) => `<li><strong>${esc(r.hospitalName)}</strong> — puntuación ${esc(r.score)}
    (demora media ${esc(r.meanWaitDays)} días, ${esc(r.patients)} pacientes; viaje ≈${esc(r.oneWayMin)} min, ${esc(r.transfers)} transbordo(s)${r.status === "verificado-poco-razonable" ? "; poco razonable" : ""})<br><span class="note">${esc(r.route)}</span></li>`).join("")}</ol>`;
});
$("c-go").addEventListener("click", () => {
  const r = carePlan(data, { origin: $("c-origin").value, phase: $("c-phase").value,
    grade: $("c-grade").value, livesAlone: $("c-alone").checked });
  $("c-out").innerHTML = `<h2>${esc(r.entity ?? "Servicios sociales")}</h2><p>${esc(r.detail ?? "")}</p>
    ${r.phone ? `<p>Teléfono: ${esc(r.phone)}</p>` : ""}
    <ol>${r.steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>
    <h3>Listas oficiales por servicio (${esc(data.manifest.layers.cuidados.cut)})</h3>
    <ul>${r.waitingLists.map((l) => `<li>${esc(l.label)}: ${esc(Number(l.people).toLocaleString("es-ES"))} personas</li>`).join("")}</ul>
    <h3>Centros cercanos con financiación pública o concertada</h3>
    <ul>${r.centers.map((c) => `<li><strong>${esc(c.name)}</strong> (${esc(c.town)}) — ${esc(c.type)}. ${esc(c.travel)}</li>`).join("")}</ul>
    <ul>${r.warnings.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>`;
});
load().catch(() => { $("freshness").textContent = "No se pudieron cargar los datos. Inténtalo de nuevo."; });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});

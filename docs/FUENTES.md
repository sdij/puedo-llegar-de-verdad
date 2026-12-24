# Fuentes oficiales y licencias

Configuración máquina en `config/sources.json`. URLs verificadas el
23-12-2026 contra la beta exportada y los portales oficiales.

## Transporte — CRTM (diario)

- Datos abiertos: https://datos.crtm.es
- Conjunto GTFS interurbanos: https://datos.comunidad.madrid/dataset/red_de_autobuses_interurbanos_horarios_topologia
  (licencia personalizada: https://www.crtm.es/licencia-de-uso)
- Horarios PDF por línea: `https://www.crtm.es/datos_lineas/horarios/{id}.pdf`;
  18 PDF con SHA-256 y tamaño en `data/current/transporte.json > pdfSources`.
  Reediciones alternativas del mismo contenido se declaran en
  `config/sources.json > crtm-pdfs.alternateSha256` (ver «PDF pendientes»).
- Limitación conocida: el GTFS es parcial (sin viajes completos 720/724 y con
  mezcla de tipos de día en la 672). Por eso el pipeline detecta cambios pero
  no regenera horarios sin extracción y validación de cobertura.
- Extracción repetible: `npm run extract:transporte -- --id 8653H1 --pdf-dir /tmp/crtm --out /tmp/candidato.json`
  descarga si falta (o usa `--no-download`), con timeout de 30 s y límite de
  10 MiB, comprueba tamaño/SHA-256 contra `pdfSources` (con `--strict` falla
  si no coinciden), ejecuta `pdftotext -layout` y deja un candidato con
  rejillas, horas, reglas de frecuencia, `normalizedGrids` (horas deduplicadas
  y ordenadas por rejilla) y avisos. El candidato **no** modifica
  `data/current`: se contrasta con el PDF y se promociona a mano.
- Horarios promovidos desde PDF: 653H1/H2 y 655H1/H2 ya están en
  `schedules.lines` (26 tablas). Notas de revisión: en 653H2 el PDF imprime
  `19:19` literal y un `15:45` duplicado (se conserva el primero y se
  deduplica el segundo); el esquema no distingue fin de semana de agosto, así
  que 653 usa la rejilla general de septiembre-julio para sábado/domingo.
- PDF pendientes de revisión: 8224H1/H2 (línea 224, fuera del área de la
  beta) usan reglas de frecuencia y días lectivos/no lectivos, difíciles de
  mapear al esquema actual; 224H1/H2 (fuera de `pdfSources`) también tiene
  reglas de frecuencia y lectivos pendientes de revisión humana.
- Cartel 224 con doble reedición (revisado el 23-12-2026): el CDN de CRTM
  sirve de forma alternante el cartel del 2-ago (`8224H1` `dffa261a…`,
  270955 B; `8224H2` `b66ee983…`, 406309 B, «vigente desde el 03/08/26») y el
  del 25-ago (`3f142f6f…`, 259203 B; `190efbf4…`, 393635 B, «vigente desde el
  01/09/26»). El servicio es idéntico; la reedición nueva retira las
  anotaciones «bus-VAO» (nota «Servicios por el bus-VAO» y listas de salidas
  de verano) y renombra «AVDA. CANILLEJAS» a «AVENIDA DE CANILLEJAS». Por eso
  `pdfSources` fija el hash canónico (2-ago) y `alternateSha256` declara el de
  la otra reedición: el ciclo entre nodos del CDN no dispara cuarentenas, pero
  un tercer hash sí se detectaría como cambio real.
- Cobertura del motor: `npm run coverage` resume corredores, tablas, fuentes
  PDF, escenarios verificados/parciales/estimados y PDFs pendientes; los
  recuentos esperados viven en `config/coverage.json`. Devuelve código 1 si
  hay discrepancias, también con `--json`.

## Salud — Comunidad de Madrid / SERMAS (semanal)

- Detector (`salud-listas`): seis datasets JSON mensuales del portal de datos
  abiertos (quirúrgica, consultas externas y pruebas diagnósticas/terapéuticas,
  agregadas y por hospitales), p. ej.
  https://datos.comunidad.madrid/dataset/5adfb9ef-7444-4347-9498-70f8115007b2/resource/04d8e513-d682-456e-a509-0020333f4f5a/download/lista-de-espera-quirurgica-por-hospitales.json
  (lista completa en `config/sources.json`; verificados 200 y hash estable el
  23-12-2026).
- Las páginas HTML de listas de espera
  (https://www.comunidad.madrid/salud/lista-espera-sanitaria y similares)
  **dejaron de monitorizarse**: rotan contenido entre peticiones (2 versiones
  en 6 descargas consecutivas) y provocaban cuarentenas falsas. Siguen siendo
  la referencia humana y la fuente del dato ya extraído.
- Corte de los datos actuales: noviembre de 2026. La extracción a JSON
  candidato sigue siendo manual y se valida antes de promover.

## Cuidados — Comunidad de Madrid, dependencia (mensual)

- Detector (`cuidados-listas`): datasets JSON del SAD en el portal de datos
  abiertos, la fuente máquina estable más próxima (solicitudes/resoluciones y
  beneficiarios/prestaciones), p. ej.
  https://datos.comunidad.madrid/dataset/e01de9fe-38a4-4786-8ff9-ee1c1dcc66e1/resource/481eb2aa-64a6-4760-aa48-cc88f593fd39/download/solicitudes-y-resoluciones-del-sistema-para-la-autonomia-y-atencion-a-la-dependencia.json
  (ambas URLs en `config/sources.json`; verificadas 200 y hash estable el
  23-12-2026).
- La página de listas
  (https://www.comunidad.madrid/asuntos-sociales/lista-espera-servicios-prestaciones-atencion-dependencia,
  corte actual del dato: 30 de noviembre de 2026) **dejó de monitorizarse**
  por el mismo motivo: rota contenido entre peticiones.
- Guía práctica (https://www.comunidad.madrid/asuntos-sociales/guia-practica-dependencia)
  y trámite (https://sede.comunidad.madrid/prestacion-social/reconocimiento-dependencia):
  **sin detector automático**. Son HTML que rotan contenido entre peticiones y
  entre horas, así que el hash no distingue ruido de cambio normativo; la
  revisión de cuantías/copagos/plazos/derechos es manual. La protección
  normativa sigue garantizada por la política de promoción: un candidato que
  toque esos campos nunca se autoaplica (compuerta `normative` probada en
  tests con una fuente sintética).
- Registro de centros de atención social (datos abiertos, CC BY 4.0):
  https://datos.comunidad.madrid/dataset/atencion_social_registro_centros
  (CSV/JSON actualizado el 15-12-2026; consultado el 23-12-2026). Los
  `privateCenters` se derivan de `sector = Personas mayores`, residencias y
  centros de día, y `tipo_gestion` `PRIVADA TOTAL` o `PRIVADA + PEVS` (sin
  plazas concertadas). Se excluyen la gestión pública, `PRIVADA CON PLAZAS
  CONCERTADAS`, los centros ya presentes en `centers` y los casos con
  contradicción oficial (Solsalud: su ficha de la Comunidad cita
  financiación total). `PRIVADA + PEVS` no equivale a concierto y se indica
  en `funding`. La lista se revisa a mano y no se autopromociona.
- Política de promoción: un candidato solo se promueve si cambia `waitingLists`
  o los metadatos permitidos (`meta.dataDate`, `meta.cut`, `meta.checkedOn`,
  `meta.source`, `meta.stale`). Cualquier cambio en cuantías, copagos, plazos,
  derechos, corredores o centros queda en cuarentena para revisión humana.
- Un cambio en las fuentes marcadas `normative` fuerza cuarentena aunque el
  candidato solo modifique listas. Nunca se autoaplican cambios normativos.
  Desde el 23-12-2026 ninguna fuente real lleva esa marca (las páginas HTML
  normativas rotaban contenido); la compuerta se mantiene en el pipeline y se
  cubre con una fuente sintética en los tests.

## Ajustables del motor (curados a mano, no extraídos)

- `transporte.json > corridors`: corredores con expediciones verificadas
  (origen, destinos, `rideMin`, tablas `outbound`/`return` con `direct: true`
  en las expediciones directas preferentes, o tabla de dobles horas `matrix`
  con `line` y `arrivalAdjust` por destino, `returnOffset` por destino para
  ajustar solo la salida de la vuelta y `zeroWalkDestinations`). Añadir un
  corredor es solo datos: el motor y la validación lo recogen sin tocar
  código.
- `transporte.json > directHospitalGateways`: hospital → clave de
  `gatewayTravel` con la opción directa estimada cuando no hay expedición
  verificada.
- `transporte.json > defaults`: estimación común (caminata por defecto
  `defaultWalkMin`, ruta sin verificar `unverifiedOneWayMin`, ventana de
  preferencia de directos `directPreferenceMin` y plantilla de intercambio).
- `cuidados.json > nearbyTowns`: pueblos cercanos por origen para filtrar
  los centros públicos/concertados; todo pueblo listado debe tener centros en
  `cuidados.centers`.
- `cuidados.json > privateCenters`: centros privados sin plazas concertadas
  con el mismo esquema que `centers`. No se filtran por `nearbyTowns`: se
  muestran todos, primero los del municipio/origen en `nearbyTowns` y después
  los de otros municipios cercanos; con preferencia «cerca» se ordenan antes
  los de corredor verificado dentro de cada grupo. Se validan y no pueden
  duplicar centros de `centers`.
- `config/coverage.json`: cuántos orígenes, corredores, tablas de líneas,
  tablas matriciales, fuentes PDF, casos y hospitales debe tener cada capa; lo
  verifica `scripts/validate.mjs`.

No forman parte de las fuentes oficiales: se editan a mano y quedan cubiertos
por la validación. En Cuidados no están entre las rutas promocionables, así
que un candidato que los toque va a cuarentena; en Transporte toda promoción
ya exige revisión humana.

## Actualización a demanda de todas las capas

`node scripts/update.mjs todas` (o `npm run update:all`) y la opción `todas`
del workflow manual ejecutan las comprobaciones en orden fijo `transporte →
salud → cuidados`. Cada capa conserva su política de promoción y cuarentena;
un fallo de fuente o una cuarentena no impide comprobar las capas siguientes.
Cada capa deja su informe en `update-reports/<capa>.json` y su issue
independiente. Si varias capas promueven en la misma ejecución, comparten un
único commit/push y un único despliegue. Para aportar candidatos se usa
`--candidate-root` (local) o `candidate_dir` (Actions) con una carpeta raíz
que puede contener subcarpetas opcionales `transporte/`, `salud/` y
`cuidados/`; cada una debe incluir un snapshot candidato completo.

## Atribución

Citar siempre organismo, fecha de corte y enlace a la fuente (la UI lo muestra
en el banner y el pie). Comprobar la licencia vigente de cada portal antes de
publicar; no se redistribuyen datos personales ni plazas libres, que no
constan en abierto.

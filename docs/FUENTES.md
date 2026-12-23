# Fuentes oficiales y licencias

Configuración máquina en `config/sources.json`. URLs verificadas el
21-12-2026 contra la beta exportada y los portales oficiales.

## Transporte — CRTM (diario)

- Datos abiertos: https://datos.crtm.es
- Conjunto GTFS interurbanos: https://datos.comunidad.madrid/dataset/red_de_autobuses_interurbanos_horarios_topologia
  (licencia personalizada: https://www.crtm.es/licencia-de-uso)
- Horarios PDF por línea: `https://www.crtm.es/datos_lineas/horarios/{id}.pdf`;
  18 PDF con SHA-256 y tamaño en `data/current/transporte.json > pdfSources`.
- Limitación conocida: el GTFS es parcial (sin viajes completos 720/724 y con
  mezcla de tipos de día en la 672). Por eso el pipeline detecta cambios pero
  no regenera horarios sin extracción y validación de cobertura.

## Salud — Comunidad de Madrid / SERMAS (semanal)

- https://www.comunidad.madrid/salud/lista-espera-sanitaria
- https://www.comunidad.madrid/salud/lista-espera-consultas-externas
- https://www.comunidad.madrid/salud/lista-espera-pruebas-diagnosticas-terapeuticas
- https://www.comunidad.madrid/salud/lista-espera-quirurgica
- Corte de los datos actuales: noviembre de 2026. Sin API estable localizada
  para demora por hospital y caso: detector de cambio + extracción asistida a
  JSON candidato validado antes de promover.

## Cuidados — Comunidad de Madrid, dependencia (mensual)

- Listas (`cuidados-listas`): https://www.comunidad.madrid/asuntos-sociales/lista-espera-servicios-prestaciones-atencion-dependencia
  (corte actual: 30 de noviembre de 2026)
- Guía práctica (`cuidados-normativo`, normativa): https://www.comunidad.madrid/asuntos-sociales/guia-practica-dependencia
- Trámite (`cuidados-normativo`, normativa): https://sede.comunidad.madrid/prestacion-social/reconocimiento-dependencia
- Política de promoción: un candidato solo se promueve si cambia `waitingLists`
  o los metadatos permitidos (`meta.dataDate`, `meta.cut`, `meta.checkedOn`,
  `meta.source`, `meta.stale`). Cualquier cambio en cuantías, copagos, plazos,
  derechos, corredores o centros queda en cuarentena para revisión humana.
- Un cambio en las fuentes marcadas `normative` fuerza cuarentena aunque el
  candidato solo modifique listas. Nunca se autoaplican cambios normativos.

## Ajustables del motor (curados a mano, no extraídos)

- `transporte.json > corridors`: corredores con expediciones verificadas
  (origen, destinos, `rideMin`, tablas `outbound`/`return` con `direct: true`
  en las expediciones directas preferentes, o tabla de dobles horas `matrix`
  con `line` y `arrivalAdjust` por destino, y `zeroWalkDestinations`). Añadir
  un corredor es solo datos: el motor y la validación lo recogen sin tocar
  código.
- `transporte.json > directHospitalGateways`: hospital → clave de
  `gatewayTravel` con la opción directa estimada cuando no hay expedición
  verificada.
- `transporte.json > defaults`: estimación común (caminata por defecto
  `defaultWalkMin`, ruta sin verificar `unverifiedOneWayMin`, ventana de
  preferencia de directos `directPreferenceMin` y plantilla de intercambio).
- `cuidados.json > nearbyTowns`: pueblos cercanos por origen para filtrar
  centros; todo pueblo listado debe tener centros en `cuidados.centers`.
- `config/coverage.json`: cuántos orígenes, casos y hospitales debe tener
  cada capa; lo verifica `scripts/validate.mjs`.

No forman parte de las fuentes oficiales: se editan a mano y quedan cubiertos
por la validación. En Cuidados no están entre las rutas promocionables, así
que un candidato que los toque va a cuarentena; en Transporte toda promoción
ya exige revisión humana.

## Atribución

Citar siempre organismo, fecha de corte y enlace a la fuente (la UI lo muestra
en el banner y el pie). Comprobar la licencia vigente de cada portal antes de
publicar; no se redistribuyen datos personales ni plazas libres, que no
constan en abierto.

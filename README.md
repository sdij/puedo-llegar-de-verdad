# ¿Puedo llegar de verdad? — despliegue estático con GitHub Actions + Pages

Beta para la Sierra Noroeste de Madrid (10 orígenes, 12 hospitales) con tres
capas: **Transporte** (llegar y volver el mismo día), **Salud** (espera oficial
+ viaje) y **Cuidados** (dependencia en Madrid). Sin cuentas para quien la usa
y sin guardar datos de visitantes.

**Elección de Sergio:** despliegue estático con GitHub Actions y GitHub Pages.
No hay servidor Node en producción: Actions construye `dist/` y Pages sirve
HTML, JS y JSON. Nada está publicado todavía; los pasos con cuenta de GitHub
los tiene que hacer Sergio (abajo).

## Cómo funciona

- `npm run build` (`scripts/build.mjs`) valida los datos y genera `dist/` con
  la UI (`public/`), el motor (`src/calc.mjs`), `data/current/*.json` +
  `data/manifest.json`, manifest PWA, service worker y `.nojekyll`. Si existe
  un archivo `CNAME` en la raíz, también se copia.
- Todas las rutas son **relativas**, así que la misma build funciona en
  `https://usuario.github.io/repo/` y en un dominio propio en la raíz.
- La UI lee el JSON al abrir y muestra banner con fecha/fuente por capa. Si
  una capa está `stale`, avisa y sirve la última versión verificada.
- Datos iniciales extraídos de la beta verificada el 21-12-2026:
  Transporte (horarios CRTM), Salud (demoras de noviembre de 2026) y Cuidados
  (listas a 30-11-2026). Fuentes y licencias en `docs/FUENTES.md`.

### Workflows

| Workflow | Cuándo | Qué hace |
|---|---|---|
| `.github/workflows/deploy.yml` | Push a `main`, manual o llamado por el de actualización | `npm test` + `npm run build` + despliegue a Pages (permisos mínimos: `contents: read` para construir; `pages: write` + `id-token: write` solo en el job de despliegue) |
| `.github/workflows/update.yml` | Transporte diario 05:15 UTC · Salud lunes 05:30 UTC · Cuidados día 2 05:45 UTC · manual | Comprueba la fuente oficial con `scripts/update.mjs`, sube informe como artefacto y decide según el resultado |

Resultados posibles de una comprobación:

- **Sin cambios:** no se commitea nada (evita commits diarios vacíos).
- **Cambio válido no normativo promovido** (solo con JSON candidato ya
  extraído y validado): tests + build, commit de `data/current`,
  `data/state.json` y `data/changelog.json` con `[skip ci]` para no disparar
  otro despliegue, y despliegue a Pages una sola vez desde este workflow.
- **Cambio sin candidato, cambio normativo/cuarentena o fuente caída:** no se
  promueve ni se commitea nada; la web sigue con la última versión buena. El
  informe queda como artefacto de la ejecución (90 días) y se abre o actualiza
  una issue «Datos \<capa\>: revisión pendiente» para que una persona lo revise.

### Qué se actualiza solo y qué sigue semiautomático

| Capa | Cadencia | Automático de verdad | Semiautomático y por qué |
|---|---|---|---|
| Transporte | Diario | Detectar cambios en GTFS/PDF CRTM por hash y avisar con issue | Regenerar horarios: el GTFS de interurbanos es parcial (sin 720/724 completas) y los PDF exigen extracción; hace falta preparar un JSON candidato, validarlo y relanzar el workflow manual con `candidate_dir` |
| Salud | Semanal | Detectar nuevo corte en las páginas oficiales y avisar | Extraer demora por hospital/caso: no hay API estable localizada para ese detalle; candidato asistido igual que Transporte |
| Cuidados | Mensual | Detectar cambios en listas y guía y avisar | Listas: candidato validable. Cuantías, copagos, plazos y derechos: **cuarentena normativa**, nunca se autoaplican; revisión humana siempre |

Es decir: la app **nunca sirve datos viejos como si fueran nuevos**; o están
actualizados y validados, o el banner dice la fecha y que hay actualización
pendiente, y la issue deja constancia para revisarlo.

## Pasos que solo puede hacer Sergio con su cuenta de GitHub

1. **Crear el repositorio** en github.com (botón *New*). Nombre sugerido:
   `puedo-llegar-de-verdad`. Puede ser público o privado según el plan;
   comprueba en el momento si Pages con repo privado requiere plan de pago.
   No inicialices con README si vas a subir este código tal cual.
2. **Subir el código.** Dos vías:
   - Web: en el repo vacío, *uploading an existing file*, descomprime el ZIP
     en tu ordenador y arrastra **el contenido** de la carpeta (incluida la
     carpeta oculta `.github`, imprescindible para Actions). Ojo: la subida web
     puede saltarse carpetas ocultas; comprueba que `.github/workflows/`
     aparece en el repo.
   - Git (recomendado): descomprime el ZIP, entra en la carpeta y ejecuta
     `git init -b main`, `git add .`, `git commit -m "Beta inicial"`,
     `git remote add origin https://github.com/TU-USUARIO/puedo-llegar-de-verdad.git`
     y `git push -u origin main`.
3. **Activar Pages:** en el repo, *Settings → Pages → Build and deployment →
   Source: **GitHub Actions***. No elijas «Deploy from a branch».
4. **Comprobar el primer despliegue:** pestaña *Actions* → workflow
   «Desplegar en GitHub Pages». Al terminar, la URL será
   `https://TU-USUARIO.github.io/puedo-llegar-de-verdad/`
   (también aparece en *Settings → Pages* y en el job de despliegue).
5. **Probar la URL real** en el móvil: Transporte Cerceda → Fundación Jiménez
   Díaz para estar a las 9:00 debe recomendar la 672A de las 7:28.
6. **QR y difusión, solo con la URL real ya funcionando:** genera el QR sobre
   esa dirección exacta (la propia beta tiene sección «Difundir la beta» para
   pegarla y obtener QR, texto de WhatsApp y cartel). No imprimas QR de una
   URL prevista: si cambia el usuario o el nombre del repo, el QR muere.
7. **Dominio propio (opcional, después):** compra el dominio donde quieras,
   crea un archivo `CNAME` en la raíz del repo con solo el dominio
   (p. ej. `puedollegar.example.org`), configúralo también en
   *Settings → Pages → Custom domain*, apunta el DNS según indique GitHub
   (CNAME a `TU-USUARIO.github.io` para subdominio) y activa *Enforce HTTPS*
   cuando el certificado esté listo. El build copia `CNAME` a `dist/`
   automáticamente. Si ya repartiste QR con la URL de github.io, seguirá
   funcionando; el QR nuevo debería usar el dominio.
8. **Revisión de cuarentena:** decide quién mira las issues
   «Datos …: revisión pendiente» y con qué aviso (GitHub notifica por correo
   a quien siga el repo). Sin esa revisión, un cambio de horarios o de listas
   se detecta y se avisa, pero no se aplica solo.

### Costes y límites a comprobar al crear la cuenta

- GitHub Pages y Actions tienen niveles gratuitos con límites (minutos de
  Actions, tamaño de sitio, ancho de banda) que cambian con el tiempo:
  compruébalos en la página de precios/límites de GitHub antes de decidir
  repo público o privado.
- Los workflows programados solo corren en la rama por defecto (`main`) y
  GitHub puede desactivarlos si el repo está inactivo mucho tiempo; el
  workflow manual siempre queda disponible en la pestaña *Actions*.
- Las horas cron son UTC y pueden retrasarse en horas punta de GitHub.

## Desarrollo local

```bash
npm test            # cálculo + pipeline + build estático
npm run build       # genera dist/ (validando datos antes)
npm run validate    # esquema y rangos de data/current
npm run update:transporte   # o update:salud / update:cuidados
npm start           # solo vista previa local con Node; producción es estática
```

Casos verificados en tests: Cerceda→Fundación Jiménez Díaz estar 9:00
(672A 7:28, llegada ≈8:33); Colmenar Viejo→La Paz 10:00 (726 9:10, ≈9:39);
traumatología desde Cerceda con Villalba primero (25,6); Cuidados sin
solicitar viviendo sola (Mancomunidad Las Cañadas, S13, teleasistencia);
build con rutas relativas para subruta de Pages.

Para promover un candidato extraído a mano en local:
`node scripts/update.mjs transporte --candidate candidatos/transporte`
(valida esquema/rangos y guarda copia previa). En GitHub, lo mismo con el
workflow manual «Actualizar datos abiertos» y el campo `candidate_dir`.

## Rollback

- **Datos:** cada promoción guarda copia en `data/versions/backup-<fecha>-<capa>`
  en local; en GitHub, el historial de commits de `data/current` es el
  rollback: revierte el commit de datos y el push a `main` redespliega.
- **Web:** revierte el commit que rompió el build; Pages sirve el último
  despliegue bueno hasta que uno nuevo termine bien.
- La versión inicial de datos también está en `data/versions/2026-12-21/`
  si esa carpeta se conserva en el repo.

## Pendiente de Sergio

1. Crear la cuenta/repositorio y subir el código (pasos 1-4).
2. Decidir dominio propio o quedarse con `usuario.github.io/repo` para el QR.
3. Quién revisa las issues de cuarentena y prepara candidatos semiautomáticos.

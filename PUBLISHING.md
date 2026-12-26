# Plan de publicación — GitHub + npm

Guía para publicar **`ngx-document-uploader@0.1.0`** en GitHub y npmjs. Sustituye `<usuario>` por tu cuenta si alguna vez cambia el nombre; el plan asume la configuración actual:

| Dato                   | Valor                                            |
| ---------------------- | ------------------------------------------------ |
| Paquete npm            | `ngx-document-uploader`                          |
| Repositorio GitHub     | `pablomillaquen/ngx-document-uploader` (público) |
| Cuenta npm / GitHub    | `pablomillaquen`                                 |
| Primera versión        | `0.1.0` (licencia MIT)                           |
| Carpeta que se publica | `dist/document-uploader` (solo la librería)      |
| Workflows              | `.github/workflows/ci.yml` y `publish.yml`       |

## Estado actual (26 dic 2026)

- **Repositorio GitHub**: [`pablomillaquen/ngx-document-uploader`](https://github.com/pablomillaquen/ngx-document-uploader) público, solo la librería y su documentación. CI en verde; tags/releases `v0.1.0` y [`v0.1.1 — npm README fix + provenance`](https://github.com/pablomillaquen/ngx-document-uploader/releases/tag/v0.1.1) publicados; la homepage del repo apunta a npm.
- **npm**: [`ngx-document-uploader`](https://www.npmjs.com/package/ngx-document-uploader) con `latest = 0.1.1` (9 archivos, ~842 kB, licencia MIT).
  - `0.1.0` se publicó el 26-dic-2026 con `npm stage publish` + `npm stage approve` (el `npm publish` directo daba `E_STAGE_REQUIRED` con el token local). npm deja el placeholder `0.0.0-stage`, que no es `latest`.
  - `0.1.1` se publicó automáticamente desde el tag `v0.1.1` con **npm Trusted Publishing (OIDC) + provenance** (`publish.yml`, run `52023624268`): es la primera versión con atestación SLSA y la que hizo que **npmjs.com muestre el README**.
- **Trusted Publishing**: ✅ configurado en npmjs.com → paquete → Settings/Access → Trusted publishing → GitHub Actions (`pablomillaquen`, `ngx-document-uploader`, `publish.yml`, **Allow npm publish**). El intento por CLI con el token granular local daba `E403` (los tokens que omiten 2FA no pueden gestionar trusted publishers); se hizo desde la web.
- **README en npmjs.com**: resuelto en `0.1.1` (ver nota más abajo).
- **Pendiente**: solo el anuncio/comunicación. Las próximas versiones se publican con bump + tag `vX.Y.Z`.

Ya está preparado en el repositorio:

- `projects/document-uploader/package.json` con `repository`, `homepage`, `bugs`, `author`, keywords, `publishConfig.access = public`, y `LICENSE` dentro del paquete.
- `scripts/verify-package.mjs`: puerta de calidad del paquete construido (metadatos, exports, archivos obligatorios, ausencia de fuentes/tests, tamaños de chunks, `README`/`LICENSE`). Admite `--tag vX.Y.Z` para comprobar que el tag coincide con la versión.
- Scripts raíz: `npm run verify:package`, `npm run release:check` (worker + prettier + 110 tests unitarios + build + verificación del paquete) y `npm run release:publish` (lo anterior + `npm publish`).
- `.github/workflows/ci.yml`: CI en `main`/PR (worker, formato, tests unitarios, build y verificación del paquete).
- `.github/workflows/publish.yml`: publicación al hacer push de un tag `v*` con **npm Trusted Publishing (OIDC, sin `NPM_TOKEN`)**, provenance, comprobación de versión y comportamiento idempotente (si la versión ya está en npm, no falla).
- READMEs (`README.md` para GitHub y `projects/document-uploader/README.md` para npm) con badges y roadmap.

## Estrategia recomendada (resumen)

1. ~~Crear el repositorio público en GitHub y subir `main`~~ ✅ hecho; el push ejecuta CI.
2. ~~Publicar `0.1.0` en npm desde este equipo (staged publish + aprobación 2FA)~~ ✅ hecho.
3. ~~Configurar **Trusted Publishing** en npm para el workflow `publish.yml`~~ ✅ hecho desde npmjs.com.
4. ~~Crear el tag/release `v0.1.0` en GitHub~~ ✅ hecho; el workflow validó todo y omitió la subida porque el paquete aún no estaba en npm.
5. ~~Publicar `0.1.1` con tag → GitHub Actions → npm con provenance~~ ✅ hecho (y arregló el README en npmjs.com). Las siguientes versiones siguen el mismo flujo.

> ¿Por qué la primera publicación fue manual? npm solo permite asociar un Trusted Publisher a un paquete que ya existe en el registry. Además, la atestación de provenance solo la genera un entorno OIDC de CI (GitHub Actions); `0.1.0` no la tiene y desde `0.1.1` sí.

### Nota — README en npmjs.com tras un staged publish

La primera publicación con `npm stage publish` + `npm stage approve` (`0.1.0`) dejó la página de npmjs.com sin README (“This package does not have a README”) aunque el tarball incluía `README.md` y el registry lo tenía poblado (`npm view ngx-document-uploader readme` devolvía ~30 kB). Es un bug conocido de npm con el flujo staged ([npm/cli#9405](https://github.com/npm/cli/issues/9405)): la extracción/denormalización del README para la web no se ejecuta al aprobar el stage. **Solución**: publicar la siguiente versión con un `npm publish` normal (no staged). Se hizo con `0.1.1` vía Trusted Publishing y el README ya se muestra en npmjs.com. Para paquetes nuevos con staged bootstrap: publicar un patch por el flujo normal después de la primera aprobación.

## Fase 0 — Comprobaciones previas (~5 min)

- [x] Confirmar que el repo `pablomillaquen/ngx-document-uploader` es público y que el CI está en verde (`gh run list --repo pablomillaquen/ngx-document-uploader`).
- [x] **2FA** activo en la cuenta npm (se usó en la aprobación del staged publish).
- [x] Verificar herramientas:

```bash
node -v                              # >= 22.13 (recomendado 24)
npx -y npm@latest --version          # p. ej. 12.x (npm 10 local no tiene npm trust)
npm whoami                           # pablomillaquen
git status                           # árbol limpio
npm view ngx-document-uploader version   # 0.1.0 (antes de publicar daba 404)
```

Si alguna vez cambias el nombre de usuario o del repositorio, actualiza: `projects/document-uploader/package.json` (`homepage`, `repository`, `bugs`, `author`), `package.json` raíz, `EXPECTED_REPO` en `scripts/verify-package.mjs`, los badges de ambos READMEs y los campos del Trusted Publisher.

## Fase 1 — GitHub (ya completada)

- [x] Repositorio público `pablomillaquen/ngx-document-uploader` con la librería en `main` (sin apps de demo ni harness de tests).
- [x] Workflows de CI y publicación incluidos en `.github/workflows/`.
- [ ] Opcional recomendado: en GitHub → Settings → Branches, proteger `main` exigiendo el check `Unit tests, build & package check`; en Settings → Code security activar Dependabot y secret scanning.

```bash
gh run list --repo pablomillaquen/ngx-document-uploader
gh run watch
gh repo edit pablomillaquen/ngx-document-uploader \
  --add-topic angular,angular-21,pdf,pdf-viewer,pdfjs,uploader,document-viewer,reactive-forms,typescript
```

## Fase 2 — Primera publicación en npm (`0.1.0`) ✅ hecha

> `npm publish` directo falló con `E_STAGE_REQUIRED`: con npm 12 y un token que no puede saltarse 2FA, la **primera versión** de un paquete que aún no existe debe publicarse como _staged publish_ y aprobarse después con prueba de presencia (2FA en el navegador).

Procedimiento seguido el 26-dic-2026:

```bash
cd /Users/pablomillaquen/Proyectos/plugin_visualizador
npm run release:check        # worker + prettier + 110 tests + build + verificación del paquete

# 1) Subir la versión a staging (npm crea el placeholder 0.0.0-stage)
npx -y npm@latest stage publish ./dist/document-uploader --access public
npx -y npm@latest stage list        # esperar a que el estado pase de validating a staged

# 2) Aprobar con 2FA (abre el navegador para autenticar la cuenta pablomillaquen)
npx -y npm@latest stage approve <stage-id>
```

- [x] `0.1.0` publicada: https://www.npmjs.com/package/ngx-document-uploader (`latest: 0.1.0`).
- [x] Verificado con `npm view ngx-document-uploader version dist-tags versions license repository.url`: `latest = 0.1.0`, licencia MIT, repositorio correcto.
- [x] Smoke test real: app Angular 21 limpia + `npm install ngx-document-uploader@0.1.0` → build con chunks perezosos (`pdf` ~112 kB, `pdf-worker` ~311 kB) y visor renderizando un PDF real de 3 páginas sin errores de consola.
- [x] Release notes de GitHub actualizadas con `npm install ngx-document-uploader`.

Las siguientes versiones se publican mediante tag + Trusted Publishing (Fase 5). Si alguna vez hay que publicar a mano, usar el flujo que permita npm en ese momento (staged publish + approve, o un token con 2FA).

## Fase 3 — Trusted Publishing (OIDC) ✅ hecho

Hacerlo **inmediatamente después** de que `0.1.0` exista en npm (un Trusted Publisher nuevo debe completar su primera publicación en **2 días** o caduca y hay que recrearlo).

> **Estado: ✅ configurado el 26-dic-2026 desde la web de npm** (Opción A). El intento por CLI (`npx -y npm@latest trust github ngx-document-uploader --repo pablomillaquen/ngx-document-uploader --file publish.yml --allow-publish -y`) devolvió `E403: Granular access tokens that bypass two-factor authentication may not perform this action`; los tokens granulares que omiten 2FA no pueden gestionar trusted publishers. Con el Trusted Publisher configurado y `npm publish` permitido, el tag `v0.1.1` publicó correctamente con provenance.

**Opción A — web de npm** (paquete → Settings → Trusted publishing → GitHub Actions):

| Campo                | Valor                                      |
| -------------------- | ------------------------------------------ |
| Organization or user | `pablomillaquen`                           |
| Repository           | `ngx-document-uploader`                    |
| Workflow filename    | `publish.yml` (solo el nombre, no la ruta) |
| Environment name     | _(vacío)_                                  |
| Allowed actions      | marcar **`npm publish`**                   |

**Opción B — CLI** (requiere npm ≥ 11.15 y 2FA; pide OTP):

```bash
npx -y npm@latest trust github ngx-document-uploader \
  --repo pablomillaquen/ngx-document-uploader \
  --file publish.yml \
  --allow-publish \
  -y
```

- [x] `--allow-publish` / casilla **Allow npm publish** es obligatorio: desde el 3 de septiembre de 2026 un Trusted Publisher nuevo solo permite `npm stage publish` (aprobación manual con 2FA) salvo que se habilite explícitamente la publicación directa. Sin esto, `npm publish` del workflow será rechazado.
- [x] El `repository.url` de `package.json` debe coincidir con `pablomillaquen/ngx-document-uploader` (ya está configurado) o la validación OIDC falla.
- [x] El workflow `.github/workflows/publish.yml` ya incluye lo necesario: `permissions: id-token: write`, `setup-node@v6` con Node 24, actualización a npm latest y `npm publish --provenance` sin `NODE_AUTH_TOKEN`.
- [x] No crear secretos `NPM_TOKEN` (no son necesarios y son peores de rotar). Si algún día se usara un token granular como alternativa, habría que añadir `env: NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}` al paso de publicación.

## Fase 4 — Release `v0.1.0` en GitHub ✅ hecho

El workflow de publicación es idempotente: al subir el tag `v0.1.0` validó tests, formato, build, versión y paquete; como el paquete aún no estaba en npm, omitió la subida con un aviso (`Publish skipped`) y el run terminó en verde (run `52020867925`). El tag anotado `v0.1.0` y el release se crearon el 26-dic-2026 antes de la publicación en npm; ambos siguen siendo válidos.

```bash
git tag -a v0.1.0 -m "v0.1.0"
git push origin v0.1.0
gh run watch

gh release create v0.1.0 --verify-tag --generate-notes \
  --title "v0.1.0 — Primera versión" \
  --notes "Primera versión pública de ngx-document-uploader: subida de PDFs con visor integrado (pdf.js 6.5), pestañas multiarchivo, renombrar/eliminar, límites y Reactive Forms. Ver README y roadmap."
```

- [x] Run de `Publish to npm` en Actions en verde (validó todo y omitió la subida porque el paquete aún no estaba en npm).
- [x] Release revisada en GitHub: https://github.com/pablomillaquen/ngx-document-uploader/releases/tag/v0.1.0 (notas actualizadas con `npm install ngx-document-uploader`).

## Fase 5 — Próximas versiones (tag → npm con provenance)

> **Requisito**: Trusted Publisher configurado con `publish.yml` y **Allow npm publish** (Fase 3 ✅). Flujo ya probado con `v0.1.1`: run `52023624268` publicó `0.1.1` con provenance.

SemVer: `patch` para fixes, `minor` para funcionalidades compatibles, `major` para cambios rompedores. Mientras sea `0.x`, un `minor` puede romper; documéntalo en las notas. Los tags deben ser `v<versión>` (lo exige `verify-package --tag`).

```bash
cd /Users/pablomillaquen/Proyectos/plugin_visualizador
git pull --ff-only

# 1) Subir versión (ejemplo: 0.1.0 -> 0.1.1); usar minor/major según corresponda
npm --prefix projects/document-uploader version patch --no-git-tag-version

# 2) Verificar en local (opcional pero recomendado antes del tag)
npm run build
node scripts/verify-package.mjs --tag v0.1.1

# 3) Commit y push de main
git add projects/document-uploader/package.json
git commit -m "chore(release): v0.1.1"
git push origin main

# 4) Tag -> dispara .github/workflows/publish.yml (build + tests + verify + npm publish --provenance con OIDC)
git tag -a v0.1.1 -m "v0.1.1"
git push origin v0.1.1
gh run watch

# 5) Release con notas generadas
gh release create v0.1.1 --verify-tag --generate-notes --title "v0.1.1"
```

Qué hace el workflow automáticamente: `npm ci` → `check:worker` → `prettier:check` → tests unitarios → `build` → `verify-package.mjs --tag $GITHUB_REF_NAME` → comprueba si la versión ya existe → `npm publish ./dist/document-uploader --access public --provenance` con OIDC. No hay tokens de npm almacenados.

- [ ] Antes de un tag que incluya cambios de la librería: CI en `main` verde y, si es posible, `npm run release:check` en local.
- [ ] Si un run falla por versión ya publicada, no se puede reutilizar esa versión: sube un `patch` (p. ej. `0.1.2`).
- [ ] Si hay que retirar una versión: `npm deprecate ngx-document-uploader@0.1.1 "motivo"` y publicar un patch; `npm unpublish` solo se permite en las primeras 72 h y con restricciones, y el número de versión no se reutiliza.

## Fase 6 — Verificación posterior y comunicación (~10 min)

- [x] `npm view ngx-document-uploader versions` muestra `0.0.0-stage` (placeholder de npm), `0.1.0` y `0.1.1`; `npm dist-tag ls ngx-document-uploader` apunta `latest` a `0.1.1`.
- [x] `0.1.1` (publicada por CI) tiene **Provenance** SLSA: `npm view ngx-document-uploader@0.1.1 dist.attestations` devuelve la URL de atestaciones y `predicateType: https://slsa.dev/provenance/v1`.
- [x] Instalación real en Angular 21 (hecha con `0.1.0` desde el registry):

```bash
cd /tmp && rm -rf consumer && npx -y @angular/cli@21 new consumer --directory consumer --skip-git --skip-install --defaults
cd consumer && npm install && npm install ngx-document-uploader
# importar DocumentUploaderComponent (README Quick start) y ejecutar `ng build` / `ng serve`
```

- [x] Badges de README (npm version, npm downloads, CI) apuntan a las URLs correctas.
- [x] Homepage del repo en GitHub configurado con la URL de npm.
- [ ] Anuncio: enlace a npm y GitHub, roadmap abierto a contribuciones.

## Riesgos y mitigaciones

| Riesgo                                                                   | Mitigación                                                                                                                                           |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| El nombre `ngx-document-uploader` se ocupa antes                         | Está libre a 26-dic-2026; publicar `0.1.0` cuanto antes (Fase 2).                                                                                    |
| Primer `npm publish` falla por OTP/2FA o npm 10                          | Usar `npx -y npm@latest publish ...`; tener códigos de recuperación de npm a mano.                                                                   |
| Trusted Publisher mal configurado (workflow, repo o sin `allow-publish`) | Copiar los campos de la Fase 3 literalmente; probar con `v0.1.0`/próximo tag dentro de los 2 días; el error de OIDC indica el campo que no coincide. |
| El Trusted Publisher caduca a los 2 días sin usarse                      | Configurarlo justo después de publicar `0.1.0` y lanzar el primer tag/release en la misma sesión.                                                    |
| Tag y versión de `package.json` no coinciden                             | `verify-package.mjs --tag` falla antes de publicar; el workflow no llega a `npm publish`.                                                            |
| Se publican archivos incorrectos (fuentes, tests, raíz)                  | Publicar solo `dist/document-uploader`; `private: true` en la raíz; `verify:package` comprueba contenidos y `npm pack --dry-run` lo confirma.        |
| Fuga de credenciales                                                     | Sin `NPM_TOKEN` en el repo: OIDC + 2FA; nunca commitear `.npmrc` ni tokens; usar códigos de recuperación.                                            |
| Cambio de usuario/nombre de repo                                         | Actualizar metadatos de ambos `package.json`, `EXPECTED_REPO` en `verify-package.mjs`, badges y Trusted Publisher.                                   |
| `0.1.0` sin provenance                                                   | Esperado; las publicaciones vía tag (`0.1.1+`) sí la incluyen.                                                                                       |
| README vacío en npmjs.com tras el staged publish inicial                 | Bug de npm (npm/cli#9405): resolver publicando la siguiente versión con `npm publish` normal (hecho en `0.1.1` vía Trusted Publishing).              |
| Tamaño del paquete (~843 kB, sobre todo worker + mapas)                  | Aceptable para el primer release; se pueden desactivar source maps o minificar más adelante.                                                         |
| Compatibilidad futura con Angular 22                                     | `peerDependencies` admite `>=21.0.0`; probar con Angular 22 antes de anunciar soporte y ajustar si hiciera falta.                                    |

## Cronograma estimado (lo que queda)

| Fase                      | Tiempo    |
| ------------------------- | --------- |
| 6. Anuncio y comunicación | 5 min     |
| **Total restante**        | **5 min** |

## Checklist final

- [x] `npm view ngx-document-uploader version` daba 404 antes de publicar y 2FA activo.
- [x] `npm run release:check` en verde (110 tests unitarios + build + `verify:package`).
- [x] Repo `pablomillaquen/ngx-document-uploader` creado, público, `main` subido con el plugin y CI configurado.
- [x] `0.1.0` publicada vía staged publish + aprobación 2FA y visible en npmjs.com.
- [x] Trusted Publisher de GitHub Actions configurado con `publish.yml` y **Allow npm publish**.
- [x] Tag `v0.1.0` + GitHub Release creados; workflow de publicación en verde (omitió la subida porque el paquete aún no estaba en npm).
- [x] Siguiente versión (`0.1.1`): bump → commit → push → tag `v0.1.1` → workflow publicó con provenance → release [`v0.1.1`](https://github.com/pablomillaquen/ngx-document-uploader/releases/tag/v0.1.1).
- [x] README visible en npmjs.com (arreglado con la publicación regular de `0.1.1`; ver nota sobre npm/cli#9405).
- [x] Smoke test de instalación desde npm en app Angular 21 y badges correctos.
- [ ] Anuncio público (npm + GitHub + roadmap abierto a contribuciones).

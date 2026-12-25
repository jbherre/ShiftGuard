# ADR 0007: Mantenimiento casi automático de los escáneres

[English](0007-scanner-update-bot.md) · **Español**

- Estado: **aceptado** (2026-12-21)

## Contexto

ShiftGuard fija cada escáner (versión + SHA-256) en `tools.lock.json`, dentro de la tarea. Eso protege la cadena de suministro, pero exige actualizar a mano. Dependabot y Renovate no sirven: no saben verificar binarios de releases. Actualizar desde el portal tampoco: el portal necesitaría escribir en el repo y publicar la extensión, un privilegio que no debe tener una aplicación web.

## Decisión

Un bot propio (`packages/updater` + `.github/workflows/scanner-updates.yml`) que corre a diario:

1. **Cuarentena:** solo toma releases estables que llevan publicados un mínimo de días, según la fuerza de la verificación disponible: 3 días con firma Sigstore, 7 con archivo de checksums y 14 con solo el digest de GitHub. Si el release más nuevo no trae los binarios (Checkov a veces), prueba el anterior.
2. **Verificación** con lo más fuerte que ofrezca cada proyecto, configurado en `tool-sources.json`:

   | Escáner  | Verificación                                                                     |
   | -------- | -------------------------------------------------------------------------------- |
   | Trivy    | Bundle Sigstore firmado por `reusable-release.yaml` en un tag `v*`               |
   | Opengrep | Certificado y firma cosign del workflow de release de `opengrep/opengrep`        |
   | Gitleaks | Archivo de checksums del release + digest de GitHub; reglas por git blob del tag |
   | Checkov  | Solo digest de GitHub (el proyecto no firma ni publica checksums)                |

   cosign está fijado por SHA-256.

3. **Pruebas:** suite completa, pruebas de reglas y **test de contrato**: la tarea empaquetada con la versión nueva debe seguir encontrando en `demo/` los hallazgos plantados de cada escáner.
4. **Un PR por escáner.** Se fusiona solo (auto-merge, squash) cuando la verificación, el contrato y la salud del proyecto están bien y no es una versión mayor; los checks obligatorios de la rama siguen aplicando. En cualquier otro caso queda con la etiqueta `needs-review`.
5. **Salud:** si un proyecto se archiva o cambia de licencia, se abre un issue. Política: un escáner abandonado o con licencia no abierta se retira en una versión menor, con aviso.

## Seguridad del propio bot

- Permisos mínimos por job; el token con escritura solo existe en el paso de push y PR, nunca en los pasos que ejecutan los binarios nuevos (`persist-credentials: false`).
- Descargas solo de `github.com`; el lock solo acepta URLs de releases de GitHub.
- El bot no publica la extensión: una versión nueva llega a los usuarios solo con el release (manual por ahora).
- `tool-sources.json` (identidades de firma, licencias esperadas) se revisa como código.

## Consecuencias

- Mantenimiento: revisar solo los PRs con `needs-review` (versiones mayores, verificación o contrato fallidos).
- Checkov queda en la versión con binarios más reciente y con la verificación más débil; si deja de publicar binarios, se evaluará instalarlo de otra forma.
- Requiere en el repo: permitir que GitHub Actions cree PRs y habilitar auto-merge. Los PRs creados con `GITHUB_TOKEN` no disparan workflows, por eso el bot despacha CI y CodeQL en su rama.

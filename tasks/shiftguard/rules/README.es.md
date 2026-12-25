# Conjuntos de reglas fijados

[English](README.md) · **Español**

Los archivos de esta carpeta van empaquetados dentro de la tarea (`dist/rules`) y se pasan a los escáneres de forma explícita, así que
el repositorio que se escanea no puede cambiar ni desactivar las reglas.

| Archivo         | Origen                                                                                                             | Versión | Licencia                                                         | SHA del blob de Git                        |
| --------------- | ------------------------------------------------------------------------------------------------------------------ | ------- | ---------------------------------------------------------------- | ------------------------------------------ |
| `gitleaks.toml` | [gitleaks/gitleaks `config/gitleaks.toml`](https://github.com/gitleaks/gitleaks/blob/v8.30.1/config/gitleaks.toml) | v8.30.1 | [MIT](https://github.com/gitleaks/gitleaks/blob/v8.30.1/LICENSE) | `256f64790ea6d954f0041024be2938089ae1e7a7` |

Actualízalo junto con la versión del escáner en `tools.lock.json`, en un PR revisado, y comprueba
el SHA del blob con `git hash-object <file>` contra el tag del proyecto original.

## `opengrep/`: paquete de reglas de ShiftGuard (MIT)

Reglas propias para [Opengrep](https://github.com/opengrep/opengrep) (el fork abierto de Semgrep CE,
ver ADR 0006), centradas en los riesgos de OWASP Top 10 y OWASP CI/CD. La severidad sale del puntaje
`security-severity` de cada regla (9.5 crítica, 7.5 alta, 5.5 media, 3.0 baja).

| Archivo               | Cubre                                                                                                                       |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `python.yml`          | eval/exec, comandos de shell, SQL armado con formato, pickle/yaml.load, TLS desactivado, MD5/SHA-1, modo debug de Flask     |
| `javascript.yml`      | eval/Function, child_process, SQL por concatenación, TLS desactivado, hashes débiles, DOM XSS, tokens con Math.random       |
| `java.yml`            | SQL por concatenación, Runtime.exec / sh -c, ObjectInputStream, hashes débiles, TLS que confía en todo                      |
| `csharp.yml`          | SQL por concatenación, BinaryFormatter / TypeNameHandling, hashes débiles, TLS desactivado, cmd/sh con entrada del usuario  |
| `go.yml`              | SQL con Sprintf, sh -c, InsecureSkipVerify, hashes débiles                                                                  |
| `azure-pipelines.yml` | persistCredentials, `$(System.AccessToken)` en línea, descargar y ejecutar, secretos literales, imágenes sin versión fijada |

Cada regla tiene casos positivos y negativos en `test/rules/` (anotaciones `# ruleid:` / `# ok:`).
Ejecútalos con `npm run test:rules` (Linux; el CI los ejecuta en cada cambio). El script usa
`--strict`, así que un archivo de reglas que no cargue hace fallar la ejecución en vez de omitirse.

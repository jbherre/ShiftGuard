# ADR 0011: Una sola interfaz para el portal y la extensión

[English](0011-shared-interface.md) · **Español**

- Estado: **aceptado** (2026-12-21)
- Ajusta: [ADR 0002](0002-portal-frontend-stack.es.md) (componentes, tablas, gráficos y formularios)

## Contexto

La extensión usaba `azure-devops-ui`, atado a React 16, y el portal iba a usar shadcn/ui, Tailwind y Recharts. Serían dos interfaces, dos versiones de React y dos veces cada corrección. Además, la pieza central del diseño aprobado, la compuerta, no existe en ninguna librería.

## Decisión

1. **Paquete `@shiftguard/design`** con componentes, temas, movimiento, formatos y textos. Lo usan el portal, la pestaña del build y el hub.
2. **React 19 en todo.** La extensión empaqueta su propio React, así que no depende del que use Azure DevOps.
3. **CSS propio con variables.** Dentro de Azure DevOps se conservan su letra, su azul y su tema.
4. **SVG propio y elementos nativos** (`<dialog>`, `<details>`): funcionan con la CSP estricta sin excepciones.
5. **Un catálogo de textos** en español e inglés con i18next. Una prueba comprueba que ambos tengan las mismas claves y variables.
6. **Movimiento solo para explicar un cambio**, sin librerías. Con `prefers-reduced-motion` no corre ninguno.
7. **`zod` sin compilación dinámica** en el portal (`jitless`): por defecto usa `new Function`, que la CSP prohíbe.

## Alternativas

| Opción                          | Por qué no                                                                       |
| ------------------------------- | -------------------------------------------------------------------------------- |
| Mantener `azure-devops-ui`      | Obliga a React 16 y no sirve en el portal                                        |
| shadcn/ui, Radix y Tailwind     | Muchas dependencias para pocos componentes comunes; la compuerta es propia igual |
| Recharts                        | Tres gráficos sencillos no justifican su peso                                    |
| TanStack Table, react-hook-form | Aún no hacen falta. Se revisan con los formularios de excepciones (4b)           |
| Fluent UI React v9              | Inyecta estilos en el navegador, lo que complica la CSP                          |

## Consecuencias

- Una mejora llega a las tres vistas a la vez.
- La accesibilidad es responsabilidad nuestra: axe revisa todas las vistas en el CI. `eslint-plugin-jsx-a11y` aún no admite ESLint 10.
- La pestaña pesa unos 840 kB porque lleva su propio React y sus textos.
- Si Azure DevOps cambia su aspecto, hay que ajustar `ui/src/host.css` a mano.

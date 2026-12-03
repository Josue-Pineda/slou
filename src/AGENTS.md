# AGENTS.md — Subagente Frontend Web (`src/`, `public/`, `index.html`)

Directrices obligatorias para todo agente o subagente que desarrolle o ajuste la SPA operativa (`/cuenta`, `/staff`, `/admin`, `/kiosco`) y el sitio público (`/sitio`) en React + Vite.

## 1. Alcance y responsabilidad
- **Archivos bajo propiedad:** `src/**/*.ts`, `src/**/*.tsx`, `src/**/*.css`, `public/**`, `index.html`, `vite.config.ts`.
- **Arquitectura de carga:**
  - `src/main.tsx` separa en chunks independientes el sitio público (`src/site/Site.tsx`) de la aplicación autenticada (`src/App.tsx`, `theme.css`, `masonry.ts`, `responsiveTables.ts`). Conservar esta división para mantener `/sitio` liviano y sin dependencias de sesión.
  - La navegación interna del área de trabajo ocurre sin recargas completas vía `src/nav.ts` y transiciones en `src/motion.ts`.
  - Toda comunicación con el servidor pasa por `src/api.ts` hacia `/api/*` (nunca construir clientes `fetch` paralelos que omitan manejo de `ApiError` o cookies).

## 2. Restricciones estrictas de dependencias
- **Stack cerrado y minimalista:** React 19, `lucide-react`, iconos propios de Pilates (`src/PilatesIcons.tsx`) y fuentes autoalojadas `@fontsource-variable/manrope`, `@fontsource/bagel-fat-one` y `@fontsource/ibm-plex-mono`.
- **Prohibiciones explícitas:**
  - **Cero frameworks CSS** (Tailwind, Bootstrap, Bulma) ni bibliotecas de componentes UI (MUI, Chakra, Ant Design, shadcn/Radix): los tokens y estilos viven en `src/theme.css`, `src/styles.css`, `src/kiosk.css` y `src/payroll-projection.css`.
  - **Cero librerías de gráficas externas** (Chart.js, Recharts, D3, ECharts): todas las visualizaciones se construyen en `src/Charts.tsx` midiendo etiquetas con Canvas y ejes fijos de `11px`.
  - **Cero routers externos** (`react-router`, TanStack Router) y **cero stores globales externos** (Redux, Zustand, MobX) sin aprobación expresa del Manager.
  - **Cero importaciones de `worker/`** dentro de `src/`.

## 3. Seguridad, privacidad y política de cero credenciales en logs
- **Prohibido almacenar secretos o sesiones en el navegador:**
  - Nunca guardar tokens de sesión, contraseñas ni credenciales en `localStorage`, `sessionStorage` o `IndexedDB`. La autenticación depende exclusivamente de la cookie `HttpOnly` `slou_session` administrada por `worker/`.
- **Política de cero credenciales en logs del navegador:**
  - Nunca escribir `console.log`/`console.debug`/`console.error` con contraseñas, códigos OTP, correos/teléfonos de clientas, respuestas completas de `/api/me` o tokens OAuth.
  - En producción no dejar logs de depuración en componentes o handlers de eventos.
- **Variables de entorno y XSS:**
  - Nunca colocar llaves privadas o secretos en variables `VITE_*` ni en código cliente (todo archivo en `src/` se publica como Static Asset público).
  - Prohibido usar `dangerouslySetInnerHTML`, `innerHTML` o inyección de HTML sin sanitización estricta sobre datos provenientes del servidor o formularios.
- **Seguridad en dispositivos compartidos (`/kiosco`, `/staff`):** conservar la recarga en `pageshow` (`event.persisted`) de `src/App.tsx` para evitar sesiones cacheadas en navegación Atrás/Adelante.

## 4. Sistema de diseño, accesibilidad y UX móvil
- **Tokens y marca (`BRAND.md` y `src/theme.css`):**
  - **Solo modo claro** (`color-scheme: light`); nunca añadir modo oscuro.
  - Fondo cálido `#EBE4DA`, superficies `#FFFDF9`, tinta `#282313`, acento `#B79E81` (nunca texto blanco sobre `#B79E81`).
  - Radios de marca `28 / 20 / 14` px; botones de acción siempre con superficie y borde claramente clicables.
  - Contraste mínimo **WCAG AA** sobre el fondo real efectivo (mezclando transparencias de ancestros).
- **Escala tipográfica estricta:** usar exclusivamente tamaños de `FONT_SIZES` validados por `scripts/ui-audit.js`: `11, 12, 13, 14, 15, 16, 18, 20, 24, 28, 30, 32` px (expresados en `rem` o `clamp()` cuando aplique).
- **Responsividad móvil (`390px`):**
  - Cero desbordamiento horizontal (`scrollWidth <= clientWidth`).
  - Toda tabla de datos (`table.data:not(.sheet-table)`) se adapta en móvil mediante `src/responsiveTables.ts` (tarjetas apiladas de 2 columnas sin scroll lateral).
  - Pestañas superiores `.page-tabs` en una sola fila deslizable (`<= 60px` de alto) con pestaña activa visible.
  - Acciones destructivas de anulación deben usar `VoidButton` (confirmación inline en 2 pasos) y conservar feedback de «Deshacer» cuando el servidor lo soporte.
- **Sincronización con el servidor:** tras cualquier mutación (venta, entrada de inventario, pago, corrección de gasto), refrescar desde el servidor y garantizar consistencia entre vistas que muestren el mismo dato (Inicio, Hoja del mes, Gastos, Nómina, Inventario).
- **Textos en español:** toda etiqueta, validación, estado vacío y mensaje va en español natural del estudio; evitar instrucciones redundantes sobre cómo usar la interfaz.

## 5. Verificación visual obligatoria antes de entregar
Ningún cambio en `src/` se considera listo solo por compilar:
1. `npm run typecheck` y `npm run build`.
2. Sembrar datos extremos con `node scripts/ui-seed.mjs` contra el servidor local.
3. Declarar nuevos diálogos o formularios ocultos en `FORM_BUTTONS` / `INNER_FORMS` de `scripts/ui-audit.js`.
4. Ejecutar `uiAudit({ widths: [390, 820, 1024, 1440] })` en el navegador y verificar que devuelva `[]` (cero hallazgos de `contrast`, `font`, `button`, `tight`, `crowded`, `overflow`, `chart-scale`, `chart-cut` y `chart-overlap`).
5. Confirmar comportamiento real en teléfono (`390px`), tablet (`820px`/`1024px`) y escritorio (`1440px`).

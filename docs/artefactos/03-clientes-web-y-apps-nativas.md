# Artefacto 03 — Sistema Visual Web v2, Auditoría Automatizada, Apps Nativas (iOS/Android) y Kiosco

- **ID:** `ART-03`
- **Periodo:** 27 de octubre al 2 de diciembre de 2026
- **Subagentes involucrados:** Manager, Frontend Web (`src/`), App iOS (`ios/`), App Android (`android/`), Backend (`worker/`)
- **Artefactos resultantes en el repositorio:** `BRAND.md`, `src/theme.css`, `src/Charts.tsx`, `src/responsiveTables.ts`, `scripts/ui-audit.js`, `scripts/ui-seed.mjs`, `ios/SLOU/*`, `android/app/src/*`, `scripts/ios-fixtures.mjs`

---

## 1. Prompts iniciales introducidos en el Manager

### Prompt `P-05` — Rediseño visual web v2, sitio público moderno y experiencia móvil sin desbordes (28-oct a 02-dic-2026)
> **Intención y alcance entregado al Manager:**
> Unificar la identidad visual de SLOU (`BRAND.md`: fondo cálido `#EBE4DA`, tarjetas `#FFFDF9`, tinta `#282313`, acento `#B79E81`, tipografía Manrope e íconos Lucide + íconos propios de Pilates) en una interfaz solo clara con contraste WCAG AA, navegación sin recargas, auditoría visual automatizada contra datos extremos en 4 anchos de pantalla, modernización de `/sitio` y pulido integral móvil (tablas, gráficas, pestañas y confirmaciones seguras).

### Prompt `P-06` — Apps nativas iOS (SwiftUI) y Android (Kotlin + Compose) + Kiosco de tablet del estudio (27-oct a 27-nov-2026)
> **Intención y alcance entregado al Manager:**
> Construir clientes nativos reales (sin WebViews) conectados a la misma API `/api/*`: iOS SwiftUI como app completa de clientas y staff (referencia de textos y errores) con App Attest, APNs y Face ID; y Android Kotlin + Jetpack Compose enfocada en clientas y en un modo kiosco compartido para la tablet del estudio donde recepción activa el modo y las maestras pasan lista sin cuenta personal, compartiendo fixtures de contrato JSON entre ambas apps.

---

## 2. Artefacto generado inicialmente

1. **Sistema visual y auditoría web (`src/theme.css`, `scripts/ui-audit.js`, `scripts/ui-seed.mjs`):** navegación de dos niveles (riel lateral / barra inferior + pestañas), esqueletos de carga, gráficas SVG con medición en Canvas (`src/Charts.tsx`) y suite de auditoría visual en navegador.
2. **App iOS nativa (`ios/SLOU/`):** SwiftUI para iOS 17+ con **0 dependencias de terceros**, pruebas de contrato en `ios/SLOUTests/` contra fixtures generados desde `smoke`.
3. **App Android nativa (`android/`):** Kotlin + Jetpack Compose + Material 3 + OkHttp + Credential Manager + FCM + Play Integrity + Custom Tabs para Stripe + modo Kiosco (`ui/kiosk/`), reutilizando directamente `../../ios/SLOUTests/Fixtures` en Gradle.

---

## 3. Comentarios iterativos de ajuste sobre el artefacto

### Ajuste 1 — Reemplazo de Capacitor por app nativa SwiftUI
- **Comentario en revisión (27-oct):** Un contenedor WebView/Capacitor arriesga rechazo por la guía 4.2 de App Store y empeora biometría y gestos.
- **Ajuste:** Se construyó la app nativa en SwiftUI (`9b08cc5`) con App Attest (`86a588b`), APNs (`c803ddd`), Face ID en Keychain `.biometryCurrentSet` y modo staff integrado (`fbd47a4`, `b06f4e5`).

### Ajuste 2 — Bug real de legibilidad en modo oscuro → política «Solo modo claro»
- **Comentario en revisión (28-oct):** En el iPhone real configurado en modo oscuro, textos y listas del sistema salían blancos sobre las tarjetas crema.
- **Ajuste:** Se forzó `.preferredColorScheme(.light)` en iOS (`83df79b`), `color-scheme: light` en web y tema claro fijo en Android (`Theme.kt`), quedando como restricción permanente en `AGENTS.md`.

### Ajuste 3 — Regla de auditoría visual obligatoria con datos extremos
- **Comentario en revisión (29-oct a 09-nov):** Al probar con montos de 7 dígitos y nombres largos aparecieron etiquetas rotas, encabezados encimados (`.section-title` con `-6px`), formularios sin aire y botones que parecían texto plano.
- **Ajuste:** Se amplió `scripts/ui-audit.js` con las reglas `contrast`, `font` (`FONT_SIZES` 11–32 px), `tight`, `crowded`, `button`, `chart-scale`, `chart-cut`, `chart-overlap` y control de pestañas de una fila (`<= 60 px`). Se instauró el gate obligatorio: **ningún push de UI sin `uiAudit({ widths: [390, 820, 1024, 1440] })` devolviendo `[]`** (`6aac266`, `c23d7aa`, `0a09578`).

### Ajuste 4 — Acotamiento de Android a Clientas + Kiosco de tablet y pin de Lucide
- **Comentario en revisión (03-nov, 12-nov y 24-nov):** Mantener duplicadas pantallas administrativas complejas en Android duplicaba esfuerzo; lo que sí necesita el estudio en tablet Android es el kiosco de llegadas y pase de lista para maestras sin cuenta. Además, actualizar `lucide` a `2.2.1` rompía íconos porque la librería se publicó vacía.
- **Ajuste:** Se fijó el alcance de Android a **clientas + kiosco de tablet** (`d670fce`, `db0a83c` con palomita verde y tache roja tras confirmación del servidor; publicado en Google Play Alpha `0.1.14 (15)` en `ead3a2f` + App Links verificados en CI `b9f851d`), y se bloqueó `lucide = "1.1.0"` en `libs.versions.toml` y `android/AGENTS.md`.

### Ajuste 5 — Modernización de `/sitio` con estándares web actuales
- **Comentario en revisión (01-dic):** Separar el sitio público del bundle operativo y eliminar patrones obsoletos.
- **Ajuste:** Code-splitting de `Site` vs `App` en `src/main.tsx`, `<details>` nativo con `::details-content`, `content-visibility: auto`, tipografía fluida `clamp()`, `prefers-reduced-motion` y soporte `forced-colors` (`586ccad`).

### Ajuste 6 — Tablas y gráficas en móvil sin scroll horizontal
- **Comentario en revisión (02-dic):** En pantallas de 390 px, las tablas financieras y gráficas de 12 meses/14 días obligaban a hacer scroll lateral.
- **Ajuste:** Se creó `src/responsiveTables.ts` (apilado automático en tarjetas de 2 columnas para tablas de 3+ columnas y 1 línea limpia para 2 columnas) y ajuste responsivo en `src/Charts.tsx` (`8 px/barra` mínimo con recorte seguro de etiquetas), verificando `0` desbordamientos en 19/19 tablas y 7/7 gráficas (`7daea02`).

### Ajuste 7 — Pulido integral UX móvil (Bloques 1 a 4)
- **Comentario en revisión (02-dic):** En teléfono, el header flotante de Inicio se encimaba al hacer scroll, las pestañas ocupaban dos filas, el horario semanal en matriz de 7 columnas era incómodo, cambiar de mes parpadeaba y «Anular» se disparaba en un solo toque.
- **Ajuste:** Header crema esmerilado en móvil, degradado inferior sobre el dock, `.page-tabs` en una sola fila con `scroll-snap` y auto-centrado, selector diario (`Lun`–`Dom`) en `ScheduleBoard.tsx`, guardia `seq` + `aria-busy` anti-parpadeo en `Finance.tsx`/`Payroll.tsx`, y componente `VoidButton` con confirmación inline en 2 pasos (`7ba2fd3`).

---

## 4. Evidencia de verificación
- Commits verificables: `9b08cc5`, `83df79b`, `6aac266`, `c23d7aa`, `d670fce`, `db0a83c`, `ead3a2f`, `b9f851d`, `586ccad`, `0a09578`, `7daea02`, `7ba2fd3`.
- Pruebas automatizadas: `ui-audit.js` en 4 anchos (`0` hallazgos), `npm run test:ios` (23+ pruebas Swift), `./gradlew :app:testDebugUnitTest` (36+ pruebas Kotlin incluyendo `LogicTest.errorMessagesMatchIOS`), `kiosk-test.mjs` y `android-platform-api-test.mjs`.

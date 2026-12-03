# AGENTS.md — SLOU (Coordinador / Manager del repositorio)

Este archivo define las directrices globales, el mapa de subagentes y las restricciones no negociables del monorepo **SLOU** (`Josue-Pineda/slou`). Es **100 % autocontenido dentro del repositorio**: ningún agente ni subagente debe depender de rutas externas locales fuera de este árbol Git.

## 1. Arquitectura y mapa de subagentes

El gestor (**Manager / Coordinador**) planifica, descompone tareas multi-capa, verifica contratos entre clientes y servidor, y delega la implementación al subagente propietario de cada directorio. Cada subagente tiene su propio `AGENTS.md` (descubierto jerárquicamente por Antigravity) y hereda las reglas transversales de [`.agents/rules/`](.agents/rules/).

| Subagente | Directorios bajo su propiedad | Directrices específicas | Stack principal |
|---|---|---|---|
| **Backend & D1** | `worker/`, `migrations/` | [`worker/AGENTS.md`](worker/AGENTS.md) | Cloudflare Workers, Hono, `jose`, D1 (SQLite) |
| **Frontend Web** | `src/`, `public/`, `index.html`, `vite.config.ts` | [`src/AGENTS.md`](src/AGENTS.md) | React 19, Vite 8, CSS tokens (`theme.css`) |
| **App Nativa iOS** | `ios/` | [`ios/AGENTS.md`](ios/AGENTS.md) | SwiftUI (iOS 17+), Apple SDK (0 deps externas) |
| **App Nativa Android** | `android/` | [`android/AGENTS.md`](android/AGENTS.md) | Kotlin 2.4, Jetpack Compose, Material 3, OkHttp |
| **Extensión Chrome** | `extension/fitune-sync/` | [`extension/fitune-sync/AGENTS.md`](extension/fitune-sync/AGENTS.md) | Chrome Manifest V3, Vanilla JS (0 deps) |
| **QA / Scripts / CI** | `scripts/`, `.github/workflows/` | Este archivo + `.agents/rules/` | Node.js ESM, Playwright/CDP (`ui-audit.js`), GitHub Actions |

### Reglas transversales obligatorias (`.agents/rules/`)
- **Seguridad y política de cero credenciales en logs:** [`.agents/rules/security-and-logging.md`](.agents/rules/security-and-logging.md)
- **Gobernanza y límites de dependencias:** [`.agents/rules/dependency-governance.md`](.agents/rules/dependency-governance.md)
- **Orquestación y contratos entre subagentes:** [`.agents/rules/subagent-orchestration.md`](.agents/rules/subagent-orchestration.md)

---

## 2. Reglas globales no negociables

### 2.1 Fuente única de verdad y dominio de negocio
- **Todas las reglas de negocio viven en `worker/`.** La web (`src/`), iOS (`ios/`), Android (`android/`) y la extensión (`extension/fitune-sync/`) únicamente presentan o envían lo que el servidor decide.
- **No inventar endpoints ni reglas:** si un comportamiento no existe en `worker/`, el Manager debe acordar primero el contrato API antes de delegar cambios a clientes.
- **Una sola definición por regla:** cualquier aviso en Inicio y su pantalla de detalle deben ejecutar la misma función o consulta de servidor (ej. `payrollWeekBoard` en `worker/finance.ts`, `platformIncome` para Ingresos y Plataformas).
- **Decisiones de dominio vigentes:**
  - **Reservas por lugar (sin cama):** nunca se elige, numera ni cambia cama en ninguna plataforma; el servidor controla el cupo.
  - **Asistencia por nombre:** no reintroducir QR de clienta, escáner QR ni código emitido por recepción.
  - **Lealtad pausada:** mantener código e historial sin acumular ni canjear sellos mientras `LOYALTY_ENABLED !== "1"`.
  - **Mensajería:** WhatsApp es el único canal telefónico; SMS/Twilio está retirado y no se reintroduce.
  - **Alcance por plataforma móvil:** iOS cubre administración, recepción y clientas; Android cubre **clientas y el kiosco de tablet del estudio** (las pantallas heredadas de `android/.../ui/staff/` no se amplían).

### 2.2 Política de idioma
- **Interfaz de usuario, errores de negocio y documentación funcional:** en **español** (operación del estudio en CDMX).
- **Comentarios de código (explicando el *porqué*) y mensajes de commit:** en **inglés**.

### 2.3 Seguridad, secretos y prohibición de credenciales en logs
- **Prohibido registrar credenciales o secretos en logs** (`console.log`, `console.error`, `wrangler tail`, `print`, `NSLog`, `os_log`, `Log.d`/`Log.e`, salidas de CI o reportes):
  - Cookies de sesión (`slou_session`), encabezados `Cookie` o `Authorization` (`Bearer ...`).
  - Tokens de sincronización (`FITUNE_SYNC_TOKEN`), llaves/secretos de `Env` (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `WHATSAPP_TOKEN`, `WHATSAPP_APP_SECRET`, `VAPID_PRIVATE_JWK`, `APNS_KEY`, `FCM_SERVICE_ACCOUNT`, `PLAY_INTEGRITY_SERVICE_ACCOUNT`, `TURNSTILE_SECRET`, `CLOUDFLARE_API_TOKEN`).
  - Contraseñas, códigos OTP de 6 dígitos en producción (en local solo cuando `devLoginEnabled` es `true`), tokens ID de Google/Apple, payloads de App Attest / Play Integrity y PII cruda innecesaria.
- **Prohibido versionar secretos o firmas locales:** nunca commitear `.dev.vars`, `.p8`, `.jks`, credenciales `SLOU_UPLOAD_*`, ni cambios locales de firma en `ios/SLOU.xcodeproj/project.pbxproj` o `.xcscheme`.
- **SQL siempre parametrizado:** usar `.prepare(...).bind(...)` en D1; nunca interpolar entrada de usuario en consultas SQL.

### 2.4 Límites de dependencias
- Ningún subagente puede agregar dependencias externas sin justificación explícita y verificación de presupuesto:
  - **Web/Worker (`package.json`):** máximo de dependencias mínimas de producción (actualmente 8: `hono`, `jose`, `react`, `react-dom`, `lucide-react` y 3 fuentes `@fontsource/*`). Prohibidos ORMs, frameworks CSS (Tailwind/Bootstrap), librerías de gráficas externas, routers de terceros o polyfills de Node en `worker/`.
  - **iOS (`ios/`):** **0 dependencias de terceros** (solo frameworks nativos de Apple).
  - **Android (`android/`):** exclusivamente vía `gradle/libs.versions.toml`; **`lucide` fijo en `1.1.0`** (2.2.1 viene vacío); prohibido introducir WebViews, Retrofit, Hilt o Room sin autorización.
  - **Extensión Chrome (`extension/fitune-sync/`):** **0 dependencias y 0 build step** (Vanilla JS Manifest V3).

### 2.5 Identidad visual (Web, iOS y Android)
- Consultar [`BRAND.md`](BRAND.md). **Solo modo claro** en todas las plataformas.
- Paleta: fondo cálido `#EBE4DA`, tarjetas `#FFFDF9`, tinta principal `#282313`, acento de marca `#B79E81` (nunca texto blanco sobre `#B79E81` por contraste). Radios `28 / 20 / 14` px, contraste mínimo **WCAG AA**.

---

## 3. Flujo de Git, bases de datos y gates de verificación

- **Trabajo limpio y atómico:** revisar `git diff` antes de cada commit; incluir solo los archivos de la tarea; nunca ejecutar `git reset --hard`, `git stash` ni cambios destructivos sobre trabajo ajeno.
- **Migraciones D1 (`migrations/`):** CI aplica migraciones antes de publicar el Worker nuevo. Las migraciones aditivas (nuevas tablas/columnas) pueden ir en el mismo push; las restrictivas (`UNIQUE`, `CHECK`, `NOT NULL` sobre columnas en uso) van en un push **posterior** al código que las soporta.
- **Base de datos local:** aislar con `SLOU_STATE` fuera de carpetas sincronizadas (en macOS `~/Library/Caches/slou/<tema>-state`) para evitar errores concurrentes de SQLite.

### Gates obligatorios antes de integrar o empujar a `main`
1. **TypeScript y build:** `npm run typecheck` y `npm run build`.
2. **Smoke E2E (base local limpia):** `npm run smoke | grep "ALL PASSED"` (el smoke no es repetible sobre la misma base; usar base aislada o `npm run db:reset:local`).
3. **Pruebas por área afectadas:** `npm run test:email`, `test:whatsapp`, `test:ios-server`, `test:android-server`, `test:teacher-pay`, `test:class-catalogs`, `test:admin`, `test:kiosk`, `test:password`, `test:extension`, `test:loyalty-pause`.
4. **Auditoría visual web (obligatoria si se toca `src/`):** sembrar datos extremos con `node scripts/ui-seed.mjs` y ejecutar `uiAudit({ widths: [390, 820, 1024, 1440] })` hasta obtener `0` hallazgos (`[]`).
5. **App Android:** `cd android && ./gradlew :app:compileDebugKotlin :app:testDebugUnitTest`.
6. **App iOS (en macOS):** `npm run test:ios` (generar fixtures desde la base del smoke, nunca desde `ui-seed`; luego `git checkout -- ios/SLOUTests/Fixtures`).
7. **Producción:** respaldar D1 remoto antes de cualquier cambio de datos o publicación relevante (`wrangler d1 export` + script de reversa cuando aplique).

---

## 4. Trazabilidad de construcción

El historial de prompts iniciales introducidos en el gestor, los artefactos generados y los ajustes iterativos que validan la construcción de SLOU viven versionados en [`docs/registro-prompts-y-artefactos.md`](docs/registro-prompts-y-artefactos.md) y [`docs/artefactos/`](docs/artefactos/).

# SLOU — operación del estudio

La plataforma de SLOU Studio, un estudio de reformer pilates en CDMX. Una sola API sirve a la web, a la app de iOS, a la app de Android y a la extensión de sincronización. Las reglas de negocio viven en el servidor (`worker/`); los clientes solo muestran lo que el servidor decide.

## Qué hace

**Clientas** (web en `/cuenta` y `/sitio`, iOS y Android): reservan un lugar en la clase, sin elegir cama. También ven sus paquetes, compran en línea (Stripe; construido pero apagado hasta que existan las llaves), usan la comunidad y reciben recordatorios. Entran con un código por correo, con Google, con Apple (iOS/web cuando esté configurado) o con contraseña opcional.

**Recepción / Front Desk** (`/staff`, iOS y kiosco en tablet Android):
- agenda y lista de la clase, con la asistencia marcada por nombre («Llegó») o en el kiosco (`/kiosco` en web o modo kiosco en tablet Android, donde las maestras pasan lista sin cuenta);
- nueva venta, tienda e inventario (incluyendo entrada rápida de stock agotado o bajo);
- directorio de clientas, seguimiento y mensajes (WhatsApp) y reporte de ventas por periodo con filtros.

**Admin** (`/admin`, iOS):
- **Finanzas:** el Resumen funciona como la «Hoja del mes» (bruto y neto con comisiones de pasarela/terminal integradas, nómina por semana, reservas por origen, estado de pagos de plataformas y flujo de caja). Además tiene ingresos con estimado por plataforma, gastos fijos automáticos con cuenta asignada y balance, y pestaña de plataformas.
- **Nómina** de maestras: tablero semanal ordenado por último día de clase por maestra, pago automático por asistencia, tarifas de convenio con fecha, montos adicionales y simulador con escenarios guardados y comparación lado a lado.
- **Facturas RESICO**, con calculadora por plataforma (Koltin, Fitpass, TotalPass y Wellhub), retenciones de ISR/IVA y control de abonos/complementos PPD.
- **Estadísticas:** ocupación y asistencia por clase, y retención (incluyendo conversión de First Time).
- **Configuración:** paquetes y sus reglas de reserva, catálogos de clases, equipo, horario semanal interactivo, mensajes y orden personalizado del menú lateral.

**Plataformas y Fitune.** Fitpass, TotalPass, Wellhub y Koltin mandan clientas.
- **Fitune** (el sistema de reservas anterior) no tiene API. La extensión de Chrome `extension/fitune-sync` (v1.4.0) importa reservas en vivo cada 10 min en horario pico, ventas propias cada hora y una lectura de revisión del calendario semanal (solo lectura).
- **Check-ins:** cada noche la extensión trae los check-ins validados de los portales de Fitpass, TotalPass y Wellhub hacia `POST /api/fitune/platform-checkins`. En los días con carga validada, el conteo de la plataforma manda sobre Fitune (tabla `platform_checkins`). Ver `extension/fitune-sync/README.md`.

**Pausado o retirado:**
- **Lealtad:** pausada. Se conservan el código y el historial, pero no se acumulan ni canjean sellos mientras `LOYALTY_ENABLED` no sea `1`.
- **Retirados:** el QR de clienta, el código emitido por recepción, SMS/Twilio y los smoothies. Los smoothies históricos aparecen como «Otros» en reportes para cuadrar finanzas pasadas.

---

## Arquitectura

La plataforma sigue un diseño **monorepo con backend unificado en el borde (Cloudflare Workers + D1)** donde toda validación, cálculo financiero, control de cupo y autorización ocurre en `worker/`. Ningún cliente accede directamente a la base de datos ni reimplementa reglas de negocio.

### Diagrama de componentes y correspondencia con directorios

```mermaid
flowchart TB
    subgraph CLIENTS["Clientes y canales de entrada"]
        direction LR
        WEB_SITE["Sitio público (/sitio)<br/>src/site/"]
        WEB_APP["SPA Web (/cuenta, /staff, /admin, /kiosco)<br/>src/ (Static Assets)"]
        IOS["App Nativa iOS (Clientas + Staff)<br/>ios/SLOU/ · SwiftUI"]
        ANDROID["App Nativa Android (Clientas + Kiosco)<br/>android/app/ · Kotlin + Compose"]
        EXT["Extensión Chrome (Slou ← Fitune)<br/>extension/fitune-sync/ · MV3"]
    end

    subgraph EDGE["Cloudflare Workers — API Unificada (worker/)"]
        direction TB
        ENTRY["Router y Middleware<br/>worker/index.ts · worker/auth.ts<br/>(sameOrigin · requireRole · slou_session · maintenance)"]

        subgraph DOMAINS["Módulos de Dominio (/api/*)"]
            direction LR
            D_AUTH["Identidad y Seguridad<br/>login.ts · password.ts · google.ts<br/>apple.ts · human.ts · appattest.ts<br/>playintegrity.ts"]
            D_OPS["Operación y Clases<br/>bookings.ts · kiosk.ts · teachers.ts<br/>class-catalogs.ts · package-rules.ts<br/>customers.ts · community.ts · site.ts"]
            D_FIN["Ventas, Nómina y Finanzas<br/>products.ts · sales.ts · finance.ts<br/>invoices.ts · card-fees.ts · cashflow.ts<br/>payroll-projection.ts · payroll-scenarios.ts<br/>reports.ts · home.ts · stripe.ts"]
            D_SYNC["Ingesta Externa<br/>fitune-sales.ts · fitune-calendar.ts<br/>platform-checkins.ts · messages.ts"]
        end

        CRON["Cron Trigger (cada 15 min)<br/>worker/index.ts → worker/push.ts"]
    end

    subgraph DATA["Persistencia (migrations/)"]
        D1[("Cloudflare D1 (SQLite · binding DB)<br/>59 migraciones en migrations/0001..0059")]
    end

    subgraph EXTERNAL["Servicios Externos"]
        direction LR
        EXT_ID["Auth y Anti-Abuso<br/>Google OAuth · Apple Sign-In<br/>Turnstile · App Attest · Play Integrity"]
        EXT_NOTIFY["Notificaciones y Mensajería<br/>Cloudflare Email · Web Push (VAPID)<br/>APNs · FCM · WhatsApp Cloud API"]
        EXT_PAY["Pagos en Línea<br/>Stripe Checkout + Webhooks"]
        EXT_PORTALS["Portales de Terceros<br/>Fitune · Fitpass · TotalPass · Wellhub"]
    end

    subgraph CICD["Verificación y Despliegue (.github/ + scripts/)"]
        GH["GitHub Actions (.github/workflows/deploy.yml)<br/>typecheck · build · smoke · pruebas E2E · Gradle<br/>→ D1 migrations remote → wrangler deploy"]
    end

    WEB_SITE -->|"HTTPS GET /api/site/*"| ENTRY
    WEB_APP -->|"HTTPS + Cookie HttpOnly + Origin"| ENTRY
    IOS -->|"HTTPS + Cookie HttpOnly + Origin"| ENTRY
    ANDROID -->|"HTTPS + Cookie HttpOnly + Origin"| ENTRY
    EXT -->|"HTTPS + Bearer FITUNE_SYNC_TOKEN"| ENTRY
    EXT -.->|"Lectura en sesión del navegador"| EXT_PORTALS

    ENTRY --> D_AUTH
    ENTRY --> D_OPS
    ENTRY --> D_FIN
    ENTRY --> D_SYNC

    D_AUTH --> D1
    D_OPS --> D1
    D_FIN --> D1
    D_SYNC --> D1
    CRON --> D1

    D_AUTH <--> EXT_ID
    D_AUTH --> EXT_NOTIFY
    CRON --> EXT_NOTIFY
    D_FIN <--> EXT_PAY
    EXT_PAY -->|"POST /api/stripe/webhook (HMAC)"| ENTRY

    GH -.->|"Migra esquema y publica"| D1
    GH -.->|"Despliega Static Assets + Worker"| EDGE
```

### Flujos de interacción y frontera de seguridad

```mermaid
sequenceDiagram
    autonumber
    actor Client as Web / iOS / Android
    actor Ext as Extensión Chrome (Fitune)
    participant Worker as Cloudflare Worker (worker/)
    participant D1 as Cloudflare D1 (DB)
    participant ExtSvc as Servicios Externos (OAuth / Stripe / Push)

    Note over Client,Worker: 1. Sesión de usuarias y personal (Cookie HttpOnly + CSRF Origin)
    Client->>Worker: POST /api/auth/code/verify o /api/auth/google (Origin propio)
    Worker->>ExtSvc: Valida token Google / Apple / App Attest / Play Integrity
    Worker->>D1: Guarda hash SHA-256 en sessions (nunca token en claro)
    Worker-->>Client: Set-Cookie: slou_session (HttpOnly, SameSite=Lax, Secure)
    Client->>Worker: GET/POST /api/* (Cookie + Origin)
    Worker->>Worker: sameOrigin() + requireRole(customer|teacher|staff|admin)
    Worker->>D1: Consultas SQL parametrizadas (.bind)
    Worker-->>Client: JSON tipado (reglas calculadas en servidor)

    Note over Ext,Worker: 2. Sincronización automatizada sin cookies (Bearer Token)
    Ext->>Worker: POST /api/fitune/live | sales | platform-checkins (Authorization: Bearer)
    Worker->>Worker: Excepción controlada en sameOrigin + valida FITUNE_SYNC_TOKEN
    Worker->>D1: Upsert idempotente de reservas, ventas y platform_checkins
    Worker-->>Ext: Resumen de registros procesados

    Note over Worker,ExtSvc: 3. Recordatorios programados (Cron */15 * * * *)
    Worker->>D1: Consulta clases próximas y suscripciones Web Push / APNs / FCM
    Worker->>ExtSvc: Despacha notificaciones (VAPID / APNs / FCM)
```

---

## Estructura y mapeo con subagentes

Cada componente del diagrama corresponde a un directorio versionado con sus propias directrices en `AGENTS.md` (descubiertas jerárquicamente por Antigravity) y reglas transversales en `.agents/rules/`:

| Ruta | Componente en arquitectura | Stack / Runtime | Directrices de subagente |
|---|---|---|---|
| `AGENTS.md` | Coordinador / Manager del monorepo | Reglas globales, seguridad, dependencias y gates | [`AGENTS.md`](AGENTS.md) |
| `.agents/rules/` | Políticas transversales (Workspace Rules) | Seguridad/logs, gobernanza de dependencias, orquestación | [`.agents/rules/`](.agents/rules/) |
| `worker/` | API unificada `/api/*`, auth, reglas de negocio y cron `*/15` | Cloudflare Workers · TypeScript · Hono · `jose` | [`worker/AGENTS.md`](worker/AGENTS.md) |
| `migrations/` | Esquema relacional de producción (`0001` a `0059`) | Cloudflare D1 (SQLite) aplicado por CI | [`worker/AGENTS.md`](worker/AGENTS.md) |
| `src/` | Sitio público (`/sitio`) y SPA operativa (`/cuenta`, `/staff`, `/admin`, `/kiosco`) | React 19 · Vite 8 · CSS tokens (`theme.css`, `BRAND.md`) | [`src/AGENTS.md`](src/AGENTS.md) |
| `ios/` | App nativa para clientas, recepción y administración (referencia UX móvil) | SwiftUI · iOS 17+ · Frameworks Apple (0 deps 3P) | [`ios/AGENTS.md`](ios/AGENTS.md) |
| `android/` | App nativa para clientas y kiosco de la tablet del estudio | Kotlin 2.4 · Jetpack Compose · Material 3 · OkHttp | [`android/AGENTS.md`](android/AGENTS.md) |
| `extension/fitune-sync/` | Sincronización de Fitune, Fitpass, TotalPass y Wellhub | Chrome Extension Manifest V3 · Vanilla JS (0 deps) | [`extension/fitune-sync/AGENTS.md`](extension/fitune-sync/AGENTS.md) |
| `scripts/` | Smoke E2E, pruebas por área, auditoría visual (`ui-audit.js`), fixtures iOS/Android | Node.js ESM (`*.mjs` / `*.js`) | [`AGENTS.md`](AGENTS.md) |
| `docs/` | Registro de prompts del Manager, artefactos de diseño y ajustes iterativos | Markdown · Trazabilidad de construcción | [`docs/registro-prompts-y-artefactos.md`](docs/registro-prompts-y-artefactos.md) |

### Documentación del proceso de construcción

- **Directrices de agentes y seguridad:** [`AGENTS.md`](AGENTS.md) y [`.agents/rules/`](.agents/rules/)
- **Identidad visual y diseño:** [`BRAND.md`](BRAND.md)
- **Registro de prompts iniciales del gestor (Manager) y ajustes iterativos sobre artefactos:** [`docs/registro-prompts-y-artefactos.md`](docs/registro-prompts-y-artefactos.md) y [`docs/artefactos/`](docs/artefactos/)

---

## Correr local

```bash
npm install
cp .dev.vars.example .dev.vars
npm run db:migrate:local
npm run dev
```

Abre http://localhost:5173. Con `DEV_LOGIN=true` en `.dev.vars`, `/staff` ofrece un login solo con correo: `admin@slou.test` entra como admin, y cualquier otro correo tiene que darse de alta antes en `/admin`. Las pruebas lo usan como `POST /api/auth/dev`. Ese login solo responde en localhost.

**Lealtad:** está apagada por defecto. `npm run test:loyalty-pause -- http://localhost:5173` prueba la pausa. Para la regresión del código conservado, agrega `LOYALTY_ENABLED=1` solo a `.dev.vars` local antes de iniciar el servidor; no lo configures en producción.

**Smoke:** con el servidor corriendo en ese modo, `npm run smoke` recorre las reglas de negocio de punta a punta. Valida con `npm run smoke | grep "ALL PASSED"`. El smoke espera una base vacía: `npm run db:reset:local` la borra y aplica las migraciones (con el servidor apagado).

**Pruebas por área** (`npm run test:<área>`): `email`, `whatsapp`, `password`, `kiosk`, `admin`, `teachers`, `teacher-pay`, `class-catalogs`, `extension`, `ios-server`, `android-server`, `ios` (Xcode) y `loyalty-pause`. Las que necesitan servidor reciben su URL después de `--`. Android se prueba con `./gradlew :app:testDebugUnitTest` en `android/`.

**Dónde vive la base local:** en macOS se guarda en `~/Library/Caches/slou/state` (fuera de carpetas sincronizadas por iCloud Drive para evitar corrupción concurrente de SQLite `D1_ERROR: internal error`). `scripts/local-state.mjs` resuelve la ruta para `vite` y migraciones; la variable `SLOU_STATE` permite aislar una base temporal por tarea. En CI (Linux) vive en `.wrangler/state`.

## Publicación automática (GitHub Actions)

Cada `push` a `main` corre `.github/workflows/deploy.yml`:

1. **Pruebas sobre una copia local:**
   - typecheck y las pruebas de servidor de correo, WhatsApp, App Attest/APNs y Android;
   - build;
   - con el servidor arriba: el smoke, las reglas de paquetes, la lista de espera, la nómina por asistencia, los catálogos de clases, la administración, el kiosco, las contraseñas y los tokens de Android.
2. **Android, en paralelo:** compila y corre las pruebas unitarias (`:app:compileDebugKotlin :app:testDebugUnitTest`).
3. **Solo si todo pasa:** aplica las migraciones pendientes a la base de producción y publica el Worker.

iOS no corre en CI: se prueba en macOS con `npm run test:ios`. Los pull requests solo corren las pruebas. También se puede lanzar a mano desde la pestaña Actions (Run workflow).

**Configuración (una vez):**
- Variable del repo `CLOUDFLARE_ACCOUNT_ID` (no es secreta).
- Secreto `CLOUDFLARE_API_TOKEN`: token de Cloudflare con la plantilla **Edit Cloudflare Workers** más el permiso **Account → D1 → Edit**. Se carga con `gh secret set CLOUDFLARE_API_TOKEN --repo Josue-Pineda/slou`.

**Regla de migraciones:** el flujo migra la base y luego publica el código. Una migración que solo **agrega** tablas o columnas es segura así. Una que agrega una **restricción** (un índice único, un CHECK) que el código en vivo no sabe manejar va en un push **posterior** al del código que la maneja; si no, el Worker viejo devuelve errores mientras se publica el nuevo. Antes de publicar algo que toque datos de producción, respalda la D1.

## Publicar en Cloudflare (primera vez)

1. `npx wrangler login` → aprueba en el navegador.
2. `npx wrangler d1 create slou` → copia el `database_id` que imprime a `wrangler.jsonc`.
3. `npm run db:migrate:remote`
4. En `wrangler.jsonc`, pon los correos de admin en `ADMIN_EMAILS`.
5. `npm run deploy` → imprime la URL `https://slou.<tu-subdominio>.workers.dev`.

Los secretos (Stripe, FCM, WhatsApp, APNs, VAPID, `FITUNE_SYNC_TOKEN` y los demás) se cargan con `npx wrangler secret put <NOMBRE>`; nunca van en el repo ni en logs.

## Login con Google

1. En Google Cloud Console, crea un **OAuth client ID** tipo **Web application**.
2. En **Authorized JavaScript origins** agrega:
   - `https://slou.<tu-subdominio>.workers.dev`
   - `http://localhost` y `http://localhost:5173` (para probar Google en local)
3. No hace falta redirect URI: el botón de Google usa popup (para PWA instalada en iPad existe `/api/auth/google/redirect` con CSRF de doble envío).
4. Publica la app en **Production** (en Testing solo entran 100 usuarios de prueba). Con los scopes básicos no pide revisión.
5. Copia el Client ID a `GOOGLE_CLIENT_ID` en `wrangler.jsonc` y vuelve a publicar.

Android e iOS usan además sus propios clientes OAuth (ver `android/README.md` e `ios/README.md`).

## Antes del dominio propio

- Completar el aviso de privacidad (`src/Privacy.tsx`) con razón social, domicilio y correo.
- Al conectar el dominio: actualizar los orígenes de Google, la URL de las apps y de la extensión, y el QR del mostrador.

## Nombre e infraestructura

El proyecto se llama **SLOU**; el repositorio privado es `Josue-Pineda/slou` y el Worker se llama `slou`. La URL de producción es `https://slou.jpblabs.workers.dev`. El binding de base de datos se conserva como `DB`; los comandos de migración usan ese binding.

**Cambiar el subdominio de la cuenta** afecta a todos sus Workers. Antes del cambio público hay que:
1. respaldar;
2. sincronizar la D1 nueva bajo una pausa de escrituras;
3. cambiar el origen autorizado de Google;
4. publicar y verificar.

Las apps instaladas y la extensión deben actualizarse con la URL nueva. La caché local nueva no reutiliza automáticamente datos de una D1 con otro UUID.

**Pausar la API durante un traslado de D1:** configura temporalmente `MAINTENANCE_MODE=1` en el Worker. La API devuelve 503 con `Retry-After` y el cron no consulta ni escribe en D1. Quita la variable después de validar la base destino.

# AGENTS.md — Subagente Backend (`worker/` y `migrations/`)

Directrices obligatorias para todo agente o subagente que diseñe, modifique o depure la API unificada de SLOU en Cloudflare Workers (Hono) y el esquema relacional en Cloudflare D1 (`migrations/`).

## 1. Alcance y responsabilidad
- **Archivos bajo propiedad:** `worker/**/*.ts`, `migrations/*.sql`, `wrangler.jsonc`, `.dev.vars.example`.
- **Rol arquitectónico:** `worker/` es la **única fuente de verdad** para autorización, reglas de negocio, control de cupo, finanzas, nómina, facturas RESICO, recordatorios programados (`*/15 * * * *`) e ingesta externa.
- **Orden de registro de rutas (`worker/index.ts`):** respetar precedencia de rutas específicas antes de rutas con parámetros dinámicos (ej. `registerCardFeeRoutes` y `registerCashFlowRoutes` van antes de `registerFinanceRoutes` para no colisionar con `/admin/finance/:table/:id/void`).

## 2. Restricciones estrictas de dependencias
- **Dependencias de runtime permitidas:** únicamente `hono` y `jose`, más Web Standards nativas de Cloudflare Workers (`crypto.subtle`, `Request`/`Response`, `URL`, `Intl`, `D1Database`, `SendEmail`).
- **Prohibiciones explícitas:**
  - **Cero dependencias de Node.js** (`fs`, `path`, `net`, `child_process`) ni polyfills pesados que rompan o inflen el isolate del Worker.
  - **Cero ORMs o query builders pesados** (Prisma, Drizzle, TypeORM, Knex): usar SQL explícito con `env.DB.prepare(...).bind(...)` y `env.DB.batch([...])`.
  - **Cero nuevas librerías npm en `worker/`** sin aprobación explícita del Manager y verificación de impacto en tiempo de CPU y tamaño del bundle.
  - **Sin `node_modules` de frontend** importados desde `worker/` (nunca importar nada de `src/`).

## 3. Seguridad, autenticación y política de cero credenciales en logs

### 3.1 Prohibición absoluta en logs y respuestas de error
- **NUNCA registrar en `console.log`, `console.warn`, `console.error` ni incluir en respuestas JSON:**
  - El objeto completo `c.env` o `env`.
  - Cookies (`slou_session`), encabezados `Cookie`, `Authorization` (`Bearer ...`), `X-Stripe-Signature` ni payloads de firma.
  - Secretos: `FITUNE_SYNC_TOKEN`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `VAPID_PRIVATE_JWK`, `APNS_KEY`, `FCM_SERVICE_ACCOUNT`, `PLAY_INTEGRITY_SERVICE_ACCOUNT`, `WHATSAPP_TOKEN`, `WHATSAPP_APP_SECRET`, `TURNSTILE_SECRET`.
  - Contraseñas en texto plano, hashes de contraseña, tokens de sesión o `device_tokens`.
  - Códigos OTP de 6 dígitos en producción (la devolución/impresión de OTP solo está permitida bajo `devLoginEnabled(c)` estrictamente en `localhost` / `127.0.0.1`).
- **Manejo de errores (`app.onError`):** devolver códigos de error estables en minúsculas (`{ error: "<code>" }`, ej. `not_authenticated`, `forbidden`, `bad_origin`, `fitune_automatic`, `server_error`) sin exponer trazas SQL, columnas internas ni secretos al cliente.

### 3.2 Controles de seguridad obligatorios
- **Sesiones y tokens:**
  - Almacenar únicamente el hash `sha256` en `sessions.token_hash` y en códigos OTP (`worker/auth.ts`, `worker/login.ts`).
  - Cookie `slou_session` siempre `HttpOnly; SameSite=Lax` y `; Secure` bajo HTTPS.
- **Protección CSRF (`sameOrigin` en `worker/auth.ts`):**
  - Toda petición que muta estado (`POST`, `PUT`, `PATCH`, `DELETE`) debe exigir encabezado `Origin` igual al origen del Worker.
  - Excepciones permitidas únicamente cuando cuentan con verificación criptográfica o token propio documentado en `worker/auth.ts`: `/auth/google/redirect` (CSRF doble envío), `/stripe/webhook` (firma HMAC de Stripe) y `/fitune/*` (`Bearer FITUNE_SYNC_TOKEN`). Cualquier ruta nueva llamada por la extensión de Chrome debe registrarse explícitamente en esta lista y exigir Bearer token.
- **Control de acceso (RBAC):**
  - Proteger cada endpoint con `requireRole("customer" | "teacher" | "staff" | "admin")`.
  - Nunca confiar en `role`, `user_id` o `price` enviados por el cliente; derivar identidad siempre de `c.get("user")` y precios/tarifas desde D1.
- **Anti-inyección SQL:**
  - 100 % de consultas parametrizadas con `.bind(...)`. Prohibida la concatenación o interpolación de valores de entrada en SQL.
- **Modo mantenimiento:** preservar la guarda `env.MAINTENANCE_MODE === "1"` tanto en `fetch` (HTTP 503 con `Retry-After`) como en `scheduled` (el cron no debe consultar ni escribir en D1).

## 4. Reglas de dominio y migraciones D1
- **Consistencia entre vistas:** compartir helpers de cálculo en `worker/` (ej. `payrollWeekBoard` entre Nómina e Inicio; `platformIncome` entre Ingresos y Plataformas; `monthTotals` y `paymentFees` para Hoja del mes).
- **Integridad contable:** conservar el modelo de movimientos auditables (anulación con registro/historial en lugar de borrados silenciosos destructivos; nunca sobrescribir `platform_checkins` con payloads vacíos).
- **Migraciones (`migrations/00XX_descripcion.sql`):**
  - Nunca editar una migración ya aplicada en producción; crear siempre la siguiente numeración secuencial (`0060_...`).
  - **Regla aditiva-antes-de-restrictiva:** como CI migra D1 antes de desplegar el nuevo Worker, una migración con nuevas restricciones (`UNIQUE`, `CHECK`, borrado de columnas) debe publicarse en un despliegue posterior al código que ya las respeta.
- **Zona horaria del estudio:** respetar `STUDIO_UTC_OFFSET` (CDMX `-6 hours`, sin horario de verano) en todos los cortes diarios, semanales y mensuales.

## 5. Contratos y verificación obligatoria
Antes de entregar cualquier cambio de backend al Manager:
1. Actualizar `worker/env.ts` y `.dev.vars.example` si se añade alguna variable (nunca poner valores reales en `.dev.vars.example`).
2. Ejecutar `npm run typecheck` y `npm run build`.
3. Probar contra base local aislada (`SLOU_STATE=~/Library/Caches/slou/<tema>-state`):
   - `npm run db:migrate:local`
   - `npm run smoke | grep "ALL PASSED"`
   - Pruebas unitarias y por área relevantes (`test:email`, `test:whatsapp`, `test:ios-server`, `test:android-server`, `test:teacher-pay`, `test:class-catalogs`, `test:admin`, `test:kiosk`, `test:password`, `test:loyalty-pause`).
4. Si cambió la forma de una respuesta consumida por móviles, notificar al Manager para regenerar y verificar los contratos de `ios/` y `android/` con `scripts/ios-fixtures.mjs` (desde base de smoke).

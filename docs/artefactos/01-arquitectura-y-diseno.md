# Artefacto 01 — Arquitectura Base, Cloudflare Workers + D1, Auth y CI/CD

- **ID:** `ART-01`
- **Periodo:** 28 de septiembre al 27 de octubre de 2026
- **Subagentes involucrados:** Manager, Backend (`worker/`, `migrations/`), Frontend Web (`src/`), CI/CD (`.github/workflows/`)
- **Artefactos resultantes en el repositorio:** `wrangler.jsonc`, `worker/index.ts`, `worker/auth.ts`, `worker/db.ts`, `migrations/0001..0027`, `.github/workflows/deploy.yml`, `scripts/local-state.mjs`, `scripts/smoke.mjs`

---

## 1. Prompts iniciales introducidos en el Manager

### Prompt `P-01` — Definición de plataforma, modelo de datos y hosting económico (28-sep-2026)
> **Intención y alcance entregado al Manager:**
> Diseñar y construir la primera versión de la aplicación de SLOU Studio (estudio de reformer pilates de una sucursal en CDMX), tomando como referencia funcional una app de tarjeta de sellos para recepción en tablet y acceso de clientas desde su celular. Evaluar alternativas de hosting económico (incluyendo self-host en router ASUS RT-AX86U, Raspberry Pi 5 con Cloudflare Tunnel o nube gratuita), proponer una arquitectura simple sin sobrecosto y definir el esquema de base de datos, roles (`customer`, `staff`, `admin`) y reglas de negocio en servidor.

### Prompt `P-02` — Autenticación multi-puerta, repositorio GitHub y despliegue continuo (02-oct a 27-oct-2026)
> **Intención y alcance entregado al Manager:**
> Configurar publicación automática en cada push a `main` mediante GitHub Actions (typecheck, build y smoke E2E sobre copia local antes de migrar D1 remoto y desplegar). Evolucionar el acceso desde registro rápido hasta un flujo unificado «Entrar» con código de 6 dígitos por correo, Google OAuth, Apple Sign-In y contraseña opcional, manteniendo sesiones revocables y una política de seguridad sin exponer credenciales.

---

## 2. Artefacto generado inicialmente (Diseño v1)

1. **Arquitectura propuesta:** SPA en React + Vite publicada como **Cloudflare Static Assets** (sin consumir invocaciones del Worker) + API unificada en **Cloudflare Workers con Hono** bajo `/api/*` + persistencia en **Cloudflare D1 (SQLite)**.
2. **Modelo de datos auditable:** ledger inmutable (`stamp_events`) con saldos derivados por suma, `id` generado en cliente para idempotencia de doble toque, sesiones opacas en cookie `HttpOnly` (`slou_session`) y roles respaldados por `ADMIN_EMAILS` + `staff_emails`.
3. **Pipeline de CI/CD:** `.github/workflows/deploy.yml` con concurrencia secuencial (`cancel-in-progress: false`), ejecución de pruebas locales antes de `wrangler d1 migrations apply DB --remote` y `npm run deploy`.

---

## 3. Comentarios iterativos de ajuste sobre el artefacto

### Ajuste 1 — Descarte de router, Pi 5 8 GB, Vercel Hobby, Supabase Free y Next.js
- **Comentario / Pregunta en revisión:** ¿Se puede hostear en el router ASUS RT-AX86U o en una Raspberry Pi 5 de 8 GB? ¿Qué nube gratuita conviene?
- **Evaluación y ajuste:**
  - Router RT-AX86U descartado por riesgo de seguridad (exponer tráfico web sobre el router doméstico) y límite de 1 GB de RAM.
  - Vercel Hobby descartado por política *"non-commercial, personal use only"* (SLOU es un negocio).
  - Supabase Free descartado porque pausa proyectos tras 7 días de inactividad (riesgo en vacaciones del estudio).
  - Next.js descartado en favor de SPA React + Hono por el límite de 10 ms de CPU en Workers free.
- **Resultado:** Aprobación definitiva de **Cloudflare Workers + D1 + Static Assets** (`wrangler.jsonc`).

### Ajuste 2 — Protección contra robo de cuenta en registro por teléfono
- **Comentario en revisión:** Al adoptar registro rápido sin contraseña inicial, validar qué pasa si alguien ingresa un teléfono ya registrado.
- **Ajuste:** Un registro con teléfono o correo existente **nunca** inicia sesión en la cuenta previa; devuelve `409` (`email_taken` / conflicto) para impedir secuestro de cuenta.

### Ajuste 3 — Regla de migraciones seguras en CI
- **Comentario en revisión:** En `.github/workflows/deploy.yml`, la migración remota corre antes que `wrangler deploy`.
- **Ajuste:** Se documentó y aplicó la **regla aditiva-antes-de-restrictiva**: las tablas/columnas nuevas pueden ir en el mismo push, pero índices `UNIQUE` o restricciones `CHECK` incompatibles con el Worker anterior deben publicarse en un despliegue posterior.

### Ajuste 4 — Diagnóstico de fallos intermitentes locales de SQLite (`D1_ERROR`)
- **Comentario / Hallazgo en pruebas:** El smoke local fallaba de forma aleatoria (`2 de 8` corridas con `D1_ERROR: internal error`) mientras en CI pasaba `100 %`.
- **Ajuste:** Se identificó interferencia de iCloud Drive sobre archivos SQLite dentro de `~/Documents`. Se creó `scripts/local-state.mjs` para ubicar la base local en `~/Library/Caches/slou/state` y aislarla mediante `SLOU_STATE` (`adc2464` → `0 de 8` fallos).

### Ajuste 5 — Seguridad de sesiones, CSRF y hash de tokens
- **Ajuste:** `worker/auth.ts` guarda únicamente el hash `sha256` en `sessions.token_hash`, emite cookies `HttpOnly; SameSite=Lax; Secure` y aplica el middleware global `sameOrigin` a toda mutación no GET/HEAD.

### Ajuste 6 — Migración a Workers Paid y modo mantenimiento
- **Hallazgo en producción (27-oct):** La primera importación masiva de histórico superó la cuota gratuita de lecturas D1.
- **Ajuste:** Optimización del importador (`499ff4b`), activación de Workers Paid y adición de `MAINTENANCE_MODE=1` en `worker/index.ts` (HTTP `503` con `Retry-After` y pausa del cron) para respaldos o traslados de D1 sin escrituras concurrentes.

---

## 4. Evidencia de verificación
- Commits verificables: `f980c8a`, `bc562b1`, `3273ab8`, `3ae1251`, `499ff4b`, `adc2464`.
- Pruebas automatizadas en CI: `npm run typecheck`, `npm run build`, `npm run smoke`, `npm run test:email`, `npm run test:password`.

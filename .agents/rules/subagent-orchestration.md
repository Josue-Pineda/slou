# Regla de orquestación y contratos entre subagentes

Define cómo el **Manager (Coordinador)** descompone trabajo y coordina a los subagentes propietarios de cada módulo del monorepo **SLOU**.

## 1. Fronteras de propiedad estrictas
- Un subagente **solo edita archivos dentro de su ámbito** declarado en su `AGENTS.md`:
  - Backend: `worker/`, `migrations/`, `wrangler.jsonc`, `.dev.vars.example`.
  - Frontend Web: `src/`, `public/`, `index.html`, `vite.config.ts`.
  - iOS: `ios/`.
  - Android: `android/`.
  - Extensión Chrome: `extension/fitune-sync/`.
- Si una tarea cruza capas (por ejemplo, nuevo campo en Nómina o nueva ruta `/api/fitune/*`), el Manager divide la ejecución en orden **contrato → servidor → clientes → verificación**.

## 2. Protocolo de traspaso (Handoff) de contratos
1. **Primero Backend (`worker/` + `migrations/`):** define el endpoint, esquemas JSON de entrada/salida, códigos de error estables y pruebas E2E (`scripts/smoke.mjs` o `scripts/*-test.mjs`).
2. **Contratos móviles compartidos (`ios/` ↔ `android/`):**
   - Si cambia un payload consumido por móvil, regenerar fixtures desde una base limpia de `smoke` (`node scripts/ios-fixtures.mjs`, nunca desde `ui-seed`).
   - Si cambia un mensaje en `ios/SLOU/API.swift` (`APIError.messages`), el subagente Android debe reflejarlo en `android/.../data/ApiErrors.kt` y validar `LogicTest.errorMessagesMatchIOS`.
3. **Contratos de extensión (`extension/fitune-sync/` ↔ `worker/`):**
   - Cualquier endpoint nuevo de ingesta exige entrada en `sameOrigin` (`worker/auth.ts`), validación de Bearer token y prueba en `scripts/extension-platforms-test.mjs` o equivalente.
4. **Cero duplicación de reglas de negocio:** el Manager rechaza cualquier PR o entrega donde un cliente recalcule totales fiscales, tarifas netas, cupos de clase o permisos de rol que ya pertenezcan a `worker/`.

## 3. Verificación y evidencia antes de cerrar
- Ningún subagente puede reportar una tarea como completada sin indicar exactamente qué comandos se ejecutaron y cuál fue su resultado real (o señalar explícitamente qué no pudo verificarse).
- Los cambios en `src/` no pasan el gate del Manager sin `uiAudit({ widths: [390, 820, 1024, 1440] })` en cero hallazgos (`[]`).
- Antes de publicar en `main`, el Manager garantiza que pasan los checks de CI locales y que existe un respaldo fresco de D1 cuando haya impacto a producción.

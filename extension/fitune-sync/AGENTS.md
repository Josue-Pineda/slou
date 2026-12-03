# AGENTS.md — Subagente Extensión Chrome (`extension/fitune-sync/`)

Directrices obligatorias para todo agente o subagente que mantenga la extensión de Chrome Manifest V3 **«Slou ← Fitune»**, encargada de sincronizar reservas, ventas, calendario de revisión y check-ins de plataformas hacia la API de SLOU.

## 1. Alcance y responsabilidad
- **Archivos bajo propiedad:** `extension/fitune-sync/*` (`manifest.json`, `background.js`, `hook.js`, `bridge.js`, `platforms.js`, `when.js`, `options.html`, `options.js`, `README.md`).
- **Flujos soportados:**
  - Reservas en vivo desde `admin.fitune.io` (`hook.js` en `MAIN` world + `bridge.js` → `background.js` → `POST /api/fitune/live`), cada 10 min en horas pico, cada hora fuera de pico y semana completa los domingos (`when.js`).
  - Ventas propias de Fitune cada hora (`POST /api/fitune/sales`).
  - Revisión de calendario semanal de solo lectura (`POST /api/fitune/calendar-review`).
  - Check-ins validados nocturnos (después de las 23:00 CDMX) desde Fitpass (`admin2.fitpass.com`), TotalPass (`booking.totalpass.com`) y Wellhub (`partners.gympass.com`) hacia `POST /api/fitune/platform-checkins` (`platforms.js`).

## 2. Restricciones estrictas de dependencias y empaquetado
- **Cero dependencias externas y cero paso de build:** escribir exclusivamente JavaScript estándar compatible con Chrome Manifest V3 (sin npm, sin bundlers, sin TypeScript compilado, sin librerías de terceros).
- **Identidad criptográfica fija:**
  - **NUNCA eliminar ni modificar el campo `"key"` en `manifest.json`:** garantiza el ID estable `nekhgkmcpddbbioodfkecpjdakhcjnbl` para conservar el token y la URL guardados en Chrome al recargar.
  - Incrementar `"version"` en `manifest.json` cada vez que se publique un cambio funcional.
- **Permisos mínimos:** no añadir permisos ni `host_permissions` en `manifest.json` fuera de los portales requeridos (`admin.fitune.io`, `admin2.fitpass.com`, `booking.totalpass.com`, `partners.gympass.com`, producción de SLOU y `http://localhost:5173/*`).

## 3. Seguridad y política de cero credenciales en logs
- **Política de cero credenciales en logs:**
  - **NUNCA registrar en `console.log` / `console.error` ni mostrar en texto plano en alertas o badges:** el token Bearer `FITUNE_SYNC_TOKEN`, encabezados `Authorization`, cookies de sesión de Fitune/Fitpass/TotalPass/Wellhub ni tokens CSRF de los portales.
  - En `options.html`/`options.js`, el campo de token debe tratarse como dato sensible y guardarse solo en `chrome.storage.local` (nunca en `chrome.storage.sync` ni en código fuente).
- **Aislamiento de sesiones de portales:**
  - Las lecturas a Fitune y a los portales de plataformas se ejecutan usando la sesión ya abierta en el navegador del estudio; **nunca extraer ni enviar cookies/credenciales de esos portales a SLOU ni a ningún tercero**.
- **Integridad de datos y frontera de API:**
  - Toda nueva ruta `/api/fitune/*` que llame la extensión debe añadirse a la excepción controlada de `sameOrigin` en `worker/auth.ts` y exigir autenticación mediante `Authorization: Bearer <FITUNE_SYNC_TOKEN>` (nunca cookies).
  - **Regla anti-borrado:** un reporte vacío o fallido de un portal nunca debe sobrescribir ni borrar check-ins ya guardados en D1; reportar el error de sesión al servidor para mostrarlo en Finanzas → Plataformas y reintentar al día siguiente.

## 4. Verificación obligatoria
1. Ejecutar `npm run test:extension` y `node scripts/fitune-calendar-review-test.mjs` contra el servidor local cuando se toquen contratos de plataformas o calendario.
2. Verificar sintaxis JS de todos los archivos (`node --check extension/fitune-sync/*.js`).
3. Recordar en el cierre que tras publicar a `main`, en la Mac del estudio se requiere `git pull --ff-only origin main` y recargar la extensión en `chrome://extensions` verificando el nuevo número de versión.

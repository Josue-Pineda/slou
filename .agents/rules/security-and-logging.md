# Regla de seguridad y prohibición de credenciales en logs

Esta regla aplica a **todos los subagentes** (`worker/`, `src/`, `ios/`, `android/`, `extension/fitune-sync/`, `scripts/` y `.github/workflows/`).

## 1. Prohibición absoluta de registrar credenciales o secretos en logs
Ningún archivo de código, prueba, script o flujo de CI puede imprimir, serializar o registrar (`console.log`, `console.warn`, `console.error`, `wrangler tail`, `print`, `NSLog`, `os_log`, `Log.d/i/w/e`, `echo`) ninguno de los siguientes elementos:

- **Sesiones y encabezados:** cookie `slou_session`, encabezados `Cookie`, `Set-Cookie`, `Authorization` (`Bearer ...`), `X-Stripe-Signature`, `g_csrf_token`.
- **Secretos de `worker/env.ts` y CI:** `FITUNE_SYNC_TOKEN`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `VAPID_PRIVATE_JWK`, `APNS_KEY`, `FCM_SERVICE_ACCOUNT`, `PLAY_INTEGRITY_SERVICE_ACCOUNT`, `WHATSAPP_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `TURNSTILE_SECRET`, `CLOUDFLARE_API_TOKEN`, `SLOU_UPLOAD_*`.
- **Credenciales de usuarias:** contraseñas en claro, hashes de contraseña, tokens de dispositivo biométricos (Face ID / Android Biometric), tokens ID de Google o Apple, payloads de App Attest / Play Integrity.
- **Códigos OTP de acceso:** prohibido registrar o devolver códigos de 6 dígitos en producción; solo se permite en desarrollo local cuando `devLoginEnabled(c)` es verdadero (`DEV_LOGIN=true` y host `localhost` / `127.0.0.1`).
- **Objeto `env` completo y PII cruda:** nunca volcar `c.env`, cuerpos completos de solicitudes de autenticación ni listados masivos de correos/teléfonos en logs de error.

## 2. Almacenamiento seguro y frontera de secretos
- **Servidor (`worker/`):** almacenar solo hashes `sha256` de tokens de sesión y códigos OTP; emitir `slou_session` con `HttpOnly; SameSite=Lax` y `; Secure` en HTTPS; cargar secretos únicamente con `wrangler secret put` o GitHub Secrets.
- **Web (`src/`):** prohibido guardar sesiones o secretos en `localStorage`, `sessionStorage`, `IndexedDB` o variables `VITE_*`.
- **iOS (`ios/`):** tokens biométricos únicamente en Keychain con `.biometryCurrentSet`, nunca en `UserDefaults`.
- **Android (`android/`):** `SessionCookies` limitado al host de `BuildConfig.API_BASE`; cero logging de `HEADERS`/`BODY` en OkHttp para builds Release; firma únicamente vía variables de entorno `SLOU_UPLOAD_*`.
- **Extensión Chrome (`extension/fitune-sync/`):** guardar `FITUNE_SYNC_TOKEN` solo en `chrome.storage.local` (nunca `chrome.storage.sync`); nunca extraer ni reenviar cookies de portales terceros.

## 3. Higiene de Git y consultas a base de datos
- **Archivos prohibidos en Git:** `.dev.vars`, `.secrets/`, `*.p8`, `*.p12`, `*.jks`, `*.keystore`, `*.mobileprovision`, cuentas de servicio JSON y cambios automáticos de firma local en `ios/SLOU.xcodeproj/project.pbxproj` o `.xcscheme`.
- **Anti-inyección SQL:** 100 % de consultas a D1 con `.prepare(...).bind(...)`; prohibida cualquier interpolación directa de entrada de usuario.
- **Protección CSRF (`sameOrigin`):** toda mutación requiere coincidencia exacta de `Origin`, salvo excepciones criptográficas o de Bearer token explícitamente auditadas en `worker/auth.ts`.

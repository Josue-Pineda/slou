# SLOU — operación del estudio

La plataforma de SLOU Studio, un estudio de reformer pilates en CDMX. Una sola API sirve a la web, a la app de iOS y a la de Android. Las reglas de negocio viven en el servidor (`worker/`); los clientes solo muestran lo que el servidor decide.

## Qué hace

**Clientas** (web en `/cuenta` y `/sitio`, iOS y Android): reservan un lugar en la clase, sin elegir cama. También ven sus paquetes, compran en línea (Stripe; construido pero apagado hasta que existan las llaves), usan la comunidad y reciben recordatorios. Entran con un código por correo, con Google o con contraseña.

**Recepción** (`/staff`, iOS):
- agenda y lista de la clase, con la asistencia marcada por nombre («Llegó») o en el kiosco (`/kiosco`);
- nueva venta, tienda e inventario;
- clientas, mensajes (WhatsApp) y reporte de ventas con filtros.

**Admin** (`/admin`, iOS):
- **Finanzas:** el Resumen funciona como la «Hoja del mes»: bruto y neto, nómina por semana y reservas por origen. Además tiene ingresos con un estimado por plataforma, gastos fijos con balance y una pestaña de plataformas.
- **Nómina** de maestras, con pago automático por asistencia y tarifas de convenio con fecha.
- **Facturas RESICO**, con una calculadora por plataforma: Koltin, Fitpass, TotalPass y Wellhub.
- **Estadísticas:** ocupación y asistencia por clase, y retención.
- **Configuración:** paquetes y sus reglas de reserva, catálogos de clases, equipo, horario, mensajes y el orden del menú lateral, que se arrastra.

**Plataformas y Fitune.** Fitpass, TotalPass, Wellhub y Koltin mandan clientas.
- **Fitune** (el sistema de reservas anterior) no tiene API. La extensión de Chrome `extension/fitune-sync` (v1.2.0) importa sus reservas.
- **Check-ins:** cada noche la extensión trae los check-ins validados de los portales de Fitpass, TotalPass y Wellhub. En los días que tienen carga, el número de la plataforma manda sobre el conteo de Fitune (tabla `platform_checkins`). Chrome carga la extensión desde el checkout de `main` en `~/Documents/Slou/app/extension/fitune-sync`: después de publicar, ese checkout se lleva a `main` y se recarga en `chrome://extensions` (ver `extension/fitune-sync/README.md`).

**Pausado o retirado:**
- **Lealtad:** pausada. Se conservan el código y el historial, pero no se acumulan ni canjean sellos mientras `LOYALTY_ENABLED` no sea `1`.
- **Retirados:** el QR de clienta, el código emitido por recepción, SMS/Twilio y los smoothies. Los smoothies viejos aparecen como «Otros» en los reportes.

## Estructura

| Ruta | Qué es |
|---|---|
| `src/` | Web en React + Vite, servida como Static Assets de Cloudflare; tokens de diseño en `src/theme.css` (ver `BRAND.md`) |
| `worker/` | API con Hono en `/api/*`, autenticación, reglas de negocio y el cron de recordatorios (cada 15 min) |
| `migrations/` | Esquema de Cloudflare D1 (SQLite); el CI aplica las pendientes al publicar |
| `ios/` | App nativa SwiftUI (iOS 17) para staff y clientas |
| `android/` | App nativa Kotlin + Compose, **solo para clientas** (ver `android/README.md`) |
| `extension/fitune-sync/` | Extensión de Chrome de Fitune y de los portales de plataformas |
| `scripts/` | Smoke, pruebas por área, fixtures compartidas por iOS y Android, estado local |

Los porqués del diseño y el estado del proyecto están fuera del repo, en `~/Documents/Slou` (`AGENTS.md`, `contexto.md`, `diseno.md`).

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

**Dónde vive la base local:** en la Mac está en `~/Library/Caches/slou/state`, no en `.wrangler/state`. El repo está en `~/Documents`, que sincroniza iCloud, y iCloud tocando los archivos de SQLite mientras el emulador escribe hacía fallar peticiones al azar con `D1_ERROR: internal error` (2 de 8 corridas del smoke; 0 de 8 fuera de iCloud). `scripts/local-state.mjs` decide la ruta para `vite` y para las migraciones. `SLOU_STATE` la cambia: úsalo para aislar un worktree (`SLOU_STATE=$PWD/.wrangler/state`). En CI (Linux) sigue en `.wrangler/state`.

## Publicación automática (GitHub Actions)

Cada `push` a `main` corre `.github/workflows/deploy.yml`:

1. **Pruebas sobre una copia local:**
   - typecheck y las pruebas de servidor de correo, WhatsApp, App Attest/APNs y Android;
   - build;
   - con el servidor arriba: el smoke, las reglas de paquetes, la lista de espera, la nómina por asistencia, los catálogos de clases, la administración, el kiosco, las contraseñas y los tokens de Android.
2. **Android, en paralelo:** compila y corre las pruebas unitarias.
3. **Solo si todo pasa:** aplica las migraciones pendientes a la base de producción y publica el Worker.

iOS no corre en CI: se prueba en la Mac con `npm run test:ios`. Los pull requests solo corren las pruebas. También se puede lanzar a mano desde la pestaña Actions (Run workflow).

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

Los secretos (Stripe, FCM, WhatsApp y los demás) se cargan con `npx wrangler secret put <NOMBRE>`; nunca van en el repo.

## Login con Google

1. En Google Cloud Console, crea un **OAuth client ID** tipo **Web application**.
2. En **Authorized JavaScript origins** agrega:
   - `https://slou.<tu-subdominio>.workers.dev`
   - `http://localhost` y `http://localhost:5173` (para probar Google en local)
3. No hace falta redirect URI: el botón de Google usa popup.
4. Publica la app en **Production** (en Testing solo entran 100 usuarios de prueba). Con los scopes básicos no pide revisión.
5. Copia el Client ID a `GOOGLE_CLIENT_ID` en `wrangler.jsonc` y vuelve a publicar.

Android e iOS usan además sus propios clientes OAuth (ver `android/README.md`).

## Antes del dominio propio

- Completar el aviso de privacidad (`src/Privacy.tsx`) con razón social, domicilio y correo.
- Al conectar el dominio: actualizar los orígenes de Google, la URL de las apps y de la extensión, y el QR del mostrador.

## Nombre e infraestructura

El proyecto se llama **SLOU**; el repositorio privado es `Josue-Pineda/slou` y el Worker se llama `slou`. La URL de producción es `https://slou.jpblabs.workers.dev`. El binding de base de datos se conserva como `DB`; los comandos de migración usan ese binding.

**Cambiar el subdominio de la cuenta** afecta a todos sus Workers, incluido `nocturno`. Antes del cambio público hay que:
1. respaldar;
2. sincronizar la D1 nueva bajo una pausa de escrituras;
3. cambiar el origen autorizado de Google;
4. publicar y verificar.

Las apps instaladas y la extensión deben actualizarse con la URL nueva. La caché local nueva no reutiliza automáticamente datos de una D1 con otro UUID.

**Pausar la API durante un traslado de D1:** configura temporalmente `MAINTENANCE_MODE=1` en el Worker. La API devuelve 503 con `Retry-After` y el cron no consulta ni escribe en D1. Quita la variable después de validar la base destino.

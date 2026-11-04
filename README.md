# SLOU — operación del estudio

Reservas, asistencia por nombre, paquetes y administración del estudio. Recepción registra la llegada desde la lista de la clase; las clientas no necesitan mostrar un QR. El programa de lealtad está pausado: se conservan el código y el historial, pero no se acumulan ni canjean sellos. Recepción también da de alta y edita clientas; cada cambio queda en `customer_changes`.

- **App:** React (Vite), servida como Static Assets de Cloudflare.
- **API:** Worker con Hono en `/api/*` (`worker/`).
- **Base de datos:** Cloudflare D1 (SQLite), esquema en `migrations/`.
- **Diseño y porqués:** ver `~/Documents/Slou/diseno.md`.

## Correr local

```bash
npm install
cp .dev.vars.example .dev.vars
npm run db:migrate:local
npm run dev
```

Abre http://localhost:5173 para registrarte como clienta. En `/staff` hay un login solo con correo (`DEV_LOGIN`) que sustituye al botón de Google: `admin@slou.test` entra como admin, y cualquier otro correo tiene que darse de alta antes en `/admin`. Ese login no existe fuera de localhost.

La lealtad está apagada por defecto. Para probar esa pausa, ejecuta `npm run test:loyalty-pause -- http://localhost:5173`. Para la regresión del código de lealtad conservado, agrega `LOYALTY_ENABLED=1` solo a `.dev.vars` local antes de iniciar el servidor; no lo configures en producción mientras siga pausada.

Con el servidor corriendo en ese modo de regresión, `npm run smoke` prueba todas las reglas de negocio. El smoke espera una base vacía: `npm run db:reset:local` la borra y aplica las migraciones (con el servidor apagado).

En la Mac la base local vive en `~/Library/Caches/slou/state`, no en `.wrangler/state`: el repo está en `~/Documents`, que sincroniza iCloud, y iCloud tocando los archivos de SQLite mientras el emulador escribe hacía fallar peticiones al azar con `D1_ERROR: internal error` (2 de 8 corridas del smoke; 0 de 8 fuera de iCloud). `scripts/local-state.mjs` decide la ruta para `vite` y para las migraciones; `SLOU_STATE` la cambia. En CI (Linux) sigue en `.wrangler/state`.

## Publicar en Cloudflare (primera vez)

1. `npx wrangler login` → aprueba en el navegador.
2. `npx wrangler d1 create slou` → copia el `database_id` que imprime a `wrangler.jsonc`.
3. `npm run db:migrate:remote`
4. En `wrangler.jsonc`, pon tu Gmail en `ADMIN_EMAILS`.
5. `npm run deploy` → imprime la URL `https://slou.<tu-subdominio>.workers.dev`.

## Login con Google (solo recepción y admin)

1. En Google Cloud Console, crea un proyecto y un **OAuth client ID** tipo **Web application**.
2. En **Authorized JavaScript origins** agrega:
   - `https://slou.<tu-subdominio>.workers.dev`
   - `http://localhost` y `http://localhost:5173` (para probar Google en local)
3. No hace falta redirect URI: el botón de Google usa popup.
4. Publica la app en **Production** (en Testing solo entran 100 usuarios de prueba). Con los scopes básicos no pide revisión.
5. Copia el Client ID a `GOOGLE_CLIENT_ID` en `wrangler.jsonc` y vuelve a correr `npm run deploy`.

## Antes de abrirlo a clientas

- Completar el aviso de privacidad (`src/Privacy.tsx`) con razón social, domicilio y correo.
- Probar el escáner en el iPad real: la cámara solo abre en HTTPS, así que eso se prueba ya publicado.
- Agregar los correos de recepción en `/admin`.

## Publicación automática (GitHub Actions)

Cada `push` a `main` corre `.github/workflows/deploy.yml`:

1. **Prueba** una copia local: typecheck, build y los 59 checks de `npm run smoke`.
2. **Solo si todo pasa:** aplica las migraciones pendientes a la base de producción y publica el Worker.

Los pull requests solo corren las pruebas. También se puede lanzar a mano desde la pestaña Actions (Run workflow).

**Configuración (una vez):**
- Variable del repo `CLOUDFLARE_ACCOUNT_ID` (no es secreta).
- Secreto `CLOUDFLARE_API_TOKEN`: token de Cloudflare con la plantilla **Edit Cloudflare Workers** más el permiso **Account → D1 → Edit**. Se carga con `gh secret set CLOUDFLARE_API_TOKEN --repo Josue-Pineda/slou`.

**Regla de migraciones:** el flujo migra la base y luego publica el código. Una migración que solo **agrega** tablas o columnas es segura así. Una que agrega una **restricción** (un índice único, un CHECK) que el código en vivo no sabe manejar va en un push **posterior** al del código que la maneja; si no, el Worker viejo devuelve errores mientras se publica el nuevo.

## Nombre e infraestructura

El proyecto se llama **SLOU**; el repositorio privado es `Josue-Pineda/slou` y el Worker se llama `slou`. La URL de producción es `https://slou.jpblabs.workers.dev`. El binding de base de datos se conserva como `DB`; los comandos de migración usan ese binding.

Al migrar desde el nombre anterior, actualizar el subdominio de cuenta afecta a todos sus Workers, incluido `nocturno`. Antes del cambio público se requiere respaldar, sincronizar la D1 nueva bajo una pausa de escrituras, cambiar el origen autorizado de Google, publicar y verificar. Las apps instaladas y la extensión Fitune deben actualizarse con la URL nueva. La caché local nueva no reutiliza automáticamente datos de una D1 con otro UUID. La base anterior se conserva como respaldo hasta cerrar la migración.

Para pausar la API y los recordatorios durante un traslado de D1, configurar temporalmente `MAINTENANCE_MODE=1` en el Worker. La API devuelve 503 con `Retry-After`; el cron no consulta ni escribe en D1. Quitar la variable después de validar la base destino.

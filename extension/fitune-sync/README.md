# Slou ← Fitune (extensión de Chrome)

Lee en el admin de Fitune las clases de hoy y mañana con sus reservas y las manda a Slou (`POST /api/fitune/live`). Usa el cliente de la propia página de Fitune: la sesión del estudio no sale de Fitune.

**Frecuencia (hora de CDMX, en `when.js`):** cada 10 minutos de 7:00 a 11:59 y de 17:00 a 20:59; cada hora el resto del día; la semana completa (8 días) una vez cada domingo. "Sincronizar ahora" lee solo hoy y mañana.

## Check-ins de plataformas (cada noche, desde la v1.2.0)
Después de las 11 pm (CDMX) lee los últimos 7 días de check-ins validados en Fitpass (`admin2.fitpass.com`, CSV y lista de cada clase), TotalPass (`booking.totalpass.com`, en una pestaña de fondo) y Wellhub (`partners.gympass.com`, conteo por día, sin nombres) y los manda a `POST /api/fitune/platform-checkins`, que reemplaza ese rango (`platforms.js`). Usa las sesiones abiertas en Chrome: si un portal pide iniciar sesión, esa plataforma queda marcada con error en Finanzas → Plataformas y se reintenta la noche siguiente. Si Chrome estuvo cerrado una noche entera, corre en cuanto se abre. «Traer check-ins ahora» lo hace al momento. Un reporte vacío nunca borra lo que ya estaba cargado.

## Instalar (una vez, en la Mac del estudio)
Chrome **no** carga esta carpeta del repo, sino una copia publicada en `~/Documents/Slou/extension-chrome/`. Así, un checkout atrasado o con cambios a medias nunca llega a Chrome.
1. En el repo: `npm run extension:install`. Copia esta carpeta tal como está en `origin/main` y dice qué versión instaló.
2. Chrome → `chrome://extensions` → activar **Modo de desarrollador**.
3. **Cargar descomprimida** → elegir `~/Documents/Slou/extension-chrome`.
4. Abrir la extensión (ícono en la barra) → pegar el **token de Slou** (`~/Documents/Slou/.secrets/fitune-sync-token.txt`) → Guardar → **Sincronizar ahora**.
5. Dejar la sesión del estudio iniciada en admin.fitune.io. Si no hay pestaña abierta, la extensión abre una fijada en segundo plano.

**Actualizar:** después de publicar un cambio a `main`, correr `npm run extension:install` y pulsar la flecha de recargar de «Slou ← Fitune» en `chrome://extensions`. La configuración se conserva.

**Identidad fija:** el `key` del manifest hace que la extensión tenga siempre el mismo ID (`nekhgkmcpddbbioodfkecpjdakhcjnbl`), venga de la carpeta que venga. Sin él, Chrome calcula el ID de la ruta, y al cambiar de carpeta se pierden el token y la URL guardados. La llave privada está en `~/Documents/Slou/.secrets/extension-chrome-key/`; solo se necesitaría para empaquetarla.

## Qué hace con los datos
- Las reservas entran como el reporte "Últimas asistencias", con las mismas llaves. El CSV de Fitune después solo las confirma.
- Si una reserva desaparece de Fitune (se movió o se borró), se cancela en Slou, pero solo en las clases que se leyeron.
- Si alguien no tiene correo en Fitune, entra como "Persona Fitune", una por cuenta de Fitune.
- El ícono muestra "!" si algo falló. Al abrir la extensión se ve el detalle.

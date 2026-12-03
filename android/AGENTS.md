# AGENTS.md — Subagente App Nativa Android (`android/`)

Directrices obligatorias para todo agente o subagente que desarrolle o mantenga la app nativa de Android de SLOU (`mx.com.sloustudio.app`, Kotlin + Jetpack Compose + Material 3).

## 1. Alcance y responsabilidad
- **Archivos bajo propiedad:** `android/app/src/**`, `android/app/build.gradle.kts`, `android/gradle/libs.versions.toml`, `android/README.md`.
- **Alcance de producto (restricción estricta):**
  - Android cubre exclusivamente **pantallas de clientas** (`ui/welcome`, `ui/home`, `ui/book`, `ui/community`, `ui/buy`, `ui/account`) y el **modo kiosco de la tablet del estudio** (`ui/kiosk`, activado por recepción/admin para registro de llegadas por nombre y pase de lista de maestras sin cuenta).
  - **No ampliar funciones generales de staff en Android:** las pantallas existentes en `ui/staff/` se conservan sin extender; Agenda completa, Nómina y Estadísticas viven en Web e iOS.
- **Paridad con iOS:** portar pantallas de clienta una a la vez tomando `ios/SLOU/` como referencia literal de textos en español y mensajes de error (`data/ApiErrors.kt` debe coincidir exactamente con `ios/SLOU/API.swift`).

## 2. Restricciones estrictas de dependencias
- **Catálogo único:** toda dependencia debe declararse en `android/gradle/libs.versions.toml` (prohibido hardcodear coordenadas/versiones en `build.gradle.kts` salvo casos documentados de pruebas instrumentadas).
- **Versiones y reglas obligatorias:**
  - **`lucide` (`com.composables:icons-lucide-android`) DEBE permanecer fija en `1.1.0`:** la versión `2.2.1` se distribuye vacía y rompe compilación/iconos.
  - **SDK:** `minSdk = 26`, `compileSdk = 37`, `targetSdk = 37`, Java 17 toolchain.
  - **Stack aprobado:** Compose BOM, Material 3, Navigation Compose, Lifecycle ViewModel, `kotlinx.serialization`, OkHttp, Credential Manager + Google ID, Firebase Messaging (FCM), Play Integrity, Coil 3, Custom Tabs (`androidx.browser`), Biometric, ExifInterface, JUnit 4.
- **Prohibiciones explícitas:**
  - **Cero WebViews** para pantallas de la app (los pagos de Stripe usan Custom Tabs vía `androidx.browser`).
  - **Cero nuevos frameworks pesados** (Retrofit, Hilt/Dagger, Koin, Room, RxJava) sin autorización explícita del Manager.
  - Nunca ofrecer Sign in with Apple en Android.

## 3. Seguridad, firmas y política de cero credenciales en logs
- **Política de cero credenciales en logs (`Log.d`, `Log.i`, `Log.w`, `Log.e`, `println`):**
  - Prohibido registrar en Logcat cookies `slou_session`, encabezados `Cookie`/`Set-Cookie`/`Authorization`, Google ID tokens, tokens de Play Integrity, tokens FCM, tokens biométricos de dispositivo, códigos OTP o PII de clientas.
  - Prohibido activar interceptores HTTP de OkHttp con `BODY` o `HEADERS` completos en compilaciones Release o en commits al repositorio.
- **Gestión de sesión y red (`data/Api.kt`, `data/SessionCookies.kt`):**
  - Enviar siempre el encabezado `Origin: <base origin>` y `Accept: application/json` para cumplir con la guarda `sameOrigin` del Worker.
  - Limitar el almacenamiento y envío de la cookie `slou_session` estrictamente al host configurado en `BuildConfig.API_BASE` y borrarla inmediatamente al cerrar sesión.
- **Llaves de firma y secretos:**
  - **NUNCA commitear** keystores (`.jks`, `.keystore`), contraseñas de subida (`SLOU_UPLOAD_STORE_FILE`, `SLOU_UPLOAD_STORE_PASSWORD`, `SLOU_UPLOAD_KEY_ALIAS`, `SLOU_UPLOAD_KEY_PASSWORD`) ni JSON de cuentas de servicio de FCM/Play Integrity. Las variables `SLOU_UPLOAD_*` solo se inyectan desde el entorno al firmar un AAB.
  - `android/app/google-services.json` contiene configuración pública del cliente Firebase y es el único archivo de Firebase permitido en Git.
- **Hooks de depuración únicamente en Debug:**
  - Extras de lanzamiento (`SLOU_DEV_LOGIN`, `SLOU_CODE_LOGIN`, `SLOU_CLEAR_SESSION`, `SLOU_TAB`, `SLOU_SCREEN`) deben ejecutarse únicamente cuando `BuildConfig.DEBUG` es verdadero.

## 4. Diseño visual, accesibilidad y UX
- **Solo modo claro:** tokens en `ui/theme/Theme.kt` (`#EBE4DA`, `#FFFDF9`, `#282313`, `#B79E81`, radios `28 / 20 / 14`). Nunca usar tostado (`#B79E81`) como color de texto sobre tarjeta clara.
- **Componentes y tipografía:**
  - Usar `LinkButton` (no `TextButton` de Material) para enlaces.
  - Usar `EmptyState` para estados vacíos y reutilizar `ui/components/` (`Panel`, `SectionTitle`, `PrimaryButton`, `PillSwitch`, `SkeletonList`, `MetricTile`).
  - Prohibidos tamaños fijos (`height`/`width` duros) en contenedores con texto: deben crecer con fuentes grandes de accesibilidad; tamaño mínimo de texto `12.sp`.
- **Kiosco de tablet (`ui/kiosk/`):** la pantalla principal registra llegadas por nombre; «Pasar lista» consulta la clase actual del día (15 min antes de su inicio según el servidor) y confirma visualmente «Presente» / «No asistió» solo tras respuesta exitosa del servidor.

## 5. Verificación obligatoria
1. Compilar y ejecutar pruebas unitarias y de contrato (decodifican las fixtures compartidas en `../../ios/SLOUTests/Fixtures` y validan `LogicTest.errorMessagesMatchIOS`):
   ```bash
   cd android && ./gradlew :app:compileDebugKotlin :app:testDebugUnitTest
   ```
2. Para cambios de UI o kiosco, probar en emulador contra servidor local (`adb reverse tcp:5173 tcp:5173` y `./gradlew :app:installDebug -Pslou.apiBase=http://localhost:5173`) y verificar con capturas (`adb exec-out screencap -p`).
3. Si se toca `ANDROID_APP_LINK_SHA256` o Deep Links, validar `/.well-known/assetlinks.json` (`scripts/android-platform-api-test.mjs`).

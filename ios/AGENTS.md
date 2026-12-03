# AGENTS.md — Subagente App Nativa iOS (`ios/`)

Directrices obligatorias para todo agente o subagente que mantenga o amplíe la app nativa de iOS de SLOU (`mx.com.sloustudio.app`, SwiftUI, iOS 17+).

## 1. Alcance y responsabilidad
- **Archivos bajo propiedad:** `ios/SLOU/**/*.swift`, `ios/SLOUTests/**/*.swift`, `ios/SLOU/Assets.xcassets/**`, `ios/README.md`.
- **Rol en la plataforma:** iOS es la app nativa completa para **clientas, recepción (Front Desk) y administración**, y es la **referencia de diseño, textos en español y catálogo de errores** (`APIError.messages` en `ios/SLOU/API.swift`) para la app Android.
- **Sin WebView:** todas las pantallas son SwiftUI nativas consumiendo `/api/*` mediante `API.swift` con cookie de sesión y encabezado `Origin` coincidente.

## 2. Restricciones estrictas de dependencias
- **Política de 0 dependencias de terceros:** no añadir Swift Package Manager (SPM), CocoaPods ni Carthage. Utilizar exclusivamente frameworks nativos de Apple (`SwiftUI`, `Foundation`, `AuthenticationServices`, `LocalAuthentication`, `DeviceCheck`, `UserNotifications`, `CryptoKit`, `Security`, `CoreLocation` si aplica en `NearStudio.swift`).
- **Archivos de proyecto protegidos:**
  - **NUNCA commitear cambios automáticos de firma local en `ios/SLOU.xcodeproj/project.pbxproj` ni en `ios/SLOU.xcodeproj/xcshareddata/xcschemes/SLOU.xcscheme`.**
  - Solo modificar `project.pbxproj` cuando se agregue o elimine intencionalmente un archivo `.swift` o recurso de proyecto, revisando cuidadosamente el diff para excluir cambios de `DEVELOPMENT_TEAM` o perfiles de aprovisionamiento.

## 3. Seguridad, biometría y política de cero credenciales en logs
- **Política de cero credenciales en logs:**
  - Prohibido imprimir mediante `print(...)`, `debugPrint(...)`, `NSLog(...)` o `Logger` (`os_log`): cookies `slou_session`, tokens de dispositivo de Face ID, tokens ID de Google o Apple, payloads/claves de App Attest, device tokens de APNs, contraseñas, códigos OTP o PII cruda de usuarias.
  - Si se usa `os_log` para diagnóstico de red, redactar encabezados y cuerpos (`privacy: .private`) y registrar solo ruta y código HTTP.
- **Almacenamiento seguro:**
  - Los tokens biométricos de dispositivo (`/auth/device/register`, 90 días) viven **exclusivamente en Keychain** con protección `.biometryCurrentSet` y evaluación explícita de `LAContext`. Nunca guardarlos en `UserDefaults` ni en archivos en disco.
  - Al cerrar sesión o desactivar Face ID en Cuenta, revocar en el servidor (`/auth/device/forget` o `/auth/logout` con `deviceId`) y eliminar el ítem del Keychain.
- **Hooks de prueba únicamente en Debug:**
  - Variables de lanzamiento automatizado (`SLOU_DEV_LOGIN`, `SLOU_CODE_LOGIN`, `SLOU_API_BASE`, `SLOU_CLEAR_SESSION`, `SLOU_TAB`, `SLOU_SHEET`, `SLOU_FACEID`) deben permanecer estrictamente acotadas dentro de `#if DEBUG` y nunca activarse en compilaciones Release.
- **Secretos de firma y APNs:** nunca incluir archivos `.p8`, `.p12`, perfiles `.mobileprovision` ni llaves privadas dentro de `ios/`.

## 4. Diseño visual, dominio y paridad de contratos
- **Solo modo claro:** mantener `.preferredColorScheme(.light)` en la raíz de la app para evitar inversión de colores del sistema sobre las tarjetas crema.
- **Tokens en `ios/SLOU/Theme.swift`:** fondo `#EBE4DA`, tarjetas `#FFFDF9`, tinta `#282313`, acento `#B79E81`, radios `28 / 20 / 14`, contraste AA y soporte a tamaños dinámicos de fuente (Dynamic Type).
- **Reglas de negocio desde el servidor:**
  - No elegir ni mostrar selector de cama al reservar; usar asistencia por nombre (sin QR de clienta ni recuperación con código de recepción).
  - Respetar las puertas de acceso publicadas por `GET /api/config` (`config.login`).
- **Paridad de errores con Android:** cualquier código o mensaje modificado en `APIError.messages` (`ios/SLOU/API.swift`) exige avisar al Manager para sincronizar `android/.../data/ApiErrors.kt`, ya que `LogicTest.errorMessagesMatchIOS` falla si divergen.

## 5. Verificación obligatoria
1. Generar fixtures **desde una base local de `npm run smoke`** (nunca desde `ui-seed`, ya que rompe `testAgenda`):
   ```bash
   node scripts/ios-fixtures.mjs
   ```
2. Ejecutar pruebas unitarias y de contrato en simulador:
   ```bash
   npm run test:ios
   ```
3. Restaurar fixtures generados localmente si no hubo cambio deliberado de contrato:
   ```bash
   git checkout -- ios/SLOUTests/Fixtures
   ```
4. Verificar compilación limpia sin warnings críticos y probar flujos modificados en el simulador contra el servidor local (`SIMCTL_CHILD_SLOU_API_BASE=http://localhost:5173`), sin dejar modificaciones locales en `project.pbxproj`.

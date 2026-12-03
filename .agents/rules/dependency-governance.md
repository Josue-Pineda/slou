# Regla de gobernanza y límites de dependencias

Esta regla regula la incorporación, actualización o eliminación de dependencias en todo el monorepo **SLOU** para mantener bajo consumo de CPU en Cloudflare Workers, bundles livianos en móvil/web y mínima superficie de ataque.

## 1. Presupuesto y límites por capa

| Capa / Subagente | Límite de dependencias | Permitidas / Fijadas | Prohibidas explícitamente |
|---|---|---|---|
| **Backend (`worker/`)** | Mínimo estricto en `package.json` | `hono`, `jose`, Web Standards de Workers | ORMs (Prisma, Drizzle, TypeORM), polyfills de Node (`fs`, `net`), SDKs pesados no compatibles con Workers |
| **Frontend Web (`src/`)** | Solo lo declarado en `package.json` (actualmente 6 deps cliente: React 19, `lucide-react`, 3 `@fontsource/*`) | `react`, `react-dom`, `lucide-react`, `@fontsource/*` | Frameworks CSS (Tailwind, Bootstrap), kits UI (MUI, Chakra, AntD), librerías de gráficas (Chart.js, Recharts, D3), routers externos, Redux/Zustand |
| **App iOS (`ios/`)** | **0 dependencias de terceros** | Frameworks del SDK de Apple (`SwiftUI`, `CryptoKit`, `DeviceCheck`, `LocalAuthentication`, `AuthenticationServices`, `UserNotifications`) | Cualquier paquete SPM, CocoaPods o Carthage |
| **App Android (`android/`)** | Solo catálogo `android/gradle/libs.versions.toml` | Compose BOM, Material 3, OkHttp, `kotlinx.serialization`, Credential Manager, Firebase Messaging, Play Integrity, Coil 3, Custom Tabs, Biometric, **`lucide = "1.1.0"`** | Actualizar `lucide` a `2.2.1` (viene vacío), WebViews para pantallas de app, Retrofit, Hilt/Dagger, Room sin aprobación |
| **Extensión Chrome (`extension/fitune-sync/`)** | **0 dependencias y 0 build step** | JavaScript estándar Chrome Manifest V3 | Paquetes npm, bundlers (Webpack/Vite/esbuild), librerías externas |

## 2. Procedimiento obligatorio antes de agregar o subir una dependencia
1. **Justificación escrita al Manager:** explicar qué problema concreto no puede resolverse con Web Standards, frameworks nativos o código existente (~50–100 líneas).
2. **Revisión de impacto:** verificar licencia, mantenimiento, tamaño del bundle/APK, compatibilidad con Workers CPU budget (10 ms free / Workers Paid) y ausencia de telemetría o permisos extra.
3. **Integridad del lockfile:** en Node usar siempre `package-lock.json` coherente con `npm ci` en CI (Ubuntu Linux + macOS); en Android actualizar solo `libs.versions.toml`.
4. **Regresión completa:** cualquier cambio de versión de dependencia exige correr todos los gates de la capa afectada (`typecheck`, `build`, `smoke`, `ui-audit`, `test:ios` y `testDebugUnitTest`).

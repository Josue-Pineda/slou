# SLOU for Android

Native Kotlin + Jetpack Compose (Material 3) client for the same API the web
app and the iOS app use. No web view: every screen is native and talks to
`/api` with the session cookie. The iOS app (`../ios`) is the reference: same
screens, same words, same error texts. Design: `entregables/diseno-android.md`
in the project notes.

| | |
|---|---|
| Package | `mx.com.sloustudio.app` (same id as iOS; permanent on Play) |
| SDK | min 26 · target/compile 37 |
| Toolchain | AGP 9.5 (built-in Kotlin) · Kotlin 2.4 · Gradle 9.8 wrapper · JDK 17+ (Android Studio's JBR works) |
| Libraries | Compose BOM, Navigation, kotlinx.serialization, OkHttp, Credential Manager + Google ID, ML Kit code scanner, ZXing, Lucide icons |

## Layout

```
app/src/main/java/mx/com/sloustudio/app/
  data/       Api (= API.swift), ApiErrors (= APIError.messages), SessionCookies, Models, StaffModels, Format
  session/    AppViewModel (= AppModel.swift)
  platform/   GoogleSignIn (Credential Manager), QrScanner (ML Kit), QrImage (ZXing)
  ui/theme/   Slou colors, Manrope, shapes 28/20/14, motion
  ui/components/  Panel, SectionTitle, Tag, Logo, PrimaryButton, PillSwitch, SkeletonList, MetricTile, riseIn, forms
  ui/welcome/ Bienvenida, Entrar (code + Google + fingerprint/face), perfil la primera vez, Crear cuenta, Recuperar
  ui/home/    Inicio (next class, streak, tiles, 6-month bars, latest post)
  ui/book/    Reservar (days, classes, place reservation, waiver) and Mis clases (cancel)
  ui/community/ Comunidad (posts, photos via Coil, likes, comments, report/block; staff: compose, moderation)
  ui/buy/     Comprar paquete (Stripe Checkout in a Custom Tab)
  ui/account/ Cuenta
  ui/staff/   Venta, Clientas and admin Resumen (alerts, charts, catalog editor, staff shortcuts)
  ui/shell/   Tabs by role (client 5; admin 5; reception 3); model.tab drives the selected tab
```

## API client

- Base URL: production, or for debug builds `-Pslou.apiBase=…`.
- Every request carries `Origin: <base origin>` (the server's `sameOrigin`
  guard answers `bad_origin` without it) and `Accept: application/json`.
- The `slou_session` cookie is kept in `SessionCookies` (SharedPreferences),
  only for the API host, and dropped on sign-out.
- Errors come as `{ "error": "<code>" }` → `ApiError(status, code)`, with the
  Spanish text from `ApiErrors` (generated from `ios/SLOU/API.swift`;
  `LogicTest.errorMessagesMatchIOS` fails if they drift).

## Sign-in

`/config.login` decides the doors. Android shows the 6-digit code (email or
phone) and **Google**; Sign in with Apple is not offered on Android.

Google uses Credential Manager with `serverClientId = /config.googleClientId`
(the **web** client): the ID token's audience is the one `/auth/google`
already accepts. Google only answers when the Cloud project has an **Android
OAuth client** with this package and the SHA-1 of the signing key in use:

```bash
./gradlew :app:signingReport   # debug SHA-1 (~/.android/debug.keystore)
```

Register the debug, upload and Play App Signing SHA-1s, one client each.

Sign-up (`/register`, `/auth/code/send`) follows `LoginConfig.signup`:
`androidSignup` once the server verifies Play Integrity; until then
`appSignup`, where "attest" (the iPhone's App Attest) means open here only
while Turnstile is off.

## Tests

The contract tests decode the **same fixtures** as the iOS tests
(`../ios/SLOUTests/Fixtures`, written by `scripts/ios-fixtures.mjs` from a
local server after `npm run smoke`); Gradle reads that folder directly.

```bash
./gradlew :app:testDebugUnitTest
```

## Run against the local server

```bash
npm run dev                                   # in app/, the Vite + Worker dev server on :5173
adb reverse tcp:5173 tcp:5173                 # the emulator's localhost → the Mac's
./gradlew :app:installDebug -Pslou.apiBase=http://localhost:5173
```

Debug-only launch hooks (read once per launch), like the iOS ones:

```bash
adb shell am start -n mx.com.sloustudio.app/.MainActivity --es SLOU_DEV_LOGIN admin@slou.test --es SLOU_TAB agenda
```

`SLOU_DEV_LOGIN=<staff email>`, `SLOU_CODE_LOGIN=<client email>` (email code
the dev server hands back), `SLOU_CLEAR_SESSION=1`, `SLOU_TAB=<tab id>`,
`SLOU_SCREEN=entrar|register|recover`.

## Not yet (see the phase plan)

Remaining staff tabs (phase 3; Venta, Clientas and Resumen are implemented), Play Integrity, FCM reminders and the pre-class nudge
(phase 4; Cuenta has a TODO where the notification rows go), Play listing (phase 5).

## Entrar con huella o rostro

Same server contract as iOS Face ID (`/auth/device/register`, `/auth/device`,
`/auth/device/forget`, `deviceId` on `/auth/logout`). The 90-day token is
encrypted with an AES-GCM Keystore key that needs strong biometrics and dies
when a new fingerprint or face is enrolled; ciphertext and IV live in
SharedPreferences. Unlike iOS, setting it up asks for the finger once (the key
needs it to encrypt). MainActivity is a FragmentActivity for BiometricPrompt.

Bookings reserve a place without selecting or displaying a numbered Reformer.
The request omits `bed`; existing server capacity allocation remains authoritative.

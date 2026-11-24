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
| Libraries | Compose BOM, Navigation, kotlinx.serialization, OkHttp, Credential Manager + Google ID, ZXing, Lucide icons |

## Layout

```
app/src/main/java/mx/com/sloustudio/app/
  data/       Api (= API.swift), ApiErrors (= APIError.messages), SessionCookies, Models, StaffModels, Format
  session/    AppViewModel (= AppModel.swift)
  platform/   GoogleSignIn (Credential Manager), QrImage (ZXing)
  ui/theme/   Slou colors, Manrope, shapes 28/20/14, motion
  ui/components/  Panel, SectionTitle, Tag, Logo, PrimaryButton, PillSwitch, SkeletonList, MetricTile, riseIn, forms
  ui/welcome/ Bienvenida, Entrar (code + Google + fingerprint/face), perfil la primera vez, Crear cuenta
  ui/home/    Inicio (next class, streak, tiles, 6-month bars, latest post)
  ui/book/    Reservar (days, classes, place reservation, waiver) and Mis clases (cancel)
  ui/community/ Comunidad (posts, photos via Coil, likes, comments, report/block; staff: compose, moderation)
  ui/buy/     Comprar paquete (Stripe Checkout in a Custom Tab)
  ui/account/ Cuenta
  ui/staff/   Venta, Clientas and admin Resumen (alerts, charts, catalog editor, staff shortcuts)
  ui/kiosk/   Tablet check-in by name and current-class attendance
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
`SLOU_SCREEN=entrar|register`.

## Scope and what is left

Android is for clients and the shared studio tablet kiosk. Other new staff features are built in iOS or web.
The staff screens already in `ui/staff/` (Venta, Clientas, Resumen) stay but are
not extended. The unfinished Agenda, Nómina and Estadísticas tabs were never
merged; they are archived in the local branch `android-staff-pausado` for
reference only.

Phase 4 (FCM, Integrity on the server, reminders, Google) is in `main` and
version 0.1.11 (12) is the build for Play internal testing. Left: a physical-device
test, recognized Integrity and App Links with the Play signing key, and the
closed test (12 testers × 14 days) before production.

## Studio tablet kiosk

Reception or an admin signs in on the tablet and selects **Agenda → Activar kiosco**.
The server revokes that device's staff session, and Android removes the saved
biometric login. The tablet keeps the restricted kiosk mode on restart and asks
reception to reopen it when the 12-hour session expires.

Clients search for their name among today's bookings and confirm their arrival.
**Pasar lista** opens the current class with no teacher sign-in. The server switches
to each class 15 minutes before it starts, in studio time. Teachers can filter
the names and mark **Llegó** or **No asistió** from that class's list.

## Entrar con huella o rostro

Same server contract as iOS Face ID (`/auth/device/register`, `/auth/device`,
`/auth/device/forget`, `deviceId` on `/auth/logout`). The 90-day token is
encrypted with an AES-GCM Keystore key that needs strong biometrics and dies
when a new fingerprint or face is enrolled. For clients, sign-out ends the web
session and keeps the encrypted device token for the same account. Turning off
biometrics in Cuenta revokes it. Signing in with a different account drops the
previous account’s local token. Unlike iOS, setting it up asks for the finger once (the key
needs it to encrypt). MainActivity is a FragmentActivity for BiometricPrompt.

Bookings reserve a place without selecting or displaying a numbered Reformer.
The request omits `bed`; existing server capacity allocation remains authoritative.

## Phase 4 (local, 31 Oct 2026)

Firebase Messaging and Play Integrity SDKs are connected. Account offers opt-in reminders, Android permission, remote/local tests and settings. The Worker stores per-device tokens (migration 0033), authenticates FCM HTTP v1 with FCM_SERVICE_ACCOUNT and FCM_PROJECT_ID, and retries a failed reminder sweep. Token registration uses the existing HTTP v1 token API; the new FID mode is not enabled. Analytics is not included.

The fallback uses inexact AlarmManager alarms and server reminderHours in Mexico City time. Delivery revalidates the booking, so offline delivery is skipped. It does not promise exact or offline reminders. Sign-out cancels local notifications/alarms and unregisters the device. Data messages carry the owner and booking to avoid stale account notifications. Tapping a reminder opens Mis clases.

Integrity is enabled only when PLAY_INTEGRITY_SERVICE_ACCOUNT, PLAY_INTEGRITY_PROJECT_NUMBER and PLAY_INTEGRITY_CERT_SHA256 are configured. Its certificate value is base64url; ANDROID_APP_LINK_SHA256 uses colon-separated Play signing fingerprints. No development bypass is shipped. Asset links return404 without a configured Play fingerprint. The Android and iOS signup flags are independent.

36 JVM tests,39 mocked-boundary server checks,13 isolated D1/API checks and485smoke checks pass. A real Firebase token and a scheduled local reminder were verified in the emulator. Real FCM delivery now passes after the sending role was granted in the Firebase project (initially it was granted in the OAuth project by mistake). Foreground/background and a reception-created booking reminder through cron were received, without a duplicate sweep. Google accepted a real token and returned the first-time profile screen. Release/R8 also builds. No production deployment yet. See the project notes dated31Oct and entregables/android-fase4-consolas.md. Never commit a service-account JSON or .dev.vars.

## Signed Play bundles

The upload key is separate from the Play App Signing key used on installed apps.
Release signing reads four environment variables; leave all four unset for the
unsigned CI build, or provide all four for publishing:

- `SLOU_UPLOAD_STORE_FILE`: absolute path to the private JKS file
- `SLOU_UPLOAD_STORE_PASSWORD`: keystore password
- `SLOU_UPLOAD_KEY_ALIAS`: upload key alias
- `SLOU_UPLOAD_KEY_PASSWORD`: key password

Run `./gradlew :app:bundleRelease` after injecting those values from private local
storage. Do not put passwords in command arguments, Gradle properties tracked by
Git, logs or the APK. The signed bundle is
`app/build/outputs/bundle/release/app-release.aab`. Verify its signature before
uploading it to the existing internal-testing draft in Play Console. Google
Sign-In and App Links use the **Play signing** fingerprints for Play installs;
the upload certificate does not replace those fingerprints.

## Password access checks

Email code remains the primary sign-in method. Email/password is optional; creating
or resetting a password verifies a fresh email code, then revokes other sessions.
Use local fixtures only for the instrumentation test `PasswordLoginTest`. Point the
debug build to localhost, run `adb reverse` for that port, and pass the fixture's
email/password as `android.testInstrumentationRunnerArguments.slou.email` and
`android.testInstrumentationRunnerArguments.slou.password` Gradle properties to
`:app:connectedDebugAndroidTest`. Never supply production credentials. The test
checks incorrect and correct passwords, persisted native cookie expiry and reopening.
Espresso 3.8.0-alpha03 is test-only: the stable release calls an InputManager method
removed in API 37. Server checks: `npm run test:password -- http://localhost:<port>`,
with the same isolated `SLOU_STATE` used by the local server.

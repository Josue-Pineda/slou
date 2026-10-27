# SLOU for iOS

Native SwiftUI client (iOS 17+) for the same API the web app uses. No web view:
every screen is native and talks to `/api` with the session cookie.

| Tab | What it does | API |
|---|---|---|
| Inicio | Next class, current package, smoothie stamps | `/me`, `/me/schedule` |
| Reservar | Day strip, classes, bed picker, waiver, waitlist | `/me/schedule`, `/me/waiver`, `/me/bookings` |
| Mis clases | Upcoming bookings, swipe to cancel | `/me/bookings/:id/cancel` |
| Tarjeta | The QR reception scans (`SLOU:<publicId>`) | — |
| Cuenta | Profile, links to the public site, sign out | `/auth/logout` |

Without a session the app offers **Crear mi cuenta** (`/register`) or
**entrar con mi código**: the recovery QR from reception, scanned with VisionKit
or pasted (`/recover`).

## Run in the simulator

```bash
cd ios
xcodebuild -project SLOU.xcodeproj -scheme SLOU -configuration Debug \
  -sdk iphonesimulator -destination "platform=iOS Simulator,name=iPhone 17 Pro" \
  -derivedDataPath build CODE_SIGNING_ALLOWED=NO build
xcrun simctl install booted build/Build/Products/Debug-iphonesimulator/SLOU.app
SIMCTL_CHILD_SLOU_API_BASE=http://localhost:5173 xcrun simctl launch booted mx.com.sloustudio.app
```

`SLOU_API_BASE` points a Debug build at a local server (`npx vite --port 5173`);
without it the app uses production. A launch the system makes (a tapped
notification) has no launch environment, so save it in the app's defaults too:

```bash
xcrun simctl spawn booted defaults write mx.com.sloustudio.app SLOU_API_BASE http://localhost:5173
```

For notifications in the simulator, sign locally so the push entitlement is
embedded, and build outside iCloud-synced folders (Finder metadata breaks codesign):

```bash
xcodebuild ... -derivedDataPath /tmp/slou-build CODE_SIGN_IDENTITY=- CODE_SIGNING_REQUIRED=NO build
xcrun simctl push booted mx.com.sloustudio.app payload.json   # {"aps":{"alert":{...}},"tab":"clases"}
```

## Staff mode (reception and admins)

The same app turns into the counter app when the signed-in account is staff or
admin (`/me` role): **Escanear** (QR → stamps, check-in, sale, profile),
**Hoy** (classes by day, roster with swipe check-in / no-show, record the class),
**Venta** (products by section, free smoothie, card or cash; same `saleId`
retry rule as the web), **Clientas** (search, profile, one-time recovery QR),
and for admins **Resumen** (`/staff/home`: today, alerts, the month). Finance,
payroll, catalog and imports stay on the web, linked from the account menu.

Staff sign in with Google like on the web, through OAuth + PKCE in the system
sheet (no SDK). It needs the app's own client: Google Cloud → Credentials →
OAuth client ID → **iOS**, bundle `mx.com.sloustudio.app`; put its client ID in
`GOOGLE_IOS_CLIENT_ID` (wrangler.jsonc `vars`). `/auth/google` accepts tokens for
either client. Until then the app says staff access is not on yet. Debug builds
against a server with dev login show "Entrar sin Google".

## Sign-up check (App Attest)

The web blocks bots with Turnstile; the app can't run it, so it proves itself
with App Attest: `POST /api/attest/challenge` gives a one-time challenge, a new
Secure Enclave key signs it, Apple vouches for the key, and `/api/register`
verifies the chain to Apple's root (`worker/appattest.ts`). `/api/config`
tells the app which mode the server is in (`appSignup`): `open` (no check, local),
`attest`, or `closed` (Turnstile on, App Attest not set up — the app sends her to
reception). Simulators cannot attest. `npm run test:ios-server` checks the
verifier against a real attestation.

## Class reminders (APNs)

The app asks permission in Cuenta and sends its device token to
`/api/me/push/ios`; the 15-minute cron sends the same reminders as Web Push, with
the text in the push (`worker/apns.ts`). Tapping one opens Mis clases.
APNs only speaks HTTP/2. Locally (`wrangler dev`/`vite`) the push fails with
"Network connection lost" because workerd's fetch is HTTP/1.1; deployed Workers
do reach APNs (bark-worker sends this way), but SLOU's own first real push is
still to be seen once the key is in.

## Turning it on (needs the Apple Developer account)

1. Apple Developer Program (USD 99/yr), then in Xcode pick the team for the SLOU target.
2. Keys → new key with **Apple Push Notifications service**; download the `.p8` once.
3. Production settings (wrangler.jsonc `vars`, the key as a secret):
   - `APPATTEST_APP_ID` = `<Team ID>.mx.com.sloustudio.app`
   - `APNS_TEAM_ID`, `APNS_KEY_ID`
   - `npx wrangler secret put APNS_KEY < AuthKey_<KEYID>.p8`
   - while testing builds installed from Xcode: `APPATTEST_DEVELOPMENT=1` (remove for the App Store)
4. Privacy manifest and App Store privacy labels, then TestFlight.
5. App Review: give a client account and a staff account. Guideline 4.8 may ask
   for Sign in with Apple because staff use Google; the exemption covers apps that
   require an account the business issues — say so in the review notes.

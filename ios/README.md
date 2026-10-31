# SLOU for iOS

Native SwiftUI client (iOS 17+) for the same API the web app uses. No web view:
every screen is native and talks to `/api` with the session cookie.

| Tab | What it does | API |
|---|---|---|
| Inicio | Profile, monthly attendance, streak, next class and package balance | `/me`, `/me/stats`, `/me/schedule` |
| Reservar | Compact day calendar, classes, place reservation, waiver and waitlist | `/me/schedule`, `/me/waiver`, `/me/bookings` |
| Paquetes | Active memberships, remaining classes and purchase flow | `/me/schedule`, `/me/packages/for-sale` |
| Comunidad | Studio posts, likes and comments | `/community/posts` |
| Perfil | Reservation/purchase history, personal data, notifications and QR | `/me`, `/auth/logout` |

`Mis reservas` lives inside Reservar. `Mi código` opens from Perfil and from the
next class on Inicio; arrival notifications still open the QR. The photo shown
is the account's existing Google photo. Editing profile photos and managing saved
payment methods are not supported by the server yet; their profile screens say so.
Reservation history returns the latest 100 bookings; purchases return the latest
15 counter/online sales. Imported attendance is reflected in `/me/stats`.

Client redesign checks: `node scripts/ios-clientas-test.mjs <local-base>` after
smoke on an isolated local database with client booking enabled. This verifies
package balance, automatic capacity, history ownership and monthly attendance.


Without a session the app offers **Entrar** (below), **Crear mi cuenta**
(`/register`, the form), and **Tengo el código de recepción**: the recovery QR
from reception, scanned with VisionKit or pasted (`/recover`).

## Entrar (clients and staff)

One screen, the same doors as the web, and only the ones `/api/config` →
`login` says are on: a 6-digit code by **email** (Resend) or **phone**
(WhatsApp Cloud API or Twilio Verify), **Google** (needs `GOOGLE_IOS_CLIENT_ID`)
and **Sign in with Apple** (needs `APPLE_CLIENT_IDS`). Each door proves an email
or a phone and opens the account it belongs to; someone new completes name,
phone and privacy once (`/auth/complete`). Staff use the same screen: the server
gives the role (ADMIN_EMAILS / staff_emails, once the email is proven).
Codes last 10 minutes, 5 tries, stored hashed, limited per address/phone and IP;
the answer never says whether an account exists. Against a local server with
dev login the code comes back in the response and is printed in the server log.

## Face ID

After signing in the app asks "¿Entrar con Face ID la próxima vez?". Yes →
`/auth/device/register` issues a 90-day token for this device, kept in the
Keychain with `.biometryCurrentSet`. The welcome screen then shows **Entrar con
Face ID**: an explicit `LAContext` check, then that context opens the item, and
`/auth/device` trades the token for a session. Toggle in Cuenta (staff: account
menu); switching off calls `/auth/device/forget`, signing out revokes it too.

In the simulator: enroll and match without the Features menu:

```bash
xcrun simctl spawn booted notifyutil -s com.apple.BiometricKit.enrollmentChanged 1
xcrun simctl spawn booted notifyutil -p com.apple.BiometricKit.enrollmentChanged
xcrun simctl spawn booted notifyutil -p com.apple.BiometricKit_Sim.pearl.match     # or .nomatch
```

## Unattended checks (Debug only)

Launch-environment hooks, read once per launch, against a local server with dev login:
`SLOU_DEV_LOGIN=<staff email>`, `SLOU_CODE_LOGIN=<client email>` (email code),
`SLOU_CLEAR_SESSION=1`, `SLOU_TAB=nomina|agenda|…`, `SLOU_PAYROLL=mes`,
`SLOU_SHEET=entrar|register|recover`, `SLOU_FACEID=enroll|login`.

```bash
SIMCTL_CHILD_SLOU_DEV_LOGIN=admin@slou.test SIMCTL_CHILD_SLOU_TAB=nomina xcrun simctl launch booted mx.com.sloustudio.app
```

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
admin (`/me` role): **Agenda** (classes by day, places by platform, check-in,
record the class), **Venta** (products by section, free smoothie, card or cash;
same `saleId` retry rule as the web), **Clientas** (search, profile, one-time
recovery QR), and for admins **Resumen** (`/staff/home`) and **Nómina**: the
week board teachers are paid from (`/admin/finance/payroll`: each day, why each
class pays what it pays, pay the week or another amount, undo, void) and the
month per teacher (`/admin/finance/teachers`). Finance, catalog and imports stay
on the web, linked from the account menu. (The QR scanner tab is gone; the
scanner remains for the reception recovery code.)

Google in the app is OAuth + PKCE in the system sheet (no SDK). It needs the
app's own client: Google Cloud → Credentials → OAuth client ID → **iOS**, bundle
`mx.com.sloustudio.app`; put its client ID in `GOOGLE_IOS_CLIENT_ID`
(wrangler.jsonc `vars`). `/auth/google` accepts tokens for either client. Debug
builds against a server with dev login show "Entrar sin Google".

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
5. Sign in with Apple: enable the capability on the App ID (the entitlement is
   already in `SLOU.entitlements`), create a **Services ID** for the web with the
   site's domain and return URL `<site>/entrar`, then
   `APPLE_CLIENT_IDS = "mx.com.sloustudio.app,<services id>"` and
   `APPLE_WEB_CLIENT_ID = "<services id>"`. With Apple offered next to Google,
   guideline 4.8 is covered.
6. App Review: give a client account and a staff account.

## Tests

`npm run test:ios` (with the dev server running and `npm run smoke` already run):

1. `scripts/ios-fixtures.mjs` saves every response the app decodes from the local server into `ios/SLOUTests/Fixtures/`.
2. `xcodebuild test` runs `SLOUTests` on the simulator:
   - `ContractTests` decode each fixture with the app's own types, so a renamed or retyped API field fails here first;
   - `LogicTests` cover hours (including the "7:00 pm" format from old imports), dates, money, plurals, platforms, and how the agenda seats bookings that have no bed.

The fixtures change on every run (ids and dates); commit them when the API changes. A D1 "internal error" from the dev server came from iCloud syncing the local SQLite files; on a Mac they now live outside the repo (see the root README). Do not query the local DB with `wrangler d1 execute --local` while the dev server runs either.

Client and staff bookings reserve a place, without selecting or displaying a numbered
Reformer. Requests omit `bed`; the server retains its existing internal capacity
allocation for compatibility. Inicio uses a custom Reformer icon.

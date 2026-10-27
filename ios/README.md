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

`SLOU_API_BASE` points the app at a local server (`npx vite --port 5173`);
without it the app uses production.

## Before the App Store

- Apple Developer account (USD 99/yr) and signing team in the project.
- `/register` is protected by Turnstile on the web; the app needs its own check
  (App Attest) before registration is opened to the app in production.
- Push: APNs key and device-token endpoint (the web uses Web Push/VAPID).
- Privacy manifest and App Store privacy labels.

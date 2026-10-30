# AGENTS.md — SLOU repo

The full project rules, state and plan live one level up, in
`~/Documents/Slou/AGENTS.md` (notes, memory and design docs are there too).
Read it first; open the agent in `~/Documents/Slou` when you can.

## This repo

| Path | What |
|---|---|
| `src/` | Web app (React + Vite), Spanish UI; tokens in `src/theme.css` |
| `worker/` | Cloudflare Worker (Hono) + D1: every business rule lives here |
| `migrations/` | D1 migrations, applied by CI when `main` is pushed |
| `ios/` | Native SwiftUI app (iOS 17); the reference for the Android screens |
| `android/` | Native Kotlin + Jetpack Compose app (branch `android-base`); see `android/README.md` |
| `scripts/` | smoke, fixtures (`ios-fixtures.mjs`, shared by iOS and Android tests), local state |

## Rules

- UI text in Spanish; code comments and commit messages in English.
- Pushing `main` deploys to production: never push it unless Josué asks.
  Gates before merging to `main`: `npm run smoke` (grep "ALL PASSED"),
  `npm run typecheck`, `npm run build`, iOS builds, Android
  `./gradlew :app:testDebugUnitTest` (in `android/`).
- Commit only when asked, on the working branch. Never commit
  `ios/SLOU.xcodeproj/project.pbxproj`. No stash/reset/branch switching in a
  checkout another session may use.
- Do not invent endpoints or rules: the clients only show what `worker/` decides.
- Android: port one iOS screen at a time, copy its Spanish text verbatim,
  reuse `Api`, the models and `ui/components`; Lucide stays at 1.1.0.

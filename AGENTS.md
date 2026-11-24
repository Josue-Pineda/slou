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
| `android/` | Native Kotlin + Jetpack Compose app, for clients and the studio tablet kiosk (other new staff features go to iOS or web); see `android/README.md` |
| `scripts/` | smoke, fixtures (`ios-fixtures.mjs`, shared by iOS and Android tests), local state |

## Rules

- UI text in Spanish; code comments and commit messages in English.
- Josué authorizes automatic commits and pushes for requested work, including
  `main` and its production deployment (1-Nov-2026). Review the diff, include
  only task changes, and take a fresh backup before production changes.
  Gates before merging to `main`: `npm run smoke` (grep "ALL PASSED"),
  `npm run typecheck`, `npm run build`, iOS builds, Android
  `./gradlew :app:testDebugUnitTest` (in `android/`).
- Commit on the working branch and push automatically after validation. Never commit
  `ios/SLOU.xcodeproj/project.pbxproj`. No stash/reset/branch switching in a
  checkout another session may use.
- Do not invent endpoints or rules: the clients only show what `worker/` decides.
- Work in a worktree (`git worktree add ../app-<topic>`) and remove it once
  merged; keep this checkout on `main` (Chrome loads `extension/fitune-sync`
  from here).
- Android: client screens and the studio tablet kiosk. Reception or admin activates
  it from Agenda so teachers can take attendance without a login. Port iOS screens
  one at a time and reuse `Api`, models and `ui/components`. Lucide stays at 1.1.0.

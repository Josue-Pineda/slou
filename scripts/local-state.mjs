// Where the local D1/KV emulator keeps its files. On a Mac the repo sits in
// ~/Documents, which iCloud syncs, and iCloud touching the SQLite files while
// the emulator writes them failed random requests with D1 "internal error"
// (2 of 8 smoke runs; 0 of 8 with the files in ~/Library/Caches, 27-oct).
// Elsewhere (CI) it stays in .wrangler/state, the default. SLOU_STATE overrides.
//   node scripts/local-state.mjs reset   → delete the local DB and apply migrations
//   node scripts/local-state.mjs migrate → apply migrations
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const localState = () =>
  process.env.SLOU_STATE || (process.platform === "darwin" ? `${homedir()}/Library/Caches/slou-loyalty/state` : null);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = localState();
  const cmd = process.argv[2];
  if (cmd === "reset") rmSync(`${dir ?? ".wrangler/state"}/v3/d1`, { recursive: true, force: true });
  if (cmd === "reset" || cmd === "migrate") {
    execFileSync("npx", ["wrangler", "d1", "migrations", "apply", "slou-loyalty", "--local", ...(dir ? ["--persist-to", dir] : [])], { stdio: "inherit" });
  } else {
    console.log(dir ?? ".wrangler/state");
  }
}

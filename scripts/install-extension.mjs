// Installs the published Chrome extension into its own folder, outside the repo
// checkouts, so Chrome never loads half-done work from a working tree.
// Copies extension/fitune-sync exactly as it is on origin/main.
// Run: npm run extension:install [-- <target dir>]
// Default target: ../extension-chrome next to the checkout (~/Documents/Slou/extension-chrome).
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, readdirSync, cpSync, readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";

const SRC = "extension/fitune-sync";
const repo = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const target = resolve(process.argv[2] ?? join(dirname(repo), "extension-chrome"));
const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();

git("fetch", "-q", "origin", "main");
const sha = git("rev-parse", "--short", "origin/main");

// Export the published files only (no working-tree edits), then mirror them.
const tmp = mkdtempSync(join(tmpdir(), "slou-ext-"));
try {
  execFileSync("sh", ["-c", `git -C "${repo}" archive origin/main ${SRC} | tar -x -C "${tmp}"`]);
  const built = join(tmp, SRC);
  if (!existsSync(join(built, "manifest.json"))) throw new Error(`${SRC}/manifest.json not found on origin/main`);
  mkdirSync(target, { recursive: true });
  // Mirror: drop files that no longer exist upstream, keep nothing stale.
  for (const f of readdirSync(target)) rmSync(join(target, f), { recursive: true, force: true });
  cpSync(built, target, { recursive: true });
  writeFileSync(join(target, "INSTALADA.txt"),
    `Copia instalada por scripts/install-extension.mjs desde origin/main ${sha} (${new Date().toISOString()}).\n` +
    `No editar aquí: el código vive en app/${SRC}. Para actualizar: npm run extension:install\n`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

const { version } = JSON.parse(readFileSync(join(target, "manifest.json"), "utf8"));
console.log(`Extension ${version} (main ${sha}) installed in ${target}`);
console.log("Reload it in chrome://extensions (the circular arrow on «Slou ← Fitune»).");

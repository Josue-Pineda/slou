import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { cloudflare } from "@cloudflare/vite-plugin";
// @ts-expect-error plain ESM helper shared with the npm scripts
import { localState } from "./scripts/local-state.mjs";

// Local D1/KV files live outside iCloud on a Mac (see scripts/local-state.mjs).
const state: string | null = localState();

export default defineConfig({
  plugins: [react(), cloudflare(state ? { persistState: { path: state } } : {})],
});

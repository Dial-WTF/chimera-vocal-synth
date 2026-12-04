/**
 * CHIMERA Talk's page (talk.html) on its own, for the agent Worker to serve (agent/). The app's
 * build (vite.config.ts) is unchanged. In development, `/agents` goes to `wrangler dev`.
 */
import { execSync } from "node:child_process";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

/** the commit the page was built from (+ "dirty" with uncommitted changes) and when, shown in its corner */
function buildLabel(): string {
  const git = (args: string) => execSync(`git ${args}`, { encoding: "utf8" }).trim();
  let commit = "unknown";
  try {
    commit = git("rev-parse --short HEAD") + (git("status --porcelain --untracked-files=no") ? " dirty" : "");
  } catch {
    // not a git checkout
  }
  const at = new Date().toISOString().slice(0, 16).replace("T", " ");
  return `${commit} · ${at} UTC`;
}

export default defineConfig({
  plugins: [react()],
  define: { __TALK_BUILD__: JSON.stringify(buildLabel()) },
  worker: { format: "es" },
  build: { target: "es2022", sourcemap: true, outDir: "dist-talk", rollupOptions: { input: "talk.html" } },
  server: { host: "127.0.0.1", port: 5319, strictPort: true, proxy: { "/agents": { target: "http://127.0.0.1:8787", ws: true } } },
});

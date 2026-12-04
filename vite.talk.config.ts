/**
 * CHIMERA Talk's page (talk.html) on its own, for the agent Worker to serve (agent/). The app's
 * build (vite.config.ts) is unchanged. In development, `/agents` goes to `wrangler dev`.
 */
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  worker: { format: "es" },
  build: { target: "es2022", sourcemap: true, outDir: "dist-talk", rollupOptions: { input: "talk.html" } },
  server: { host: "127.0.0.1", port: 5319, strictPort: true, proxy: { "/agents": { target: "http://127.0.0.1:8787", ws: true } } },
});

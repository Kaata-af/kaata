import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig(({ isSsrBuild }) => ({
  plugins: [react()],
  build: {
    copyPublicDir: !isSsrBuild,
    // src/prerender.tsx reads it for the list of files that work offline.
    manifest: isSsrBuild ? false : "chunks.json",
    // Caddy allows same-origin fonts only. Keep even small language subsets
    // as files so a production page never falls back to a blocked data URL.
    assetsInlineLimit: (path) => (/\.woff2?$/i.test(path) ? false : undefined),
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  server: { port: 3000 },
  preview: { port: 3000 },
}));

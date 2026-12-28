import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
export default defineConfig({
  root: here("../.."),
  plugins: [react()],
  cacheDir: here("../../node_modules/.vite-preview"),
  build: { target: "esnext" },
  optimizeDeps: { entries: ["test/phone-preview/index.html"] },
  server: { port: 5311, strictPort: true, host: "127.0.0.1", watch: { ignored: ["**/android/**", "**/release*/**", "**/dist*/**"] } },
});

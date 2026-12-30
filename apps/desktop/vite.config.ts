import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";

// Tauri expects a fixed port and serves the built app from ../dist.
export default defineConfig({
  plugins: [react(), tailwind()],
  // Platform seam: `@platform/*` resolves the app's data layer to the
  // Tauri-backed `src/lib`. Embedders can point it at their own implementation
  // to reuse these views and components.
  resolve: {
    alias: {
      "@platform": fileURLToPath(new URL("./src/lib", import.meta.url)),
    },
  },
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    target: "safari15",
    outDir: "dist",
    sourcemap: false,
  },
});

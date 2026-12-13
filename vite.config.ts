import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import metadata from "./package.json";
const resolve = (path: string) => fileURLToPath(new URL(path, import.meta.url));
export default defineConfig({
  root: "src/renderer",
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@renderer": resolve("./src/renderer/src"),
      "@shared": resolve("./src/shared"),
      "@assets": resolve("./assets"),
    },
  },
  define: { __APP_VERSION__: JSON.stringify(metadata.version) },
  assetsInclude: ["**/*.dds"],
  clearScreen: false,
  server: {
    host: "localhost",
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**", "**/RoALT-main/**"] },
  },
  worker: { format: "es" },
  build: {
    outDir: "../../dist-web",
    emptyOutDir: true,
    target: "es2022",
    sourcemap: false,
  },
});

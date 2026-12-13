import react from "@vitejs/plugin-react";
import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vitest/config";
import metadata from "./package.json";
export default defineConfig({
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(metadata.version) },
  resolve: {
    alias: {
      "@renderer": fileURLToPath(
        new URL("./src/renderer/src", import.meta.url),
      ),
      "@shared": fileURLToPath(new URL("./src/shared", import.meta.url)),
      "@assets": fileURLToPath(new URL("./assets", import.meta.url)),
    },
  },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    restoreMocks: true,
    clearMocks: true,
    testTimeout: 15000,
    hookTimeout: 15000,
  },
});

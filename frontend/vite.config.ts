import react from "@vitejs/plugin-react";
import { loadEnv } from "vite";
import { defineConfig } from "vitest/config";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, ".", "LEARNFLOW_API_PORT");
  return {
    plugins: [react()],
    server: {
      host: "127.0.0.1",
      port: 5173,
      proxy: {
        // Same-origin /api also works behind tunnels and reverse proxies.
        "/api": {
          target: `http://127.0.0.1:${env.LEARNFLOW_API_PORT || "8000"}`,
          changeOrigin: false,
          ws: false,
        },
      },
    },
    test: {
      environment: "jsdom",
      globals: true,
      setupFiles: "./tests/setup.ts",
      exclude: ["tests/e2e/**", "**/node_modules/**", "**/dist/**"],
    },
  };
});

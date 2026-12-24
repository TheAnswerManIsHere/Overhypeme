import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "path";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test-support/settleTimers.ts"],
    // The e2e/ directory contains Playwright specs (run via `pnpm run e2e`),
    // not vitest tests; exclude them so `vitest run` doesn't pick them up.
    exclude: ["**/node_modules/**", "**/dist/**", "e2e/**"],
    coverage: {
      provider: "v8",
      reporter: ["text", "html", "json-summary"],
      reportsDirectory: "./coverage",
      include: ["src/**/*.{ts,tsx}"],
      exclude: [
        "src/**/*.test.{ts,tsx}",
        "src/**/*.spec.{ts,tsx}",
        "src/**/*.d.ts",
        "src/components/ui/**",
        "src/main.tsx",
        "src/vite-env.d.ts",
      ],
    },
  },
  resolve: {
    // lib/replit-auth-web imports react but has no node_modules of its own;
    // resolve it from this app, as the app's bundler already does.
    dedupe: ["react", "react-dom"],
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      "@workspace/redact": path.resolve(import.meta.dirname, "../../lib/redact/src/index.ts"),
    },
  },
});

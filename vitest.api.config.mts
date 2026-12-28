import { defineConfig } from "vitest/config";
import path from "path";

// API tests: call the real route handlers against a real (in-memory) Postgres. Each test file gets its own
// empty database (tests/setup/setup.ts), so files cannot affect each other. Run with `pnpm test:api`.
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/api/**/*.test.ts"],
    globals: true,
    globalSetup: ["tests/setup/globalSetup.ts"],
    setupFiles: ["tests/setup/setup.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
  resolve: { alias: { "@": path.resolve(__dirname, ".") } },
});

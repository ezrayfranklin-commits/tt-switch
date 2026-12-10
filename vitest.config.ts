import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    // builds dist/ once; integration tests run dist/cli/index.js
    globalSetup: ["tests/global-setup.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    // node:sqlite ExperimentalWarning is noise in test output
    env: { NODE_NO_WARNINGS: "1" },
  },
});

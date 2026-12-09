import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    // node:sqlite ExperimentalWarning is noise in test output
    env: { NODE_NO_WARNINGS: "1" },
  },
});

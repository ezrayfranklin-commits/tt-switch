import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Build dist/ once before any test file runs. Integration tests spawn dist/cli/index.js; when each file
 * rebuilt it in its own beforeAll, one file's tsc could rewrite dist while another file was running the CLI.
 */
export default function setup(): void {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  execFileSync("npx", ["tsc", "-p", "tsconfig.json"], { cwd: root, stdio: "inherit" });
}

#!/usr/bin/env node
// Build the standalone Agent Switch CLI that the desktop app ships as a Tauri sidecar (ADR 0004).
//
//   1. Bundle the compiled CLI (repo root dist/, run `npm run build` there first) into one ES module with esbuild.
//   2. Download the official Node.js binary for each target from nodejs.org and check it against SHASUMS256.txt.
//   3. Run that Node's own `--build-sea` to make a single executable application, with registry/ as assets.
//   4. Ad-hoc sign it (required on Apple Silicon) and write src-tauri/binaries/agent-switch-<target triple>.
//
// Usage: node scripts/build-sidecar.mjs [--arch arm64|x64|all]   (default: the Tauri target, else this Mac's arch)
// Offline after the first run: downloads are cached in ~/.cache/agent-switch-node.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

/** Node release the sidecar is built on. Needs >= 25.5 for `--build-sea`; 26 is the current LTS line. */
const NODE_VERSION = "v26.15.0";
const TRIPLES = { arm64: "aarch64-apple-darwin", x64: "x86_64-apple-darwin" };

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const root = path.resolve(desktop, "../..");
const work = path.join(desktop, "build", "sidecar");
const cache = path.join(os.homedir(), ".cache", "agent-switch-node");
const outDir = path.join(desktop, "src-tauri", "binaries");

// `tauri build --target <triple>` passes the target to beforeBuildCommand as TAURI_ENV_TARGET_TRIPLE.
const fromTauri = { "aarch64-apple-darwin": "arm64", "x86_64-apple-darwin": "x64" }[process.env.TAURI_ENV_TARGET_TRIPLE ?? ""];
const argIdx = process.argv.indexOf("--arch");
const want = argIdx > 0 ? process.argv[argIdx + 1] : (fromTauri ?? process.arch);
const archs = want === "all" ? ["arm64", "x64"] : [want];
for (const a of archs) if (!TRIPLES[a]) throw new Error(`unsupported arch ${a} (macOS arm64 or x64 only)`);
if (process.platform !== "darwin") throw new Error("the sidecar build is macOS only for now");

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: "inherit", ...opts });

function sha256(file) {
  return createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

/** Official Node binary for `arch`, downloaded once and verified against the release's SHASUMS256.txt. */
function officialNode(arch) {
  const name = `node-${NODE_VERSION}-darwin-${arch}`;
  const bin = path.join(cache, name, "bin", "node");
  if (fs.existsSync(bin)) return bin;
  fs.mkdirSync(cache, { recursive: true });
  const base = `https://nodejs.org/dist/${NODE_VERSION}`;
  const sums = path.join(cache, `SHASUMS256-${NODE_VERSION}.txt`);
  if (!fs.existsSync(sums)) run("curl", ["-fsSL", "-o", sums, `${base}/SHASUMS256.txt`]);
  const tar = path.join(cache, `${name}.tar.xz`);
  if (!fs.existsSync(tar)) run("curl", ["-fsSL", "-o", tar, `${base}/${name}.tar.xz`]);
  const line = fs.readFileSync(sums, "utf8").split("\n").find((l) => l.endsWith(`  ${name}.tar.xz`));
  if (!line || line.split(/\s+/)[0] !== sha256(tar)) {
    fs.rmSync(tar, { force: true });
    throw new Error(`${name}.tar.xz does not match SHASUMS256.txt`);
  }
  run("tar", ["-xJf", tar, "-C", cache, `${name}/bin/node`, `${name}/LICENSE`]);
  return bin;
}

const cli = path.join(root, "dist", "cli", "index.js");
if (!fs.existsSync(cli)) throw new Error(`${cli} not found. Run npm run build in the repo root first.`);
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(work, { recursive: true });
fs.mkdirSync(outDir, { recursive: true });

// One ES module with every dependency inlined. CommonJS dependencies call require() for Node built-ins,
// so give the bundle a real require.
const bundle = path.join(work, "agent-switch.mjs");
await build({
  entryPoints: [cli],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node26",
  outfile: bundle,
  legalComments: "eof",
  banner: { js: 'import { createRequire as __asCreateRequire } from "node:module"; const require = __asCreateRequire(import.meta.url);' },
  logLevel: "warning",
});

// registry/ is read at runtime; embed it as SEA assets under the same relative names.
const assets = {};
const registry = path.join(root, "registry");
for (const f of fs.readdirSync(registry, { recursive: true })) {
  const abs = path.join(registry, f);
  if (fs.statSync(abs).isFile() && f.endsWith(".json")) assets[`registry/${f.split(path.sep).join("/")}`] = abs;
}

for (const arch of archs) {
  const node = officialNode(arch);
  // `--build-sea` needs Node >= 25.5, so run the official Node for this Mac and point `executable` at the
  // target's Node (cross-arch builds must not use a code cache or snapshot, both are off).
  const builder = officialNode(process.arch);
  const output = path.join(outDir, `agent-switch-${TRIPLES[arch]}`);
  const config = path.join(work, `sea-${arch}.json`);
  fs.writeFileSync(
    config,
    JSON.stringify(
      {
        main: bundle,
        mainFormat: "module",
        executable: node,
        output,
        disableExperimentalSEAWarning: true,
        useSnapshot: false,
        useCodeCache: false,
        // Ignore NODE_OPTIONS from the user's shell: the gateway must start the same way everywhere.
        execArgvExtension: "none",
        assets,
      },
      null,
      2,
    ),
  );
  run(builder, ["--build-sea", config]);
  run("codesign", ["--sign", "-", "--force", output]);
  const mb = (fs.statSync(output).size / 1048576).toFixed(1);
  console.log(`sidecar ${TRIPLES[arch]}: ${path.relative(desktop, output)} (${mb} MB, Node ${NODE_VERSION})`);
}
fs.copyFileSync(path.join(path.dirname(officialNode(archs[0])), "..", "LICENSE"), path.join(outDir, "NODE-LICENSE.txt"));

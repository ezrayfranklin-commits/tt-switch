import fs from "node:fs";
import path from "node:path";
import * as sea from "node:sea";
import { APP_ID, dataDir, ensureDir } from "../core/fsutil.js";

/**
 * The desktop app ships the CLI as a Node single executable application (SEA): one file with the
 * official Node runtime and the bundled CLI inside (ADR 0004). These helpers let `install` point MCP
 * clients at a copy of that file which does not move with the app.
 */

/** True when running as the standalone (SEA) binary instead of `node dist/cli/index.js`. */
export function isStandalone(): boolean {
  try {
    return sea.isSea();
  } catch {
    return false;
  }
}

/**
 * Where `install` puts the standalone binary for MCP clients: `<data dir>/bin/every-free-api`.
 * Moving, renaming or deleting the app does not break client configs that point here.
 */
export function stableBinaryPath(): string {
  return path.join(dataDir(), "bin", APP_ID);
}

/** Times are compared in whole seconds: copying a time can round it (the app's Rust side does the same). */
const wholeSeconds = (ms: number) => Math.floor(ms / 1000);

/**
 * Copy `source` to `dest` unless both already have the same size and modification time (the copy
 * gets the source's mtime). Writes a temp file and renames it, so a gateway that is running from
 * `dest` keeps its old file. Copies bytes only, without extended attributes such as quarantine.
 */
export function syncBinary(source: string = process.execPath, dest: string = stableBinaryPath()): { path: string; updated: boolean } {
  const src = fs.statSync(source);
  try {
    const cur = fs.statSync(dest);
    if (cur.size === src.size && wholeSeconds(cur.mtimeMs) === wholeSeconds(src.mtimeMs)) return { path: dest, updated: false };
  } catch {
    /* not there yet */
  }
  ensureDir(path.dirname(dest));
  const tmp = `${dest}.tmp-${process.pid}`;
  const buf = Buffer.allocUnsafe(1 << 20);
  const from = fs.openSync(source, "r");
  const to = fs.openSync(tmp, "w", 0o755);
  try {
    let n: number;
    while ((n = fs.readSync(from, buf, 0, buf.length, null)) > 0) fs.writeSync(to, buf, 0, n);
    fs.fsyncSync(to);
  } finally {
    fs.closeSync(from);
    fs.closeSync(to);
  }
  try {
    fs.chmodSync(tmp, 0o755);
    fs.utimesSync(tmp, src.atimeMs / 1000, src.mtimeMs / 1000);
    fs.renameSync(tmp, dest);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
  return { path: dest, updated: true };
}

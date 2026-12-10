import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** Name used for the data folder, the binary copy and the MCP server key. */
export const APP_ID = "every-free-api";
export const HOME_ENV = "EVERY_FREE_API_HOME";
/** Before 2026-12-10 the project was called Agent Switch. Still read, with a deprecation notice. */
export const LEGACY_HOME_ENV = "AGENT_SWITCH_HOME";
export const LEGACY_DIR_NAME = ".agent-switch";

/**
 * Local data directory: EVERY_FREE_API_HOME, else the deprecated AGENT_SWITCH_HOME, else ~/.every-free-api.
 * Pure: never prints or copies anything (see prepareDataDir for that).
 */
export function dataDir(env: NodeJS.ProcessEnv = process.env, home: string = os.homedir()): string {
  return env[HOME_ENV] || env[LEGACY_HOME_ENV] || path.join(home, `.${APP_ID}`);
}

/**
 * Run once at start-up. Returns one-line notices for stderr:
 *  - AGENT_SWITCH_HOME set without EVERY_FREE_API_HOME: it is still used, but deprecated.
 *  - No override, ~/.agent-switch exists and ~/.every-free-api does not: copy the old folder to the new
 *    one (the old one is left as it is). The old standalone binary in bin/ is not copied: clients that
 *    still point at it keep working, and `install` writes a new copy.
 */
export function prepareDataDir(env: NodeJS.ProcessEnv = process.env, home: string = os.homedir()): string[] {
  const notices: string[] = [];
  if (env[HOME_ENV]) {
    if (env[LEGACY_HOME_ENV]) notices.push(`${LEGACY_HOME_ENV} is ignored because ${HOME_ENV} is set.`);
    return notices;
  }
  if (env[LEGACY_HOME_ENV]) {
    notices.push(`${LEGACY_HOME_ENV} is deprecated; use ${HOME_ENV} instead (same value, ${env[LEGACY_HOME_ENV]}).`);
    return notices;
  }
  const legacy = path.join(home, LEGACY_DIR_NAME);
  const target = dataDir(env, home);
  if (fs.existsSync(target) || !fs.statSync(legacy, { throwIfNoEntry: false })?.isDirectory()) return notices;
  // Copy into a temp folder next to the target, then rename: another process starting at the same
  // time never sees a half-copied folder, and only one copy wins.
  const tmp = `${target}.migrating-${process.pid}-${randomBytes(4).toString("hex")}`;
  try {
    fs.cpSync(legacy, tmp, {
      recursive: true,
      preserveTimestamps: true,
      filter: (src) => path.relative(legacy, src) !== "bin",
    });
    // The log database was named after the old project too.
    for (const suffix of ["", "-wal", "-shm"]) {
      const old = path.join(tmp, `agent-switch.db${suffix}`);
      if (fs.existsSync(old)) fs.renameSync(old, path.join(tmp, `${APP_ID}.db${suffix}`));
    }
    fs.chmodSync(tmp, 0o700);
    fs.renameSync(tmp, target);
  } catch (e) {
    fs.rmSync(tmp, { recursive: true, force: true });
    if (fs.existsSync(target)) return notices; // another process migrated first
    throw new Error(`Could not copy ${legacy} to ${target}: ${(e as Error).message}`);
  }
  notices.push(`Agent Switch is now Every Free API: copied your data from ${legacy} to ${target} (the old folder was left unchanged). Run "every-free-api install <client>" again to point your agents at the new name.`);
  return notices;
}

export function ensureDir(dir: string, mode = 0o700): void {
  fs.mkdirSync(dir, { recursive: true, mode });
}

/**
 * Atomic write: write a temp file in the same directory, fsync, then rename over the target.
 * Keeps the existing file mode when the target exists, otherwise uses `mode`.
 */
export function atomicWrite(file: string, data: string, mode = 0o600): void {
  const dir = path.dirname(file);
  ensureDir(dir);
  let finalMode = mode;
  try {
    finalMode = fs.statSync(file).mode & 0o777;
  } catch {
    /* new file */
  }
  const tmp = path.join(dir, `.${path.basename(file)}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`);
  const fd = fs.openSync(tmp, "w", finalMode);
  try {
    fs.writeFileSync(fd, data);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try {
    fs.chmodSync(tmp, finalMode);
    fs.renameSync(tmp, file);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

/**
 * Copy `file` into `backupDir` as `<label>.<timestamp>.bak`. Returns the backup path, or null if `file`
 * is missing. `label` defaults to the file name without a leading dot.
 */
export function backupFile(file: string, backupDir: string, opts: { keep?: number; label?: string } = {}): string | null {
  if (!fs.existsSync(file)) return null;
  ensureDir(backupDir);
  const keep = opts.keep ?? 10;
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const base = opts.label ?? backupLabel(file);
  const dest = path.join(backupDir, `${base}.${stamp}.bak`);
  fs.copyFileSync(file, dest);
  fs.chmodSync(dest, 0o600);
  // Rotate: keep the newest `keep` backups of this file.
  const old = fs
    .readdirSync(backupDir)
    .filter((f) => f.startsWith(`${base}.`) && f.endsWith(".bak"))
    .sort();
  for (const f of old.slice(0, Math.max(0, old.length - keep))) fs.rmSync(path.join(backupDir, f), { force: true });
  return dest;
}

export function backupLabel(file: string): string {
  return path.basename(file).replace(/^\./, "");
}

/** Backups made by `backupFile` for `label`, newest first. */
export function listBackups(backupDir: string, label: string): string[] {
  if (!fs.existsSync(backupDir)) return [];
  return fs
    .readdirSync(backupDir)
    .filter((f) => f.startsWith(`${label}.`) && f.endsWith(".bak") && /^\d{4}-/.test(f.slice(label.length + 1)))
    .sort()
    .reverse()
    .map((f) => path.join(backupDir, f));
}

export function readJson<T>(file: string, fallback: T): T {
  if (!fs.existsSync(file)) return fallback;
  const text = fs.readFileSync(file, "utf8");
  if (!text.trim()) return fallback;
  return JSON.parse(text) as T;
}

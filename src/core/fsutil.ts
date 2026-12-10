import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** Name used for the data folder, the binary copy, the log database and the MCP server key. */
export const APP_ID = "tt-switch";
export const APP_NAME = "TT Switch";
/** Prefix of every environment variable the project reads: TT_SWITCH_HOME, TT_SWITCH_REAL_TESTS, ... */
export const ENV_PREFIX = "TT_SWITCH_";
export const HOME_ENV = `${ENV_PREFIX}HOME`;

/**
 * Earlier names, newest first: Agent Switch until 2026-12-10 (ADR 0005), then Every Free API until the rename
 * to TT Switch (ADR 0006). Their data folders are migrated once, their variables still read with a notice.
 */
export const LEGACY_NAMES = [
  { name: "Every Free API", id: "every-free-api", envPrefix: "EVERY_FREE_API_" },
  { name: "Agent Switch", id: "agent-switch", envPrefix: "AGENT_SWITCH_" },
] as const;
export const LEGACY_HOME_ENVS = LEGACY_NAMES.map((n) => `${n.envPrefix}HOME`);
/** Log database names used before the rename, newest first. */
export const LEGACY_DB_NAMES = LEGACY_NAMES.map((n) => `${n.id}.db`);

/**
 * Value of TT_SWITCH_<suffix>, else of the same variable under an earlier name (EVERY_FREE_API_<suffix>,
 * then AGENT_SWITCH_<suffix>). Empty values count as unset.
 */
export function envSetting(suffix: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  for (const prefix of [ENV_PREFIX, ...LEGACY_NAMES.map((n) => n.envPrefix)]) {
    const v = env[`${prefix}${suffix}`];
    if (v) return v;
  }
  return undefined;
}

/**
 * Local data directory: TT_SWITCH_HOME, else a deprecated EVERY_FREE_API_HOME / AGENT_SWITCH_HOME, else ~/.tt-switch.
 * Pure: never prints or copies anything (see prepareDataDir for that).
 */
export function dataDir(env: NodeJS.ProcessEnv = process.env, home: string = os.homedir()): string {
  return envSetting("HOME", env) || path.join(home, `.${APP_ID}`);
}

/**
 * Run once at start-up. Returns one-line notices for stderr:
 *  - An old-name variable (EVERY_FREE_API_HOME, AGENT_SWITCH_HOME) set without TT_SWITCH_HOME: it is still
 *    used, but deprecated. Old-name variables next to TT_SWITCH_HOME are ignored.
 *  - No override, ~/.tt-switch does not exist and ~/.every-free-api (else ~/.agent-switch) does: copy that
 *    folder to ~/.tt-switch (the old one is left as it is). The old standalone binary in bin/ is not copied:
 *    clients that still point at it keep working, and `install` writes a new copy.
 */
export function prepareDataDir(env: NodeJS.ProcessEnv = process.env, home: string = os.homedir()): string[] {
  const notices: string[] = [];
  const legacySet = LEGACY_HOME_ENVS.filter((k) => env[k]);
  if (env[HOME_ENV]) {
    for (const k of legacySet) notices.push(`${k} is ignored because ${HOME_ENV} is set.`);
    return notices;
  }
  if (legacySet.length) {
    const [used, ...ignored] = legacySet;
    notices.push(`${used} is deprecated; use ${HOME_ENV} instead (same value, ${env[used]}).`);
    for (const k of ignored) notices.push(`${k} is ignored because ${used} is set.`);
    return notices;
  }
  const target = dataDir(env, home);
  if (fs.existsSync(target)) return notices;
  const from = LEGACY_NAMES.find((n) => fs.statSync(path.join(home, `.${n.id}`), { throwIfNoEntry: false })?.isDirectory());
  if (!from) return notices;
  const legacy = path.join(home, `.${from.id}`);
  // Copy into a temp folder next to the target, then rename: another process starting at the same
  // time never sees a half-copied folder, and only one copy wins.
  const tmp = `${target}.migrating-${process.pid}-${randomBytes(4).toString("hex")}`;
  try {
    fs.cpSync(legacy, tmp, {
      recursive: true,
      preserveTimestamps: true,
      filter: (src) => path.relative(legacy, src) !== "bin",
    });
    // The log database was named after the old project too. Use the newest one the folder has.
    const db = LEGACY_DB_NAMES.find((n) => fs.existsSync(path.join(tmp, n)));
    if (db) {
      for (const suffix of ["", "-wal", "-shm"]) {
        const old = path.join(tmp, `${db}${suffix}`);
        if (fs.existsSync(old)) fs.renameSync(old, path.join(tmp, `${APP_ID}.db${suffix}`));
      }
    }
    fs.chmodSync(tmp, 0o700);
    fs.renameSync(tmp, target);
  } catch (e) {
    fs.rmSync(tmp, { recursive: true, force: true });
    if (fs.existsSync(target)) return notices; // another process migrated first
    throw new Error(`Could not copy ${legacy} to ${target}: ${(e as Error).message}`);
  }
  notices.push(
    `${from.name} is now ${APP_NAME}: copied your data from ${legacy} to ${target} (the old folder was left unchanged). Run "${APP_ID} install <client>" again to point your agents at the new name.`,
  );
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

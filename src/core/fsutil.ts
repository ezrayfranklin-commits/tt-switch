import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** Local data directory. Override with AGENT_SWITCH_HOME (used by tests). */
export function dataDir(): string {
  return process.env.AGENT_SWITCH_HOME || path.join(os.homedir(), ".agent-switch");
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

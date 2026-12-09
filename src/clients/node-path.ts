import fs from "node:fs";
import path from "node:path";

function realpath(p: string): string | null {
  try {
    return fs.realpathSync(p);
  } catch {
    return null;
  }
}

/**
 * A Node path for MCP client entries that survives Node upgrades (ADR 0003).
 *
 * Homebrew runs Node from a versioned folder such as `/opt/homebrew/Cellar/node@22/22.22.0/bin/node`,
 * which disappears on `brew upgrade`. Homebrew keeps two links that follow upgrades:
 * `<prefix>/bin/node` (the linked Node, also what the shell runs) and `<prefix>/opt/<formula>/bin/node`.
 * Use the first one that points at the Node running now; otherwise keep `execPath` as is
 * (it is already stable for the official installer, and nvm and similar tools have no stable link).
 */
export function stableNodePath(execPath: string = process.execPath): string {
  const real = realpath(execPath);
  if (!real) return execPath;
  const m = /^(.*)\/Cellar\/([^/]+)\/[^/]+\/bin\/node$/.exec(real);
  if (!m) return execPath;
  const [, prefix, formula] = m;
  for (const cand of [path.join(prefix, "bin", "node"), path.join(prefix, "opt", formula, "bin", "node")]) {
    if (realpath(cand) === real) return cand;
  }
  return execPath;
}

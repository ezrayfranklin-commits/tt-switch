import { CODEX_BACKUP_LABEL, codexConfigPath, installCodexServer, previewCodexEntry, readCodexServers, uninstallCodexServer } from "./codex.js";
import { claudeJsonPath, installServer, readClaudeServers, uninstallServer } from "./claude-code.js";
import type { FoundServer, ServeEntry, WriteOptions, WriteResult } from "./common.js";
import { installPiServer, PI_BACKUP_LABEL, piMcpPath, previewPiEntry, readPiServers, uninstallPiServer } from "./pi.js";
import { backupLabel } from "../core/fsutil.js";

/** One MCP client Every Free API can import from and install into. */
export interface ClientTarget {
  id: "claude" | "codex" | "pi";
  label: string;
  /** Prefix for ProviderConfig.importedFrom. */
  source: string;
  configFile(): string;
  backupLabel(): string;
  read(opts: { projectDir?: string }): FoundServer[];
  install(serve: ServeEntry, opts: WriteOptions): WriteResult;
  uninstall(opts: WriteOptions): WriteResult;
  preview(serve: ServeEntry): string;
  /** Command that shows whether the client sees and connects the server. */
  checkCommand: string;
}

export const CLIENTS: Record<ClientTarget["id"], ClientTarget> = {
  claude: {
    id: "claude",
    label: "Claude Code",
    source: "claude-code",
    configFile: claudeJsonPath,
    backupLabel: () => backupLabel(claudeJsonPath()),
    read: (o) => readClaudeServers(o),
    install: (serve, o) => installServer({ type: "stdio", ...serve }, o),
    uninstall: (o) => uninstallServer(o),
    preview: (serve) => JSON.stringify({ type: "stdio", ...serve }, null, 2),
    checkCommand: "claude mcp list",
  },
  codex: {
    id: "codex",
    label: "Codex",
    source: "codex",
    configFile: codexConfigPath,
    backupLabel: () => CODEX_BACKUP_LABEL,
    read: (o) => readCodexServers(o),
    install: installCodexServer,
    uninstall: uninstallCodexServer,
    preview: previewCodexEntry,
    checkCommand: "codex mcp list",
  },
  pi: {
    id: "pi",
    label: "Pi",
    source: "pi",
    configFile: piMcpPath,
    backupLabel: () => PI_BACKUP_LABEL,
    read: (o) => readPiServers(o),
    install: installPiServer,
    uninstall: uninstallPiServer,
    preview: previewPiEntry,
    checkCommand: "pi mcp list",
  },
};

export const CLIENT_IDS = Object.keys(CLIENTS).join(", ");

export function getClient(id: string): ClientTarget {
  const c = (CLIENTS as Record<string, ClientTarget | undefined>)[id];
  if (!c) throw new Error(`Unknown client "${id}". Supported: ${CLIENT_IDS}`);
  return c;
}

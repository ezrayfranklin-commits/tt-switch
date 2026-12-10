import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { redactString, registerSecret } from "../core/redact.js";
import type {
  Billing,
  CallOptions,
  CallResult,
  ProviderAdapter,
  ProviderCapabilities,
  Sourced,
  TestResult,
  ToolInfo,
  UpstreamTransport,
} from "../core/types.js";

export interface McpUpstreamOptions {
  id: string;
  transport: UpstreamTransport;
  env?: Record<string, string>;
  headers?: Record<string, string>;
  /** Billing for every tool of this server. Defaults to unknown. */
  billing?: Sourced<Billing>;
  connectTimeoutMs?: number;
  callTimeoutMs?: number;
}

/**
 * Generic upstream MCP server adapter (stdio, Streamable HTTP, SSE).
 * MCP has no standard price metadata, so billing is "unknown" unless the user sets it.
 */
export class McpUpstreamAdapter implements ProviderAdapter {
  readonly kind = "mcp";
  readonly id: string;
  private client: Client | null = null;
  private connecting: Promise<Client> | null = null;
  private stderrTail = "";

  constructor(private readonly opts: McpUpstreamOptions) {
    this.id = opts.id;
    for (const v of Object.values(opts.env ?? {})) registerSecret(v);
    for (const v of Object.values(opts.headers ?? {})) registerSecret(v);
  }

  capabilities(): ProviderCapabilities {
    return {
      methods: ["listTools", "callTool", "testConnection"],
      defaultBilling: this.opts.billing ?? { value: "unknown", source: "unknown", note: "MCP servers do not publish prices" },
    };
  }

  private makeTransport(): Transport {
    const t = this.opts.transport;
    if (t.type === "stdio") {
      const env: Record<string, string> = {};
      for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
      Object.assign(env, this.opts.env ?? {});
      const tr = new StdioClientTransport({ command: t.command, args: t.args ?? [], env, cwd: t.cwd, stderr: "pipe" });
      tr.stderr?.on("data", (chunk: Buffer) => {
        this.stderrTail = (this.stderrTail + chunk.toString()).slice(-2000);
      });
      return tr;
    }
    const requestInit = this.opts.headers ? { headers: this.opts.headers } : undefined;
    if (t.type === "sse") return new SSEClientTransport(new URL(t.url), { requestInit });
    return new StreamableHTTPClientTransport(new URL(t.url), { requestInit });
  }

  private async connect(): Promise<Client> {
    if (this.client) return this.client;
    this.connecting ??= (async () => {
      const client = new Client({ name: "every-free-api", version: "0.1.0" });
      const transport = this.makeTransport();
      const timeout = this.opts.connectTimeoutMs ?? 20_000;
      let timer: NodeJS.Timeout | undefined;
      try {
        await Promise.race([
          client.connect(transport),
          new Promise((_, rej) => (timer = setTimeout(() => rej(new Error(`connect timed out after ${timeout}ms`)), timeout))),
        ]);
      } catch (e) {
        await client.close().catch(() => {});
        const tail = this.stderrTail.trim().split("\n").slice(-5).join("\n");
        throw new Error(redactString(`upstream ${this.id}: ${(e as Error).message}${tail ? `\nstderr: ${tail}` : ""}`));
      } finally {
        clearTimeout(timer);
      }
      client.onclose = () => {
        this.client = null;
      };
      this.client = client;
      return client;
    })().finally(() => (this.connecting = null));
    return this.connecting;
  }

  async listTools(): Promise<ToolInfo[]> {
    const client = await this.connect();
    const billing = this.capabilities().defaultBilling;
    const out: ToolInfo[] = [];
    let cursor: string | undefined;
    do {
      const page = await client.listTools(cursor ? { cursor } : undefined);
      for (const t of page.tools) {
        out.push({
          name: t.name,
          title: t.title ?? t.annotations?.title,
          description: t.description ?? "",
          inputSchema: (t.inputSchema as Record<string, unknown>) ?? { type: "object" },
          tags: [this.id],
          billing,
          price: { value: null, source: "unknown" },
        });
      }
      cursor = page.nextCursor;
    } while (cursor);
    return out;
  }

  async callTool(name: string, args: Record<string, unknown>, opts: CallOptions): Promise<CallResult> {
    const client = await this.connect();
    const res = await client.callTool({ name, arguments: args }, undefined, {
      timeout: this.opts.callTimeoutMs ?? 120_000,
      signal: opts.signal,
    });
    const content = (Array.isArray(res.content) ? res.content : [{ type: "text", text: JSON.stringify(res) }]) as CallResult["content"];
    return { ok: !res.isError, content, error: res.isError ? "upstream tool returned isError" : undefined };
  }

  async testConnection(): Promise<TestResult> {
    try {
      const tools = await this.listTools();
      return { ok: true, status: "ok", keyChecked: false, message: `connected, ${tools.length} tools`, details: { tools: tools.slice(0, 10).map((t) => t.name) } };
    } catch (e) {
      const msg = redactString((e as Error).message);
      return { ok: false, status: /\b401\b|unauthori[sz]ed/i.test(msg) ? "auth_failed" : "network_error", keyChecked: false, message: msg };
    } finally {
      await this.close();
    }
  }

  async close(): Promise<void> {
    const c = this.client;
    this.client = null;
    await c?.close().catch(() => {});
  }
}

import type { CallOptions, CallResult, ProviderAdapter, ProviderCapabilities, TestResult, ToolInfo } from "../core/types.js";

/**
 * Mock provider: deterministic, offline tools that exercise every policy branch
 * (free, paid with known price, paid with unknown price, unknown billing).
 */
export const MOCK_TOOLS: ToolInfo[] = [
  {
    name: "echo",
    title: "Echo text",
    description: "Returns the given text unchanged. Useful to check the gateway works.",
    inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
    tags: ["test", "debug"],
    billing: { value: "free", source: "manual", note: "mock" },
    price: { value: { usd: 0, model: "per_call" }, source: "manual" },
  },
  {
    name: "weather.lookup",
    title: "Weather lookup (fake)",
    description: "Returns fake current weather for a city. Offline mock data.",
    inputSchema: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
    tags: ["weather", "forecast", "city"],
    billing: { value: "free", source: "manual", note: "mock" },
    price: { value: { usd: 0, model: "per_call" }, source: "manual" },
  },
  {
    name: "image.generate",
    title: "Generate image (fake, paid)",
    description: "Pretends to generate an image from a prompt. Listed as a paid tool at $0.04 per call.",
    inputSchema: { type: "object", properties: { prompt: { type: "string" } }, required: ["prompt"] },
    tags: ["image", "generation", "picture"],
    billing: { value: "paid", source: "manual", note: "mock" },
    price: { value: { usd: 0.04, model: "per_call" }, source: "manual" },
  },
  {
    name: "mystery.paid",
    title: "Paid tool with unknown price",
    description: "A paid tool whose price is not published. Always blocked by policy.",
    inputSchema: { type: "object", properties: {} },
    tags: ["mystery"],
    billing: { value: "paid", source: "manual", note: "mock" },
    price: { value: null, source: "unknown" },
  },
  {
    name: "maybe.paid",
    title: "Tool with unknown billing",
    description: "Billing status unknown. Blocked unless the user marks the provider free.",
    inputSchema: { type: "object", properties: {} },
    tags: ["unknown"],
    billing: { value: "unknown", source: "unknown" },
    price: { value: null, source: "unknown" },
  },
];

export class MockAdapter implements ProviderAdapter {
  readonly kind = "mock";
  /** Every call that reached the adapter, for tests. */
  readonly calls: Array<{ name: string; args: Record<string, unknown>; opts: CallOptions }> = [];

  constructor(readonly id: string) {}

  capabilities(): ProviderCapabilities {
    return {
      methods: ["listTools", "describeTool", "callTool", "testConnection"],
      defaultBilling: { value: "free", source: "manual" },
    };
  }

  async listTools(): Promise<ToolInfo[]> {
    return structuredClone(MOCK_TOOLS);
  }

  async describeTool(name: string): Promise<ToolInfo | null> {
    return structuredClone(MOCK_TOOLS.find((t) => t.name === name) ?? null);
  }

  async callTool(name: string, args: Record<string, unknown>, opts: CallOptions): Promise<CallResult> {
    this.calls.push({ name, args, opts });
    const tool = MOCK_TOOLS.find((t) => t.name === name);
    if (!tool) return { ok: false, error: `unknown tool ${name}`, content: [{ type: "text", text: `unknown tool ${name}` }] };
    let text: string;
    switch (name) {
      case "echo":
        text = String(args.text);
        break;
      case "weather.lookup":
        text = JSON.stringify({ city: args.city, tempC: 21, condition: "clear", mock: true });
        break;
      case "image.generate":
        text = JSON.stringify({ url: "https://example.invalid/mock.png", mock: true });
        break;
      default:
        text = JSON.stringify({ ok: true, mock: true });
    }
    const usd = tool.price.value?.usd ?? 0;
    return { ok: true, content: [{ type: "text", text }], costUsd: { value: usd, source: "manual", note: "mock" } };
  }

  async testConnection(): Promise<TestResult> {
    return { ok: true, status: "ok", keyChecked: false, message: `mock provider ready (${MOCK_TOOLS.length} tools)` };
  }
}

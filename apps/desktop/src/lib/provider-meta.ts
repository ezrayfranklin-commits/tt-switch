import monidIcon from "@/assets/providers/monid.svg"
import o11Icon from "@/assets/providers/o11.svg"
import toolrouterIcon from "@/assets/providers/toolrouter.svg"
import tregIcon from "@/assets/providers/treg.svg"

/**
 * Brand icons, homepages and key pages per preset kind.
 * Icons are the platforms' own favicons, downloaded once and kept in src/assets/providers (sources in CREDITS.md).
 */
export const PROVIDER_ICON: Record<string, string> = {
  treg: tregIcon,
  monid: monidIcon,
  o11: o11Icon,
  "o11-mcp": o11Icon,
  toolrouter: toolrouterIcon,
  "toolrouter-mcp": toolrouterIcon,
}

/** Default website link when the provider has no `website` of its own. */
export const PROVIDER_HOME: Record<string, string> = {
  treg: "https://treg.to",
  monid: "https://monid.ai",
  o11: "https://o11.ai",
  "o11-mcp": "https://o11.ai",
  toolrouter: "https://toolrouter.com",
  "toolrouter-mcp": "https://toolrouter.com",
}

/**
 * Where to create an API key. `exact: false` means the platform publishes no direct key page,
 * so the link goes to its homepage (Treg: its docs only mention "the dashboard").
 */
export const KEY_PAGE: Record<string, { url: string; exact: boolean }> = {
  treg: { url: "https://treg.to", exact: false },
  monid: { url: "https://app.monid.ai", exact: true },
  o11: { url: "https://go.o11.ai/connect", exact: true },
  toolrouter: { url: "https://toolrouter.com/dashboard/api-keys", exact: true },
}

/** The four platforms offered first (empty state, preset pills). */
export const PLATFORM_KINDS = ["treg", "monid", "o11", "toolrouter"] as const

/** Platforms where every tool is paid (Treg bills each call to its prepaid balance): nothing runs until paid calls are allowed. */
export const ALL_PAID_KINDS: readonly string[] = ["treg"]

/** Website shown on a provider card: its own link, else the preset homepage, else an HTTP MCP address. */
export function websiteOf(p: { kind: string; website?: string | null; endpoint?: string | null }): string | null {
  if (p.website) return p.website
  if (PROVIDER_HOME[p.kind]) return PROVIDER_HOME[p.kind]
  if (p.kind === "mcp" && p.endpoint && /^https?:\/\//.test(p.endpoint)) {
    try {
      return new URL(p.endpoint).origin
    } catch {
      return null
    }
  }
  return null
}

/** First letter (or CJK character) of a name, for the fallback icon. */
export function initialOf(name: string): string {
  const c = Array.from(name.trim())[0]
  return c ? c.toUpperCase() : "?"
}

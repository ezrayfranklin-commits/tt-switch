/**
 * Secret redaction for logs and error messages.
 * Two layers: known secret values are replaced verbatim, and common secret shapes are masked.
 */

const SECRET_KEY_RE = /(token|secret|passw(or)?d|api[_-]?key|authorization|^auth$|cookie|credential|private[_-]?key)/i;

const PATTERNS: RegExp[] = [
  /\b(sk|pk|rk)-[A-Za-z0-9_-]{12,}/g, // OpenAI/Anthropic-style keys
  /\b(ghp|gho|ghu|ghs|github_pat)_[A-Za-z0-9_]{16,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g, // JWT
];

const known = new Set<string>();

/** Register a secret value so it is masked wherever it appears. Ignores very short strings. */
export function registerSecret(value: string | undefined | null): void {
  if (value && value.length >= 6) known.add(value);
}

export function clearRegisteredSecrets(): void {
  known.clear();
}

export function redactString(s: string): string {
  let out = s;
  for (const v of known) out = out.split(v).join("***");
  for (const re of PATTERNS) out = out.replace(re, "***");
  return out;
}

/** Deep-redact a JSON-like value. Values under secret-looking keys are masked entirely. */
export function redact(value: unknown, depth = 0): unknown {
  if (depth > 8) return "[depth]";
  if (typeof value === "string") return redactString(value);
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      // Booleans/numbers ("tokenConfigured": true) are not secrets; strings and objects under secret keys are.
      const masked = SECRET_KEY_RE.test(k) && v != null && v !== "" && typeof v !== "boolean" && typeof v !== "number";
      out[k] = masked ? "***" : redact(v, depth + 1);
    }
    return out;
  }
  return value;
}

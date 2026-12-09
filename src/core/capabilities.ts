import fs from "node:fs";
import path from "node:path";
import * as sea from "node:sea";
import { fileURLToPath } from "node:url";
import { Ajv } from "ajv";

/** Data model of registry/capabilities/*.json (see registry/schema/capability.schema.json and ADR-0002). */
export interface ProviderBinding {
  tool: string;
  verification: "contract+example" | "contract" | "docs-summary";
  evidence: string;
  checkedAt?: string;
  outputRoot?: string;
  argsEnvelope?: "queryParams" | "body" | "pathParams";
}

export type OutputSpec = string | { from: string; each: Record<string, OutputSpec> } | { const: unknown };

export interface Implementation {
  id: string;
  upstream: string;
  notes?: string;
  params: Record<string, string>;
  fixed?: Record<string, unknown>;
  drop?: string[];
  output: Record<string, OutputSpec>;
  /** Provider kind -> tool on that provider. */
  providers: Record<string, ProviderBinding>;
}

export interface Capability {
  id: string;
  version: number;
  title: string;
  description: string;
  keywords?: string[];
  sideEffect: boolean;
  safeRetry: boolean;
  cacheable: boolean;
  input: Record<string, unknown>;
  output: Record<string, unknown>;
  limit?: { input: string; output: string };
  implementations: Implementation[];
}

/** Prefix for registry files embedded in the desktop app's standalone binary (SEA assets, ADR 0004). */
const SEA_PREFIX = "sea:";

function inSea(): boolean {
  try {
    return sea.isSea();
  } catch {
    return false;
  }
}

/** registry/ at the package root (works from src/ and dist/). In the standalone binary, the embedded copy. */
export function defaultRegistryDir(): string {
  if (inSea()) return `${SEA_PREFIX}registry`;
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../registry");
}

function readText(file: string): string {
  return file.startsWith(SEA_PREFIX) ? sea.getAsset(file.slice(SEA_PREFIX.length), "utf8") : fs.readFileSync(file, "utf8");
}

/** Sorted `*.json` names directly in `dir`; [] if it does not exist. */
function jsonFiles(dir: string): string[] {
  if (dir.startsWith(SEA_PREFIX)) {
    const prefix = `${dir.slice(SEA_PREFIX.length)}/`;
    return sea
      .getAssetKeys()
      .filter((k) => k.startsWith(prefix) && k.endsWith(".json") && !k.slice(prefix.length).includes("/"))
      .map((k) => k.slice(prefix.length))
      .sort();
  }
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((x) => x.endsWith(".json")).sort();
}

const ajv = new Ajv({ allErrors: true, strict: false });

/** An implementation must be listed by at least this many platforms (provider kinds) to be routed (ADR-0002, decided 2026-12-09). */
export const MIN_PLATFORMS = 2;

/** Platforms (provider kinds) that list this implementation. */
export function platformsOf(impl: Implementation): string[] {
  return Object.keys(impl.providers);
}

export function isRoutableImplementation(impl: Implementation): boolean {
  return platformsOf(impl).length >= MIN_PLATFORMS;
}

/** Why a capability cannot be routed right now, or null if it can. */
export function unroutableReason(cap: Capability): string | null {
  if (cap.implementations.some(isRoutableImplementation)) return null;
  return cap.implementations.length
    ? `every implementation of ${cap.id} is listed on fewer than ${MIN_PLATFORMS} platforms; the definition is kept but it is not routable`
    : `${cap.id} has no implementation listed on at least ${MIN_PLATFORMS} platforms; the definition is kept but it is not routable`;
}

/** Check one capability against the schema file and the cross-field rules. Returns problems, empty if fine. */
export function lintCapability(cap: Capability, schema: Record<string, unknown>): string[] {
  const problems: string[] = [];
  const id = typeof schema.$id === "string" ? schema.$id : undefined;
  const validate = (id && ajv.getSchema(id)) || ajv.compile(schema);
  if (!validate(cap))
    problems.push(
      ...(validate.errors ?? []).map((e) =>
        e.keyword === "minProperties" && e.instancePath.endsWith("/providers")
          ? `${cap.id ?? "?"}${e.instancePath}: single-platform implementation; at least ${MIN_PLATFORMS} platforms must list the same upstream route, move it to registry/excluded.json`
          : `${cap.id ?? "?"}${e.instancePath} ${e.message}`,
      ),
    );
  if (problems.length) return problems;
  const inputFields = Object.keys((cap.input.properties as Record<string, unknown>) ?? {});
  const seen = new Set<string>();
  for (const impl of cap.implementations) {
    if (seen.has(impl.id)) problems.push(`${cap.id}: duplicate implementation id ${impl.id}`);
    seen.add(impl.id);
    for (const f of inputFields) {
      if (!(f in impl.params) && !(impl.drop ?? []).includes(f)) problems.push(`${cap.id}/${impl.id}: input field "${f}" is neither mapped nor dropped`);
    }
    for (const f of Object.keys(impl.params)) if (!inputFields.includes(f)) problems.push(`${cap.id}/${impl.id}: params maps unknown field "${f}"`);
    for (const f of (cap.output.required as string[]) ?? []) if (!(f in impl.output)) problems.push(`${cap.id}/${impl.id}: required output "${f}" not mapped`);
  }
  try {
    ajv.compile(cap.input);
    ajv.compile(cap.output);
  } catch (e) {
    problems.push(`${cap.id}: invalid input/output schema: ${(e as Error).message}`);
  }
  return problems;
}

export class CapabilityRegistry {
  private readonly caps = new Map<string, Capability>();

  constructor(caps: Capability[] = []) {
    for (const c of caps) this.caps.set(c.id, c);
  }

  /** Load every `capabilities/*.json` under each dir. Later dirs override earlier ones by id. Invalid files throw. */
  static load(dirs: string[] = [defaultRegistryDir()]): CapabilityRegistry {
    const schemaFile = path.join(defaultRegistryDir(), "schema", "capability.schema.json");
    const schema = JSON.parse(readText(schemaFile)) as Record<string, unknown>;
    const caps: Capability[] = [];
    for (const dir of dirs) {
      const capDir = path.join(dir, "capabilities");
      for (const f of jsonFiles(capDir)) {
        const cap = JSON.parse(readText(path.join(capDir, f))) as Capability;
        const problems = lintCapability(cap, schema);
        if (problems.length) throw new Error(`Invalid capability file ${path.join(capDir, f)}: ${problems.join("; ")}`);
        caps.push(cap);
      }
    }
    return new CapabilityRegistry(caps);
  }

  list(): Capability[] {
    return [...this.caps.values()].sort((a, b) => a.id.localeCompare(b.id));
  }

  get(id: string): Capability | undefined {
    return this.caps.get(id);
  }

  has(id: string): boolean {
    return this.caps.has(id);
  }

  /** Deterministic keyword match over id, title, keywords and description. */
  match(query: string, limit = 3): Capability[] {
    const tokens = query.toLowerCase().split(/[^a-z0-9_.]+/).filter((t) => t.length > 1);
    if (!tokens.length) return [];
    const scored = this.list()
      .map((c) => {
        const id = c.id.toLowerCase();
        const kw = (c.keywords ?? []).map((k) => k.toLowerCase());
        const text = `${c.title} ${c.description}`.toLowerCase();
        let score = 0;
        for (const t of tokens) {
          if (id === t) score += 10;
          if (id.split(/[._]/).includes(t)) score += 3;
          if (kw.includes(t)) score += 2;
          else if (text.includes(t)) score += 1;
        }
        return { c, score };
      })
      .filter((x) => x.score >= Math.min(3, tokens.length + 1));
    scored.sort((a, b) => b.score - a.score || a.c.id.localeCompare(b.c.id));
    return scored.slice(0, limit).map((x) => x.c);
  }
}

// ---- mapping (pure)

/** Read a dot path ("a.b.0.c"). Empty path returns the value itself. Missing -> undefined. */
export function getPath(value: unknown, p: string): unknown {
  if (!p) return value;
  let cur: unknown = value;
  for (const seg of p.split(".")) {
    if (cur == null) return undefined;
    if (Array.isArray(cur)) {
      const i = Number(seg);
      cur = Number.isInteger(i) ? cur[i] : undefined;
    } else if (typeof cur === "object") cur = (cur as Record<string, unknown>)[seg];
    else return undefined;
  }
  return cur;
}

function applySpec(spec: OutputSpec, src: unknown): unknown {
  if (typeof spec === "string") return getPath(src, spec);
  if ("const" in spec) return spec.const;
  const arr = getPath(src, spec.from);
  if (!Array.isArray(arr)) return arr == null ? null : undefined;
  return arr.map((item) => mapObject(spec.each, item));
}

function mapObject(specs: Record<string, OutputSpec>, src: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, s] of Object.entries(specs)) {
    const v = applySpec(s, src);
    out[k] = v === undefined ? null : v;
  }
  return out;
}

/** Standard input -> provider arguments for one implementation. */
export function mapInput(impl: Implementation, input: Record<string, unknown>): Record<string, unknown> {
  const args: Record<string, unknown> = {};
  for (const [std, up] of Object.entries(impl.params)) if (input[std] !== undefined) args[up] = input[std];
  for (const [k, v] of Object.entries(impl.fixed ?? {})) args[k] = v;
  return args;
}

/** Provider body -> standard output, then apply the capability's `limit`. */
export function mapOutput(cap: Capability, impl: Implementation, body: unknown, input: Record<string, unknown>, outputRoot = ""): Record<string, unknown> {
  const out = mapObject(impl.output, getPath(body, outputRoot));
  if (cap.limit) {
    const n = input[cap.limit.input] ?? (cap.input.properties as Record<string, { default?: unknown }> | undefined)?.[cap.limit.input]?.default;
    const arr = out[cap.limit.output];
    if (typeof n === "number" && Array.isArray(arr)) out[cap.limit.output] = arr.slice(0, n);
  }
  return out;
}

/** Validate against a capability schema. Returns an error message or null. */
export function checkSchema(schema: Record<string, unknown>, value: unknown, label: string): string | null {
  const v = ajv.compile(schema);
  if (v(value)) return null;
  return `${label}: ${(v.errors ?? []).map((e) => `${e.instancePath || "(root)"} ${e.message}`).join("; ")}`;
}

import { describe, expect, it } from "vitest";
import { applyToolRules, mergeSecrets, parseNotes, parseWebsite, redactStrings, validateEnvName, validateImportedConfig } from "../../src/cli/provider-ops.js";
import { registerSecret } from "../../src/core/redact.js";

describe("applyToolRules", () => {
  it("disabling under all switches to a denylist; enabling everything drops the rule", () => {
    const p = applyToolRules(undefined, { disable: ["b", "a", "a"] });
    expect(p).toEqual({ mode: "denylist", tools: ["a", "b"] });
    expect(applyToolRules(p, { enable: ["a"] })).toEqual({ mode: "denylist", tools: ["b"] });
    expect(applyToolRules(p, { enable: ["a", "b"] })).toBeUndefined();
  });
  it("allowlist: a mode change starts empty, enable adds, disable removes", () => {
    const p = applyToolRules({ mode: "denylist", tools: ["x"] }, { mode: "allowlist", enable: ["y", "z"] });
    expect(p).toEqual({ mode: "allowlist", tools: ["y", "z"] });
    expect(applyToolRules(p, { disable: ["y"] })).toEqual({ mode: "allowlist", tools: ["z"] });
    expect(applyToolRules(p, { mode: "allowlist" })).toEqual(p);
    expect(applyToolRules({ mode: "allowlist", tools: [] }, {})).toEqual({ mode: "allowlist", tools: [] });
  });
  it("clear and bad input", () => {
    expect(applyToolRules({ mode: "denylist", tools: ["x"] }, { clear: true })).toBeUndefined();
    expect(() => applyToolRules(undefined, { mode: "nope" })).toThrow(/--tool-mode/);
    expect(() => applyToolRules(undefined, { disable: [" "] })).toThrow(/empty/);
  });
});

describe("mergeSecrets", () => {
  it("sets and replaces the names given, null removes one, the rest stay", () => {
    const saved = { env: { A: "1" }, headers: { Authorization: "Bearer old_fake_key", "X-Team": "t" } };
    const out = mergeSecrets(saved, { env: {}, headers: { Authorization: null, "X-API-Key": "new_fake_key" } });
    expect(out).toEqual({ env: { A: "1" }, headers: { "X-Team": "t", "X-API-Key": "new_fake_key" } });
    expect(saved.headers.Authorization).toBe("Bearer old_fake_key");
    expect(mergeSecrets({}, { env: { B: "2" }, headers: {} })).toEqual({ env: { B: "2" }, headers: {} });
    expect(mergeSecrets({ headers: { A: "x" } }, { env: {}, headers: { A: null } })).toEqual({ env: {}, headers: {} });
  });
});

describe("validateImportedConfig", () => {
  const good = { version: 1, providers: [{ id: "mock", name: "Mock", kind: "mock", enabled: true, authorization: { allowPaid: false }, createdAt: "x" }] };
  it("accepts a valid config", () => {
    expect(validateImportedConfig(good)).toBe(good);
  });
  it("lists every problem", () => {
    const bad = {
      version: 1,
      providers: [
        { id: "a", name: "A", kind: "mock", enabled: "yes", authorization: {} },
        { id: "a", name: "A", kind: "mock", enabled: true, authorization: { allowPaid: false }, toolPolicy: { mode: "x", tools: [] }, auth: { type: "keychain" } },
        { id: "b", name: "B", kind: "mcp", enabled: true, authorization: { allowPaid: false }, transport: { type: "http", url: "https://h/?k=***" } },
      ],
    };
    const msg = (() => {
      try {
        validateImportedConfig(bad);
        return "";
      } catch (e) {
        return (e as Error).message;
      }
    })();
    for (const m of ["enabled must be", "allowPaid", "duplicate id", "toolPolicy", "auth must be", "redacted value"]) expect(msg).toContain(m);
    expect(() => validateImportedConfig([])).toThrow(/object/);
  });
});

describe("misc", () => {
  it("validateEnvName and redactStrings", () => {
    expect(() => validateEnvName("TREG_TOKEN")).not.toThrow();
    expect(() => validateEnvName("A-B")).toThrow();
    registerSecret("supersecretvalue123");
    expect(redactStrings({ token: { type: "env" }, args: ["--k", "supersecretvalue123"] })).toEqual({ token: { type: "env" }, args: ["--k", "***"] });
  });
});

describe("parseWebsite and parseNotes", () => {
  it("accepts http(s) URLs and trimmed notes; empty clears", () => {
    expect(parseWebsite(" https://treg.to ")).toBe("https://treg.to");
    expect(parseWebsite("")).toBeUndefined();
    expect(() => parseWebsite("javascript:alert(1)")).toThrow(/http\(s\) URL/);
    expect(() => parseWebsite("not a url")).toThrow(/http\(s\) URL/);
    expect(parseNotes("  公司账号 ")).toBe("公司账号");
    expect(parseNotes(" ")).toBeUndefined();
    expect(() => parseNotes("x".repeat(201))).toThrow(/200/);
  });
});

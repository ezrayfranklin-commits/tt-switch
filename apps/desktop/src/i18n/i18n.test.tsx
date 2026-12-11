import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"

import { ThemeProvider } from "@/components/theme-provider"
import i18n, { currentLocale, setLanguagePreference } from "@/i18n"
import { LANGUAGES, RESOURCES, languageFromLocale, readPreference, systemLanguage } from "@/i18n/languages"
import { usd } from "@/lib/api"
import { formatDateTime } from "@/lib/format"
import { STRATEGY_INFO } from "@/lib/labels"
import { SettingsPage } from "@/pages/settings"
import { renderWithQuery } from "@/test/render"

vi.mock("@/lib/api", async (importOriginal) => (await import("@/test/mock-api")).mockApiModule(importOriginal as never))

/** Every non-test source file, path relative to src -> contents. */
const SOURCES = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>(["../**/*.{ts,tsx}", "!../**/*.test.{ts,tsx}", "!../test/**"], { query: "?raw", import: "default", eager: true }),
  ).map(([path, code]) => [path.replace(/^\.\.\//, ""), code]),
)
const PLURAL = /_(zero|one|two|few|many|other)$/

/** Every leaf key, with plural suffixes folded ("x_one" / "x_other" -> "x"), mapped to its strings. */
function leaves(obj: unknown, prefix = "", out = new Map<string, string[]>()) {
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const key = prefix ? `${prefix}.${k}` : k
    if (v && typeof v === "object") leaves(v, key, out)
    else {
      const base = key.replace(PLURAL, "")
      out.set(base, [...(out.get(base) ?? []), String(v)])
    }
  }
  return out
}

const vars = (texts: string[]) => [...new Set(texts.flatMap((s) => [...s.matchAll(/\{\{(\w+)\}\}|<(\w+)\/?>/g)].map((m) => m[1] ?? `<${m[2]}>`)))].sort()

afterEach(() => setLanguagePreference("zh"))

describe("language detection", () => {
  it("maps system locales: zh* -> Chinese, everything else -> English", () => {
    expect(languageFromLocale("zh-CN")).toBe("zh")
    expect(languageFromLocale("zh_TW")).toBe("zh")
    expect(languageFromLocale("zh-Hans-CN")).toBe("zh")
    expect(languageFromLocale("en-US")).toBe("en")
    expect(languageFromLocale("en-GB")).toBe("en")
    expect(languageFromLocale("fr")).toBe("en")
    expect(languageFromLocale("fr-FR")).toBe("en")
    expect(languageFromLocale("")).toBe("en")
    expect(languageFromLocale(undefined)).toBe("en")
  })

  it("reads navigator.languages first", () => {
    const spy = vi.spyOn(navigator, "languages", "get").mockReturnValue(["zh-CN", "en-US"])
    expect(systemLanguage()).toBe("zh")
    spy.mockReturnValue(["fr-FR"])
    expect(systemLanguage()).toBe("en")
    spy.mockRestore()
  })

  it("follows the system when nothing is saved, and remembers an explicit choice", () => {
    const spy = vi.spyOn(navigator, "languages", "get").mockReturnValue(["en-US"])
    setLanguagePreference("system")
    expect(readPreference()).toBe("system")
    expect(i18n.language).toBe("en")
    expect(document.documentElement.lang).toBe("en-US")
    setLanguagePreference("zh")
    expect(readPreference()).toBe("zh")
    expect(localStorage.getItem("tt-switch.language")).toBe("zh")
    expect(document.documentElement.lang).toBe("zh-CN")
    spy.mockRestore()
  })

  it("lists every locale file, Chinese and English first, each named in its own language", () => {
    expect(LANGUAGES.slice(0, 2).map((l) => [l.id, l.name])).toEqual([
      ["zh", "中文"],
      ["en", "English"],
    ])
  })
})

describe("locale files", () => {
  const files = Object.entries(RESOURCES)
  const zh = leaves(RESOURCES.zh)

  it.each(files.filter(([id]) => id !== "zh"))("%s has exactly the keys and placeholders of zh", (_id, file) => {
    const other = leaves(file)
    expect([...other.keys()].sort()).toEqual([...zh.keys()].sort())
    for (const [key, texts] of zh) expect({ key, vars: vars(other.get(key)!) }).toEqual({ key, vars: vars(texts) })
  })

  it("has no empty strings except deliberate separators", () => {
    for (const [, file] of files)
      for (const [key, texts] of leaves(file)) if (!/Sep$/.test(key)) expect({ key, empty: texts.some((s) => s === "") }).toEqual({ key, empty: false })
  })

  it("every static key used in the source exists", () => {
    const missing: string[] = []
    expect(Object.keys(SOURCES)).toContain("pages/settings.tsx")
    for (const [path, code] of Object.entries(SOURCES)) {
      for (const m of code.matchAll(/(?:\bt|i18n\.t)\(\s*"([\w.]+)"|i18nKey="([\w.]+)"/g)) {
        const key = m[1] ?? m[2]
        if (!key.includes(".")) continue
        if (!zh.has(key)) missing.push(`${path}: ${key}`)
      }
    }
    expect(missing).toEqual([])
  })

  it("keeps CJK out of the code (only the locale files hold Chinese)", () => {
    const offenders = Object.entries(SOURCES).filter(([, code]) => /\p{Script=Han}/u.test(code))
    expect(offenders.map(([path]) => path)).toEqual([])
  })
})

describe("switching language", () => {
  it("formats money and dates with the UI locale", () => {
    setLanguagePreference("en")
    expect(currentLocale()).toBe("en-US")
    expect(usd(null)).toBe("Unknown")
    expect(usd(0)).toBe("Free")
    expect(STRATEGY_INFO["free-first"].label).toBe(i18n.t("strategy.free-first.label"))
    expect(formatDateTime("2026-01-02T03:04:05Z")).toMatch(/2026/)
    setLanguagePreference("zh")
    expect(usd(null)).toBe("未知")
    expect(usd(0)).toBe("免费")
  })

  it("Settings switches the whole UI right away and saves the choice", async () => {
    const user = userEvent.setup()
    renderWithQuery(
      <ThemeProvider>
        <SettingsPage />
      </ThemeProvider>,
    )
    expect(await screen.findByRole("heading", { name: "设置" })).toBeInTheDocument()
    await user.click(screen.getByRole("combobox", { name: "语言 / Language" }))
    await user.click(await screen.findByRole("option", { name: "English" }))

    expect(await screen.findByRole("heading", { name: "Settings" })).toBeInTheDocument()
    expect(screen.getByText("Routing strategy")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Save routing strategy" })).toBeInTheDocument()
    expect(screen.queryByText("路由策略")).not.toBeInTheDocument()
    expect(localStorage.getItem("tt-switch.language")).toBe("en")
    expect(document.documentElement.lang).toBe("en-US")

    await user.click(screen.getByRole("combobox", { name: "语言 / Language" }))
    await user.click(await screen.findByRole("option", { name: "System" }))
    await waitFor(() => expect(localStorage.getItem("tt-switch.language")).toBeNull())
    // jsdom reports en-US, so following the system stays English.
    expect(screen.getByRole("heading", { name: "Settings" })).toBeInTheDocument()
  })
})

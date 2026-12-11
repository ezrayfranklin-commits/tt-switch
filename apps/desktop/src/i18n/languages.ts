// Language list, system-locale matching and the <html lang> sync. Adapted from CC Switch src/i18n/languages.ts
// (https://github.com/farion1231/cc-switch, MIT, Copyright (c) 2025 Jason Young). Unlike CC Switch, the list is not
// written out here: every file in ./locales is a language, so adding one means adding one JSON file.

/** What every locale file carries besides its strings: its own name (shown in the picker) and the BCP 47 tag for Intl. */
export type LocaleMeta = { name: string; locale: string }
export type LocaleFile = { meta: LocaleMeta } & Record<string, unknown>

const files = import.meta.glob<LocaleFile>("./locales/*.json", { eager: true, import: "default" })

/** Language id -> locale file, e.g. "zh" -> locales/zh.json. */
export const RESOURCES: Record<string, LocaleFile> = Object.fromEntries(
  Object.entries(files).map(([path, file]) => [path.replace(/^.*\/(.+)\.json$/, "$1"), file]),
)

/** Picker order: Chinese and English first, then any other language by id. */
const FIRST = ["zh", "en"]
const rank = (id: string) => (FIRST.includes(id) ? FIRST.indexOf(id) : FIRST.length)

export type Language = string

export const LANGUAGES: { id: Language; name: string; locale: string }[] = Object.entries(RESOURCES)
  .map(([id, file]) => ({ id, name: file.meta.name, locale: file.meta.locale }))
  .sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id))

/** Used when the system language has no locale file: most people can read English, few can read Chinese. */
export const FALLBACK_LANGUAGE: Language = "en"

/** "system" follows the webview's language; anything else is a language id. */
export type LanguagePreference = "system" | Language

export const isLanguage = (value: unknown): value is Language => typeof value === "string" && value in RESOURCES

/**
 * The UI language for a system locale such as "zh-CN", "zh_TW", "en-US" or "fr": a locale file whose id is the full
 * tag or its primary subtag, else English.
 */
export function languageFromLocale(locale: string | null | undefined): Language {
  const tag = (locale ?? "").toLowerCase().replace(/_/g, "-")
  if (!tag) return FALLBACK_LANGUAGE
  const exact = LANGUAGES.find((l) => l.id.toLowerCase() === tag)
  if (exact) return exact.id
  const primary = tag.split("-")[0]
  return LANGUAGES.find((l) => l.id.toLowerCase() === primary)?.id ?? FALLBACK_LANGUAGE
}

/** The webview's preferred language (navigator.languages first, then navigator.language). */
export function systemLanguage(): Language {
  if (typeof navigator === "undefined") return FALLBACK_LANGUAGE
  return languageFromLocale(navigator.languages?.[0] ?? navigator.language)
}

export const resolveLanguage = (pref: LanguagePreference): Language => (isLanguage(pref) ? pref : systemLanguage())

/** The BCP 47 tag of a language for Intl and <html lang>, e.g. "zh-CN" / "en-US". */
export const localeOf = (language: Language): string => RESOURCES[language]?.meta.locale ?? "en-US"

/** Set `<html lang>` to the UI language, so screen readers pick the right voice. Unknown values are ignored. */
export function syncDocumentLanguage(language: unknown): void {
  if (typeof document === "undefined" || !isLanguage(language)) return
  document.documentElement.lang = localeOf(language)
}

const STORAGE_KEY = "tt-switch.language"

/** The saved choice from Settings, "system" when none is saved. */
export function readPreference(): LanguagePreference {
  try {
    const v = window.localStorage.getItem(STORAGE_KEY)
    return isLanguage(v) ? v : "system"
  } catch {
    return "system"
  }
}

export function writePreference(pref: LanguagePreference): void {
  try {
    if (pref === "system") window.localStorage.removeItem(STORAGE_KEY)
    else window.localStorage.setItem(STORAGE_KEY, pref)
  } catch {
    // Private mode or storage disabled: the choice still applies for this session.
  }
}

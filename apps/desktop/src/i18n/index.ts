// i18next setup. The approach (i18next + react-i18next, one JSON per language, <html lang> following the UI language,
// stored choice before the system language) follows CC Switch src/i18n/index.ts
// (https://github.com/farion1231/cc-switch, MIT, Copyright (c) 2025 Jason Young). The locale files are small, so they
// are bundled and loaded synchronously instead of through CC Switch's lazy backend.
import { useSyncExternalStore } from "react"
import i18n from "i18next"
import { initReactI18next } from "react-i18next"

import {
  FALLBACK_LANGUAGE,
  RESOURCES,
  localeOf,
  readPreference,
  resolveLanguage,
  syncDocumentLanguage,
  writePreference,
  type LanguagePreference,
} from "./languages"

let preference: LanguagePreference = readPreference()

void i18n.use(initReactI18next).init({
  resources: Object.fromEntries(Object.entries(RESOURCES).map(([id, file]) => [id, { translation: file }])),
  lng: resolveLanguage(preference),
  fallbackLng: FALLBACK_LANGUAGE,
  initAsync: false,
  interpolation: { escapeValue: false }, // React escapes already
  react: { useSuspense: false },
  returnNull: false,
})

syncDocumentLanguage(i18n.language)
i18n.on("languageChanged", syncDocumentLanguage)

const listeners = new Set<() => void>()

/** Apply a choice from Settings right away (no restart) and remember it. */
export function setLanguagePreference(pref: LanguagePreference): void {
  preference = pref
  writePreference(pref)
  void i18n.changeLanguage(resolveLanguage(pref))
  listeners.forEach((l) => l())
}

/** The choice in Settings: "system" or a language id. */
export function useLanguagePreference(): LanguagePreference {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => preference,
  )
}

// Following the system: switch when the user changes the macOS language while the app is open.
if (typeof window !== "undefined") {
  window.addEventListener("languagechange", () => {
    if (preference === "system") void i18n.changeLanguage(resolveLanguage("system"))
  })
}

/** BCP 47 tag of the current UI language, for Intl (dates, numbers, money). */
export const currentLocale = (): string => localeOf(i18n.language)

export default i18n

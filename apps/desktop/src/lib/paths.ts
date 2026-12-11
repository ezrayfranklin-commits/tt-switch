import { toast } from "sonner"

import i18n from "@/i18n"

/** Show a home-dir path as `~/…` (macOS /Users/x, Linux /home/x, Windows C:\Users\x). Other paths stay as they are. */
export function shortPath(p: string): string {
  return p.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~").replace(/^[A-Za-z]:\\Users\\[^\\]+(?=\\|$)/, "~")
}

/** Copy to the clipboard and say so in a toast. */
export async function copyText(text: string, what: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(i18n.t("common.copied", { what }), { description: text })
  } catch {
    toast.error(i18n.t("common.copyFailed", { what }), { description: i18n.t("common.copyManually") })
  }
}

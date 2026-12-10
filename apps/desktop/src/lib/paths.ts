import { toast } from "sonner"

/** Show a home-dir path as `~/…` (macOS /Users/x, Linux /home/x, Windows C:\Users\x). Other paths stay as they are. */
export function shortPath(p: string): string {
  return p.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~").replace(/^[A-Za-z]:\\Users\\[^\\]+(?=\\|$)/, "~")
}

/** Copy to the clipboard and say so in a toast. */
export async function copyText(text: string, what: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(`已复制${what}`, { description: text })
  } catch {
    toast.error(`没能复制${what}`, { description: "请手动选中文字复制。" })
  }
}

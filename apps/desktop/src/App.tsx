// Shell layout (title + gear on the left, app capsules in the middle, labelled icon buttons and an orange "+"
// on the right, back arrow on sub pages) ported from CC Switch src/App.tsx (https://github.com/farion1231/cc-switch, MIT, Copyright (c) 2025 Jason Young).
import { useEffect, useState, type ReactNode } from "react"
import { ArrowLeftIcon, BlocksIcon, PlugZapIcon, PlusIcon, ReceiptTextIcon, SearchIcon, SettingsIcon, TerminalSquareIcon } from "lucide-react"
import { useTranslation } from "react-i18next"

import { ClientCapsules } from "@/components/client-capsules"
import { InShellContext } from "@/components/page"
import { ProviderEditorPage, editorTitle, type ProviderEditorTarget } from "@/components/provider-editor"
import { Button } from "@/components/ui/button"
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from "@/components/ui/command"
import { Toaster } from "@/components/ui/sonner"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { ClientsPage } from "@/pages/clients"
import { LogsPage } from "@/pages/logs"
import { ProvidersPage } from "@/pages/providers"
import { SettingsPage } from "@/pages/settings"
import { ToolsPage } from "@/pages/tools"

/** Pages; their titles are `nav.<id>.title` (top bar, palette) and `nav.<id>.short` (top-right buttons). */
export const PAGES = [
  { id: "providers", icon: PlugZapIcon },
  { id: "tools", icon: BlocksIcon },
  { id: "clients", icon: TerminalSquareIcon },
  { id: "logs", icon: ReceiptTextIcon },
  { id: "settings", icon: SettingsIcon },
] as const

export type PageId = (typeof PAGES)[number]["id"]

/** The buttons on the right of the top bar. Clients live in the capsules (#clients still opens the full page). */
const NAV_PAGES = PAGES.filter((p) => p.id === "tools" || p.id === "logs")

function initialPage(): PageId {
  const h = window.location.hash.slice(1)
  return PAGES.some((p) => p.id === h) ? (h as PageId) : "providers"
}

/** Icon button with a tooltip (CC Switch's HoverTip). */
function HoverTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  )
}

export default function App() {
  const { t } = useTranslation()
  const [page, setPage] = useState<PageId>(initialPage)
  const [editor, setEditor] = useState<ProviderEditorTarget | null>(null)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [paletteQuery, setPaletteQuery] = useState("")
  const [toolQuery, setToolQuery] = useState<string | undefined>(undefined)

  useEffect(() => {
    window.location.hash = page
  }, [page])

  // In-page links such as <a href="#clients"> switch pages too.
  useEffect(() => {
    const onHash = () => {
      setPage(initialPage())
      setEditor(null)
    }
    window.addEventListener("hashchange", onHash)
    return () => window.removeEventListener("hashchange", onHash)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        setPaletteOpen((o) => !o)
      }
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [])

  function go(id: PageId) {
    setPage(id)
    setEditor(null)
    setPaletteOpen(false)
  }

  const onList = page === "providers" && editor == null
  const subTitle = editor ? editorTitle(editor) : page !== "providers" ? t(`nav.${page}.title`) : null

  return (
    <TooltipProvider>
      <div className="flex h-svh flex-col bg-background">
        <header className="grid h-16 shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-3 px-6 pt-2">
          <div className="flex min-w-0 items-center gap-3">
            {subTitle ? (
              <>
                <HoverTip label={t("common.back")}>
                  <Button variant="outline" size="icon" className="rounded-lg" aria-label={t("common.back")} onClick={() => (editor ? setEditor(null) : go("providers"))}>
                    <ArrowLeftIcon />
                  </Button>
                </HoverTip>
                <h1 className="text-lg font-semibold">{subTitle}</h1>
              </>
            ) : (
              <>
                <h1 className="text-2xl font-semibold tracking-tight text-blue-500 dark:text-blue-400">TT Switch</h1>
                <HoverTip label={t("nav.settings.title")}>
                  <Button variant="ghost" size="icon" aria-label={t("nav.settings.title")} onClick={() => go("settings")}>
                    <SettingsIcon className="size-5" />
                  </Button>
                </HoverTip>
              </>
            )}
          </div>
          <div className="flex justify-center">{editor ? null : <ClientCapsules />}</div>
          <div className="flex items-center justify-end gap-3">
            {editor ? null : (
              <nav className="flex items-center gap-1 rounded-xl border bg-card p-1 shadow-xs" aria-label={t("nav.label")}>
                {NAV_PAGES.map((p) => (
                  <HoverTip key={p.id} label={t("nav.tip", { title: t(`nav.${p.id}.title`) })}>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={t(`nav.${p.id}.title`)}
                      aria-current={p.id === page ? "page" : undefined}
                      className={cn("h-8 rounded-lg px-2.5", p.id === page && "bg-muted text-foreground")}
                      onClick={() => go(p.id)}
                    >
                      <p.icon />
                      {t(`nav.${p.id}.short`)}
                    </Button>
                  </HoverTip>
                ))}
              </nav>
            )}
            {onList ? (
              <HoverTip label={t("editor.addTitle")}>
                <Button
                  size="icon"
                  aria-label={t("editor.addTitle")}
                  className="size-11 rounded-full bg-orange-500 text-white shadow-lg shadow-orange-500/30 hover:bg-orange-600 [&_svg:not([class*='size-'])]:size-5"
                  onClick={() => setEditor({ mode: "add", preset: "mcp" })}
                >
                  <PlusIcon />
                </Button>
              </HoverTip>
            ) : null}
          </div>
        </header>
        <main key={page} className="flex-1 overflow-auto">
          <InShellContext.Provider value={true}>
            {page === "providers" &&
              (editor ? (
                <ProviderEditorPage target={editor} onClose={() => setEditor(null)} />
              ) : (
                <ProvidersPage
                  onAdd={(preset, copyOf) => setEditor({ mode: "add", preset, copyOf })}
                  onEdit={(provider, focus) => setEditor({ mode: "edit", provider, focus })}
                />
              ))}
            {page === "tools" && <ToolsPage key={toolQuery} initialQuery={toolQuery} />}
            {page === "clients" && <ClientsPage />}
            {page === "logs" && <LogsPage />}
            {page === "settings" && <SettingsPage />}
          </InShellContext.Provider>
        </main>
      </div>

      <CommandDialog open={paletteOpen} onOpenChange={setPaletteOpen} title={t("palette.title")} description={t("palette.description")}>
        <Command>
          <CommandInput placeholder={t("palette.placeholder")} value={paletteQuery} onValueChange={setPaletteQuery} />
          <CommandList>
            <CommandEmpty>{t("palette.empty")}</CommandEmpty>
            <CommandGroup heading={t("palette.pages")}>
              {PAGES.map((p) => (
                <CommandItem key={p.id} value={`${t(`nav.${p.id}.title`)} ${p.id}`} onSelect={() => go(p.id)}>
                  <p.icon />
                  {t(`nav.${p.id}.title`)}
                </CommandItem>
              ))}
            </CommandGroup>
            {paletteQuery.trim() ? (
              <CommandGroup heading={t("palette.tools")}>
                <CommandItem
                  value={`search-tools ${paletteQuery}`}
                  onSelect={() => {
                    setToolQuery(paletteQuery.trim())
                    setPaletteQuery("")
                    go("tools")
                  }}
                >
                  <SearchIcon />
                  {t("palette.searchTools", { query: paletteQuery.trim() })}
                  <CommandShortcut>↵</CommandShortcut>
                </CommandItem>
              </CommandGroup>
            ) : null}
          </CommandList>
        </Command>
      </CommandDialog>
      <Toaster richColors position="bottom-right" />
    </TooltipProvider>
  )
}

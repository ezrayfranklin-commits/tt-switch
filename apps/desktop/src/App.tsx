// Shell layout (title + gear on the left, icon buttons and an orange "+" on the right, back arrow on sub pages)
// ported from CC Switch src/App.tsx (https://github.com/farion1231/cc-switch, MIT, Copyright (c) 2025 Jason Young).
import { useEffect, useState, type ReactNode } from "react"
import {
  ArrowLeftIcon,
  BlocksIcon,
  PlugZapIcon,
  PlusIcon,
  ReceiptTextIcon,
  SearchIcon,
  SettingsIcon,
  TerminalSquareIcon,
} from "lucide-react"

import { InShellContext } from "@/components/page"
import { ProviderEditorPage, editorTitle, type ProviderEditorTarget } from "@/components/provider-editor"
import { Button } from "@/components/ui/button"
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command"
import { Toaster } from "@/components/ui/sonner"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { ClientsPage } from "@/pages/clients"
import { LogsPage } from "@/pages/logs"
import { ProvidersPage } from "@/pages/providers"
import { SettingsPage } from "@/pages/settings"
import { ToolsPage } from "@/pages/tools"

export const PAGES = [
  { id: "providers", title: "供应商", icon: PlugZapIcon },
  { id: "tools", title: "工具与能力", icon: BlocksIcon },
  { id: "clients", title: "客户端", icon: TerminalSquareIcon },
  { id: "logs", title: "日志与花费", icon: ReceiptTextIcon },
  { id: "settings", title: "设置", icon: SettingsIcon },
] as const

export type PageId = (typeof PAGES)[number]["id"]

/** The icon buttons on the right of the top bar. */
const NAV_PAGES = PAGES.filter((p) => p.id === "tools" || p.id === "clients" || p.id === "logs")

function initialPage(): PageId {
  const h = window.location.hash.slice(1)
  return PAGES.some((p) => p.id === h) ? (h as PageId) : "providers"
}

/** Icon button with a Chinese tooltip (CC Switch's HoverTip). */
function HoverTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  )
}

export default function App() {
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
  const subTitle = editor ? editorTitle(editor) : page !== "providers" ? PAGES.find((p) => p.id === page)!.title : null

  return (
    <TooltipProvider>
      <div className="flex h-svh flex-col bg-background">
        <header className="flex h-16 shrink-0 items-center gap-3 px-6 pt-2">
          {subTitle ? (
            <>
              <HoverTip label="返回">
                <Button variant="outline" size="icon" className="rounded-lg" aria-label="返回" onClick={() => (editor ? setEditor(null) : go("providers"))}>
                  <ArrowLeftIcon />
                </Button>
              </HoverTip>
              <h1 className="text-lg font-semibold">{subTitle}</h1>
            </>
          ) : (
            <>
              <h1 className="text-2xl font-semibold tracking-tight text-blue-500 dark:text-blue-400">Every Free API</h1>
              <HoverTip label="设置">
                <Button variant="ghost" size="icon" aria-label="设置" onClick={() => go("settings")}>
                  <SettingsIcon className="size-5" />
                </Button>
              </HoverTip>
            </>
          )}
          <div className="ml-auto flex items-center gap-3">
            {editor ? null : (
              <HoverTip label="快速跳转（⌘K）">
                <Button variant="ghost" size="icon" aria-label="快速跳转" onClick={() => setPaletteOpen(true)}>
                  <SearchIcon />
                </Button>
              </HoverTip>
            )}
            {editor ? null : (
              <nav className="flex items-center gap-1 rounded-xl border bg-card p-1 shadow-xs" aria-label="功能">
                {NAV_PAGES.map((p) => (
                  <HoverTip key={p.id} label={p.title}>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={p.title}
                      aria-current={p.id === page ? "page" : undefined}
                      className={cn("rounded-lg", p.id === page && "bg-muted text-foreground")}
                      onClick={() => go(p.id)}
                    >
                      <p.icon className="size-5" />
                    </Button>
                  </HoverTip>
                ))}
              </nav>
            )}
            {onList ? (
              <HoverTip label="添加供应商">
                <Button
                  size="icon"
                  aria-label="添加供应商"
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
                <ProvidersPage onAdd={(preset, copyOf) => setEditor({ mode: "add", preset, copyOf })} onEdit={(provider, focus) => setEditor({ mode: "edit", provider, focus })} />
              ))}
            {page === "tools" && <ToolsPage key={toolQuery} initialQuery={toolQuery} />}
            {page === "clients" && <ClientsPage />}
            {page === "logs" && <LogsPage />}
            {page === "settings" && <SettingsPage />}
          </InShellContext.Provider>
        </main>
      </div>

      <CommandDialog open={paletteOpen} onOpenChange={setPaletteOpen} title="命令面板" description="跳转页面或搜索工具">
        <Command>
          <CommandInput placeholder="跳转页面，或输入关键词搜索工具…" value={paletteQuery} onValueChange={setPaletteQuery} />
          <CommandList>
            <CommandEmpty>没有匹配的页面</CommandEmpty>
            <CommandGroup heading="页面">
              {PAGES.map((p) => (
                <CommandItem key={p.id} value={`${p.title} ${p.id}`} onSelect={() => go(p.id)}>
                  <p.icon />
                  {p.title}
                </CommandItem>
              ))}
            </CommandGroup>
            {paletteQuery.trim() ? (
              <CommandGroup heading="工具">
                <CommandItem
                  value={`search-tools ${paletteQuery}`}
                  onSelect={() => {
                    setToolQuery(paletteQuery.trim())
                    setPaletteQuery("")
                    go("tools")
                  }}
                >
                  <SearchIcon />
                  搜索工具 “{paletteQuery.trim()}”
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

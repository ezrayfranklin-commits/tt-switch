import { useEffect, useState, type CSSProperties } from "react"
import {
  BlocksIcon,
  PlugZapIcon,
  ReceiptTextIcon,
  SearchIcon,
  Settings2Icon,
  TerminalSquareIcon,
  WaypointsIcon,
} from "lucide-react"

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
import { Kbd, KbdGroup } from "@/components/ui/kbd"
import { Separator } from "@/components/ui/separator"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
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
  { id: "settings", title: "设置", icon: Settings2Icon },
] as const

export type PageId = (typeof PAGES)[number]["id"]

function initialPage(): PageId {
  const h = window.location.hash.slice(1)
  return PAGES.some((p) => p.id === h) ? (h as PageId) : "providers"
}

export default function App() {
  const [page, setPage] = useState<PageId>(initialPage)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [paletteQuery, setPaletteQuery] = useState("")
  const [toolQuery, setToolQuery] = useState<string | undefined>(undefined)

  useEffect(() => {
    window.location.hash = page
  }, [page])

  // In-page links such as <a href="#clients"> switch pages too.
  useEffect(() => {
    const onHash = () => setPage(initialPage())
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
    setPaletteOpen(false)
  }

  const current = PAGES.find((p) => p.id === page)!

  return (
    <TooltipProvider>
      <SidebarProvider
        style={
          { "--sidebar-width": "calc(var(--spacing) * 56)" } as CSSProperties
        }
      >
        <Sidebar variant="inset" collapsible="icon">
          <SidebarHeader>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton size="lg" className="pointer-events-none">
                  <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                    <WaypointsIcon className="size-4" />
                  </div>
                  <div className="grid flex-1 text-left text-sm leading-tight">
                    <span className="truncate font-semibold">Every Free API</span>
                    <span className="truncate text-xs text-muted-foreground">
                      本地能力路由
                    </span>
                  </div>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarHeader>
          <SidebarContent>
            <SidebarGroup>
              <SidebarGroupContent>
                <SidebarMenu>
                  {PAGES.map((p) => (
                    <SidebarMenuItem key={p.id}>
                      <SidebarMenuButton
                        isActive={p.id === page}
                        tooltip={p.title}
                        onClick={() => go(p.id)}
                      >
                        <p.icon />
                        <span>{p.title}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          </SidebarContent>
          <SidebarFooter>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton
                  onClick={() => setPaletteOpen(true)}
                  tooltip="命令面板"
                >
                  <SearchIcon />
                  <span>快速跳转</span>
                  <KbdGroup className="ml-auto">
                    <Kbd>⌘</Kbd>
                    <Kbd>K</Kbd>
                  </KbdGroup>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarFooter>
        </Sidebar>
        <SidebarInset>
          <header className="flex h-12 shrink-0 items-center gap-2 border-b px-4">
            <SidebarTrigger className="-ml-1" />
            <Separator
              orientation="vertical"
              className="mr-2 data-[orientation=vertical]:h-4"
            />
            <span className="text-sm font-medium">{current.title}</span>
          </header>
          <div key={page} className="flex-1 overflow-auto">
            {page === "providers" && <ProvidersPage />}
            {page === "tools" && (
              <ToolsPage key={toolQuery} initialQuery={toolQuery} />
            )}
            {page === "clients" && <ClientsPage />}
            {page === "logs" && <LogsPage />}
            {page === "settings" && <SettingsPage />}
          </div>
        </SidebarInset>
      </SidebarProvider>

      <CommandDialog
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        title="命令面板"
        description="跳转页面或搜索工具"
      >
        <Command>
          <CommandInput
            placeholder="跳转页面，或输入关键词搜索工具…"
            value={paletteQuery}
            onValueChange={setPaletteQuery}
          />
          <CommandList>
            <CommandEmpty>没有匹配的页面</CommandEmpty>
            <CommandGroup heading="页面">
              {PAGES.map((p) => (
                <CommandItem
                  key={p.id}
                  value={`${p.title} ${p.id}`}
                  onSelect={() => go(p.id)}
                >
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

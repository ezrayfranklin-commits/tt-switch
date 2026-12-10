import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import App from "@/App"
import { BudgetForm } from "@/components/budget-form"
import { GUIDE_DISMISSED_KEY } from "@/components/onboarding-card"
import { ThemeProvider } from "@/components/theme-provider"
import { Toaster } from "@/components/ui/sonner"
import { api } from "@/lib/api"
import { ClientsPage } from "@/pages/clients"
import { LogsPage, chartRows, filterLogs } from "@/pages/logs"
import { ProvidersPage } from "@/pages/providers"
import { SettingsPage, displayOrder } from "@/pages/settings"
import { RouteView, ToolsPage } from "@/pages/tools"
import { budget, clients, codexBackups, logs, strategy, paidDetail, providers, route, routeKeyed, routeNeedsKey } from "@/test/fixtures"
import { renderWithQuery } from "@/test/render"

vi.mock("@/lib/api", async (importOriginal) => (await import("@/test/mock-api")).mockApiModule(importOriginal as never))

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(api.providers).mockResolvedValue(providers)
  vi.mocked(api.clients).mockResolvedValue(clients)
  localStorage.clear()
  window.location.hash = ""
})

describe("App shell", () => {
  it("shows the five pages in the sidebar and switches between them", async () => {
    const user = userEvent.setup()
    renderWithQuery(<App />)
    for (const name of ["供应商", "工具与能力", "客户端", "日志与花费", "设置"])
      expect(screen.getAllByRole("button", { name: new RegExp(name) }).length).toBeGreaterThan(0)
    expect(await screen.findByRole("heading", { name: "供应商" })).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: /客户端/ }))
    expect(await screen.findByRole("heading", { name: "客户端" })).toBeInTheDocument()
    expect(window.location.hash).toBe("#clients")
  })

  it("command palette jumps to a page or searches tools", async () => {
    const user = userEvent.setup()
    renderWithQuery(<App />)
    await user.keyboard("{Meta>}k{/Meta}")
    const input = await screen.findByPlaceholderText(/跳转页面/)
    await user.type(input, "weather")
    await user.click(await screen.findByRole("option", { name: /weather/ }))
    expect(window.location.hash).toBe("#tools")
    await waitFor(() => expect(api.search).toHaveBeenCalledWith("weather", expect.objectContaining({ includeDisabled: true })))
  })
})

function renderProviders() {
  return renderWithQuery(
    <>
      <ProvidersPage />
      <Toaster />
    </>,
  )
}

const row = async (name: string) => (await screen.findByText(name, { selector: "td div" })).closest("tr")!

describe("Providers", () => {
  it("shows key, paid limit, balance and connection status in separate columns", async () => {
    renderProviders()
    const treg = await row("Treg")
    expect(within(treg).getByRole("button", { name: "给 Treg 填 Key" })).toHaveTextContent("去填 Key")
    expect(within(treg).getByText("或设置环境变量 TREG_TOKEN")).toBeInTheDocument()
    expect(within(treg).getByText("允许付费 ≤ $0.05/次")).toBeInTheDocument()
    expect(within(treg).getByText("填 Key 后可查")).toBeInTheDocument()
    const monid = await row("Monid")
    expect(within(monid).getByRole("button", { name: "修改 Monid 的 Key" })).toHaveTextContent("已配置 ••••7f2a")
    expect(within(monid).getByText("仅免费")).toBeInTheDocument()
    const fs = await row("fs")
    expect(within(fs).getByText("计费未知·点此设置")).toBeInTheDocument()
    expect(within(fs).getByText("不支持")).toBeInTheDocument()
    expect(within(await row("Mock")).getByText("无需 Key")).toBeInTheDocument()
    // Stats filter: only the provider without a key.
    await userEvent.setup().click(screen.getByRole("button", { name: /缺少 Key/ }))
    expect(screen.queryByText("Monid", { selector: "td div" })).not.toBeInTheDocument()
    expect(screen.getByText("Treg", { selector: "td div" })).toBeInTheDocument()
  })

  it("runs a connection test and keeps it apart from the balance", async () => {
    const user = userEvent.setup()
    vi.mocked(api.testProvider).mockResolvedValueOnce({ id: "monid", supported: true, ok: false, status: "auth_failed", keyChecked: true, message: "API key rejected (HTTP 401)" })
    renderProviders()
    const monid = await row("Monid")
    expect(within(monid).getByText("未测试")).toBeInTheDocument()
    await user.click(within(monid).getByRole("button", { name: "查询" }))
    expect(await within(monid).findByText("$12.50")).toBeInTheDocument()
    expect(within(monid).getByText("未测试")).toBeInTheDocument()
    await user.click(within(monid).getByRole("button", { name: "测试 monid" }))
    expect(await screen.findByText("Monid 的 API Key 无效或已过期")).toBeInTheDocument()
    expect(within(monid).getByText("Key 无效")).toBeInTheDocument()
    expect(within(monid).getByText("$12.50")).toBeInTheDocument()

    vi.mocked(api.testProvider).mockResolvedValueOnce({ id: "treg", supported: true, ok: true, status: "warning_no_key", keyChecked: false, message: "reachable" })
    const treg = await row("Treg")
    await user.click(within(treg).getByRole("button", { name: "测试 treg" }))
    expect(await screen.findByText("Treg 可以连上，但还没填 API Key，暂时不能调用工具")).toBeInTheDocument()
    expect(within(treg).getByText("可连接·缺 Key")).toBeInTheDocument()
  })

  it("enables a provider inline and deletes one after confirmation", async () => {
    const user = userEvent.setup()
    renderProviders()
    await user.click(await screen.findByRole("switch", { name: "启用 fs" }))
    await waitFor(() => expect(api.setEnabled).toHaveBeenCalledWith("fs", true))

    await user.click(screen.getByRole("button", { name: "Treg 更多操作" }))
    await user.click(await screen.findByRole("menuitem", { name: /删除供应商/ }))
    expect(api.removeProvider).not.toHaveBeenCalled()
    expect(await screen.findByText(/保存在本机的 Key、环境变量和请求头也会一起删除/)).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "删除" }))
    await waitFor(() => expect(api.removeProvider).toHaveBeenCalledWith("treg"))
  })

  it("adds a preset with a masked key and a per-call limit, then tests it", async () => {
    const user = userEvent.setup()
    renderProviders()
    await user.click(await screen.findByRole("button", { name: "添加供应商" }))
    await user.click(await screen.findByRole("radio", { name: "o11" }))
    expect(screen.getByRole("link", { name: /去 o11 获取 Key/ })).toHaveAttribute("href", "https://go.o11.ai/connect")
    const key = screen.getByLabelText("API Key")
    expect(key).toHaveAttribute("type", "password")
    expect(key).toHaveAttribute("autocomplete", "off")
    await user.type(key, "sk-fake-test-0001")
    await user.click(screen.getByRole("button", { name: "显示 Key" }))
    expect(key).toHaveAttribute("type", "text")
    await user.click(screen.getByRole("button", { name: "隐藏 Key" }))
    expect(key).toHaveAttribute("type", "password")

    await user.click(screen.getByRole("switch", { name: /允许付费调用/ }))
    const save = screen.getByRole("button", { name: "保存并测试" })
    expect(save).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "$0.05" }))
    await user.click(save)
    await waitFor(() =>
      expect(api.addProvider).toHaveBeenCalledWith(
        expect.objectContaining({ preset: "o11", keyMode: "store", key: "sk-fake-test-0001", allowPaid: true, maxCostUsd: 0.05 }),
      ),
    )
    await waitFor(() => expect(api.testProvider).toHaveBeenCalledWith("o11"))
  })

  it("edits a saved key without ever showing it", async () => {
    const user = userEvent.setup()
    renderProviders()
    await user.click(await screen.findByRole("button", { name: "修改 Monid 的 Key" }))
    const key = await screen.findByLabelText("API Key")
    expect(key).toHaveValue("")
    expect(key).toHaveAttribute("placeholder", "已保存（••••7f2a），留空保持不变")
    expect(key).toHaveFocus()
    await user.click(screen.getByRole("button", { name: "保存" }))
    await waitFor(() => expect(api.updateProvider).toHaveBeenCalledWith("monid", expect.objectContaining({ keyMode: "keep", allowPaid: false })))

    await user.click(screen.getByRole("button", { name: "修改 Monid 的 Key" }))
    await user.click(await screen.findByRole("button", { name: "清除已保存 Key" }))
    await user.click(screen.getByRole("button", { name: "保存" }))
    await waitFor(() => expect(api.updateProvider).toHaveBeenLastCalledWith("monid", expect.objectContaining({ keyMode: "clear" })))
  })

  it("empty state offers quick-start presets, MCP import and Mock, without terminal commands", async () => {
    const user = userEvent.setup()
    vi.mocked(api.providers).mockResolvedValue([])
    renderProviders()
    expect(await screen.findByText("还没有添加任何工具供应商")).toBeInTheDocument()
    expect(screen.queryByText(/终端|every-free-api init/)).not.toBeInTheDocument()
    for (const name of ["Treg", "Monid", "o11", "ToolRouter"]) expect(screen.getByRole("button", { name })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /从 Claude Code \/ Codex \/ Pi 导入 MCP/ })).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: /添加 Mock 体验数据/ }))
    await waitFor(() => expect(api.addProvider).toHaveBeenCalledWith({ preset: "mock", keyMode: "none", allowPaid: false }))
    await user.click(screen.getByRole("button", { name: "Monid" }))
    expect(await screen.findByRole("radio", { name: "Monid" })).toHaveAttribute("aria-checked", "true")
  })

  it("shows the 3-step guide until dismissed", async () => {
    const user = userEvent.setup()
    vi.mocked(api.providers).mockResolvedValue([])
    vi.mocked(api.clients).mockResolvedValue(clients.map((c) => ({ ...c, installed: false })))
    const { unmount } = renderProviders()
    const guide = await screen.findByRole("region", { name: "快速开始" }).catch(() => screen.findByLabelText("快速开始"))
    expect(within(guide).getByText("进度 1/3")).toBeInTheDocument()
    expect(await within(guide).findByText(/没有授权任何付费调用，当前不会产生费用/)).toBeInTheDocument()
    expect(await within(guide).findByRole("button", { name: "导入已有 MCP（2）" })).toBeInTheDocument()
    await user.click(within(guide).getByRole("button", { name: "安装到 Claude Code" }))
    await waitFor(() => expect(api.install).toHaveBeenCalledWith("claude"))
    await user.click(within(guide).getByRole("button", { name: "暂不提示" }))
    expect(screen.queryByLabelText("快速开始")).not.toBeInTheDocument()
    expect(localStorage.getItem(GUIDE_DISMISSED_KEY)).toBe("1")
    unmount()
    renderProviders()
    expect(await screen.findByText("还没有添加任何工具供应商")).toBeInTheDocument()
    expect(screen.queryByLabelText("快速开始")).not.toBeInTheDocument()
  })
})

describe("Tools & capabilities", () => {
  function renderTools() {
    return renderWithQuery(
      <>
        <ToolsPage />
        <Toaster />
      </>,
    )
  }

  it("shows the chosen provider and every candidate in Chinese, without the CLI's English reason", () => {
    render(<RouteView route={route} />)
    expect(screen.getByTestId("chosen")).toHaveTextContent("mock/weather.lookup")
    expect(screen.getByTestId("route-summary")).toHaveTextContent("选中 mock（免费）")
    expect(screen.getByTestId("status-mock-paid")).toHaveTextContent("未开付费")
    expect(screen.getByText(/mock-paid 还没开启付费调用/)).toBeInTheDocument()
    expect(screen.getByText("$0.04")).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/every-free-api|paid calls are not authorized|Picked/)
  })

  it("lists indexed tools; the switch turns one off, free-only and show-disabled filter the list", async () => {
    const user = userEvent.setup()
    renderTools()
    expect(await screen.findByText("Echo text")).toBeInTheDocument()
    expect(screen.getByText(/仅支持英文关键词/)).toBeInTheDocument()
    // image.generate is off, so hidden until 「显示已关闭」.
    expect(screen.queryByText("Generate image")).not.toBeInTheDocument()
    expect(screen.getByText(/另有 1 个已关闭的工具/)).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "显示已关闭" }))
    expect(screen.getByText("Generate image")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "只看免费" }))
    expect(screen.queryByText("Generate image")).not.toBeInTheDocument()

    await user.click(screen.getByRole("switch", { name: "开关 mock/echo" }))
    await waitFor(() => expect(api.setToolEnabled).toHaveBeenCalledWith("mock", "echo", false))
    expect(await screen.findByText("已关闭 mock/echo")).toBeInTheDocument()
    // The row switch does not open the drawer.
    expect(api.describe).not.toHaveBeenCalled()
  })

  it("example keywords search the remote catalogs, including switched-off tools", async () => {
    const user = userEvent.setup()
    renderTools()
    await user.click(await screen.findByRole("button", { name: "reddit" }))
    await waitFor(() => expect(api.search).toHaveBeenCalledWith("reddit", { provider: undefined, includeDisabled: true, limit: 30 }))
  })

  it("a row opens the drawer with the parameter table and runs a free tool", async () => {
    const user = userEvent.setup()
    renderTools()
    await user.click(await screen.findByRole("row", { name: /查看 mock\/echo/ }))
    expect(await screen.findByRole("columnheader", { name: "字段名" })).toBeInTheDocument()
    expect(screen.getByText("Text to echo")).toBeInTheDocument()
    await user.type(screen.getByLabelText(/^text/), "hello")
    await user.click(screen.getByRole("button", { name: "试运行" }))
    expect(api.tryTool).toHaveBeenCalledWith("mock/echo", { text: "hello" })
    expect(await screen.findByTestId("trial-result")).toHaveTextContent("hello")
  })

  it("paid tools get a disabled trial button with the reason", async () => {
    const user = userEvent.setup()
    renderTools()
    await user.click(await screen.findByRole("button", { name: "显示已关闭" }))
    await user.click(await screen.findByRole("row", { name: /查看 mock\/image.generate/ }))
    expect(api.describe).toHaveBeenCalledWith(paidDetail.id)
    expect(await screen.findByRole("button", { name: "试运行" })).toBeDisabled()
    expect(screen.getByTestId("trial-blocked")).toHaveTextContent("付费工具不能试运行")
    expect(api.tryTool).not.toHaveBeenCalled()
  })

  it("「去填 Key」 saves the key over the fix dialog and re-runs the comparison in place", async () => {
    const user = userEvent.setup()
    vi.mocked(api.capabilities).mockResolvedValue([{ id: "reddit.search", title: "Reddit search", description: "", implementations: [] } as never])
    vi.mocked(api.route).mockResolvedValueOnce(routeNeedsKey).mockResolvedValue(routeKeyed)
    renderTools()
    await user.click(await screen.findByRole("tab", { name: "能力比价" }))
    expect(await screen.findByTestId("status-treg")).toHaveTextContent("缺 Key")
    expect(screen.getByRole("button", { name: "开启付费授权" })).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "去填 Key" }))
    const dialog = await screen.findByRole("dialog")
    const input = within(dialog).getByLabelText("API Key")
    expect(input).toHaveAttribute("type", "password")
    await user.type(input, "sk-test-123456")
    await user.click(within(dialog).getByRole("button", { name: "保存并重新比价" }))
    expect(api.setKey).toHaveBeenCalledWith("treg", "sk-test-123456")
    await waitFor(() => expect(screen.getByTestId("status-treg")).toHaveTextContent("可调用"))
    expect(screen.getByTestId("chosen")).toHaveTextContent("treg/reddit_search")
    expect(screen.getByRole("row", { name: /treg/ })).toHaveAttribute("data-highlight", "true")
    expect(document.body.textContent).not.toContain("sk-test-123456")
  })

  it("「开启付费授权」 saves a per-call cap for that provider", async () => {
    const user = userEvent.setup()
    vi.mocked(api.capabilities).mockResolvedValue([{ id: "reddit.search", title: "Reddit search", description: "", implementations: [] } as never])
    vi.mocked(api.route).mockResolvedValue(routeNeedsKey)
    renderTools()
    await user.click(await screen.findByRole("tab", { name: "能力比价" }))
    await user.click(await screen.findByRole("button", { name: "开启付费授权" }))
    const dialog = await screen.findByRole("dialog")
    await user.click(within(dialog).getByRole("button", { name: "$0.05" }))
    await user.click(within(dialog).getByRole("button", { name: "开启并重新比价" }))
    expect(api.allowPaid).toHaveBeenCalledWith("monid", 0.05)
    await waitFor(() => expect(api.route).toHaveBeenCalledTimes(2))
  })

  it("the disabled tab restores one tool or all of a provider", async () => {
    const user = userEvent.setup()
    vi.mocked(api.providers).mockResolvedValue([{ ...providers[0], toolPolicy: { mode: "denylist", tools: ["echo", "image.generate"] } }, ...providers.slice(1)])
    renderTools()
    await user.click(await screen.findByRole("tab", { name: "已禁用 (2)" }))
    await user.click((await screen.findAllByRole("button", { name: "恢复" }))[0])
    expect(api.setToolEnabled).toHaveBeenCalledWith("mock", "echo", true)
    await user.click(screen.getByRole("button", { name: "全部恢复" }))
    expect(api.clearToolRules).toHaveBeenCalledWith("mock")
  })

  it("no providers: points to the providers page instead of a terminal command", async () => {
    vi.mocked(api.providers).mockResolvedValue([])
    renderTools()
    expect(await screen.findByRole("link", { name: "前往添加供应商" })).toHaveAttribute("href", "#providers")
  })
})

describe("Clients", () => {
  it("installs and uninstalls after confirmation; Pi without a config folder cannot install", async () => {
    const user = userEvent.setup()
    renderWithQuery(<ClientsPage />)
    expect(await screen.findByRole("button", { name: "安装到 Pi" })).toBeDisabled()
    expect(screen.getByText("没找到配置目录，请先安装 Pi。")).toBeInTheDocument()
    expect(screen.getByText("/tmp/codex/config.toml")).toBeInTheDocument()

    // Claude Code still has the entry from before the rename (Agent Switch): install replaces it.
    expect(screen.getByText(/发现改名前的旧条目 agent-switch（Agent Switch）。一键安装会替换它/)).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "安装到 Claude Code" }))
    expect(api.install).not.toHaveBeenCalled()
    expect(await screen.findByText(/添加 every-free-api MCP 服务，替换旧条目 agent-switch/)).toBeInTheDocument()
    await user.click(await screen.findByRole("button", { name: "安装" }))
    await waitFor(() => expect(api.install).toHaveBeenCalledWith("claude"))

    await user.click(screen.getByRole("button", { name: "卸载 Codex" }))
    await user.click(await screen.findByRole("button", { name: "卸载" }))
    await waitFor(() => expect(api.uninstall).toHaveBeenCalledWith("codex"))
  })

  it("restores a chosen backup; no backups means no restore", async () => {
    const user = userEvent.setup()
    renderWithQuery(<ClientsPage />)
    expect(await screen.findByRole("button", { name: "恢复 Claude Code 配置" })).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "恢复 Codex 配置" }))
    await waitFor(() => expect(api.backups).toHaveBeenCalledWith("codex"))
    expect(await screen.findByText("最新")).toBeInTheDocument()
    await user.click(screen.getByRole("radio", { name: "codex-config.toml.2026-12-09T09-00-01Z.bak" }))
    await user.click(screen.getByRole("button", { name: "恢复" }))
    await waitFor(() => expect(api.restore).toHaveBeenCalledWith("codex", codexBackups[1]))
  })
})

describe("Clients: import and paths", () => {
  it("imports picked MCP servers from a client, new ones pre-selected", async () => {
    const user = userEvent.setup()
    renderWithQuery(<ClientsPage />)
    await user.click(await screen.findByRole("button", { name: "从 Claude Code 导入已有 MCP" }))
    expect(await screen.findByText("已导入，会更新")).toBeInTheDocument()
    expect(screen.getByText(/这是 Every Free API 自己/)).toBeInTheDocument()
    expect(screen.getByRole("checkbox", { name: /^fs/ })).not.toBeChecked()
    expect(screen.getByRole("checkbox", { name: /^web/ })).toBeChecked()
    await user.click(screen.getByRole("checkbox", { name: /标记为免费/ }))
    await user.click(screen.getByRole("button", { name: "导入 1 个" }))
    await waitFor(() => expect(api.importServers).toHaveBeenCalledWith("claude", ["web"], true))
  })

  it("shortens home paths and copies the check command", async () => {
    const user = userEvent.setup()
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true })
    vi.mocked(api.clients).mockResolvedValue([{ ...clients[0], file: "/Users/ezra/.claude.json" }])
    renderWithQuery(<ClientsPage />)
    expect(await screen.findByText("~/.claude.json")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "复制检查命令" }))
    expect(writeText).toHaveBeenCalledWith("claude mcp list")
    await user.click(screen.getByRole("button", { name: "复制配置文件路径" }))
    expect(writeText).toHaveBeenLastCalledWith("/Users/ezra/.claude.json")
  })
})

describe("Budget", () => {
  it("saves caps; an empty field clears the cap", async () => {
    const user = userEvent.setup()
    const onSaved = vi.fn()
    render(<BudgetForm budget={budget} onSaved={onSaved} />)
    const total = screen.getByLabelText("总预算上限")
    expect(total).toHaveValue("5")
    await user.clear(total)
    await user.type(total, "2.5")
    await user.click(screen.getByRole("button", { name: "保存预算" }))
    await waitFor(() => expect(api.setBudget).toHaveBeenCalledWith({ maxTotalUsd: 2.5, maxPerCallUsd: null, window: "month" }))
    expect(onSaved).toHaveBeenCalled()
  })

  it("rejects a negative amount", async () => {
    const user = userEvent.setup()
    render(<BudgetForm budget={budget} onSaved={() => {}} />)
    await user.type(screen.getByLabelText("单次调用上限"), "-1")
    expect(screen.getByRole("button", { name: "保存预算" })).toBeDisabled()
  })
})

const settings = () =>
  renderWithQuery(
    <ThemeProvider>
      <SettingsPage />
      <Toaster />
    </ThemeProvider>,
  )

describe("Settings", () => {
  it("keeps the core connection details in a closed 开发者与诊断信息 section", async () => {
    const user = userEvent.setup()
    vi.mocked(api.bridgeInfo).mockResolvedValueOnce({
      mode: "standalone",
      node: null,
      cli: "/Applications/Every Free API.app/Contents/MacOS/every-free-api",
      cli_exists: true,
      stable_binary: "/Users/x/.every-free-api/bin/every-free-api",
      data_dir: null,
      claude_config_dir: null,
      codex_home: null,
      pi_dir: null,
    })
    settings()
    expect(await screen.findByText("开发者与诊断信息")).toBeInTheDocument()
    expect(screen.queryByText(/随应用附带的 CLI/)).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "展开" }))
    expect(await screen.findByText(/随应用附带的 CLI/)).toBeInTheDocument()
    expect(screen.getByText(/客户端启动的副本: \/Users\/x\/.every-free-api\/bin\/every-free-api/)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "在访达中打开数据目录" })).toBeInTheDocument()
    expect(screen.queryByText(/^node:/)).not.toBeInTheDocument()
  })

  it("reorders providers with the arrows and saves the order with the strategy and attempts", async () => {
    const user = userEvent.setup()
    settings()
    const order = await screen.findByRole("region", { name: "供应商顺序" })
    await waitFor(() => expect(within(order).getByText("Monid")).toBeInTheDocument())
    expect(screen.getByRole("button", { name: "保存路由设置" })).toBeDisabled()
    await user.click(within(order).getByRole("button", { name: "上移 Treg" }))
    await user.click(screen.getByRole("radio", { name: /手动顺序/ }))
    await user.click(screen.getByRole("button", { name: "保存路由设置" }))
    await waitFor(() =>
      expect(api.setStrategy).toHaveBeenCalledWith({ strategy: "manual", maxAttempts: undefined, providerOrder: ["treg", "mock", "monid", "fs"] }),
    )
  })

  it("manual order without a saved list is highlighted and saving writes every provider", async () => {
    const user = userEvent.setup()
    vi.mocked(api.strategy).mockResolvedValueOnce({ ...strategy, strategy: "manual" })
    settings()
    const order = await screen.findByRole("region", { name: "供应商顺序" })
    expect(await within(order).findAllByText("保存后加入")).toHaveLength(4)
    expect(within(order).getByText("手动顺序按这里依次尝试")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "保存路由设置" }))
    await waitFor(() =>
      expect(api.setStrategy).toHaveBeenCalledWith({ strategy: undefined, maxAttempts: undefined, providerOrder: ["mock", "treg", "monid", "fs"] }),
    )
  })

  it("clears every global limit only after confirming", async () => {
    const user = userEvent.setup()
    settings()
    await user.click(await screen.findByRole("button", { name: "清空所有上限" }))
    expect(api.clearBudget).not.toHaveBeenCalled()
    await user.click(await screen.findByRole("button", { name: "清空" }))
    await waitFor(() => expect(api.clearBudget).toHaveBeenCalled())
  })

  it("exports to Downloads and says the file has no keys", async () => {
    const user = userEvent.setup()
    settings()
    await user.click(await screen.findByRole("button", { name: /导出配置/ }))
    await waitFor(() => expect(api.saveConfigExport).toHaveBeenCalledWith(expect.stringMatching(/^every-free-api-config-[\d-]+\.json$/)))
    expect(await screen.findByText(/~\/Downloads\/every-free-api-config-.*文件里没有 Key/)).toBeInTheDocument()
  })

  it("previews an imported file's changes, then imports and names the backup", async () => {
    const user = userEvent.setup()
    settings()
    const text = '{"version":1,"providers":[]}'
    await user.upload(await screen.findByLabelText("选择配置文件"), new File([text], "old.json", { type: "application/json" }))
    expect(await screen.findByText("用「old.json」替换当前配置？")).toBeInTheDocument()
    expect(api.configImport).toHaveBeenCalledWith(text, true)
    expect(screen.getByText("新增供应商：treg")).toBeInTheDocument()
    expect(screen.getByText("路由策略或供应商顺序会改变")).toBeInTheDocument()
    expect(screen.getByText(/导入后需要重新填写 Key：treg/)).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "导入" }))
    await waitFor(() => expect(api.configImport).toHaveBeenCalledWith(text, false))
    expect(await screen.findByText(/已备份到 ~\/.every-free-api\/backups\//)).toBeInTheDocument()
  })

  it("explains a bad file in Chinese and changes nothing", async () => {
    const user = userEvent.setup()
    vi.mocked(api.configImport).mockRejectedValueOnce(new Error("Config is not valid JSON"))
    settings()
    await user.upload(await screen.findByLabelText("选择配置文件"), new File(["nope"], "x.json", { type: "application/json" }))
    expect(await screen.findByText(/不是有效的 JSON/)).toBeInTheDocument()
    expect(api.configImport).toHaveBeenCalledTimes(1)
  })

  it("orders saved providers first and appends new ones", () => {
    expect(displayOrder(["treg", "gone", "mock"], [{ id: "mock" }, { id: "treg" }, { id: "fs" }])).toEqual(["treg", "mock", "fs"])
  })
})

describe("Logs", () => {
  it("shows spend, call counts and per-provider spend without a budget form", async () => {
    renderWithQuery(<LogsPage />)
    expect(await screen.findByText("各供应商花费（每月）")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "修改预算" })).toHaveAttribute("href", "#settings")
    expect(screen.queryByRole("button", { name: "保存预算" })).not.toBeInTheDocument()
    await waitFor(() => expect(api.logsSummary).toHaveBeenCalledWith("month"))
    expect(await screen.findByText("已拦截 1")).toBeInTheDocument()
    expect(screen.getByText(/\$0\.04 · 2 次/)).toBeInTheDocument()
  })

  it("filters rows by status and keyword", async () => {
    const user = userEvent.setup()
    renderWithQuery(<LogsPage />)
    expect(await screen.findByText("显示 3 / 3 条（最近 200 条）")).toBeInTheDocument()
    await user.type(screen.getByLabelText("搜索日志"), "req-2")
    expect(screen.getByText("显示 1 / 3 条（最近 200 条）")).toBeInTheDocument()
  })

  it("opens a row in a Chinese details sheet with a one-click fix for a blocked call", async () => {
    const user = userEvent.setup()
    renderWithQuery(<LogsPage />)
    await user.click(await screen.findByRole("row", { name: "查看 treg/x.search 的详情" }))
    const sheet = await screen.findByRole("dialog")
    expect(within(sheet).getByText("调用详情")).toBeInTheDocument()
    expect(within(sheet).getByText("还没填这个供应商的 Key，所以没有调用。")).toBeInTheDocument()
    expect(within(sheet).getByText("req-3")).toBeInTheDocument()
    expect(within(sheet).getByRole("link", { name: "去填该供应商的 Key" })).toHaveAttribute("href", "#providers")
    expect(within(sheet).queryByText(/needs_key|no key/)).not.toBeInTheDocument()
  })

  it("details of a retried paid call name the attempt and the price source", async () => {
    const user = userEvent.setup()
    renderWithQuery(<LogsPage />)
    await user.click(await screen.findByRole("row", { name: "查看 mock/image.generate 的详情" }))
    const sheet = await screen.findByRole("dialog")
    expect(within(sheet).getByText(/第 2 次尝试/)).toBeInTheDocument()
    expect(within(sheet).getByText("手动标注")).toBeInTheDocument()
    expect(within(sheet).getByText("12 ms")).toBeInTheDocument()
    expect(within(sheet).queryByRole("link")).not.toBeInTheDocument()
  })
})

describe("chartRows and filterLogs", () => {
  it("labels UTC days as M/D and keeps the order", () => {
    expect(chartRows([{ day: "2026-12-09", ok: 1, error: 0, blocked: 2, costUsd: 0.1 }])).toEqual([
      { day: "12/9", ok: 1, error: 0, blocked: 2, costUsd: 0.1 },
    ])
  })

  it("combines the status, provider and keyword filters", () => {
    expect(filterLogs(logs, { status: "blocked", provider: "all", keyword: "" }).map((l) => l.id)).toEqual([3])
    expect(filterLogs(logs, { status: "all", provider: "mock", keyword: "ECHO" }).map((l) => l.id)).toEqual([1])
    expect(filterLogs(logs, { status: "ok", provider: "treg", keyword: "" })).toEqual([])
  })
})

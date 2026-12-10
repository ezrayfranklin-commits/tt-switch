import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import App from "@/App"
import { BudgetForm } from "@/components/budget-form"
import { ThemeProvider } from "@/components/theme-provider"
import { Toaster } from "@/components/ui/sonner"
import { api } from "@/lib/api"
import { ClientsPage } from "@/pages/clients"
import { callsPerDay } from "@/pages/logs"
import { ProvidersPage } from "@/pages/providers"
import { SettingsPage } from "@/pages/settings"
import { RouteView } from "@/pages/tools"
import { budget, codexBackups, route } from "@/test/fixtures"
import { renderWithQuery } from "@/test/render"

vi.mock("@/lib/api", async (importOriginal) => (await import("@/test/mock-api")).mockApiModule(importOriginal as never))

beforeEach(() => {
  vi.clearAllMocks()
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
    await waitFor(() => expect(api.search).toHaveBeenCalledWith("weather"))
  })
})

describe("Providers", () => {
  it("lists providers with key status and runs a connection test", async () => {
    const user = userEvent.setup()
    renderWithQuery(
      <>
        <ProvidersPage />
        <Toaster />
      </>,
    )
    const row = (await screen.findByText("Treg")).closest("tr")!
    expect(within(row).getByText("需要 Key")).toBeInTheDocument()
    expect(within(row).getByText(/付费已授权/)).toBeInTheDocument()
    const mockRow = screen.getByText("Mock").closest("tr")!
    expect(within(mockRow).getByText("无需 Key")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "测试 mock" }))
    expect(api.testProvider).toHaveBeenCalledWith("mock")
    expect(await screen.findByText("mock 连接正常")).toBeInTheDocument()
  })
})

describe("Tools & capabilities", () => {
  it("shows the chosen provider, the reason and every candidate", () => {
    render(<RouteView route={route} />)
    expect(screen.getByTestId("chosen")).toHaveTextContent("mock/weather.lookup")
    expect(screen.getByText(route.explanation)).toBeInTheDocument()
    expect(screen.getByText("未授权付费 paid not authorized")).toBeInTheDocument()
    expect(screen.getByText("$0.04")).toBeInTheDocument()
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

describe("Settings", () => {
  it("shows the bundled CLI and the copy clients run, without a Node path", async () => {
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
    renderWithQuery(
      <ThemeProvider>
        <SettingsPage />
      </ThemeProvider>,
    )
    expect(await screen.findByText(/随应用附带的 CLI/)).toBeInTheDocument()
    expect(screen.getByText(/客户端启动的副本: \/Users\/x\/.every-free-api\/bin\/every-free-api/)).toBeInTheDocument()
    expect(screen.queryByText(/^node:/)).not.toBeInTheDocument()
  })
})

describe("callsPerDay", () => {
  it("groups calls by local day, oldest first, counting blocked calls apart", () => {
    const at = (d: string) => new Date(d).toISOString()
    const rows = callsPerDay([
      { id: 3, ts: at("2026-12-10T10:00:00"), provider: "m", tool: "a", status: "blocked", reason: "x", cost_usd: null, cost_source: null, duration_ms: null, request_id: null, attempt: null },
      { id: 2, ts: at("2026-12-10T09:00:00"), provider: "m", tool: "a", status: "ok", reason: null, cost_usd: 0.04, cost_source: "manual", duration_ms: 3, request_id: null, attempt: 1 },
      { id: 1, ts: at("2026-12-09T09:00:00"), provider: "m", tool: "a", status: "ok", reason: null, cost_usd: 0, cost_source: "manual", duration_ms: 3, request_id: null, attempt: 1 },
    ])
    expect(rows).toEqual([
      { day: "12/9", calls: 1, blocked: 0, cost: 0 },
      { day: "12/10", calls: 1, blocked: 1, cost: 0.04 },
    ])
  })
})

import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import App from "@/App"
import { BudgetForm } from "@/components/budget-form"
import { ThemeProvider } from "@/components/theme-provider"
import { Toaster } from "@/components/ui/sonner"
import { api } from "@/lib/api"
import { ClientsPage } from "@/pages/clients"
import { LogsPage, chartRows, filterLogs } from "@/pages/logs"
import { ProviderEditorPage, type ProviderEditorTarget } from "@/components/provider-editor"
import { resetProviderChecks } from "@/lib/provider-checks"
import { ProvidersPage, droppedOrder, poolSummaryText } from "@/pages/providers"
import { SettingsPage, displayOrder } from "@/pages/settings"
import { RouteView, ToolsPage } from "@/pages/tools"
import { budget, clients, codexBackups, logs, strategy, paidDetail, providers, route, routeKeyed, routeNeedsKey } from "@/test/fixtures"
import { renderWithQuery } from "@/test/render"

vi.mock("@/lib/api", async (importOriginal) => (await import("@/test/mock-api")).mockApiModule(importOriginal as never))

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(api.providers).mockResolvedValue(providers)
  vi.mocked(api.clients).mockResolvedValue(clients)
  vi.mocked(api.strategy).mockResolvedValue(strategy)
  localStorage.clear()
  window.location.hash = ""
})

const renderApp = () =>
  renderWithQuery(
    <ThemeProvider>
      <App />
    </ThemeProvider>,
  )

describe("App shell", () => {
  it("has no sidebar: 工具 and 记录 on the right, the gear by the title, and the back arrow returns to the list", async () => {
    const user = userEvent.setup()
    renderApp()
    expect(screen.getByRole("heading", { name: "Every Free API" })).toBeInTheDocument()
    expect(await screen.findByRole("list", { name: "供应商列表" })).toBeInTheDocument()
    const nav = screen.getByRole("navigation", { name: "功能" })
    expect(within(nav).getAllByRole("button").map((b) => b.textContent)).toEqual(["工具", "记录"])
    for (const name of ["工具与能力", "日志与花费", "设置", "添加供应商"]) expect(screen.getByRole("button", { name })).toBeInTheDocument()
    // No search icon (⌘K still works) and no clients icon; the clients page is still reachable by its route.
    expect(screen.queryByRole("button", { name: /搜索/ })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "客户端" })).not.toBeInTheDocument()
    window.location.hash = "#clients"
    window.dispatchEvent(new HashChangeEvent("hashchange"))
    expect(await screen.findByRole("heading", { name: "客户端" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "添加供应商" })).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "返回" }))
    expect(await screen.findByRole("heading", { name: "Every Free API" })).toBeInTheDocument()
    expect(window.location.hash).toBe("#providers")
    await user.click(screen.getByRole("button", { name: "设置" }))
    expect(await screen.findByRole("heading", { name: "设置" })).toBeInTheDocument()
  })

  it("client capsules: a detected client connects in one click, a connected one opens its popover, a missing one says so", async () => {
    const user = userEvent.setup()
    renderApp()
    const group = await screen.findByRole("group", { name: "接入 AI 客户端" })
    // Separate capsules, not a tab bar: several can be connected at once.
    expect(within(group).queryByRole("tab")).not.toBeInTheDocument()
    await user.click(within(group).getByRole("button", { name: "接入 Claude Code" }))
    await waitFor(() => expect(api.install).toHaveBeenCalledWith("claude"))
    expect(await screen.findByText("已接入 Claude Code，重启 Claude Code 后直接让它搜/调用工具即可。")).toBeInTheDocument()

    await user.click(within(group).getByRole("button", { name: "Codex：已接入" }))
    const pop = await screen.findByRole("dialog", { name: "Codex 接入状态" })
    expect(within(pop).getByText(/重启 Codex 后生效/)).toBeInTheDocument()
    expect(within(pop).getByText("/tmp/codex/config.toml")).toBeInTheDocument()
    for (const name of [/导入 MCP/, /恢复备份/, /移除/]) expect(within(pop).getByRole("button", { name })).toBeInTheDocument()
    await user.click(within(pop).getByRole("button", { name: /移除/ }))
    expect(api.uninstall).not.toHaveBeenCalled()
    await user.click(within(pop).getByRole("button", { name: /确认移除/ }))
    await waitFor(() => expect(api.uninstall).toHaveBeenCalledWith("codex"))

    const pi = within(group).getByRole("button", { name: "Pi：未检测到" })
    expect(pi).toHaveTextContent("未检测到")
    await user.click(pi)
    expect(await screen.findByText(/没找到它的配置目录/)).toBeInTheDocument()
    expect(api.install).not.toHaveBeenCalledWith("pi")
  })

  it("in-page links still switch pages", async () => {
    renderApp()
    await screen.findByRole("list", { name: "供应商列表" })
    window.location.hash = "#logs"
    window.dispatchEvent(new HashChangeEvent("hashchange"))
    expect(await screen.findByRole("heading", { name: "日志与花费" })).toBeInTheDocument()
  })

  it("command palette jumps to a page or searches tools", async () => {
    const user = userEvent.setup()
    renderApp()
    await user.keyboard("{Meta>}k{/Meta}")
    const input = await screen.findByPlaceholderText(/跳转页面/)
    await user.type(input, "weather")
    await user.click(await screen.findByRole("option", { name: /weather/ }))
    expect(window.location.hash).toBe("#tools")
    await waitFor(() => expect(api.search).toHaveBeenCalledWith("weather", expect.objectContaining({ includeDisabled: true })))
  })

  it("the orange + opens the add page on 其他供应商; 取消 goes back to the list", async () => {
    const user = userEvent.setup()
    renderApp()
    await user.click(await screen.findByRole("button", { name: "添加供应商" }))
    expect(await screen.findByRole("heading", { name: "添加供应商" })).toBeInTheDocument()
    expect(await screen.findByRole("radio", { name: "其他供应商" })).toHaveAttribute("aria-checked", "true")
    expect(screen.getByLabelText("地址")).toHaveAttribute("placeholder", "https://example.com/mcp")
    expect(screen.getByLabelText("地址")).toHaveFocus()
    await user.click(screen.getByRole("button", { name: "取消" }))
    expect(await screen.findByRole("list", { name: "供应商列表" })).toBeInTheDocument()
  })

  it("clicking a card opens its edit page; the saved key shows only its last digits", async () => {
    const user = userEvent.setup()
    renderApp()
    await user.click(await within(await card("monid")).findByText("Monid"))
    expect(await screen.findByRole("heading", { name: "编辑 Monid" })).toBeInTheDocument()
    const key = screen.getByLabelText("API Key")
    expect(key).toHaveValue("")
    expect(key).toHaveAttribute("placeholder", "已保存（••••7f2a），留空保持不变")
    expect(screen.queryByRole("radiogroup", { name: "预设供应商" })).not.toBeInTheDocument()
  })
})

const onAdd = vi.fn()
const onEdit = vi.fn()

function renderProviders() {
  return renderWithQuery(
    <>
      <ProvidersPage onAdd={onAdd} onEdit={onEdit} />
      <Toaster />
    </>,
  )
}

function renderEditor(target: ProviderEditorTarget, onClose = vi.fn()) {
  renderWithQuery(
    <>
      <ProviderEditorPage target={target} onClose={onClose} />
      <Toaster />
    </>,
  )
  return onClose
}

const card = async (id: string) => screen.findByTestId(`provider-card-${id}`)

describe("Providers", () => {
  beforeEach(() => resetProviderChecks())

  it("shows one card per provider with icon, website, status badges and balance", async () => {
    renderProviders()
    const treg = await card("treg")
    expect(within(treg).getByTestId("provider-icon-treg").querySelector("img")?.getAttribute("src")).toBeTruthy()
    expect(within(treg).getByRole("link", { name: "https://treg.to" })).toHaveAttribute("href", "https://treg.to")
    expect(within(treg).getByRole("button", { name: "给 Treg 填 Key" })).toHaveTextContent("缺 Key，去填写")
    expect(within(treg).queryByText("已启用")).not.toBeInTheDocument()
    expect(within(treg).getByText("付费 ≤ $0.05/次")).toBeInTheDocument()
    expect(within(treg).getByText("填 Key 后可查余额")).toBeInTheDocument()
    const monid = await card("monid")
    expect(within(monid).getByText("已启用")).toBeInTheDocument()
    // Balances are read once on load (free); 已用 comes from this month's logs.
    expect(await within(monid).findByText("12.50")).toBeInTheDocument()
    expect(within(monid).getByText("刚刚")).toBeInTheDocument()
    const fs = await card("fs")
    expect(within(fs).getByText("已关闭")).toBeInTheDocument()
    expect(within(fs).getByRole("button", { name: "fs 需确认计费" })).toHaveTextContent("需确认计费才能调用")
    expect(within(fs).getByTestId("provider-icon-mcp")).toHaveTextContent("F")
    // No balance block for providers that cannot report one.
    expect(within(await card("mock")).queryByText(/剩余/)).not.toBeInTheDocument()
    expect(api.balance).toHaveBeenCalledTimes(1)
    expect(api.balance).toHaveBeenCalledWith("monid")
    expect(screen.queryByText(/终端|every-free-api /)).not.toBeInTheDocument()
  })

  it("every card shows its own enable switch outside the hover-only actions, and a one-line summary sits above the list", async () => {
    renderProviders()
    for (const id of ["mock", "treg", "monid", "fs"]) {
      const sw = within(await screen.findByTestId(`provider-switch-${id}`)).getByRole("switch")
      expect(screen.getByTestId(`provider-actions-${id}`)).not.toContainElement(sw)
    }
    expect(await screen.findByTestId("pool-summary")).toHaveTextContent("已同时开启 3 家 · Codex 共享，自动免费优先")
    expect(poolSummaryText(1, [], "free-first")).toBe("已开启 1 家 · 可同时添加并开启多家，自动免费优先调度")
    expect(poolSummaryText(2, [], "free-first")).toBe("已同时开启 2 家 · 接入的客户端共享这些工具，自动免费优先")
    expect(poolSummaryText(2, ["Codex", "Pi"], "lowest-cost")).toBe("已同时开启 2 家 · Codex / Pi 共享，自动选最便宜的")
  })

  it("badges fix what blocks a provider: set a custom one free, or allow Treg's paid calls with a $0.05 cap", async () => {
    const user = userEvent.setup()
    const [mock, treg, monid, fs] = providers
    vi.mocked(api.providers).mockResolvedValue([
      mock,
      { ...treg, hasKey: true, paidAllowed: false, maxCostPerCallUsd: null },
      monid,
      { ...fs, enabled: true },
    ])
    renderProviders()
    const fsCard = await card("fs")
    expect(within(fsCard).queryByText("已启用")).not.toBeInTheDocument()
    await user.click(within(fsCard).getByRole("button", { name: "fs 需确认计费" }))
    await user.click(await screen.findByRole("menuitem", { name: /它是免费的/ }))
    await waitFor(() => expect(api.setBilling).toHaveBeenCalledWith("fs", "free"))

    const tregCard = await card("treg")
    expect(within(tregCard).queryByText("已启用")).not.toBeInTheDocument()
    await user.click(within(tregCard).getByRole("button", { name: "Treg 未开付费" }))
    expect(await screen.findByRole("menuitem", { name: /开启付费，每次最多 \$0.05/ })).toBeInTheDocument()
    await user.click(screen.getByRole("menuitem", { name: /打开设置自定上限/ }))
    expect(onEdit).toHaveBeenLastCalledWith(expect.objectContaining({ id: "treg" }), "paid")
    await user.click(within(tregCard).getByRole("button", { name: "Treg 未开付费" }))
    await user.click(await screen.findByRole("menuitem", { name: /开启付费/ }))
    await waitFor(() => expect(api.allowPaid).toHaveBeenCalledWith("treg", 0.05))
  })

  it("closing hint: once a provider works and a client is connected, says to restart it", async () => {
    renderProviders()
    expect(await screen.findByTestId("closing-hint")).toHaveTextContent("已接入 Codex，重启 Codex 后直接让它搜工具或调用 API 即可。")
  })

  it("closing hint: with no client connected yet it points at the capsules; with none detected it stays hidden", async () => {
    vi.mocked(api.clients).mockResolvedValue(clients.map((c) => ({ ...c, installed: false })))
    const { unmount } = renderProviders()
    expect(await screen.findByTestId("closing-hint")).toHaveTextContent("还差一步：点顶部的 Claude Code / Codex 一键接入")
    unmount()
    vi.mocked(api.clients).mockResolvedValue(clients.map((c) => ({ ...c, installed: false, configDirExists: false })))
    renderProviders()
    await card("monid")
    expect(screen.queryByTestId("closing-hint")).not.toBeInTheDocument()
  })

  it("hover actions: test, edit, enable switch, copy and delete", async () => {
    const user = userEvent.setup()
    vi.mocked(api.testProvider).mockResolvedValueOnce({ id: "monid", supported: true, ok: false, status: "auth_failed", keyChecked: true, message: "API key rejected (HTTP 401)" })
    renderProviders()
    const monid = await card("monid")
    await user.click(within(monid).getByRole("button", { name: "测试 Monid" }))
    expect(await screen.findByText("Monid 的 API Key 无效或已过期")).toBeInTheDocument()
    expect(within(monid).getByText("Key 无效")).toBeInTheDocument()

    await user.click(within(monid).getByRole("button", { name: "编辑 Monid" }))
    expect(onEdit).toHaveBeenLastCalledWith(expect.objectContaining({ id: "monid" }), undefined)
    await user.click(within(await card("treg")).getByRole("button", { name: "给 Treg 填 Key" }))
    expect(onEdit).toHaveBeenLastCalledWith(expect.objectContaining({ id: "treg" }), "key")

    await user.click(screen.getByRole("switch", { name: "启用 fs" }))
    await waitFor(() => expect(api.setEnabled).toHaveBeenCalledWith("fs", true))

    await user.click(screen.getByRole("button", { name: "Monid 更多操作" }))
    await user.click(await screen.findByRole("menuitem", { name: /复制供应商/ }))
    expect(onAdd).toHaveBeenLastCalledWith("monid", expect.objectContaining({ id: "monid" }))

    await user.click(screen.getByRole("button", { name: "Treg 更多操作" }))
    await user.click(await screen.findByRole("menuitem", { name: /删除供应商/ }))
    expect(api.removeProvider).not.toHaveBeenCalled()
    expect(await screen.findByText(/保存在本机的 Key、环境变量和请求头也会一起删除/)).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "删除" }))
    await waitFor(() => expect(api.removeProvider).toHaveBeenCalledWith("treg"))
  })

  it("a failed balance read shows 读取失败 without a toast; refresh retries", async () => {
    const user = userEvent.setup()
    vi.mocked(api.balance).mockRejectedValueOnce(new Error("HTTP 401"))
    renderProviders()
    const monid = await card("monid")
    expect(await within(monid).findByText("读取失败")).toBeInTheDocument()
    expect(screen.queryByText("Monid 余额读取失败")).not.toBeInTheDocument()
    await user.click(within(monid).getByRole("button", { name: "刷新 Monid 余额" }))
    expect(await within(monid).findByText("12.50")).toBeInTheDocument()
  })

  it("follows the saved route order and shows drag handles", async () => {
    vi.mocked(api.strategy).mockResolvedValue({ ...strategy, providerOrder: ["monid", "treg"] })
    renderProviders()
    await card("monid")
    const ids = () => screen.getAllByTestId(/^provider-card-/).map((el) => el.dataset.testid!.replace("provider-card-", ""))
    await waitFor(() => expect(ids()).toEqual(["monid", "treg", "mock", "fs"]))
    expect(screen.getByRole("button", { name: "拖动排序 Monid" })).toBeInTheDocument()
  })

  it("a drop writes the whole order, or only the manual list's own providers", () => {
    const order = ["mock", "treg", "monid", "fs"]
    expect(droppedOrder(order, "monid", "mock", "free-first", [])).toEqual({ shown: ["monid", "mock", "treg", "fs"], write: ["monid", "mock", "treg", "fs"] })
    expect(droppedOrder(order, "monid", "mock", "manual", ["treg", "monid"])).toEqual({ shown: ["monid", "mock", "treg", "fs"], write: ["monid", "treg"] })
    expect(droppedOrder(order, "monid", "monid", "free-first", [])).toBeNull()
  })

  it("empty state: a card per platform goes straight to key entry, plus 添加其他 for 其他供应商", async () => {
    const user = userEvent.setup()
    vi.mocked(api.providers).mockResolvedValue([])
    renderProviders()
    expect(await screen.findByText("还没有添加任何工具供应商")).toBeInTheDocument()
    expect(screen.queryByText(/终端|every-free-api init/)).not.toBeInTheDocument()
    for (const name of ["Treg", "Monid", "o11", "ToolRouter"]) expect(screen.getByRole("button", { name })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /从 Claude Code \/ Codex \/ Pi 导入已有 MCP/ })).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Monid" }))
    expect(onAdd).toHaveBeenLastCalledWith("monid")
    const other = screen.getByRole("button", { name: /添加其他/ })
    expect(other).toHaveTextContent("填地址和 Key")
    await user.click(other)
    expect(onAdd).toHaveBeenLastCalledWith("mcp")
    expect(api.addProvider).not.toHaveBeenCalled()
  })
})

describe("Add / edit provider page", () => {
  beforeEach(() => resetProviderChecks())

  it("five pills plus a low-key 更多预设 menu; a platform shows only the key, the rest waits under 更多设置", async () => {
    const user = userEvent.setup()
    const onClose = renderEditor({ mode: "add" })
    const pills = within(await screen.findByRole("radiogroup", { name: "预设供应商" })).getAllByRole("radio")
    expect(pills.map((p) => p.textContent)).toEqual(["Treg", "Monid", "o11", "ToolRouter", "其他"])
    expect(screen.getByRole("button", { name: /导入已有 MCP/ })).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: /更多预设/ }))
    const items = await screen.findAllByRole("menuitem")
    expect(items.map((i) => i.textContent)).toEqual(["o11 官方 MCP", "ToolRouter 官方 MCP", "Mock（离线测试）"])
    await user.click(screen.getByRole("menuitem", { name: "Mock（离线测试）" }))
    expect(within(screen.getByRole("radiogroup", { name: "预设供应商" })).getByRole("radio", { name: "Mock（离线测试）" })).toHaveAttribute("aria-checked", "true")

    await user.click(screen.getByRole("radio", { name: "o11" }))
    expect(screen.getByText("只需填写 API Key，请求地址已预设")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: /去 o11 获取 API Key/ })).toHaveAttribute("href", "https://go.o11.ai/connect")
    // Name, website, paid calls, ID and endpoint stay out of the way.
    for (const l of ["供应商名称", "官网链接", "备注", "请求地址"]) expect(screen.queryByLabelText(l)).not.toBeInTheDocument()
    expect(screen.queryByRole("switch", { name: /允许付费调用/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: /更多设置（可选）/ }))
    expect(screen.getByLabelText("供应商名称")).toHaveAttribute("placeholder", "o11")
    expect(screen.getByLabelText("官网链接")).toHaveAttribute("placeholder", "https://o11.ai")
    const key = screen.getByLabelText("API Key")
    expect(key).toHaveAttribute("type", "password")
    expect(key).toHaveAttribute("autocomplete", "off")
    await user.type(key, "sk-fake-test-0001")
    await user.click(screen.getByRole("button", { name: "显示 Key" }))
    expect(key).toHaveAttribute("type", "text")
    await user.click(screen.getByRole("button", { name: "隐藏 Key" }))
    expect(key).toHaveAttribute("type", "password")
    // Paid calls stay off unless switched on; switching on starts from a $0.05 cap, and a cap is required.
    expect(screen.getByRole("switch", { name: /允许付费调用/ })).not.toBeChecked()
    await user.click(screen.getByRole("switch", { name: /允许付费调用/ }))
    const cap = screen.getByLabelText("单次调用上限（美元）")
    expect(cap).toHaveValue("0.05")
    const add = screen.getByRole("button", { name: "添加" })
    await user.clear(cap)
    expect(add).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "$0.05" }))
    await user.type(screen.getByLabelText("备注"), "公司账号")
    await user.click(add)
    await waitFor(() =>
      expect(api.addProvider).toHaveBeenCalledWith(
        expect.objectContaining({ preset: "o11", keyMode: "store", key: "sk-fake-test-0001", allowPaid: true, maxCostUsd: 0.05, notes: "公司账号", website: undefined }),
      ),
    )
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    await waitFor(() => expect(api.testProvider).toHaveBeenCalledWith("o11"))
  })

  it("a preset from the empty state is pre-selected with the key field focused; Treg links to its homepage", async () => {
    renderEditor({ mode: "add", preset: "treg" })
    expect(await screen.findByRole("radio", { name: "Treg" })).toHaveAttribute("aria-checked", "true")
    expect(screen.getByLabelText("API Key")).toHaveFocus()
    expect(screen.getByRole("link", { name: /去 Treg 获取 API Key/ })).toHaveAttribute("href", "https://treg.to")
    expect(screen.getByRole("button", { name: /更多设置（可选）/ })).toHaveAttribute("aria-expanded", "false")
  })

  it("from the 未开付费 badge, 更多设置 opens with the paid switch focused", async () => {
    renderEditor({ mode: "edit", provider: { ...providers.find((p) => p.id === "treg")!, paidAllowed: false, maxCostPerCallUsd: null }, focus: "paid" })
    const sw = await screen.findByRole("switch", { name: /允许付费调用/ })
    expect(sw).toHaveFocus()
    expect(sw).not.toBeChecked()
  })

  it("rejects a website that is not http(s)", async () => {
    const user = userEvent.setup()
    renderEditor({ mode: "add", preset: "monid" })
    await user.click(await screen.findByRole("button", { name: /更多设置（可选）/ }))
    await user.type(screen.getByLabelText("官网链接"), "ftp://x")
    expect(screen.getByText("请填写以 http:// 或 https:// 开头的网址。")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "添加" })).toBeDisabled()
  })

  it("edits a saved key without ever showing it, and can clear it", async () => {
    const user = userEvent.setup()
    const monid = providers.find((p) => p.id === "monid")!
    renderEditor({ mode: "edit", provider: monid, focus: "key" })
    const key = await screen.findByLabelText("API Key")
    expect(key).toHaveValue("")
    expect(key).toHaveAttribute("placeholder", "已保存（••••7f2a），留空保持不变")
    expect(key).toHaveFocus()
    await user.click(screen.getByRole("button", { name: "保存" }))
    await waitFor(() =>
      expect(api.updateProvider).toHaveBeenCalledWith("monid", expect.objectContaining({ keyMode: "keep", allowPaid: false, notes: undefined, website: undefined })),
    )
  })

  it("clearing the saved key sends keyMode clear", async () => {
    const user = userEvent.setup()
    renderEditor({ mode: "edit", provider: providers.find((p) => p.id === "monid")! })
    await user.click(await screen.findByRole("button", { name: "清除已保存 Key" }))
    expect(screen.getByLabelText("API Key")).toHaveAttribute("placeholder", "保存后清除已保存的 Key")
    await user.click(screen.getByRole("button", { name: "保存" }))
    await waitFor(() => expect(api.updateProvider).toHaveBeenLastCalledWith("monid", expect.objectContaining({ keyMode: "clear" })))
  })

  it("copying a provider prefills it under a new name without its key", async () => {
    const user = userEvent.setup()
    renderEditor({ mode: "add", preset: "monid", copyOf: { ...providers.find((p) => p.id === "monid")!, notes: "主账号" } })
    await user.click(await screen.findByRole("button", { name: /更多设置（可选）/ }))
    expect(screen.getByLabelText("供应商名称")).toHaveValue("Monid 副本")
    expect(screen.getByLabelText("备注")).toHaveValue("主账号")
    expect(screen.getByLabelText("API Key")).toHaveValue("")
    await user.type(screen.getByLabelText("API Key"), "k2")
    await user.click(screen.getByRole("button", { name: "添加" }))
    await waitFor(() => expect(api.addProvider).toHaveBeenCalledWith(expect.objectContaining({ preset: "monid", id: "monid-2", name: "Monid 副本", key: "k2" })))
  })
})

describe("其他供应商 (custom MCP) form", () => {
  beforeEach(() => resetProviderChecks())
  const KEY = "efa-fake-key-0000c0de"
  const web = {
    ...providers.find((p) => p.id === "fs")!,
    id: "web",
    name: "Web",
    endpoint: "http: https://example.com/mcp",
    upstreamHints: { env: [], headers: [{ name: "Authorization", hint: "••••c0de" }] },
  }

  it("first screen is address, optional key and a two-way billing choice that starts at 免费; the key goes in an Authorization: Bearer header", async () => {
    const user = userEvent.setup()
    const onClose = renderEditor({ mode: "add", preset: "mcp" })
    expect(await screen.findByRole("radio", { name: "其他供应商" })).toHaveAttribute("aria-checked", "true")
    expect(screen.getByText("任何支持 MCP 的工具平台：填地址和 API Key。")).toBeInTheDocument()
    const fields = ["地址", "API Key"].map((l) => screen.getByLabelText(l))
    expect(fields[0]).toHaveFocus()
    expect(fields[0].compareDocumentPosition(fields[1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // Never 计费未知 by default.
    expect(screen.getByRole("radio", { name: /免费 \/ 自带额度/ })).toBeChecked()
    expect(screen.getByRole("radio", { name: /付费工具/ })).not.toBeChecked()
    expect(screen.queryByLabelText("单次调用上限（美元）")).not.toBeInTheDocument()
    // Name, website, notes, the command, SSE and raw header pairs stay under 更多设置.
    for (const l of ["供应商名称", "官网链接", "备注", "请求头名称"]) expect(screen.queryByLabelText(l)).not.toBeInTheDocument()
    expect(screen.queryByLabelText("命令")).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "添加请求头" })).not.toBeInTheDocument()
    const add = screen.getByRole("button", { name: "添加" })
    expect(add).toBeDisabled()

    await user.type(screen.getByLabelText("地址"), "https://mcp.example.com/mcp")
    const key = screen.getByLabelText("API Key")
    expect(key).toHaveAttribute("type", "password")
    await user.type(key, KEY)
    await user.click(screen.getByRole("button", { name: "显示 Key" }))
    expect(key).toHaveAttribute("type", "text")
    await user.click(screen.getByRole("button", { name: "隐藏 Key" }))
    await user.click(screen.getByRole("button", { name: /更多设置（可选）/ }))
    expect(screen.getByLabelText("供应商名称")).toHaveAttribute("placeholder", "选填，默认「mcp.example.com」")
    await user.click(add)
    await waitFor(() =>
      expect(api.addProvider).toHaveBeenCalledWith(
        expect.objectContaining({
          preset: "mcp",
          id: "mcp-example-com",
          name: "mcp.example.com",
          billing: "free",
          keyMode: "none",
          key: undefined,
          transport: { type: "http", url: "https://mcp.example.com/mcp" },
          secrets: { env: {}, headers: { Authorization: `Bearer ${KEY}` } },
        }),
      ),
    )
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it("a name with no Latin letters takes its ID from the address host", async () => {
    const user = userEvent.setup()
    renderEditor({ mode: "add", preset: "mcp" })
    await user.type(await screen.findByLabelText("地址"), "https://tools.example.cn/mcp")
    await user.click(screen.getByRole("button", { name: /更多设置（可选）/ }))
    await user.type(screen.getByLabelText("供应商名称"), "示例工具平台")
    await user.click(screen.getByRole("button", { name: "添加" }))
    await waitFor(() => expect(api.addProvider).toHaveBeenCalledWith(expect.objectContaining({ id: "tools-example-cn", name: "示例工具平台", secrets: undefined })))
  })

  it("no key means no secrets; 高级 renames the header and then the raw key is sent without Bearer", async () => {
    const user = userEvent.setup()
    renderEditor({ mode: "add", preset: "mcp" })
    await user.type(await screen.findByLabelText("地址"), "https://example.com/mcp")
    await user.click(screen.getByRole("button", { name: /更多设置（可选）/ }))
    await user.type(screen.getByLabelText("供应商名称"), "My Tools")
    await user.click(screen.getByRole("button", { name: "改请求头名称" }))
    const header = screen.getByLabelText("请求头名称")
    expect(header).toHaveValue("Authorization")
    await user.clear(header)
    await user.type(header, "X API")
    await user.type(screen.getByLabelText("API Key"), KEY)
    expect(screen.getByText(/不能有空格/)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "添加" })).toBeDisabled()
    await user.clear(header)
    await user.type(header, "X-API-Key")
    expect(screen.getByText("X-API-Key: <Key>")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "添加" }))
    await waitFor(() =>
      expect(api.addProvider).toHaveBeenLastCalledWith(
        expect.objectContaining({ id: "my-tools", name: "My Tools", secrets: { env: {}, headers: { "X-API-Key": KEY } } }),
      ),
    )
  })

  it("an address alone adds without secrets; a bad address is rejected", async () => {
    const user = userEvent.setup()
    renderEditor({ mode: "add", preset: "mcp" })
    await user.type(await screen.findByLabelText("地址"), "example.com")
    expect(screen.getByText("请填写以 http:// 或 https:// 开头的地址。")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "添加" })).toBeDisabled()
    await user.clear(screen.getByLabelText("地址"))
    await user.type(screen.getByLabelText("地址"), "http://127.0.0.1:9/mcp")
    await user.click(screen.getByRole("button", { name: "添加" }))
    await waitFor(() =>
      expect(api.addProvider).toHaveBeenLastCalledWith(
        expect.objectContaining({ transport: { type: "http", url: "http://127.0.0.1:9/mcp" }, secrets: undefined, billing: "free", allowPaid: false }),
      ),
    )
  })

  it("付费工具 reveals the per-call cap, starting at $0.05, and warns that unpriced paid calls stay blocked", async () => {
    const user = userEvent.setup()
    renderEditor({ mode: "add", preset: "mcp" })
    await user.type(await screen.findByLabelText("地址"), "https://paid.example.com/mcp")
    await user.click(screen.getByRole("radio", { name: /付费工具/ }))
    expect(screen.getByLabelText("单次调用上限（美元）")).toHaveValue("0.05")
    expect(screen.getByText(/没有单价的付费调用仍会被拦截/)).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "添加" }))
    await waitFor(() => expect(api.addProvider).toHaveBeenLastCalledWith(expect.objectContaining({ billing: "paid", allowPaid: true, maxCostUsd: 0.05 })))
  })

  it("an existing provider with unknown billing still shows it and can switch to 免费", async () => {
    const user = userEvent.setup()
    renderEditor({ mode: "edit", provider: { ...providers.find((p) => p.id === "fs")!, billing: "unknown" }, focus: "billing" })
    expect(await screen.findByText(/当前计费未知，所有调用都会被拦截/)).toBeInTheDocument()
    const free = screen.getByRole("radio", { name: /免费 \/ 自带额度/ })
    expect(free).not.toBeChecked()
    await user.click(free)
    await user.click(screen.getByRole("button", { name: "保存" }))
    await waitFor(() => expect(api.updateProvider).toHaveBeenLastCalledWith("fs", expect.objectContaining({ billing: "free" })))
  })

  it("高级设置 keeps the local command, SSE and free-form pairs working", async () => {
    const user = userEvent.setup()
    renderEditor({ mode: "add", preset: "mcp" })
    await user.click(await screen.findByRole("button", { name: /更多设置（可选）/ }))
    await user.click(screen.getByRole("radio", { name: "本地命令" }))
    expect(screen.queryByLabelText("地址")).not.toBeInTheDocument()
    expect(screen.queryByLabelText("API Key")).not.toBeInTheDocument()
    await user.type(screen.getByLabelText("命令"), "npx")
    await user.type(screen.getByLabelText("参数"), "-y pkg")
    await user.click(screen.getByRole("button", { name: "添加环境变量" }))
    await user.type(screen.getByLabelText("环境变量名"), "API_KEY")
    await user.type(screen.getByLabelText("环境变量值"), "v-fake")
    expect(screen.getByLabelText("环境变量值")).toHaveAttribute("type", "password")
    await user.click(screen.getByRole("button", { name: "添加" }))
    await waitFor(() =>
      expect(api.addProvider).toHaveBeenLastCalledWith(
        expect.objectContaining({ id: "npx", transport: { type: "stdio", command: "npx", args: ["-y", "pkg"] }, secrets: { env: { API_KEY: "v-fake" }, headers: {} } }),
      ),
    )

    await user.click(screen.getByRole("radio", { name: "SSE 地址" }))
    // Env vars do not carry over as headers.
    expect(screen.queryByLabelText("环境变量名")).not.toBeInTheDocument()
    expect(screen.queryByLabelText("请求头名")).not.toBeInTheDocument()
    await user.type(screen.getByLabelText("地址"), "https://example.com/sse")
    await user.type(screen.getByLabelText("API Key"), KEY)
    await user.click(screen.getByRole("button", { name: "添加请求头" }))
    await user.type(screen.getAllByLabelText("请求头名")[0], "X-Team")
    await user.type(screen.getAllByLabelText("请求头值")[0], "t1")
    await user.click(screen.getByRole("button", { name: "添加" }))
    await waitFor(() =>
      expect(api.addProvider).toHaveBeenLastCalledWith(
        expect.objectContaining({
          transport: { type: "sse", url: "https://example.com/sse" },
          secrets: { env: {}, headers: { "X-Team": "t1", Authorization: `Bearer ${KEY}` } },
        }),
      ),
    )
  })

  it("edit: the saved key shows its masked tail; an empty field keeps it; a new key replaces only that header", async () => {
    const user = userEvent.setup()
    renderEditor({ mode: "edit", provider: web, focus: "key" })
    const key = await screen.findByLabelText("API Key")
    expect(key).toHaveValue("")
    expect(key).toHaveAttribute("placeholder", "已保存（••••c0de），留空保持不变")
    expect(key).toHaveFocus()
    expect(document.body.textContent).not.toContain(KEY)
    await user.click(screen.getByRole("button", { name: "保存" }))
    await waitFor(() => expect(api.updateProvider).toHaveBeenLastCalledWith("web", expect.objectContaining({ secrets: undefined, transport: undefined })))
    await user.type(key, "new-fake-key-1")
    await user.click(screen.getByRole("button", { name: "保存" }))
    await waitFor(() =>
      expect(api.updateProvider).toHaveBeenLastCalledWith(
        "web",
        expect.objectContaining({ secrets: { env: {}, headers: { Authorization: "Bearer new-fake-key-1" } }, secretsMerge: true }),
      ),
    )
  })

  it("edit: without a tail it says 已保存 only; clearing or moving the key removes the old header", async () => {
    const user = userEvent.setup()
    const noTail = { ...web, upstreamHints: { env: [], headers: [{ name: "X-API-Key", hint: "••••" }, { name: "X-Team", hint: "••••" }] } }
    renderEditor({ mode: "edit", provider: noTail })
    const key = await screen.findByLabelText("API Key")
    expect(key).toHaveAttribute("placeholder", "已保存，留空保持不变")
    // The key's own header shows next to the key; the other saved header is listed under 更多设置.
    expect(screen.getByLabelText("请求头名称")).toHaveValue("X-API-Key")
    await user.click(screen.getByRole("button", { name: /更多设置（可选）/ }))
    expect(screen.getByText("X-Team")).toBeInTheDocument()
    expect(screen.getAllByText("已保存").length).toBeGreaterThan(0)
    // Renaming the header needs the key again.
    await user.clear(screen.getByLabelText("请求头名称"))
    await user.type(screen.getByLabelText("请求头名称"), "Authorization")
    expect(screen.getByText("改了请求头名称，请重新填写 Key。")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "保存" })).toBeDisabled()
    await user.type(key, "k-fake-2")
    await user.click(screen.getByRole("button", { name: "删除 X-Team" }))
    await user.click(screen.getByRole("button", { name: "保存" }))
    await waitFor(() =>
      expect(api.updateProvider).toHaveBeenLastCalledWith(
        "web",
        expect.objectContaining({ secrets: { env: {}, headers: { "X-Team": null, "X-API-Key": null, Authorization: "Bearer k-fake-2" } }, secretsMerge: true }),
      ),
    )
  })

  it("edit: 清除已保存 Key removes it", async () => {
    const user = userEvent.setup()
    renderEditor({ mode: "edit", provider: web })
    await user.click(await screen.findByRole("button", { name: "清除已保存 Key" }))
    await user.click(screen.getByRole("button", { name: "保存" }))
    await waitFor(() => expect(api.updateProvider).toHaveBeenLastCalledWith("web", expect.objectContaining({ secrets: { env: {}, headers: { Authorization: null } } })))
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
    await user.click(await screen.findByRole("tab", { name: "同一件事谁家便宜" }))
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
    await user.click(await screen.findByRole("tab", { name: "同一件事谁家便宜" }))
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
    await user.click(await screen.findByRole("tab", { name: "已关闭 (2)" }))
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
    vi.mocked(api.clients).mockResolvedValue([{ ...clients[0], file: "/Users/alice/.claude.json" }])
    renderWithQuery(<ClientsPage />)
    expect(await screen.findByText("~/.claude.json")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "复制检查命令" }))
    expect(writeText).toHaveBeenCalledWith("claude mcp list")
    await user.click(screen.getByRole("button", { name: "复制配置文件路径" }))
    expect(writeText).toHaveBeenLastCalledWith("/Users/alice/.claude.json")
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
  it("keeps attempts and the core connection details in a closed 高级设置 section", async () => {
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
    expect(await screen.findByText("高级设置")).toBeInTheDocument()
    expect(screen.queryByText(/随应用附带的 CLI/)).not.toBeInTheDocument()
    expect(screen.queryByLabelText("一次调用最多尝试")).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "展开" }))
    expect(await screen.findByText(/随应用附带的 CLI/)).toBeInTheDocument()
    expect(screen.getByText("开发者与诊断信息")).toBeInTheDocument()
    expect(screen.getByLabelText("一次调用最多尝试")).toBeInTheDocument()
    expect(screen.getByText(/客户端启动的副本: \/Users\/x\/.every-free-api\/bin\/every-free-api/)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "在访达中打开数据目录" })).toBeInTheDocument()
    expect(screen.queryByText(/^node:/)).not.toBeInTheDocument()
  })

  it("has no order list: the order is set by dragging cards on the home page; saving writes only the strategy", async () => {
    const user = userEvent.setup()
    settings()
    const note = await screen.findByRole("note", { name: "供应商顺序" })
    expect(note).toHaveTextContent("在首页拖动卡片调整")
    expect(screen.queryByRole("button", { name: /上移|下移/ })).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "保存路由策略" })).toBeDisabled()
    await user.click(screen.getByRole("radio", { name: /最低价/ }))
    await user.click(screen.getByRole("button", { name: "保存路由策略" }))
    await waitFor(() => expect(api.setStrategy).toHaveBeenCalledWith({ strategy: "lowest-cost", providerOrder: undefined }))
  })

  it("manual order without a saved list writes the home page order on save", async () => {
    const user = userEvent.setup()
    vi.mocked(api.strategy).mockResolvedValue({ ...strategy, strategy: "manual" })
    settings()
    const note = await screen.findByRole("note", { name: "供应商顺序" })
    expect(note).toHaveTextContent("手动顺序：按首页卡片从上到下依次尝试")
    expect(await within(note).findByText("保存后按当前 4 家的顺序写入")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "保存路由策略" }))
    await waitFor(() => expect(api.setStrategy).toHaveBeenCalledWith({ strategy: undefined, providerOrder: ["mock", "treg", "monid", "fs"] }))
  })

  it("max attempts saves on change", async () => {
    const user = userEvent.setup()
    settings()
    await user.click(await screen.findByRole("button", { name: "展开" }))
    await user.click(await screen.findByRole("combobox", { name: "一次调用最多尝试" }))
    await user.click(await screen.findByRole("option", { name: "5 个供应商" }))
    await waitFor(() => expect(api.setStrategy).toHaveBeenCalledWith({ maxAttempts: 5 }))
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

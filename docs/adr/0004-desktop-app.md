# ADR-0004：macOS 桌面界面（Tauri 2 + React + shadcn/ui）

- 状态：已采纳（第一版）
- 日期：2026-12-09
- 决策范围：`apps/desktop` 的技术栈、界面怎么连到核心、打包方式
- 编号说明：main 分支已有 ADR 0003（Codex 和 Pi 客户端），本文用 0004，避免合并时冲突

## 背景

Agent Switch 的核心（`src/core`、适配器、路由、预算、日志）只有命令行和 MCP 入口。Ezra 要一个参照 CC Switch 的 macOS 桌面界面，第一版五个页面：供应商、工具与能力、客户端、日志与花费、设置。要求：

1. 全部用现成开源组件拼装，不手写按钮、表格、对话框这类基础组件，只手写页面布局和数据接线。
2. 不重写核心逻辑。
3. 能在 macOS 上 `npm run tauri dev` 打开，能打一个不签名、不公证的本地 `.app`。

## 调研

| 候选 | 来源 | 许可证 | 结论 |
|---|---|---|---|
| CC Switch 本身 | `farion1231/cc-switch`（本地参考副本 `references/cc-switch`，未进本仓库） | MIT | 技术栈参照：Tauri 2、React、shadcn/ui、Radix、Tailwind、lucide、sonner、cmdk、recharts、`@tanstack/react-query`。业务代码不通用，没有复制 |
| `create-tauri-ui` 1.2.2（agmmnn/tauri-ui） | npm `create-tauri-ui`，GitHub agmmnn/tauri-ui | MIT | **采用**。一条命令生成 Vite + React + shadcn/ui + Tauri 2，带侧栏布局和 Rust 日志插件，和 CC Switch 栈一致 |
| `create-tauri-app` 官方模板 | tauri-apps/create-tauri-app | MIT/Apache-2.0 | 没有 shadcn/ui，需要自己再配 Tailwind 和组件，起点更低 |
| dannysmith/tauri-template | GitHub | MIT | 功能多（更新器、托盘、多窗口），第一版用不上，删改量大 |

模板原样提交为 `ce493a2`，之后的改动都在后续提交里，方便对照。

## 决定

### 1. 组件来源

- **shadcn/ui**：全部通过 `npx shadcn@4.24.1 add <组件>` 生成到 `src/components/ui`，不改内部代码。ESLint 忽略这个目录和 shadcn 生成的 `use-mobile.ts`，因为它们按上游原样保留。
- **样式从模板默认的 base-nova 换成 radix-nova。** base-nova 底层是 Base UI，radix-nova 底层是 Radix。CC Switch 用 Radix，任务要求栈和 CC Switch 一致，所以换成 radix-nova。两者都是 shadcn 官方样式，换的方法是改 `components.json` 的 `style` 后用 CLI 重新生成组件，没有手改组件。
- **视觉效果**：Magic UI 的 `number-ticker`（数字滚动）、`border-beam`（选中卡片的光边）、`blur-fade`（标题淡入），通过 shadcn CLI 从 Magic UI 官方 registry 安装，MIT 许可，依赖 `motion`（MIT）。
- **数据请求**：`@tanstack/react-query`，和 CC Switch 相同。所有读操作走 `useQuery`，写操作完成后重新拉取。
- 图标 lucide-react（ISC），通知 sonner，命令面板 cmdk，图表 recharts，均为 MIT。完整清单见 [apps/desktop/CREDITS.md](../../apps/desktop/CREDITS.md)。

### 2. 界面怎么连到核心：Rust 桥接调用命令行 `--json`

候选：

| 方案 | 优点 | 缺点 |
|---|---|---|
| A. Rust 调用已构建的 CLI（`node dist/cli/index.js <参数> --json`） | 核心零改动，CLI 已有策略、脱敏、原子写入；界面和命令行行为一致 | 每次调用启动一个 Node 进程（约 100–300 ms）；需要本机有 Node |
| B. Node sidecar 常驻进程，通过 HTTP 或 stdio 通信 | 调用快 | 要新写一套 RPC 协议和生命周期管理，等于第二个入口 |
| C. 用 Rust 重写核心 | 无 Node 依赖 | 违反“不重写核心” |

**采用 A。** 具体做法：

- `src/cli/main.ts` 给界面用到的命令补了 `--json` 输出（`provider presets|status|test|balance`、`clients`、`install|uninstall`、`search`、`capabilities`、`route`、`strategy`、`budget`、`logs`）。JSON 统一经过 `redact()` 脱敏。核心代码没有改动。
- `apps/desktop/src-tauri/src/bridge.rs` 只暴露两个 Tauri 命令：`agent_switch(args)` 和 `bridge_info()`。`agent_switch` 先检查参数前缀白名单，只允许上面这些命令，以及 `install|uninstall|restore` 的 `claude`、`codex`、`pi`（`restore` 可带 `--list`、`--from`）。`call`、`serve`、`provider add`、`import` 等都会在启动进程前被拒绝。参数里自带 `--json` 也会被拒绝，由桥接统一追加。
- 子进程继承应用的环境变量，所以 `AGENT_SWITCH_HOME`、`CLAUDE_CONFIG_DIR` 照常生效，测试和演示都用临时目录。
- 错误时返回 CLI 的 stderr（CLI 已脱敏）。界面用 Alert 和 sonner 提示显示。
- 前端 `src/lib/api.ts` 是唯一调用 `invoke` 的地方，类型和 CLI 的 JSON 一一对应，组件测试只需替换这一个模块。

性能：第一版页面都是低频操作，每次一个 Node 进程可以接受。以后如果要实时刷新，再考虑方案 B。

### 3. Codex 和 Pi 客户端

本 ADR 写于 main 的 Codex、Pi 客户端（ADR 0003）合并之前，当时 Codex 和 Pi 显示“即将支持”。合并后（2026-12-09）：

- `clients --json` 直接用 main 的 ClientTarget 注册表，每行有 `id`、`label`、`supported`、`checkCommand`、`file`、`configDirExists`、`installed`、`entry`、`backups`（份数）、`error`。
- `install|uninstall <客户端> --json` 返回 `changed`、`file`、`backup`；`restore <客户端> --list --json` 返回备份列表，`restore <客户端> [--from <文件>] --json` 返回 `from` 和恢复前另存的 `previous`。
- 客户端页三张卡片一样：安装/卸载（确认对话框）、恢复备份（选一份，默认最新）。配置目录不存在时禁用安装并提示先装客户端；配置文件损坏时显示错误。

### 4. 打包

- `npm run tauri build`，`bundle.targets = ["app"]`，只打 `.app`，不打 dmg。
- 不签名、不公证。产物是 ad-hoc 签名（链接器自动加的），在本机直接运行没有问题；拷到别的 Mac 上会被 Gatekeeper 拦，需要右键打开或 `xattr -dr com.apple.quarantine`。
- **不打包 Node，也不打包 CLI。** `.app` 运行时按顺序找 Node：环境变量 `AGENT_SWITCH_NODE`、`/opt/homebrew/bin/node`、`/usr/local/bin/node`、`PATH`。CLI 路径：环境变量 `AGENT_SWITCH_CLI`，否则用编译时记录的仓库路径 `<repo>/dist/cli/index.js`。所以这个 `.app` 只适合在构建它的那台机器、那个仓库目录下用。
  - 理由：打包 Node（约 100 MB）加上 `node:sqlite` 实验特性和 MCP SDK，需要另做 sidecar 构建和签名方案，第一版不做。
  - 想要能分发的版本，需要 Ezra 决定：打包 Node sidecar，还是要求用户先 `npm i -g agent-switch`，以及是否购买 Apple Developer 证书做签名和公证。

### 5. 测试

- 组件测试：Vitest + Testing Library + jsdom（`apps/desktop/src/**/*.test.ts(x)`），替换 `src/lib/api.ts` 为模拟实现，覆盖侧栏切页、命令面板、供应商连接测试、路由结果和候选表、客户端安装/卸载确认和恢复备份、预算表单校验、按日统计。
- Rust：`cargo test --lib` 测白名单；另一个测试用临时目录（`HOME`、`AGENT_SWITCH_HOME`、`CLAUDE_CONFIG_DIR`、`CODEX_HOME`、`PI_CODING_AGENT_DIR` 都指向临时目录）真实运行编译后的 CLI，经过 `run_cli` 取 `provider status`、`search`、`clients` 的 JSON，对三个客户端依次安装、卸载、列备份、从备份恢复，并确认 `call` 被拒绝。
- 截图：`apps/desktop/scripts/screenshots.py` 用无头 Chrome 打开生产构建，把 Tauri IPC 换成本地 HTTP，同样执行 `node dist/cli/index.js <参数> --json`，数据来自 `scripts/demo-home.sh` 生成的 Mock 演示目录。原生窗口截图依赖屏幕解锁。

## 影响

- 根目录 `npm test` 不包含桌面端测试；桌面端在 `apps/desktop` 下单独 `npm test`。
- 前端打包后约 1 MB JS（gzip 315 kB），有 Vite 体积警告，第一版不拆包。
- toast 的主题跟随系统（shadcn 的 `sonner.tsx` 读 `next-themes`，本应用用模板自带的 ThemeProvider），不影响功能，按规定没有改组件内部。

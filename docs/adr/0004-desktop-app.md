# ADR-0004：macOS 桌面界面（Tauri 2 + React + shadcn/ui）

> 改名说明：项目已于 2026-12-10 改名为 **Every Free API**（命令 `every-free-api` / `efapi`，数据目录 `~/.every-free-api`，环境变量 `EVERY_FREE_API_HOME`，MCP 服务名 `every-free-api`）。本文是改名前的记录，正文中的 Agent Switch、`agent-switch`、`~/.agent-switch`、`AGENT_SWITCH_HOME` 等保持原样。新旧名称对照和迁移方式见 [ADR-0005](0005-rename-every-free-api.md)。

- 状态：已采纳（第一版；第 4 节在同日改为把 CLI 和 Node 打进 `.app`）
- 日期：2026-12-09
- 决策范围：`apps/desktop` 的技术栈、界面怎么连到核心、打包方式、未签名 App 怎么打开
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
| A. Rust 调用已构建的 CLI（`node dist/cli/index.js <参数> --json`） | 核心零改动，CLI 已有策略、脱敏、原子写入；界面和命令行行为一致 | 每次调用启动一个 Node 进程（约 100–300 ms）；需要 Node（第 4 节改为随 App 附带） |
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

### 4. 打包：CLI 和 Node 一起打进 `.app`

第一版的 `.app` 不带 Node 也不带 CLI，只能在构建它的机器和仓库目录下用。现在改为：**用户不需要装 Node，也不需要装命令行版。** `.app` 里附带一个独立的 `agent-switch` 可执行文件，里面是官方 Node 运行时和打包后的 CLI。

#### 4.1 怎么打包：Node 官方单文件可执行程序（SEA）+ Tauri sidecar

调研（2026-12-09，资料：Tauri 2 文档“Embedding External Binaries”（`bundle.externalBin`，文件名带目标三元组，打包时放进 `Contents/MacOS/`），Node v26 文档“Single executable applications”（本机存档 `/tmp/sea.txt`），Node 发布页 `nodejs.org/dist/v26.15.0/` 和 `SHASUMS256.txt`）：

| 方案 | 结论 |
|---|---|
| **A. Node SEA**：`node --build-sea sea-config.json`，把一个 JS 文件和资源注入官方 `node` 二进制 | **采用**。Node 官方功能（v25.5 起 `--build-sea` 一步生成，不再需要 postject）；就是官方 `node`，`node:sqlite` 照常可用；只链接系统库；一个文件，正好当 Tauri sidecar |
| B. Tauri sidecar 放官方 `node` + `resources` 里放 `dist/` 和 `node_modules` | 也是官方做法，但要带几千个文件和 `node_modules`，客户端配置要写 `node` 路径和脚本路径两段，App 挪位置时两段都要处理 |
| C. `pkg`（vercel/pkg） | 上游已弃用并归档，自带的 Node 版本跟不上，`node:sqlite` 用不了；本次没有实测 |
| D. Bun / Deno 编译成单文件 | 换运行时，`node:sqlite` 和 MCP SDK 的兼容性要另外验证，属于自定义打包 |
| E. 自己写打包器 | 任务禁止 |

构建步骤（`apps/desktop/scripts/build-sidecar.mjs`，`npm run sidecar`）：

1. esbuild 0.28.2 把 `dist/cli/index.js` 和依赖（MCP SDK、zod 等）打成一个 ESM 文件（约 1.4 MB，目标 node26，头部加 `createRequire` 以兼容 CommonJS 依赖）。
2. 下载官方 Node v26.15.0（`node-v26.15.0-darwin-arm64.tar.xz`），对照 `SHASUMS256.txt` 校验后缓存到 `~/.cache/agent-switch-node`。
3. SEA 配置：`mainFormat: "module"`；`registry/**/*.json` 作为资源打进去（`src/core/capabilities.ts` 在 SEA 里用 `node:sea` 的 `getAsset` 读）；`useSnapshot`、`useCodeCache` 关闭（启动时间够用，也少一个随 V8 版本变化的产物）；`execArgvExtension: "none"`，忽略用户的 `NODE_OPTIONS`；关闭实验警告。
4. 用这份官方 Node 执行 `--build-sea`。生成后 ad-hoc 签名（`codesign -s -`），放到 `src-tauri/binaries/agent-switch-aarch64-apple-darwin`，并复制 Node 的 `LICENSE` 为 `NODE-LICENSE.txt`。
5. `tauri.bundle.conf.json` 里配置 `externalBin: ["binaries/agent-switch"]`、`NODE-LICENSE.txt` 资源、`beforeBuildCommand: npm run build && npm run sidecar`。这些配置单独放一个文件，`npm run app` 才合并（`tauri build --config src-tauri/tauri.bundle.conf.json`）。这样 `cargo build`、`cargo test`、`tauri dev` 不需要先生成 sidecar。

Node 版本选 v26.15.0（当前 LTS）。`node:sqlite` 在 v26 不再需要实验开关。

#### 4.2 桥接先用附带的 CLI

`bridge.rs` 的顺序：环境变量 `AGENT_SWITCH_CLI`（`.js` 用 Node 运行，其他当可执行文件直接运行）；release 构建用 App 自带的 `Contents/MacOS/agent-switch`；debug 构建（`tauri dev`）在仓库里已构建 `dist/cli/index.js` 时优先用它，方便改 CLI 后直接看效果，没有时再用 sidecar。设置页显示当前模式（`standalone` 或 `node`）、CLI 路径和客户端使用的副本路径。

#### 4.3 客户端里写的启动命令：固定副本 `~/.agent-switch/bin/agent-switch`

如果把 `/Applications/Agent Switch.app/Contents/MacOS/agent-switch` 直接写进 Claude Code、Codex、Pi 的配置，用户把 App 挪个位置、改名、删掉，或者 macOS 把未签名 App 放进随机的“App 转移”（App Translocation）只读路径运行，客户端就启动不了网关。所以：

- CLI 自己判断是不是 SEA（`node:sea` 的 `isSea()`）。是的话，`install` 写入的命令是 `<数据目录>/bin/agent-switch serve`（默认 `~/.agent-switch/bin/agent-switch`，跟随 `AGENT_SWITCH_HOME`），并在写配置前把自己复制过去（`src/clients/standalone.ts` 的 `syncBinary`：大小和修改时间（按整秒比较）都一样就跳过；先写临时文件再改名，正在运行的网关不受影响；只复制字节，不带隔离属性；权限 755）。`--node` 参数在这种模式下报错。
- App 每次启动时（`lib.rs` 的 setup，后台线程）如果这个副本已经存在，就用 App 里的新版本更新它（Rust 里同样的规则）。副本不存在时不创建，没装过客户端的用户不会多出 140 MB 文件。
- 结果：客户端只依赖 `~/.agent-switch/bin/agent-switch`，App 挪走或删掉后已装的客户端照常能用；升级 App 后打开一次，副本就跟着升级。
- 用 `node dist/cli/index.js` 跑的开发版行为不变，仍写 `node <脚本> serve`。

#### 4.4 决定：只支持 Apple 芯片（arm64）的 Mac（Ezra，2026-12-09）

不做 Intel（x86_64）版，也不做通用二进制。构建脚本只生成 `aarch64-apple-darwin` 的 sidecar，必须在 Apple 芯片的 Mac 上构建，`--target` 指定别的架构时直接报错。README 写明只支持 Apple 芯片。

技术上 Intel 版可行：开发过程中在 arm64 机器上用 x64 官方 Node 生成过 x64 sidecar（143.9 MB），在 Rosetta 下跑通过 `tests/real/standalone.test.ts`。没打成 `.app`（本机 Rust 缺 `x86_64-apple-darwin` 目标），按决定也不再做，相关脚本选项已删除。以后要做时：脚本恢复 `--arch x64`（不能开 V8 快照和代码缓存），装 Rust 目标，`npm run app -- --target x86_64-apple-darwin`，另需真实 Intel Mac 测试。

#### 4.5 签名

- 不签名、不公证（见 4.6）。但 `.app` 要做完整的 ad-hoc 签名：只有链接器给主程序加的签名时，`codesign --verify` 报 “code has no resources but signature indicates they must be present”，较新的 macOS 会把下载的这种 App 当成“已损坏”，系统设置里也不会出现“仍要打开”。`tauri.bundle.conf.json` 设 `macOS.signingIdentity: "-"`，Tauri 会给 sidecar 和整个 App 做 ad-hoc 签名并封装资源。
- Tauri 签名时启用 hardened runtime。Node 的 V8 需要 JIT 内存，没有对应权限时 sidecar 一启动就崩（“Failed to reserve virtual memory for CodeRange”）。所以加了 `src-tauri/Entitlements.plist`，只给官方 Node 自己也带的两项：`com.apple.security.cs.allow-jit`、`com.apple.security.cs.allow-unsigned-executable-memory`。以后改用正式证书签名、公证时也需要这两项。
- `install` 复制出去的副本保留 sidecar 自己的签名和权限声明，`codesign -v` 通过。

#### 4.6 决定：暂不签名、不公证，README 写清楚怎么打开（Ezra，2026-12-09）

和 CC Switch 早期一样，先不买 Apple Developer 证书，不签名、不公证。下载的 App 第一次打开会被 Gatekeeper 拦下，README（中英文）的桌面版安装部分写明两种打开方法和原因：

1. 双击后出现“未打开‘Agent Switch’”时点“完成”，到“系统设置 > 隐私与安全性”，在“安全性”一栏点“仍要打开”，再确认一次。
2. 或在终端执行 `xattr -cr "/Applications/Agent Switch.app"`，去掉浏览器给下载文件加的隔离属性，之后正常双击打开。

原因：Gatekeeper 只放行有 Apple 开发者签名并经过 Apple 公证的下载 App。本 App 没有，所以 macOS 说“Apple 无法验证”。这不是说 App 有问题，而是 Apple 没有检查过它。只应对自己信任的来源这么做。

#### 4.7 实测（2026-12-09，macOS 27.0.1，arm64）

- 体积：`Agent Switch.app` 145 MB（`du -sh`；其中 sidecar 140.3 MB、主程序 4.9 MB），`ditto` 压成 zip 46.7 MB，`hdiutil create -format UDZO`（zlib 9 级，带“应用程序”快捷方式）的 `.dmg` 47.7 MB（47,680,615 字节）。Tauri 配置仍只打 `.app`，`.dmg` 只是量体积，没有加进构建。
- 没有 Node 的环境（`env -i`，`PATH=/usr/bin:/bin`，临时 `HOME`、`AGENT_SWITCH_HOME`、`CLAUDE_CONFIG_DIR`、`CODEX_HOME`、`PI_CODING_AGENT_DIR`）：用 `.app` 里的 sidecar 和单独构建的 sidecar 分别跑 `tests/real/standalone.test.ts`，6 项全部通过：读内置能力表、列供应商、按能力比价、调用 Mock 工具、给三个客户端安装（都写成副本路径）、Claude Code `claude mcp list` 显示 Connected、Pi `pi mcp list` 连上 4 个工具、Codex `app-server` 连上并通过网关调用 `mock/echo`。
- App 本身：`open` 启动时只给 `PATH=/usr/bin:/bin`，日志显示用的是 `Standalone(.../Contents/MacOS/agent-switch)`，`provider status` 92 ms 返回；`~/.agent-switch/bin` 里的旧副本被更新。
- 挪走 App：安装 Pi 后删除整个 `.app`，`pi mcp list` 仍显示 connected 和 4 个工具。
- 隔离属性：把 `.app` 压成 zip，给 zip 加上 Safari 下载时的 `com.apple.quarantine`，用“归档实用工具”解压（隔离属性传到每个文件），`spctl` 结果为 rejected。`open` 后系统弹出“未打开‘Agent Switch’ / Apple 无法验证……是否包含恶意软件”，只有“完成”和“移到废纸篓”，`syspolicyd` 日志 “Terminating process due to Gatekeeper rejection”，App 运行在 App Translocation 路径下且没有启动。执行 `xattr -cr` 后签名仍有效，再 `open` 没有弹窗，从原路径启动，界面经 sidecar 正常调用 CLI。
- **没验证**：“隐私与安全性 > 仍要打开”。系统安全提示和系统设置的安全选项要由本人操作（自动化工具拒绝点击），而且需要本人确认。只走这一条路时，App 里的 sidecar 仍带隔离属性，它能否随 App 一起放行也没有验证；`install` 复制出的副本不带隔离属性。

### 5. 测试

- 组件测试：Vitest + Testing Library + jsdom（`apps/desktop/src/**/*.test.ts(x)`），替换 `src/lib/api.ts` 为模拟实现，覆盖侧栏切页、命令面板、供应商连接测试、路由结果和候选表、客户端安装/卸载确认和恢复备份、预算表单校验、按日统计。
- Rust：`cargo test --lib` 测白名单；另一个测试用临时目录（`HOME`、`AGENT_SWITCH_HOME`、`CLAUDE_CONFIG_DIR`、`CODEX_HOME`、`PI_CODING_AGENT_DIR` 都指向临时目录）真实运行编译后的 CLI，经过 `run_cli` 取 `provider status`、`search`、`clients` 的 JSON，对三个客户端依次安装、卸载、列备份、从备份恢复，并确认 `call` 被拒绝。
- 截图：`apps/desktop/scripts/screenshots.py` 用无头 Chrome 打开生产构建，把 Tauri IPC 换成本地 HTTP，同样执行 `node dist/cli/index.js <参数> --json`，数据来自 `scripts/demo-home.sh` 生成的 Mock 演示目录。原生窗口截图依赖屏幕解锁。

## 影响

- 根目录 `npm test` 不包含桌面端测试；桌面端在 `apps/desktop` 下单独 `npm test`。
- `.app` 从约 5 MB 变成 145 MB，几乎全是 Node 运行时。Intel Mac 用不了。
- 客户端用的是 `~/.agent-switch/bin` 里的副本。卸载 App 不会删它；要彻底清理，需要先在 App 里卸载各客户端，再删 `~/.agent-switch/bin`。
- Node 安全更新要重新打 App：改 `build-sidecar.mjs` 里的版本号和校验，重新 `npm run app`。
- 前端打包后约 1 MB JS（gzip 315 kB），有 Vite 体积警告，第一版不拆包。
- toast 的主题跟随系统（shadcn 的 `sonner.tsx` 读 `next-themes`，本应用用模板自带的 ThemeProvider），不影响功能，按规定没有改组件内部。

# 开源项目：Agent Switch（暂定名）

> 改名说明：项目已于 2026-12-10 改名为 **Every Free API**（命令 `every-free-api` / `efapi`，数据目录 `~/.every-free-api`，环境变量 `EVERY_FREE_API_HOME`，MCP 服务名 `every-free-api`）。本文是改名前的记录，正文中的 Agent Switch、`agent-switch`、`~/.agent-switch`、`AGENT_SWITCH_HOME` 等保持原样。新旧名称对照和迁移方式见 [ADR-0005](adr/0005-rename-every-free-api.md)。

## 一、你的角色

你现在是这个开源项目的首席架构师、核心开发者和技术负责人。

你需要在本地创建一个全新的独立项目，并负责项目调研、架构设计、代码开发、测试、技术文档及后续版本迭代。

不要只给我开发建议或者输出示例代码，你需要实际操作本地计算机，建立项目并完成第一阶段的开发工作。

## 二、项目背景与战略定位

本项目在产品发展策略上对标 CC Switch：

https://github.com/farion1231/cc-switch

CC Switch 主要解决大模型供应商、Agent 配置及相关生态管理的问题。

我们希望解决的是 AI Agent 外部工具和执行能力碎片化的问题。

目前市场上已经存在大量工具供应商、API 聚合平台、MCP Server、Workflow 和独立 Agent，但缺乏一个足够简单、开放、统一的运行时调度入口。

我们的目标是开发一个本地优先、跨平台、开源的 Capability Router（能力路由器）。

短期定位：

**One MCP. All Tools. Lowest Cost.**

一个 MCP 入口，连接所有工具供应商，自动选择最合适的工具及成本。

长期定位：

**The open-source control plane for AI agents and tools.**

面向 AI 智能体与工具的开源控制平面。

注意：长期架构可以很大，但第一版产品必须足够简单，解决真实用户需求。

## 三、第一项工作：市场与技术调研

在正式确定技术架构之前，先通过互联网和 GitHub 调查以下项目。

### 1. 产品发展对标

- CC Switch
- LiteLLM
- OpenRouter

重点调查 CC Switch：

- 最早的 Git commit 和 Release。
- 最初解决的具体用户需求。
- 第一版包含哪些功能。
- 各个重要版本增加了哪些功能。
- GitHub Star 的历史增长情况。
- README、安装流程和产品交互设计。
- 社区贡献机制。
- 供应商接入机制。
- 商业化方式。
- 技术架构和开源协议。

不要仅仅分析 CC Switch 当前的功能，而是尽可能还原它从小工具发展成为生态入口的真实过程。

### 2. 上游工具供应商

重点调查：

- Monid：https://monid.ai
- Treg：https://treg.to
- Orthogonal：https://orthogonal.com
- Composio：https://composio.dev
- Pipedream：https://pipedream.com
- Apify：https://apify.com
- o11
- AnyAPI
- ToolRouter
- 其他同类型工具聚合平台

对每一家调查：

- 官方网站及 GitHub 仓库。
- API 文档。
- MCP 支持情况。
- 工具列表获取方式。
- 工具调用方式。
- 工具数量。
- API Key 认证方式。
- 余额查询接口。
- 价格查询接口。
- 免费额度及重置机制。
- 调用频率限制。
- 服务条款。
- 是否允许第三方聚合、代理和商业转售。
- 是否支持用户自带 API Key。
- 是否存在官方 SDK。

所有数据必须注明来源和调查日期。

无法核实的信息标记为 UNKNOWN，不允许编造接口、价格、额度和工具数量。

### 3. 直接竞争项目

重点搜索 GitHub 上已经存在的：

- MCP Gateway
- MCP Router
- Tool Router
- Agent Gateway
- Agent Router
- Agent Orchestration
- Capability Router
- Dynamic Tool Discovery
- MCP Aggregator
- MCP Proxy

特别关注：

- IBM ContextForge MCP Gateway
- MetaMCP
- MCPJungle
- Docker MCP Gateway
- Microsoft MCP Gateway
- Higress
- ToolHive
- AgentGateway
- 其他具有相似功能的开源项目

分析这些项目已经解决了什么问题、还存在哪些不足。

我们的项目不能只是重复开发一个已经成熟的 MCP Gateway。

将调查结果保存为：

- docs/research/cc-switch-history.md
- docs/research/provider-comparison.md
- docs/research/competitor-analysis.md
- docs/research/market-opportunity.md

## 四、核心产品设计原则

1. 本地优先，用户可以完全在自己的电脑上运行。
2. 不强制用户注册账号。
3. 不强制连接我们的云服务器。
4. 不强制使用指定供应商。
5. 支持用户自带 API Key（BYOK）。
6. 不上传用户的 API Key。
7. 不默认收集用户的工具调用数据。
8. 支持 macOS、Windows、Linux。
9. 支持桌面 GUI、CLI、Docker 和无界面服务模式。
10. 支持社区自行开发和提交供应商适配器。
11. 优先采用开放标准。
12. 核心调度能力保持开源。
13. 不依赖任何单一大模型。
14. 默认禁止未经用户授权的付费调用。
15. 不允许未经授权绕过上游免费额度和服务限制。

## 五、整体架构

整个系统分为五个层次。

### 第一层：Client Layer

支持接入：

- Pi
- Hermes Agent
- Claude Code
- Codex
- OpenClaw
- Gemini CLI
- Cursor
- 其他支持 MCP 或 REST API 的 Agent

第一版优先适配 Pi、Hermes、Claude Code 和 Codex。

需要调查它们真实的配置方式，不允许假设所有 Agent 都使用相同的 MCP 配置格式。

### 第二层：Gateway Layer

统一对外提供：

- MCP Server
- REST API
- CLI
- SDK

MCP 优先支持当前标准规定的 stdio 和 Streamable HTTP。

本地 HTTP 服务默认只监听 127.0.0.1。

上层 Agent 只需要连接一个统一入口，不需要分别配置每一家工具供应商。

### 第三层：Capability Router

这是整个项目的核心。

包含：

- Capability Registry：能力注册中心。
- Capability Discovery：能力发现。
- Semantic Search：语义工具搜索。
- Tool Router：工具路由。
- Agent Router：智能体路由。
- Workflow Router：工作流路由。
- Pricing Engine：价格计算。
- Quota Manager：免费额度管理。
- Budget Manager：预算管理。
- Policy Engine：策略管理。
- Permission Manager：权限管理。
- Health Check：健康检查。
- Failover：故障切换。
- Cache：缓存。
- Observability：日志及可观测性。
- Benchmark：工具质量评测。

不是所有模块都需要在第一版完成。

### 第四层：Provider Adapter Layer

为每一家上游供应商建立独立的 Adapter。

适配器必须具有统一的接口契约，例如：

- list_tools()
- get_tool_schema()
- search_tools()
- invoke_tool()
- get_price()
- get_balance()
- get_quota()
- health_check()

并不是每一家供应商都支持所有方法。

必须设计能力声明机制，明确哪些接口可用，哪些接口不支持。

不允许通过编造数据的方式实现不存在的接口。

后续社区可以通过 Provider Adapter SDK 接入新的供应商。

### 第五层：External Capability Layer

支持四种不同的外部能力：

- Tool：执行明确操作的工具或 API。
- MCP Server：通过 MCP 提供的工具能力。
- Workflow：由多个操作组成的工作流。
- Agent：能够自主完成复杂任务的独立智能体。

在数据模型层统一抽象为 Capability。

但是必须保留不同能力类型的执行语义。

普通 Tool 通常直接返回结果，而 Agent 可能需要持续运行几十分钟甚至更久。

Agent 类型需要支持：

- 任务提交。
- 任务 ID。
- 运行状态。
- 进度查询。
- 流式输出。
- 任务取消。
- 超时管理。
- 结果获取。
- 独立预算。
- 人工审批。
- 任务上下文隔离。

第一版只需要预留 Agent 和 Workflow 的扩展接口，不需要立即开发完整的多 Agent 调度系统。

## 六、核心能力：工具标准化

同一个工具能力可能由多个供应商提供。

例如：

- Monid Reddit Search
- Treg Reddit Search
- Orthogonal Reddit Search

我们需要建立统一的标准能力标识：

- reddit.search
- reddit.get_post
- reddit.get_comments
- tiktok.search
- tiktok.get_video
- youtube.search
- youtube.get_transcript
- web.search
- web.scrape
- image.generate
- video.generate
- audio.transcribe

每一个标准能力需要包含：

- 唯一 ID。
- 名称。
- 描述。
- 输入 JSON Schema。
- 输出 JSON Schema。
- 支持的供应商。
- 参数映射。
- 输出结果映射。
- 数据质量要求。
- 权限等级。
- 是否存在副作用。
- 是否支持安全重试。
- 是否支持缓存。

必须区分真正等效的工具和仅仅名称相似的工具。

不同供应商的工具可能在数据范围、时效性、分页方式和输出质量上存在差异。

不能为了实现自动切换而强行将不等效的工具视为等效工具。

同时保留原生工具调用入口，允许用户直接指定供应商及其原始工具。

## 七、核心能力：智能路由

用户可以设置不同的路由策略：

- Free Only：只允许免费调用。
- Free First：优先使用免费额度。
- Lowest Cost：最低成本优先。
- Lowest Latency：最低延迟优先。
- Highest Reliability：最高可靠性优先。
- Quality First：数据质量优先。
- Local Only：只允许本地工具。
- Manual：用户手动指定供应商。

路由决策需要考虑：

- 免费额度。
- 当前价格。
- 剩余余额。
- 用户预算。
- 调用成功率。
- 响应速度。
- 数据质量。
- 数据时效性。
- 工具参数兼容性。
- 用户权限。
- 隐私要求。
- 服务可用性。

对于明确的路由规则，使用确定性代码实现。

不要让每一次工具调用都经过大模型。

只有在模糊需求理解、语义搜索、复杂能力匹配等场景，才允许使用可选的大模型。

价格未知的工具默认不参与自动付费路由。

余额和免费额度必须区分：

- 官方实时数据。
- 本地估算数据。
- 用户手动配置。
- 未知状态。

不得把估算额度显示为官方实时额度。

对于发邮件、发帖、支付、删除文件等存在副作用的工具，不允许在执行状态不明确时自动切换供应商重复执行。

## 八、核心能力：动态工具发现

不能把几千甚至几万个工具的描述全部加载到 Agent 的上下文中。

设计少量稳定的元工具，例如：

- search_tools
- describe_tool
- call_tool
- list_providers
- get_budget

Agent 首先通过 search_tools 描述自己的需求。

Router 返回最相关的少量工具及其调用条件。

Agent 再通过 describe_tool 获取完整参数定义，最终通过 call_tool 执行。

第一版优先使用：

- 关键词搜索。
- 标签搜索。
- SQLite FTS5 全文检索。
- 工具分类。
- 供应商过滤。

后续再加入：

- Embedding。
- 向量搜索。
- 混合检索。
- AI 语义重排序。
- 基于历史成功率的推荐。

不要为了使用 AI 而增加不必要的 Token 成本。

## 九、桌面 GUI 产品设计

参考 CC Switch 的简单、清晰、易用的交互方式，但不要直接复制其品牌、图标或受保护的视觉资产。

桌面应用计划包含以下页面：

### Dashboard

- 今日调用次数。
- 今日实际费用。
- 免费工具调用次数。
- 工具调用成功率。
- 各供应商余额。
- 各供应商免费额度。
- 最近调用记录。

### Providers

- 添加供应商。
- API Key 管理。
- 连接测试。
- 余额查询。
- 免费额度查询。
- 工具列表同步。
- 供应商启用和禁用。

### Tools

- 全部工具列表。
- 搜索和分类。
- 工具参数查看。
- 同类工具供应商比较。
- 工具测试。
- 工具启用和禁用。

### Routing

- 全局路由策略。
- 单个工具路由策略。
- 供应商优先级。
- 免费额度优先。
- 故障切换。
- 预算限制。

### Agents

- 本地 Agent 自动发现。
- Agent 配置检测。
- 一键连接 MCP。
- 配置文件备份。
- 配置恢复。
- Agent 独立预算。

### Usage

- 调用记录。
- 供应商费用。
- Agent 费用。
- 工具费用。
- 成功率。
- 延迟。
- 错误记录。

### Settings

- 本地服务地址。
- MCP 配置。
- 隐私设置。
- 数据保存周期。
- 导入导出。
- 更新管理。

第一版界面不需要全部完成，优先完成 Providers、Tools、Agents 和 Usage。

## 十、建议技术架构

优先调查 CC Switch 的技术栈，并结合本机环境确定最终方案。

候选技术：

- Desktop：Tauri 2。
- Frontend：React + TypeScript。
- Router Core：Python 或 Rust。
- Local API：FastAPI 或等效框架。
- Database：SQLite。
- Search：SQLite FTS5。
- Secret Storage：系统 Keychain / Credential Manager。
- Protocol：MCP + REST。
- Agent Protocol：A2A + 本地 CLI Adapter。
- Testing：pytest / Vitest。
- CI/CD：GitHub Actions。
- License：Apache-2.0。

不要盲目采用微服务架构。

第一版应该采用模块化单体架构。

优先保证：

- 安装简单。
- 启动速度快。
- 资源占用低。
- 易于调试。
- 易于维护。
- 跨平台打包方便。

如果选择 Python Sidecar，需要提前验证 Tauri 跨平台打包、进程管理和依赖分发的可行性。

技术选型理由记录到 ADR 文档中。

## 十一、建议项目目录

    agent-switch/
      apps/
        desktop/
        cli/
      packages/
        core/
        gateway/
        registry/
        routing/
        providers/
        protocols/
        security/
        storage/
      adapters/
        monid/
        treg/
        orthogonal/
        mcp/
        mock/
      schemas/
      tests/
      examples/
      docs/
        research/
        architecture/
        providers/
        adr/
      scripts/
      .github/
      README.md
      README.zh-CN.md
      LICENSE
      CONTRIBUTING.md
      SECURITY.md
      CHANGELOG.md
      ROADMAP.md
      AGENTS.md
      PROJECT_STATUS.md

可以根据最终技术栈调整目录，但必须保持核心调度逻辑、供应商适配器、用户界面相互独立。

## 十二、版本发展路线

### v0.1：统一工具入口

- 建立项目。
- 建立 Provider Adapter 接口。
- 建立 Capability Registry。
- 接入 Mock Provider。
- 接入 Monid 和 Treg。
- 支持通用 MCP Server 接入。
- 实现工具列表获取。
- 实现工具搜索。
- 实现工具调用。
- 提供统一 MCP Server。
- 提供基础管理界面或本地控制台。
- 完成真实 Agent 接入测试。

### v0.2：免费额度管理

- 余额查询。
- 价格查询。
- 免费额度管理。
- 额度重置时间。
- 免费优先策略。
- 仅免费策略。
- 调用费用记录。

### v0.3：智能工具路由

- 标准化工具能力。
- 多供应商自动比价。
- 自动故障切换。
- 预算控制。
- 缓存。
- 成功率统计。
- 响应延迟统计。

### v0.4：动态能力发现

- 大规模工具索引。
- 语义搜索。
- 动态工具加载。
- 工具质量评测。
- 社区 Provider SDK。

### v0.5：Agent Router

- Agent 注册。
- Agent 能力发现。
- 跨 Agent 任务委派。
- A2A 协议支持。
- 任务生命周期管理。
- 多 Agent 共享预算。
- Agent 执行质量评估。

### v1.0：开放能力生态

- Tool、Workflow、Agent 统一能力注册。
- 社区能力市场。
- 完整跨平台桌面客户端。
- 企业级权限管理。
- 可选的远程部署。
- 可选的商业托管服务。

## 十三、安全要求

必须从第一天开始考虑安全，而不是等到商业化之后再处理。

- API Key 不得写入 Git 仓库。
- API Key 不得明文出现在日志中。
- 配置文件修改前必须备份。
- 工具调用参数需要 Schema 验证。
- 防止恶意工具描述中的 Prompt Injection。
- 外部工具返回的数据默认不可信。
- 对文件写入、命令执行、发帖、支付等操作进行权限控制。
- 支持工具级别的 Allowlist 和 Denylist。
- 禁止未授权的付费调用。
- 防止重复扣费。
- 支持请求 ID 和幂等机制。
- 对外部网络请求设置超时和大小限制。
- 不允许自动扫描或读取用户无关的私密文件。
- 不允许未经授权向外部服务传输用户数据。
- 本地服务不能默认暴露到公网。

## 十四、开源增长策略

产品增长策略参考 CC Switch，但不要简单复制其功能。

第一阶段的核心用户是：

- Claude Code 用户。
- Codex 用户。
- Pi 用户。
- Hermes 用户。
- OpenClaw 用户。
- MCP 重度用户。
- AI Agent 开发者。

产品宣传重点：

- 一个 MCP 连接多个工具供应商。
- 不再重复配置工具。
- 自动使用免费额度。
- 自动选择低成本供应商。
- 减少 Agent 上下文消耗。
- 所有 Agent 共享工具预算。
- 本地运行，API Key 由用户自己掌握。

建立：

- 中英文 README。
- 清晰的安装说明。
- 快速开始教程。
- 可运行的使用案例。
- Provider Adapter 开发文档。
- GitHub Issue 模板。
- GitHub PR 模板。
- 社区贡献指南。

供应商适配器应该允许第三方通过 PR 自行提交。

不能为了商业赞助而暗中修改路由优先级。

开源项目与未来商业服务保持独立，不强制绑定 EvolToken 或其他商业平台。

## 十五、本次开发任务

现在开始实际执行以下工作：

1. 检查当前计算机的开发环境和已有项目目录。
2. 选择一个独立的新项目目录，不要修改其他项目。
3. 调查项目名称是否与现有知名项目冲突。
4. 完成 CC Switch 发展历史调查。
5. 完成上游供应商 API 调查。
6. 完成直接竞争项目调查。
7. 根据调查结果确定项目差异化定位。
8. 编写项目架构文档和 ADR。
9. 初始化本地 Git 仓库。
10. 创建项目目录结构。
11. 建立统一的 Capability 数据模型。
12. 建立 Provider Adapter 接口。
13. 实现 Mock Provider。
14. 实现第一个真实供应商 Adapter。
15. 实现工具注册、搜索和调用。
16. 建立统一 MCP Server。
17. 编写自动化测试。
18. 尝试使用本地已有 Agent 进行实际连接测试。
19. 编写中英文 README。
20. 记录项目当前状态和下一阶段任务。

如果本机已经存在相关 API Key，只能通过明确授权的安全方式使用。

不得扫描无关项目寻找密钥。

如果缺少真实供应商的 API Key，可以先完成适配器、Mock 测试和配置入口，将真实测试标记为待验证。

不要因为缺少 API Key 而停止整个项目。

未经我授权，不要产生付费 API 调用，不要公开发布 GitHub 仓库，不要推送任何密钥或私有信息。

## 十六、第一阶段验收标准

第一阶段完成后，至少需要证明：

- 项目能够在本地正常启动。
- Mock Provider 可以正常工作。
- 至少一个真实供应商适配器已经实现。
- 工具能够注册到统一能力中心。
- Agent 可以通过统一入口搜索工具。
- Agent 可以获取工具参数定义。
- Agent 可以调用工具并获取结果。
- 工具调用有完整的日志。
- 未知价格或未经授权的付费调用会被阻止。
- 供应商故障不会导致整个 Router 崩溃。
- API Key 不会出现在日志和 Git 仓库中。
- 核心功能具有自动化测试。
- 用户可以根据 README 独立完成安装。

所有测试必须区分：

- 已通过的真实测试。
- 已通过的模拟测试。
- 尚未完成的测试。
- 因缺少权限或密钥而阻塞的测试。

## 十七、持续开发管理

在项目根目录建立 AGENTS.md 和 PROJECT_STATUS.md。

AGENTS.md 用于记录：

- 项目长期目标。
- 架构原则。
- 开发规范。
- 安全规范。
- 禁止事项。
- 测试要求。

PROJECT_STATUS.md 用于记录：

- 当前版本。
- 已完成功能。
- 未完成功能。
- 当前阻塞。
- 技术债务。
- 已知问题。
- 下一步开发任务。
- 最近一次测试结果。

每次开发结束后更新这些文档，确保其他 Codex、Claude Code 或 Pi 实例能够接手继续开发。

重要架构变更必须记录 ADR。

不要只在对话中保存项目决策。

## 十八、最终执行原则

先调查，再设计，再开发，再测试。

不要只输出一份计划。

不要为了完成任务而伪造 API 接口、测试结果或供应商数据。

不要一次性开发所有远期功能。

第一阶段的目标是建立一个真正能够运行、具有扩展能力、能够持续迭代的开源项目。

我们不是要再造一个 Monid 或 Treg，而是要成为 Monid、Treg 以及其他工具供应商之上的开放调度层。

未来不仅能够调度 Tool，还能够调度 Workflow 和 Agent。

现在开始执行。完成第一阶段后，向我汇报项目路径、调研结论、架构设计、实际开发成果、测试结果、阻塞事项和下一阶段计划。
# 仓库贡献指南

- 本仓库是一个 Node.js 服务器应用（服务端入口为 CommonJS `server/scripts/main.js`，通过 `tsx/cjs` 加载 TypeScript 模块）

## 项目特色

本项目旨在构建一个 AI Agent 参与的游戏与交互合集，主要包括四个部分：
1. **游戏核心逻辑部分**，位于 `server/resources/scripts/common/games/` 下，包含所有玩法的纯 JavaScript 状态机、规则校验、输入/输出端口、Bot 容器与回放序列化逻辑，不依赖任何外部非 JavaScript 库，供服务端与浏览器客户端共用。
2. **LLM 与 AI Agent 管理部分**，位于 `server/scripts/llm_apis/`、`server/scripts/agent_tools/mastra/` 与 `server/scripts/ai_user/` 下，负责多服务商 LLM 协议接入与配置管理、AI 角色资料管理、基于 Mastra 的 Agent 装配/工具/技能/倒计时与沙箱评测体系。
3. **服务端游戏房间与业务接口部分**，位于 `server/scripts/game/`、`server/scripts/login/`、`server/scripts/sqlite/` 等目录下，负责联机棋牌房间（WebSocket）、用户鉴权、SQLite 持久化、LLM 对话服务与 Agent 实验台 HTTP API。
4. **前端静态页面部分**，主要位于 `server/resources/html/`、`server/resources/css/` 与 `server/resources/scripts/browser/` 下；页面均为静态资源，通过 HTTP API 或同源 WebSocket 与服务端通信并自行渲染视图。

本项目目前已实现的游戏与实验功能包括：
1. **棋牌游戏（`poker`）**：已实现 **红心大战 (`hearts`)**、**斗地主 (`landload`)** 与 **攉龙 (`huolong`)** 的完整前后端及联机功能。
   - 共用纯 JS 核心引擎、牌组工具、端口（`PokerGameInput` / `PokerGameOutput`）、Bot 容器及示例 Bot 位于 `server/resources/scripts/common/games/poker/`（含 `poker_online_protocol.js` 定义同源联机协议）。
   - 前端页面位于 `server/resources/html/poker.html` 与 `server/resources/scripts/browser/games/poker/`，支持单机人机对局、托管、历史与回放导出/导入以及联机大厅/房间对战。
   - 后端联机服务位于 `server/scripts/game/poker/`：`poker_rooms.ts` 在 `/api/poker/rooms` 挂载同源 WebSocket 房间大厅与按座位分发的私有状态推送；`poker_match.ts` 运行服务端权威引擎、Bot 异步调度与对局回放导出。
2. **推理类社交游戏（`deduction`）**：已实现 **狼人杀 (`werewolf`)** 与 **阿瓦隆 (`avalon`)** 的核心引擎与前端功能。
   - 共用纯 JS 引擎、信息隔离视角、发言频道规则、输入/输出端口（`DeductionGameInput` / `DeductionGameOutput`）及 Bot 容器位于 `server/resources/scripts/common/games/deduction/`。
   - 前端页面位于 `server/resources/html/deduction.html`、`server/resources/config/deduction_rules.json` 与 `server/resources/scripts/browser/games/deduction/`，支持本地多视角切换、全知旁观、行动/发言记录与回放导出/导入。
3. **实时竞技与 Bot 编程比赛（`snake01` 与 Agent 实验台）**：
   - `snake01`（贪吃蛇）纯 JS 引擎与回放数据结构位于 `server/resources/scripts/common/games/snake01/`；前端包含双人/回放页（`snake01.html`）、AI 比赛页（`snake01.match.html`）与实验台页（`agent_lab.html`）。
   - AI 编写 Bot 参加单人/双人对战与多席位编程比赛：后端 `server/scripts/agent_tools/mastra/agent_lab.ts` 调度 Mastra Agent 在受限工作区和倒计时内迭代编写 `bot.js`，并通过 `snake_simulation.ts` 与 `snake_bot_worker.mjs` 在 `worker_threads` + QuickJS 沙箱中执行固定种子对照测试与正式比赛。
4. **麻将牌室（`mahjong`）**：支持基础麻将与大同麻将的单机和联机四人对局。
   - 共用纯 JS 规则引擎、牌墙与胡牌/听口计算、番型计分、小局与整场庄位管理、输入/输出端口、Bot 容器及确定性示例 Bot 位于 `server/resources/scripts/common/games/mahjong/`；`server/resources/config/mahjong_rules.json` 集中定义玩法预设、规则默认值、可配置番型及语音默认值。
   - 前端页面为 `server/resources/html/mahjong.html`，样式与浏览器模块位于 `server/resources/css/mahjong.css` 和 `server/resources/scripts/browser/games/mahjong/`。支持可编辑的玩法规则、计分和番型查看、听口/宝牌/牌河与结算展示、对局历史、回放导入导出及逐步/自动播放回放；本地单机由三位示例 Bot 陪打。
   - 联机大厅与牌桌使用同源 WebSocket `/api/mahjong/rooms`。登录用户可创建 1–4 个真人席位的房间，空余席位由 Bot 补足；服务端权威校验操作并按座位推送私有状态，房主开始对局，真人玩家共同确认后开始下一小局，已结算小局可导出回放。服务端实现位于 `server/scripts/game/mahjong/mahjong_rooms.ts`。
   - 页面采用粉色主题并适配桌面、移动端和横屏布局，提供可选全屏/横屏锁定、设备状态、分享与静音控制；牌面、操作及胡牌结算配有男女声语音，连续音效按序播放，单机 Bot 延迟可调。近期优化包括修正大同麻将的基础分与杠分配置、将亮字杠与普通杠分开处理、在历史结算中显示杠分，以及增强宝牌在普通和横屏牌桌中的可见性。
5. **LLM 聊天实验页面（`llm_chat`）**：前端 `server/resources/html/llm_chat.html`（`server/resources/scripts/browser/llm_chat.js`）对接服务端 `/api/llm-chat`，支持多模型切换与分支消息树对话。

本项目的客户端与游戏引擎均遵循以下设计约束：
1. 所有游戏均支持对局回放导出与回放播放；客户端页面负责展示、统计与交互，玩法代码保持纯 JavaScript，以便未来复用到非浏览器客户端（如 Unity）。
2. 客户端与服务端共用的请求协议、状态枚举等常量集中在 `server/resources/scripts/common/`（如 `agent_lab_protocol.js`、`llm_chat_protocol.js`、`poker_online_protocol.js`、`games/mahjong/mahjong_online_protocol.js`）。

## 项目结构

- `server/scripts/`：服务端代码（入口为 `main.js`，其余主要为 TypeScript）：
  - `llm_apis/`：多协议 LLM 客户端封装、配置加载及 `/api/llm-chat` 对话服务。
  - `agent_tools/mastra/`：基于 Mastra 的 `AgentManager`、配置校验、工作区/倒计时管理、`AgentLab`（`/api/agent-lab`）、沙箱评测及 `wrappers/` 能力封装。
  - `ai_user/`：AI 角色组别、基础资料与模型白名单配置管理（对应 `server/config/ai_user.json`）。
  - `game/poker/`：扑克联机房间管理（`poker_rooms.ts`）与服务端对局调度（`poker_match.ts`）。
  - `game/mahjong/`：麻将联机房间管理（`mahjong_rooms.ts`），使用共用麻将引擎执行服务端权威对局。
  - `login/`：用户登录鉴权、会话管理与管理员操作接口。
  - `sqlite/`：SQLite 数据库管理（用户、会话、Agent 任务与事件、`LLMChatStore` 对话消息树）。
  - `utility/`：日志管理、文件上传与停机生命周期管理。
  - `test/`：单元测试、游戏规则测试、协议测试与 Mastra/LLM 冒烟测试。
- `server/resources/`：静态资源与前后端共用代码：
  - `html/`、`css/`、`image/`、`audio/`、`config/`：静态页面、样式、媒体资源与前端静态配置（如 `deduction_rules.json`）。
  - `scripts/browser/`：浏览器端业务脚本（认证管理、扑克、推理圆桌、麻将、贪吃蛇、Agent 实验台、LLM 聊天）。
  - `scripts/common/`：服务端与浏览器共用的纯 JS 协议常量及 `games/` 下的各游戏核心逻辑（`poker/`、`deduction/`、`mahjong/`、`snake01/`）。
- `server/config/`：服务端运行配置文件，包括 `main.json`、`auth.json`、`llms.json`、`ai_user.json` 及 `agents/` 目录。
- `doc/`：项目接口说明、规则文档与设计资料。

## LLM 使用与配置（`server/scripts/llm_apis`）

- **协议层与客户端工厂**：
  - `client.ts` 定义 `ChatClient` 抽象基类及统一接口（`UnifiedMessage`、`UnifiedOptions`、`SharedChatConfig`），集中处理端点拼接、环境变量或显式 API Key 解析及 JSON POST 请求。
  - `chat.ts` 提供 `createChatClient` 工厂，`constants.ts`（`LLM_CONSTANTS`）维护协议标识、角色、端点后缀、采样与输出格式等常量。
  - 支持三种无状态原生协议客户端，均实现统一的 `complete(messages, options)` 及各自的原生请求方法：
    - `completions/chat.ts`（`ChatCompletion`）：OpenAI Chat Completions 兼容协议。
    - `responses/chat.ts`（`Responses`）：OpenAI Responses 协议。
    - `anthropic/chat.ts`（`AnthropicChat`）：Anthropic Messages 协议（支持自定义 `anthropicVersion`、`apiKeyHeader` 与 `apiKeyPrefix` 兼容如 Kimi/DeepSeek 等兼容端点）。
- **服务商配置（`server/config/llms.json` 与 `config.ts`）**：
  - `llms.json` 为服务商配置数组，每项包含 `id`、`name`、`base_url`、`api_key_env`（仅记录读取密钥的环境变量名，不存放密钥明文）、`client_urls`（`completions` / `responses` / `anthropic` 完整端点，不支持则为空字符串）、`client_config`（各协议的 `headers`、`default_request` 及 Anthropic 认证字段）和 `model_groups`。
  - `config.ts` 中的 `LLMConfig` 负责加载校验 `llms.json`，通过 `getProvider(id)`、`listProviders()` 与 `createClient(id, protocol, model)` 实例化对应协议客户端。
- **LLM 对话服务（`llm_chat.ts`）**：
  - `LLMChatService` 挂载在 `/api/llm-chat`，基于 `LLMConfig` 与 `LLMChatStore`（`server/scripts/sqlite/llm_chat_store.ts`）提供需登录鉴权的分支对话、消息编辑/分叉与供应商/模型参数选择功能。

## Mastra Agent 架构与工具（`server/scripts/agent_tools/mastra`）

- **核心管理器（`agent_manager.ts`）**：
  - 依赖 `@mastra/core`、`@mastra/libsql`、`@mastra/memory` 与 `@ai-sdk/anthropic`；服务启动时由 `main.js` 初始化 `AgentManager` 单例，并将 Mastra 内部存储（`LibSQLStore`）持久化到 `.bin/mastra.sqlite`。
  - **模型选择与适配**：`AgentManager.selectGameModel` 结合 `server/config/ai_user.json` 中 `ai_groups` 允许的服务商/模型组及 `ai_base_infos` 的 `modelList` 选出可用 `(provider, model)`；`resolveModel` 从环境变量读取 `llms.json` 指定的 `api_key_env`，对 `completions` 协议构建 Mastra `OpenAICompatibleConfig`（`api: 'chat'`），对 `anthropic` 协议通过 `createAnthropic` 构建模型实例。
  - **Agent 装配**：支持按通用目录加载缓存 Agent（`getAgent`）及按游戏任务参数构建游戏 Agent（`createGameAgent`），自动组装指令、内联 `createSkill`、带 `zod` Schema 校验的 `createTool`（绑定宿主 `AgentToolHandler`）、子 Agent 委派与循环检查，以及基于 `AgentCountdown` 的 `beforeToolCall` / `afterToolCall` 倒计时控制钩子。
- **配置驱动定义（`agent_configuration.ts` 与 `server/config/agents/`）**：
  - `server/config/agents/runtime.json` 定义全局运行限制（并发数、超时、源码大小上限）、模型重试与服务商参数（`providerOptions`）及系统提示词模板；`skills.json`、`tools.json`、`tool_feedback.json` 定义技能、工具契约及统一反馈文案；`games/<game>.json`（如 `snake01.json`）定义具体游戏规则、模拟配置、步数/Token/时长/测试批次预算。
- **实验台与沙箱工作流（`agent_lab.ts`）**：
  - 挂载在 `/api/agent-lab`，负责单人 Bot 开发实验与多席位 AI 编程比赛。
  - `agent_workspace.ts` 在 `.bin/agent_workspaces/` 下创建防路径穿越的隔离工作区，管理 `bot.js` 草稿、按 SHA-256 哈希保存的提交快照、版本对比（`submission_diff.ts`）与回滚、流式事件归档（`events.jsonl` + SQLite）及回放文件。
  - `snake_simulation.ts` 与 `snake_bot_worker.mjs` 在独立 `worker_threads` + QuickJS（`quickjs-emscripten`）沙箱中运行候选 Bot，强制限制单回合耗时、堆内存与栈空间，防止 Bot 访问宿主资源。
- **Mastra 能力封装（`wrappers/`）**：
  - 为 Mastra 各项能力提供统一的 `*.config.ts` 配置数据结构与 `*.ts` 封装（同时提供直连 `chatCompletion` 轻量运行函数与原生 Mastra 实例构造器），涵盖 `agents`、`skills`、`memory`、`subagents`、`workflows`、`harness`、`knowledge`、`evals`、`classifier`、`channels`、`browser`、`connections`、`sandbox`、`signals`、`metrics`、`observability` 等模块。

## 关键项目工具

项目中已经集成了部分工具，编写或修改服务端代码时可以直接使用这些工具：
- 日志工具在 `server/scripts/utility/log_manager.ts`
- 数据库工具在 `server/scripts/sqlite/sqlite_manager.ts`
- LLM 配置与客户端工厂在 `server/scripts/llm_apis/config.ts` 与 `server/scripts/llm_apis/chat.ts`
- Mastra Agent 单例管理器在 `server/scripts/agent_tools/mastra/agent_manager.ts`

## 构建、测试与开发

- 使用 node 进行调试运行，项目自带 node 工具，在 `tools/node-v26.13.1-win-x64/` 下，大多数需要的 npm 包已准备就绪
- `node server/scripts/main.js`：根据 `server/config/main.json` 中的配置启动 HTTP 服务器（及 `/api/poker/rooms` WebSocket 服务、`/api/agent-lab` 与 `/api/llm-chat`）
- 使用 `tsc --noEmit`（配置位于 `server/scripts/tsconfig.json`）验证 TypeScript 代码编译问题，确保没有编译错误
- 可以在 `server/scripts/test/` 下任意建立和修改测试代码，此处建立的测试代码不需要清理（包含使用 `node --test` 运行的 `*.test.js` 游戏与房间测试，以及使用 `tsx` 运行的 `*.ts` 服务端/Mastra/LLM 测试）
- `.bin/` 目录下存放着运行时生成的文件，包括 SQLite 数据库（`aiparadise.sqlite`、`mastra.sqlite`）、日志、上传资源以及 Agent 工作区/测试临时文件

## 编码风格与命名

- 文件名使用小写下划线命名法
- 常量使用大写下划线命名法
- 类型名使用 Pascal Case 命名法
- 其他标识符（方法名，变量名，字段名，参数名等）均使用 camel Case 命名法
- 所有类型、数据结构字段和方法都使用注释
- 尽量不要使用匿名字面常量，请将数字和字符串定义成常量或者写入配置 JSON 文件

## 子 Agent 分工

- 每次接到任务，主 Agent 先判断是否有范围明确、可以独立验证的工作适合委派。
- 对范围明确的非前端编码工作、测试查看情况的工作，优先交给 GPT-6 Luna 子 Agent。分派时写清目标、允许修改的文件范围和验收条件。
- 主 Agent 负责制定计划、协调改动、审查最终 diff，并亲自运行相关测试。涉及 TypeScript 改动时，按本仓库约定运行 `tsc --noEmit`。
- 简单问答、小改动，以及需要反复联动修改同一段代码的任务，由主 Agent 直接处理。
- 排查疑难问题，或者进行架构级梳理和改动，由主 Agent 处理
- 前端 html 和 css 页面不要交给子 Agent，但相关联的后端或逻辑代码编写工作达到一定规模，可以交给子 Agent


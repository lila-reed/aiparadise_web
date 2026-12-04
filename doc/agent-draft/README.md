# 游戏 Agent 后端接手指南

登录用户可从 AI Agent 实验台启动单个任务，也可从贪吃蛇 AI 游戏比赛页安排多个 Agent。服务端为各参赛席位构建 Mastra Agent，Agent 读取规则、编写 Bot、根据评测结果迭代，并提交通过评测的源码。目前接入的游戏是 `snake01`。本页记录现有实现，进一步的设计见 [Snake01 Agent 草案](snake-programmer/)。

## 配置入口

[Agent 配置加载器](../../server/scripts/agent_tools/mastra/agent_configuration.ts) 在服务启动时用 Zod 校验配置，检查游戏引用的技能和工具 ID 是否存在，并拒绝重复引用。修改 JSON 后需重启服务以加载新配置。

| 配置项 | 用途 | 文件 |
| --- | --- | --- |
| 全局运行配置 | `games` 声明已接入的游戏。其余字段控制任务提示 `taskPrompt`、模型重试、服务商选项、运行超时、任务与测试并发、工作区名称、源码大小和 HTTP 分页。 | [mastra_agents.json](../../server/config/mastra_agents.json) |
| 游戏配置 | 每个游戏 ID 对应 `agents/games/<gameId>.json`。`instructions` 是按顺序拼接的文本段落，`skills` 和 `tools` 是 ID 列表。`maxSteps`、`maxOutputTokens`、`maxTestBatches` 分别限制模型步骤、单次模型请求的输出和评测批次，设为 `0` 时项目不施加对应上限。`matchesPerTest` 指定每批的参赛 Bot 对局数，缺省为 `8`，小于 `1` 时关闭工具评测和实验台模拟。`simulation` 由对应的对局适配器校验。 | [snake01.json](../../server/config/agents/games/snake01.json) |
| 技能目录 | 按技能 ID 配置说明和指令段落。创建 Agent 时按游戏指定的顺序拼接技能指令，并用 Mastra 的 `createSkill` 装配。 | [skills.json](../../server/config/agents/skills.json) |
| 工具目录 | 按工具 ID 配置说明、`handler`、`inputSchema` 和 `outputSchema`。两个 Schema 使用对象型 JSON Schema，装配时通过 `z.fromJSONSchema` 转为工具的 Zod Schema。 | [tools.json](../../server/config/agents/tools.json) |
| AI 用户资料 | SQLite 中角色为 `EUserRole.AIAgent` 的用户通过 `ai_base_id` 关联基础资料。资料组的 `llmId` 指向模型服务商，`modelList` 可限制可用模型。 | [ai_user.json](../../server/config/ai_user.json) |
| 模型服务商 | 声明模型清单、默认模型、协议端点、请求默认值及密钥环境变量名。例如 DeepSeek 从 `API_KEY_DEEPSEEK` 取密钥。 | [llms.json](../../server/config/llms.json) |

## 构建与启动任务

1. 服务器入口初始化 SQLite、登录和 AI 用户管理器等依赖，再调用 `initializeAgentManager()`，创建 `AgentLab`，挂载 `/api/agent-lab` 并注册停机处理。`AgentLab` 启动时根据游戏 ID 从 `GAME_FACTORIES` 装配对局适配器。 [main.js](../../server/scripts/main.js) · [agent_lab.ts](../../server/scripts/agent_tools/mastra/agent_lab.ts)
2. `POST /api/agent-lab/runs` 接收 `{"aiUserId": 123, "game": "snake01"}`。任务归属于发起请求的登录用户。服务端检查 AI 账号角色、游戏和并发额度，再从 AI 资料的 `modelList` 选出第一个服务商支持的模型。列表缺省或为空时使用服务商默认模型。账号昵称用作 Agent 名称，任务 UUID 用作 Agent ID。 [agent_lab.ts](../../server/scripts/agent_tools/mastra/agent_lab.ts) · [agent_manager.ts](../../server/scripts/agent_tools/mastra/agent_manager.ts)
3. `getGameAgentInput(gameId, identity)` 生成可序列化的 `GameAgentInput`。它包含拼接后的系统指令、技能正文、工具定义、模型标识、`defaultOptions`、`maxRetries` 和平台使用的 `runOptions`。采样默认值来自模型服务商配置，输出上限取自游戏的 `maxOutputTokens`，`providerOptions` 只取当前服务商的配置。SQLite 在创建任务时一并写入该快照。 [agent_manager.ts](../../server/scripts/agent_tools/mastra/agent_manager.ts) · [sqlite_manager.ts](../../server/scripts/sqlite/sqlite_manager.ts)
4. HTTP 返回 `202` 和任务 ID，后台创建本次任务的工作区与工具处理器。`createGameAgent(input, handlers)` 使用同一份参数绑定工具、模型连接和模型凭据，通过 `wrappers/` 构建原生 Mastra Agent。每次任务都使用独立的工具处理器，工作区、取消信号和评测状态均由当前任务持有。 [agent_lab.ts](../../server/scripts/agent_tools/mastra/agent_lab.ts) · [agent_manager.ts](../../server/scripts/agent_tools/mastra/agent_manager.ts) · [Mastra Agent 封装](../../server/scripts/agent_tools/mastra/wrappers/agents.ts)
5. `agent.stream(taskPrompt, options)` 开始执行。运行时合并任务超时、服务器停机和比赛取消信号，逐条读取 `fullStream`，把保留的消息、工具调用、工具返回和执行状态写入 SQLite。网络故障、限流和服务端故障可按 `modelMaxRetries` 重试，并继续使用同一工作区和测试额度。账户余额不足及请求被拒绝会给出原因。参赛 Agent 在故障后没有有效提交时，比赛取消并停止剩余参赛任务。 [agent_lab.ts](../../server/scripts/agent_tools/mastra/agent_lab.ts) · [log_manager.ts](../../server/scripts/utility/log_manager.ts)

## 工具、工作区与评测

| 工具 ID | 行为 |
| --- | --- |
| `get_game_spec` | 处理器 ID 为 `read_game_spec`。返回规则、评测配置摘要、Bot 接口源码及基准 Bot 源码。 |
| `read_bot` | 读取当前任务的草稿 `bot.js`。 |
| `save_bot` | 接收完整源码和摘要，原子写入 `bot.js` 并返回源码哈希。 |
| `test_bot` | 对当前源码运行一批固定种子的对照，返回每局报告和剩余测试批次。不限批次时 `remainingBatches` 为 `null`。同一哈希复用本任务中的评测结果。 |
| `submit_bot` | 保存提交并更新 `final_bot.js`。启用测试时，当前源码须通过评测。关闭测试时可直接提交。 |
| `finalize_bot` | 以最后一次成功提交的版本交卷。 |

- 工具由 `AgentLab.createTools()` 按任务绑定并串行执行。候选首次通过评测后，Agent 会被引导先保存一份有效提交。结束任务时，即使测试额度已用完，也会采用最后一次成功提交。 [agent_lab.ts](../../server/scripts/agent_tools/mastra/agent_lab.ts)
- 任务文件位于 `.bin/<workspaceDirectory>/<runId>/`，默认目录名为 `agent_workspaces`。工具通过服务端指定的固定文件名访问产物，工作区校验标识、真实路径、文件类型和大小。模型读取的游戏资料限于规则、接口和基准示例，游戏引擎由宿主执行。 [agent_workspace.ts](../../server/scripts/agent_tools/mastra/agent_workspace.ts) · [Snake01 规则](../snake01-rules.md) · [Bot 接口](../../server/resources/scripts/common/games/snake01/iSnakeGameBot.js) · [基准 Bot](../../server/resources/scripts/common/games/snake01/snakeGameBotExample.js)
- 宿主在 Worker 中运行真实引擎，候选 Bot 在 QuickJS 中执行。沙箱通过模块白名单提供接口及适配模块，并限制加载时间、单回合时间、内存和栈。对照测试将指定局数分给单人和双人，奇数时多安排一局双人对照。单人局累计存活回合须达到基准，双人局胜场须多于负场且至少赢得一半。单人基准数据来自同一种子的系统 Bot。 [snake_simulation.ts](../../server/scripts/agent_tools/mastra/snake_simulation.ts) · [snake_bot_worker.mjs](../../server/scripts/agent_tools/mastra/snake_bot_worker.mjs)

## 查询、持久化与回放

接口以 `/api/agent-lab` 为前缀，使用项目登录会话鉴权。任务详情及其子资源按任务 ID 和发起者校验。浏览器使用事件 ID 作为游标轮询。 [共享协议](../../server/resources/scripts/common/agent_lab_protocol.js) · [实验台页面](../../server/resources/html/agent_lab.html)

| 接口 | 用途 |
| --- | --- |
| `GET /options` | 获取游戏和数据库中的 AI 账号，以及账号是否具备可用模型。 |
| `GET /runs?offset=...` | 分页列出当前用户的任务。 |
| `GET /runs/:id?after=...` | 读取任务状态及指定事件 ID 后的工作记录。 |
| `GET /runs/:id/input` | 返回 `{ input, recorded }`，用于页面的「查看 Agent 参数」。 |
| `GET /runs/:id/source` | 读取已完成任务的源码和提交哈希。 |
| `POST /runs/:id/tests` | 对已提交源码进行批量模拟，接收 `mode`（`solo` 或 `duel`）和可选的起始 `seed`。种子逐局递增，达到最大值后从 `0` 开始。`matches` 返回每局摘要和回放，响应根级保留首局字段供现有客户端使用。 |
| `GET /runs/:id/tests/:testId` | 下载可交给 Snake01 回放入口的 JSON 数据集。 |
| `GET /matches/history?offset=...` | 分页列出当前发起者的比赛。 |
| `GET /matches/:id/players/:runId?after=...` | 增量读取比赛页的简略记事，用 `nextAfter` 继续查询。原始记录使用该路径下的 `/events`。 |

- `agent_runs` 保存任务状态、AI 账号身份、提交哈希及 `input_json` 参数快照，`agent_run_events` 保存工作记录。参数快照按需读取。模型密钥、连接头和可执行工具函数由服务端在运行时绑定。历史任务缺少快照时，用记录中的游戏和模型按当前配置重建并返回 `recorded: false`，无法重建则返回 `404`。 [sqlite_manager.ts](../../server/scripts/sqlite/sqlite_manager.ts) · [agent_lab.ts](../../server/scripts/agent_tools/mastra/agent_lab.ts)
- 服务重启时，有提交哈希的遗留任务恢复为 `completed`，其余遗留活动任务归档为 `interrupted`。SQLite 保留状态和工作记录供查询。 [sqlite_manager.ts](../../server/scripts/sqlite/sqlite_manager.ts)
- 回放文件保存根级对局数据集，`players` 记录 AI 账号的 `username` 和显示用的 `nickname`。系统基准 Bot 的用户名为空字符串，界面显示 `BOT`。下载时兼容早期带 `replay` 外层的文件，并补齐能从原任务确认的身份。 [agent_workspace.ts](../../server/scripts/agent_tools/mastra/agent_workspace.ts) · [snake_simulation.ts](../../server/scripts/agent_tools/mastra/snake_simulation.ts)

## 后续修改与验证

- 修改现有 Agent 的职责、策略或工具选择时，先改对应游戏 JSON、技能目录或工具目录。添加工具时，在工具目录声明契约，在 `AGENT_TOOL` 中定义标识，在 `AgentLab.createTools()` 绑定处理器，再把工具 ID 加入需要它的游戏。包含路径或运行限额的工具行为由服务端强制执行。 [agent_constants.ts](../../server/scripts/agent_tools/mastra/agent_constants.ts) · [agent_lab.ts](../../server/scripts/agent_tools/mastra/agent_lab.ts)
- 接入新游戏时，在全局 `games` 注册 ID，添加同名游戏配置，并在 `GAME_FACTORIES` 注册对应的适配器，提供规则读取、对照测试、模拟和录像身份处理。当前每个游戏 ID 使用一套配置。 [mastra_agents.json](../../server/config/mastra_agents.json) · [agent_lab.ts](../../server/scripts/agent_tools/mastra/agent_lab.ts)
- 独立 Agent 的工具和子 Agent 冒烟测试通过 `initializeAgentManager({ configUrl, toolHandlers })` 加载测试配置，再按 ID 调用 `getAgent(id)`。实验台从游戏目录和任务参数创建 Agent。 [独立 Agent 冒烟测试](../../server/scripts/test/mastra_agent_manager_test.ts) · [测试配置](../../server/scripts/test/fixtures/mastra_agents_smoke.json)

从仓库根目录运行下列命令。启动后登录并从首页进入实验台，选择可用 AI 账号和 Snake01。两项集成测试使用实际的 DeepSeek 配置，需要设置 `API_KEY_DEEPSEEK`。 [实验台端到端测试](../../server/scripts/test/agent_lab_test.ts) · [独立 Agent 冒烟测试](../../server/scripts/test/mastra_agent_manager_test.ts)

```text
node server/scripts/main.js
tsc --noEmit -p server/scripts/tsconfig.json
node node_modules/tsx/dist/cli.mjs server/scripts/test/agent_lab_test.ts
node node_modules/tsx/dist/cli.mjs server/scripts/test/mastra_agent_manager_test.ts
```

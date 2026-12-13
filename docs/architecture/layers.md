# 源码分层与调用链

仓库包含一个 CLI 主程序和 19 个工作区包。主程序有两条常用入口，交互终端直接消费 `query()` 的事件，无界面模式通过 `QueryEngine` 将同一批事件转换成 SDK 消息。改动影响两种模式的回合规则时，先看 `src/core/query/`。只影响展示或输出格式时，分别查 `src/screens/` 和 `src/query/sdkMessages.ts`。

目前有三处专门的分层目录。入口、显示、协议处理和依赖装配分布在原有模块中。仓库没有统一的 `src/interface/` 目录。下文分别说明现有调用关系、依赖检查的适用范围和后续迁移建议。

## 依赖方向与状态归属

| 位置 | 当前责任 | 与外部的联系 |
| --- | --- | --- |
| `src/core/` | 定义 `Result`、时钟与标识符等端口，计算回合推进、重试、限额、焦点、取消目标和消息显示规则 | 只根据传入数据决策。返回下一状态或判定结果，不读写会话存储 |
| `src/application/` | 编排路径解析、消息投影、队列认领、记录写入和会话恢复顺序 | 运行时依赖核心规则。通过参数取得操作。部分类型仍来自旧消息结构及 SDK，例如 `messageProjection.ts` 中的 `ToolUseBlock` |
| `src/infrastructure/` | `runtime/nodeRuntime.ts` 实现 `RuntimePorts`，提供时间、UUID、工作目录、路径规范化与内部环境判断 | 直接访问 Node 和进程环境，复用 `src/utils/crypto.ts` 的 UUID 兼容实现。模型、存储和终端适配器仍分布在目录外 |
| `packages/agent-tools/` | 通用工具契约、按名称查找、候选工具选择与合并 | 包内算法不依赖 CLI 运行时。宿主负责注入具体工具、权限与上下文 |
| `src/bootstrap/`、`src/query/`、`src/screens/`、`src/cli/` 等 | 创建实例，连接旧服务，处理会话、协议和界面副作用 | 这些模块仍可直接访问具体实现。部分文件同时承担编排和适配职责 |

这里的端口指调用方需要的一组操作。例如 `resolveProjectDirectory` 只接收 `RuntimePorts` 中的 `currentDirectory` 和 `canonicalize`。路径解析失败时沿用原目录，并对非空结果做 NFC 规范化。测试可以替换这两个函数，无需切换进程目录。

状态有不同的生命周期。引入新字段前应先确定谁创建、更新和释放它。

| 生命周期 | 持有者 | 使用限制 |
| --- | --- | --- |
| 进程内默认会话 | `bootstrap/state.ts` 用 `nodeRuntime` 和设置缓存重置函数创建 `createSessionStore` | 身份、计费、遥测、交互、模型、配置、任务和钩子共享同一个 `SessionState`。工厂允许单独创建实例，旧导出仍指向默认实例 |
| 应用视图 | `state/AppStateStore.ts`、`state/store.ts` 和 `state/AppState.tsx` | 维护界面与运行任务所需的可观察状态。无界面调用方提供读取与更新函数 |
| 对话 | `QueryEngine` 的消息数组、文件读取缓存、取消控制器，或 REPL 持有的消息与交互状态 | `ask()` 每次创建引擎，调用方提供可复用的消息数组，文件缓存通过 `finally` 写回。独立引擎仍会读取默认会话身份 |
| 一次提交 | `TurnTranscript`、`TurnQueue`、`TurnProgress` | 区分对话消息、提交快照、已认领命令和可重试状态。工具执行后的下一轮与同一请求的恢复使用不同计数规则 |

## 从启动到一次回答

下图表示本地默认命令的调用顺序。版本查询、部分子命令、远程连接和独立服务器有各自入口。

```mermaid
flowchart TD
  Entry["entrypoints/cli.tsx"] --> Main["main.tsx 和 setup.ts"]
  Main --> Repl["launchRepl 和 REPL.tsx"]
  Main --> Print["cli/print.ts 的 runHeadless"]
  Print --> Engine["ask 和 QueryEngine.submitMessage"]
  Repl --> Query["query.ts"]
  Engine --> Query
  Query --> Prepare["prepareRequest"]
  Prepare --> Stream["streamModel"]
  Stream --> Choice{"有工具调用块吗"}
  Choice -->|有| Tools["runToolTurn"]
  Choice -->|无| Finish["finishTurn"]
  Tools --> Next{"继续吗"}
  Finish --> Next
  Next -->|是| Prepare
  Next -->|否| Done["结束并清理"]
```

1. **启动。** `entrypoints/runtime.ts` 提供构建宏回退、环境和交互流设置。`entrypoints/cli.tsx` 先处理版本等快速路径，常规路径再加载 `main.tsx`。命令注册在 `cli/registration/`，默认命令执行初始化和项目设置。工作树切换可能改变当前目录，依赖最终目录的服务需在设置完成后解析。
2. **提交。** 交互模式通过 `replLauncher.tsx` 启动 `screens/REPL.tsx`。无界面模式通过 `cli/print.ts` 调用 `QueryEngine.ts` 中的 `ask()`，由 `submitMessage()` 准备输入、工具上下文与记录。可在引擎配置或查询参数中传入 `QueryDeps`，替换模型调用、两种上下文压缩和 UUID 生成。其他服务仍由宿主绑定。
3. **准备请求。** `query.ts` 建立本次查询的队列和追踪上下文。`query/prepareRequest.ts` 处理消息窗口和压缩，`application/query/messageProjection.ts` 分离模型输入与观察者消息，避免将原始工具负载和兼容字段写回提示词。
4. **请求模型。** `query/streamModel.ts` 调用注入的 `callModel`。生产配置见 `query/deps.ts`，指向 `services/api/claude.ts` 的 `queryModelWithStreaming`。`services/api/providerRouter.ts` 按需加载 OpenAI、Gemini、Grok 适配器。第一方、Bedrock、Vertex 和 Foundry 走原生 SDK 请求路径。协议转换和部分共享类型来自 `@ant/model-provider`。
5. **处理工具。** 判断依据是响应中的 `tool_use` 内容块。启用流式执行时，`StreamingToolExecutor` 可提前接收工具，`query/toolTurn.ts` 再消费剩余结果。否则由 `services/tools/toolOrchestration.ts` 的 `runTools` 调度。两条路径均使用宿主的工具执行与权限处理。工具结果、附件和已认领的命令进入后续请求。
6. **决定是否继续。** 无工具调用时，`query/finishTurn.ts` 处理可恢复错误、停止钩子与令牌预算。`core/query/turnPolicy.ts` 决定重试状态和计数。请求准备和流处理也可以提前返回终止原因。生成器在 `finally` 中结算已认领的任务并清理追踪，只有正常完成才继续发送完成通知。
7. **输出。** REPL 根据事件更新显示。引擎侧由 `query/streamUsage.ts` 汇总用量，`core/query/limits.ts` 判定费用和结构化输出重试上限，`query/sdkResult.ts` 生成结果。流式回退产生的 `tombstone` 按 UUID 清除失效的助手消息。启用持久化时会等待后台写入完成并请求删除本地记录，已发给外部消费者的事件无法撤回。

### 其他关键调用链

- **恢复对话。** `screens/repl/sessionResume.ts` 的 `resumeFromLog` 将具体操作交给 `application/repl/resume.ts`。先读取目标费用，再保存当前费用，随后切换会话并恢复元数据。分叉保留现有工作树，恢复原对话则接管目标工作树并恢复工具结果替换索引。最后更新显示。中途出错时，已执行的外部操作并无统一事务回滚。
- **装配工具。** `src/tools.ts` 组装内置工具与外部工具，调用 `agent-tools` 的选择及合并函数。`src/Tool.ts` 仍定义宿主上下文与构建函数。`services/mcp/client.ts` 连接外部 MCP 服务，`entrypoints/mcp.ts` 则把本地工具作为 MCP 服务通过标准输入输出暴露给客户端。
- **工作流。** 启用对应构建特性时，`workflow/wiring.ts` 将引擎描述符包装为宿主工具。首次调用才通过 `workflow/service.ts` 取得端口，避免在启动阶段过早读取项目目录。执行进度、后端、持久化和权限界面留在 `src/workflow/`。

## 主程序模块索引

以下名称相对 `src/`。同名文件和目录分列职责，防止把依赖引到错误的模块。

| 模块 | 主要职责和边界 |
| --- | --- |
| `core/`、`application/`、`infrastructure/` | 规则与端口、用例编排、运行时实现，具体边界见首表 |
| `entrypoints/`、`main.tsx`、`setup.ts`、`cli/` | 进程入口、SDK 协议类型、启动装配、参数与子命令、非交互输入输出及传输 |
| `bootstrap/`、`state/`、`projectOnboardingState.ts` | 默认会话及分组状态、可订阅的应用状态、项目引导步骤 |
| `query.ts`、`query/`、`QueryEngine.ts` | 回合生成器、请求各阶段和协议转换、SDK 会话门面 |
| `Tool.ts`、`tools.ts`、`Task.ts`、`tasks.ts`、`tasks/` | 工具与任务的宿主契约、注册表、本地进程、子代理及远程任务实现 |
| `commands.ts`、`commands/` | 会话中的命令注册与具体处理器，含交互式命令。进程参数由 `cli/` 处理 |
| `plugins/`、`skills/`、`modes/`、`outputStyles/` | 内置插件、技能发现、角色模式、输出风格加载。外部插件加载还涉及 `utils/plugins/` |
| `context.ts`、`memdir/`、`history.ts` | 生成用户与系统上下文、检索项目和团队记忆、维护输入历史。对话 JSONL 由 `utils/sessionStorage.ts` 处理 |
| `cost-tracker.ts`、`costHook.ts` | 费用汇总及保存、交互界面退出时的费用展示与保存钩子 |
| `replLauncher.tsx`、`screens/`、`components/`、`dialogLaunchers.tsx`、`interactiveHelpers.tsx` | 启动交互终端、页面与记录浏览、Ink 组件、对话框和交互辅助 |
| `context/`、`hooks/`、`keybindings/`、`vim/` | React 上下文、交互与权限钩子、快捷键解析、Vim 编辑行为。`context/` 与根目录的 `context.ts` 各有用途 |
| `buddy/`、`voice/`、`moreright/` | 终端伴侣、语音功能开关、外部构建保留的兼容钩子。录音和转写服务位于 `services/` |
| `assistant/`、`coordinator/`、`proactive/`、`jobs/`、`daemon/` | 助手会话选择与团队设置、协调者与工作代理、主动调度、作业状态、后台进程管理 |
| `workflow/` | 工作流引擎的宿主适配、注册、存储、事件与面板 |
| `bridge/`、`remote/`、`server/`、`ssh/`、`upstreamproxy/` | 远程桥接、会话客户端、直接连接、SSH 会话及容器网络代理。`server/server.ts` 保留占位实现，独立远控服务在工作区包中 |
| `services/` | API 与登录、MCP 与 LSP、工具执行、上下文压缩、会话记忆、遥测及其他集成。目录内也有 React 钩子和组件 |
| `utils/`、`native-ts/`、`migrations/` | 通用算法、文件与配置、权限、进程及会话存储等旧实现，TypeScript 文件索引、设置迁移。导入 `utils/` 前需检查初始化副作用 |
| `types/`、`schemas/`、`constants/` | 共享类型、声明与生成文件、钩子校验、产品及协议常量。部分模块有运行时代码 |
| `__tests__/` | 根模块行为和跨模块边界测试。各子目录另有就近测试，跨进程验收见仓库根目录的 `tests/e2e/` |

## 19 个工作区包

包名由各自的 `package.json` 决定，目录相对 `packages/`。根项目不计入包数。`tsconfig.json` 将部分包名直接映射到源码，所以工作区安装关系不能单独证明运行时隔离。

### 工具、模型与渲染

| 目录 | 包名 | 职责与接入点 |
| --- | --- | --- |
| `agent-tools/` | `@claude-code-best/agent-tools` | 工具契约、查找、筛选与合并，供 `src/Tool.ts` 和 `src/tools.ts` 使用 |
| `builtin-tools/` | `@claude-code-best/builtin-tools` | 内置工具的实现、提示词和部分展示逻辑。文件读取等工具仍反向导入宿主的工具构建器和文件工具函数 |
| `mcp-client/` | `@claude-code-best/mcp-client` | MCP 配置、传输、发现、调用与连接管理。宿主客户端复用部分工具函数，仍有独立的连接逻辑 |
| `workflow-engine/` | `@claude-code-best/workflow-engine` | 脚本编排、并发、预算、日志与代理适配器契约，由 `src/workflow/` 提供宿主操作 |
| `@ant/model-provider/` | `@ant/model-provider` | 共享模型类型、用量、协议转换、流适配和错误工具。主程序请求路由仍在 `src/services/api/` |
| `@ant/ink/` | `@anthropic/ink` | React 终端渲染器、布局、文本和输入组件，由交互页面及工具展示使用。导入名与目录前缀不同 |

### 通道与独立服务

| 目录 | 包名 | 职责与接入点 |
| --- | --- | --- |
| `weixin/` | `@claude-code-best/weixin` | 微信通道、消息和媒体处理，CLI 入口按需加载 `handleWeixinCli` |
| `@ant/claude-for-chrome-mcp/` | `@ant/claude-for-chrome-mcp` | 浏览器工具定义、扩展桥接与 MCP 服务，宿主装配见 `src/utils/claudeInChrome/` |
| `acp-link/` | `acp-link` | 独立 WebSocket 与 ACP 代理，含连接管理和远控上游接入，源码入口为包内 `src/server.ts` |
| `remote-control-server/` | `@anthropic/remote-control-server` | Bun 与 Hono 远控服务，管理会话、事件和 WebSocket。包内 `web/` 为独立构建的 React 前端 |
| `cloud-artifacts/` | `cloud-artifacts` | 独立部署的 Cloudflare Worker，用 R2 存取 HTML 产物。入口为包内 `src/index.ts` |

### 平台能力

| 目录 | 包名 | 职责与接入点 |
| --- | --- | --- |
| `@ant/computer-use-mcp/` | `@ant/computer-use-mcp` | 桌面操作工具、执行器与授权契约，宿主适配位于 `src/utils/computerUse/` |
| `@ant/computer-use-input/` | `@ant/computer-use-input` | 按平台加载键盘和鼠标输入后端，由 `inputLoader.ts` 接入 |
| `@ant/computer-use-swift/` | `@ant/computer-use-swift` | 屏幕、窗口、应用和截图后端，由 `swiftLoader.ts` 接入。具体能力取决于平台和可用后端 |
| `audio-capture-napi/` | `audio-capture-napi` | 原生录音模块加载，由 `src/services/voice.ts` 按需导入 |
| `image-processor-napi/` | `image-processor-napi` | 图片处理和剪贴板图像访问，由粘贴功能及文件读取工具调用 |
| `color-diff-napi/` | `color-diff-napi` | 以 TypeScript 实现代码着色和差异渲染兼容接口，供 `StructuredDiff` 等组件使用 |
| `modifiers-napi/` | `modifiers-napi` | 修饰键状态查询，宿主入口为 `src/utils/modifiers.ts` |
| `url-handler-napi/` | `url-handler-napi` | 从环境变量或启动参数读取深层链接快照，供 `src/utils/deepLink/` 使用。该实现不会持续监听系统事件 |

## 如何验证边界

在仓库根目录执行以下命令。第一条只运行架构检查，第二条还生成供复核的文件。

```sh
bun run check:architecture
bun run check:architecture --out artifacts/architecture
```

扫描入口为 `scripts/architecture/check.ts`，直接运行时依赖的判定见 `scripts/architecture/graph.ts`。各目录的限制强度不同。

| 导入方 | 运行时导入规则 |
| --- | --- |
| `src/core/` | 只允许核心目录内部引用 |
| `src/application/` | 允许应用目录内部引用及 `src/core/` |
| `src/infrastructure/` | 允许基础设施目录内部引用、`src/core/`、`node:` 内建模块和 `src/utils/crypto.ts` |
| `packages/agent-tools/` | 只允许本包内部引用 |
| `src/bootstrap/` | 禁止直接导入 React、Ink，以及 `src/` 下的 `screens/`、`components/`、`commands/`、`hooks/`、`cli/`、`services/`、`tools/` 子目录。其余位置仍需审查间接依赖 |

检查器使用 TypeScript 语法树区分静态导入与再导出、纯类型引用、动态导入和 `require`。受限目录中的产品代码不能引用测试实现，也不能使用无法静态确定路径的导入。纯类型引用单独记录，仍会影响类型演进。检查器还会报告产品目录内同名的 JS 与 TS 入口。

循环统计只使用产品代码中已解析的内部静态运行时依赖。相互可达的一组模块记为一个强连通分量，单文件自引用也计入。一个分量可以包含多条循环路径。涉及受限模块的循环会导致检查失败，其余循环留在报告中供后续排查。动态导入和 `require` 虽然受直接依赖规则约束，但未计入这项循环统计。

| 报告 | 复核用途 |
| --- | --- |
| `modules.csv` | 根据 `owner` 和 `scope` 定位模块归属与用途，查看显式 `any` 和各类引用次数 |
| `edges.csv` | 通过 `from`、`line`、`kind` 追溯导入。`resolvedInternalPath` 为空时可能是外部依赖，也可能是扫描器未解析的路径 |
| `summary.json` | 检查 `errors`，对比 `metrics` 中的循环组数、涉及文件数和最大组规模，再从 `groups` 查阅成员 |

交付包内的本次报告位于 `verification/after/`。类型检查使用 `bun run typecheck`。验证查询状态机可执行 `bun test --isolate src/query/__tests__ src/__tests__/queryAutonomyProviderBoundary.test.ts`。跨进程回归使用 `bun run test:e2e`，视觉对比使用 `bun run test:visual`。运行条件、固定基线和覆盖范围见 [端到端与视觉验收](../../tests/e2e/README.md)。

## 依赖回归检查

本次扫描中，查询和状态目录已经退出静态循环。主程序、SDK、MCP 和交互界面在创建工具上下文时提供 `runQuery`，子任务沿上下文继承该函数。直接创建内部 `ToolUseContext` 的代码也需要提供它。启动预取通过参数注入 Bedrock 模型加载函数，模型目录无需再由认证模块导入。受管设置审批改用 TypeScript 实现，交互拒绝或渲染失败会阻止替换设置。

`scripts/architecture/knownCycles.json` 记录了本次遗留的强连通分量。检查器允许分量缩小或拆开，拒绝超出清单的新增成员和不同组的合并。即便在清单内，受限模块、`src/query.ts`、`src/query/` 与 `src/state/` 也不可参与循环。后续移除循环时，应同步删掉清单中相应的条目。该检查不能发现已有分量内部新增加的路径。

独立调用 `slowOperations` 时，诊断数据仍被记录。只有初始化了 `debug` 适配器的进程才会同时写出调试日志。CLI 已完成此连接。

## 剩余耦合与迁移顺序

| 风险 | 下一步改动与验证 |
| --- | --- |
| 默认会话、目录、设置与计费仍可通过进程级接口访问。多个引擎实例可能共享身份或缓存 | 优先让会话消费者接收明确的 store，以两个会话交错提交、恢复和取消验证隔离性 |
| `builtin-tools` 反向依赖宿主，`tools.ts` 又导入具体工具。模块加载顺序会影响注册和初始化 | 从一个工具的最小文件、权限与日志接口开始迁移。验证工具筛选、授权、拒绝和结果配对，然后再移除对应回引 |
| `services/api/` 与模型包、`services/mcp/` 与客户端包存在职责重叠。协议修正容易只作用于一条路径 | 按协议逐项对照请求、流分段、工具参数和错误事件，确认宿主与包的行为一致后再合并实现 |
| `main.tsx`、`cli/print.ts`、`screens/REPL.tsx` 仍承担较多装配和状态更新 | 先提取可独立测试的判断，再迁移带副作用的操作。分别复核帮助输出、非交互事件顺序、终端焦点和恢复会话 |
| 流式回退的清理跨内存与磁盘，现有本地删除接口只提供尽力删除。中断、文件过大或写入失败时可能留下旧片段 | 保留双轮 SDK 回归测试，继续补充大文件、跨进程恢复和异常写入场景。外部已消费的流消息另需协议支持 |
| 可选构建特性、平台后端、占位模块和独立服务存在运行环境差异 | 在目标系统单独验证原生模块加载和真实服务连接。当前视觉基线覆盖固定终端和模拟网络的 Web 场景，无法替代各平台及真实账号的集成测试 |

# 端到端与视觉验收

基线取自上游 `efa7c233034f23105951bcdfc6faa56334058f41` 的独立检出目录。命令输出、PTY 的 ANSI 帧以及 Web 截图位于 `fixtures/`。常规测试仅读取这些文件。

## 执行

在项目根目录执行。测试使用默认构建开关，建议在干净的 Linux 环境运行。完整回归需要支持 Bun.Terminal 的 Bun 和可执行的 Chromium。参考环境使用 Bun 1.4.5、Node.js 24、Playwright Core 1.62.1、Chromium 143.0.7499.0（@sparticuz/chromium 143.0.4）和系统字体。浏览器版本、字体或平台变化可能导致像素差异。

```sh
bun install --frozen-lockfile
bunx tsc -p tests/e2e
bun run test:e2e
CHROMIUM_PATH=/path/to/chromium bun run test:visual
```

`test:e2e` 重新构建 CLI 并执行进程测试。`test:visual` 包含前述 CLI 测试、Web 构建及像素对比。已完成构建和进程测试后，可单独执行 `CHROMIUM_PATH=/path/to/chromium bun tests/e2e/pixels.ts`。未设置路径时依次使用系统 chromium 与 Playwright 的默认安装路径。Windows 上跳过 PTY 测试，完整像素验收请在 Linux 上执行。

## 验收范围

| 场景 | 核对内容 |
| --- | --- |
| CLI | 使用 Bun 和 Node.js 分别启动对应入口，逐项对比原版 Bun 的版本、主帮助、MCP 帮助、认证帮助、空项目深度状态全部输出。统一 CRLF 和行尾空格。错误参数需要非零退出码并写入 stderr。 |
| Agent | 子进程连接本地 HTTP 服务。模拟模型返回 SSE，检查真实 Read 工具能读到随机文件内容，禁用 Read 后后续请求不包含该内容，并验证 OpenAI 兼容协议分段输出。 |
| Gemini 与 Grok | 验证实际子进程发出的 POST 请求路径和消息转换。回环服务将 UTF-8 汉字拆入两次发送，检查最终 SSE 文本能完整还原。 |
| 交互终端 | 100 × 40 PTY 启动真实 CLI，依次输入下方向键、回车、下方向键。使用 xterm 还原四帧，按行对比文字、位置和样式，再对比 Chromium 渲染的 PNG。忽略 Ink 第一帧之前的系统诊断。 |
| 会话记录 | 使用临时配置与本地模型回复，在真实 PTY 主输入框发言，以 Ctrl+O 查看记录，搜索并定位唯一结果，退出再进入确认搜索状态清空。此流程按可见文字和键盘操作验证。 |
| 受管设置 | 在独立 PTY 中运行源码测试入口。审批框只显示配置键名，分别用回车确认和 Esc 拒绝，验证原有 Ink 会话均可恢复。 |
| Web | 桌面浅色 1440 × 900 与移动暗色 390 × 844。打开仪表板、填写并取消新会话、添加模拟令牌、切换令牌并验证重载请求、加载历史和两条 SSE 消息，最后验证浏览器返回。 |
| 像素 | 每对截图需尺寸相同且每个 RGBA 像素完全相同。所有场景均关闭 CSS 动画、过渡和插入光标，并固定设备像素比为 1。 |

Web 使用真实构建后的 React 应用，网络请求由 Playwright 拦截并返回固定数据。外部字体请求也被拦截。测试使用临时 HOME、配置目录和演示令牌，不执行真实 OAuth、云端计费请求或生产 RCS 服务连接。像素报告中的终端图来自 ANSI 回放。移动测试使用 Chromium 的窄视口。

## 结果与复核

`artifacts/e2e/commands.html`、`commands-node.html` 与 `onboarding.html` 分别对照 Bun、Node.js 非交互输出与终端界面。`pixels.html`、`pixels.json` 和 `pixels/` 保存并排截图、差异像素数及 PNG 的 SHA-256。报告与图片目录应一并保留。

复核上游基线时，在另一个目录检出上述提交，安装依赖，分别执行根目录 `bun run build` 和 `bun run --cwd packages/remote-control-server build:web`。以下命令会覆盖当前检出的基线，建议在源代码副本上执行并检查差异。

```sh
bun tests/e2e/record.ts ../reference/dist/cli.js
CHROMIUM_PATH=/path/to/chromium bun tests/e2e/pixels.ts --record-web ../reference
```

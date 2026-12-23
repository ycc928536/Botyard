# Botyard

> 本地桌面多智能体工作台，支持 Claude Agent SDK 与 Codex CLI 双引擎驱动编码与协作任务。

Botyard 是一个面向真实本地代码库的桌面工作台，将模型配置、权限审批、多 Bot 协作、Git Worktree 隔离开发、长期记忆与代码审阅整合在同一界面中：

- **双执行引擎**：支持在 **Claude Agent SDK** 与本机 **Codex CLI** 之间切换，也可为不同 Bot 独立指定引擎与模型。
- **多 Bot 群聊与自主协作**：支持自定义角色、系统提示词、独立记忆与技能；支持协调员自动分工、成员 `@` 交接、并行开发、交叉审查以及基于真实 Git Diff 和编译/测试的自动验收。
- **模型可用性与自动切换**：支持多供应商配置、一键连接检测与故障自动切换（余额不足、限流、认证/模型异常或服务不可达时，在尚未输出或调用工具前自动切至备用配置）。
- **持续执行与中断恢复**：支持任务中心、任务级检查点快照，以及应用重启、网络中断或模型报错后的断点续做。
- **代码变更审阅与回滚**：内置双行号彩色 Unified Diff 审阅视图、多文件快速切换、手动刷新、按文件单独撤销与整轮检查点回退。

核心原则：**真实运行时优先**。所有执行均调用真实 SDK / CLI 运行时与本地 Git 仓库，不返回模拟输出；模型、端点、凭证、工具、权限和工作目录均对用户透明可控。

## 核心功能

- **运行中直接发送与消息队列**
  - **Claude SDK 单聊**：运行中按 `Enter` 可直接向当前会话注入补充要求，无需中断重来；按 `⌘ / Ctrl + Enter` 或点击「打断并发送」立即切换请求。
  - **Codex CLI / 群聊**：运行中按 `Enter` 进入待发送队列，支持行内编辑、上移、移除与一键发送。
- **普通对话**
  - 不打开项目也能直接聊天；之后可以把对话关联到项目。
  - 支持粘贴图片。Claude SDK 引擎下，没有关联项目或只能对话时图片会直接发给模型（最多 4 张，HEIC 或过大的图片先转成 JPEG）；其他情况发送文件路径。
  - 历史较长时，较早的内容会调用一次模型总结成摘要（总结失败时改为摘录每条开头），并在对话里提示。
- **权限与危险命令确认**
  - 可选默认审批、自动接受编辑、计划模式、不询问、自动判断、跳过权限。
  - 在「自动接受编辑」和「自动判断」下，删除文件、丢弃改动或历史、推送或发布、管理员权限、影响系统或其他程序、直接运行下载脚本这几类 Bash 命令仍会先询问。这是防误操作的检查，不是沙箱，脚本内部的操作看不到。
- **模型管理与自动降级**
  - 支持多组模型配置（官方端点或兼容 Anthropic 协议的第三方端点）、推理强度设置与一键「测试连接」。
  - 可为配置绑定独立备用配置（默认关闭）；仅在主模型尚未输出文本或调用工具前发生服务故障时切换一次，且不跨供应商传递密钥与会话 ID。
- **多 Bot 独立配置与群聊协作**
  - 每个 Bot 可独立配置执行引擎（Claude SDK / Codex CLI）、模型配置、操作权限、外部 MCP 工具、上下文限制、预算上限、角色提示词、长期记忆与 Skills。
  - 群聊支持共享目录或 **Git Worktree 隔离并行开发**，合并前提供 Diff 检查与人工确认，验收失败支持自动返工。
- **代码变更审阅与回滚**
  - 变更卡片支持双行号红绿着色 Diff 预览、上下文件切换、折叠与手动刷新。
  - 独立任务工作树支持 **按文件单独撤销** 以及 **本轮检查点回退**（同时覆盖 Claude SDK 与 Codex CLI 隔离任务），主目录共享模式默认保护未提交改动不被一键覆盖。
- **任务中心与中断恢复**
  - 统一查看等待审批、排队、运行和历史任务，支持停止、重试、跳转审批与系统通知。
  - 单聊与群聊任务异常中断或重启后，可在原会话或任务中心点击「从中断处继续」恢复执行。
- **长期记忆、Skills 与 MCP**
  - 自动沉淀用户偏好、项目约定、排错经验与团队决策，支持按项目隔离、去重、复核提醒及批量管理。
  - 内置 MCP 服务器管理、连接检测与按 Bot 独立授权；自动列出个人、项目和 Bot 的本地 Skills，可按需启用。
  - 随应用自带 7 项技能，不需要联网安装。方法类 6 项：系统化排错、先写测试、完成前验证、需求澄清、写实施计划、会议纪要与周报；工具类 1 项：前端界面设计。Excel、Word、PPT、PDF、网页应用测试可以从技能市场安装。
  - 每个机器人在设置里单独勾选要用的技能，各机器人模板带有默认勾选。普通对话关联项目后可以使用全部（受「Skills」模式控制）；没有关联项目或只能对话时只能用方法类，最多 3 个。「Skills」设为关闭时都不生效；Codex 引擎不使用这些技能。
  - 来源与许可：Excel、Word、PPT、PDF、网页应用测试、前端界面设计取自 [anthropics/skills](https://github.com/anthropics/skills)（提交 `c82f95bc9d46`，Apache-2.0，各目录内附 `LICENSE.txt`）；系统化排错、先写测试、完成前验证、需求澄清、写实施计划改编自 [obra/superpowers](https://github.com/obra/superpowers)（MIT）；会议纪要与周报为 Botyard 编写。
  - 在「设置 → 扩展 → Skills 技能 → 技能市场」浏览官方仓库 [anthropics/skills](https://github.com/anthropics/skills)，只接这一个来源。安装前显示全部文件、脚本和许可，确认后按所看到的提交逐个下载并校验，不需要 Git。
  - 可以装到个人目录（`~/.claude/skills`，Claude Code 也会使用）或当前项目（`.claude/skills`），不覆盖同名目录。
  - 卸载时，没有改动过的技能直接删除；改动过的整个移到 `~/.agentmatrix/removed-skills/`，这些备份不会自动删除。
  - 不支持更新（先卸载再安装），也不会安装技能依赖的 Python、Node 包或其他软件。
  - 在启用工具的 Claude SDK 单聊输入框开头键入 `/`，按名称或说明筛选本地技能。用方向键选择，回车或 Tab 补全，添加任务说明后发送。
- **全文搜索、分支与上下文管理**
  - 侧栏支持全文搜索消息、工具记录、代码、附件与变更路径，并可从任意消息创建分支。
  - 输入框旁实时展示上下文用量，支持压缩与清空；项目级约定可直接写入根目录 `CLAUDE.md`。
  - Claude SDK 自动压缩上下文时，对话里会显示提示；带独立策略的 Bot 只带了部分历史时也会提示。Codex 引擎和群聊目前没有这类提示。
- **分享与文件预览**
  - 聊天记录可导出为 Markdown 或 PDF，只包含消息正文和发言人，分享前请自行检查敏感信息。
  - 对话里引用的文件可以在右侧面板预览。
- **外观**
  - 浅色、深色或跟随系统，多套配色（含豆绿、米黄两款护眼主题）。
  - 可选字体、整体缩放和文字调细。

## 技术架构

```text
React 桌面 UI (apps/desktop)
  -> AgentClient / CodexClient
  -> Tauri 命令桥 (src-tauri)
  -> TypeScript Sidecar (apps/agent-sidecar) / 本地 Codex CLI
  -> Claude Agent SDK query() / codex exec
  -> 归一化 NDJSON 事件流
  -> React 运行态与 SQLite / 系统钥匙串持久化
```

仓库采用 pnpm monorepo 结构：

| 路径 | 说明 |
|------|------|
| `apps/desktop` | React + Vite 前端（Tauri WebView） |
| `apps/agent-sidecar` | TypeScript sidecar，封装 Claude Agent SDK 与内置 MCP 工具 |
| `packages/protocol` | 前后端与 sidecar 共享协议及记忆检索工具 |
| `src-tauri` | Tauri 2（Rust）壳层，负责原生文件系统、Git/Worktree、检查点、SQLite 存储与钥匙串集成 |

## 环境要求

- **Node.js** ≥ 20（使用 pnpm，`packageManager` 锁定 `pnpm@11.7.0`）
- **Rust** 稳定版工具链（含 `cargo`、`rustc`）
- **Tauri 2 系统依赖**：参见 [Tauri 2 前置要求](https://v2.tauri.app/start/prerequisites/)（macOS 需安装 Xcode Command Line Tools）
- **运行时凭证**：
  - Claude Agent SDK：在应用内模型配置中填写 API Key（桌面端存入系统钥匙串）或使用本机 Claude 登录态
  - Codex CLI（可选）：本机安装 `codex` 并执行 `codex login`

## 安装与运行

```bash
# 安装依赖
pnpm install

# 启动开发模式（热重载）
pnpm dev

# 仅构建前端
pnpm --filter @app/desktop build

# 仅构建 sidecar
pnpm --filter @app/agent-sidecar build

# 生产构建并打包桌面应用（产物位于 src-tauri/target/release/bundle/）
pnpm build

# macOS 本地签名打包（不在仓库中硬编码个人证书，按需通过环境变量指定）
APPLE_SIGNING_IDENTITY="Apple Development: <你的开发者名称> (<Team ID>)" pnpm build
```

> 提示：可通过 `security find-identity -v -p codesigning` 查看本机可用的 macOS 代码签名证书名称。如无需签名，直接运行 `pnpm build` 即可。

## 测试与类型检查

```bash
# 运行全部 JS/TS 测试（Vitest）
pnpm test

# 递归类型检查
pnpm typecheck

# 运行 Rust 单元测试
cargo test --manifest-path src-tauri/Cargo.toml
```

## 安全与数据存储

- **密钥隔离**：模型 API Key 在桌面端通过系统钥匙串保存，不会写入本地 SQLite 设置数据库；MCP 环境变量中的敏感字段在持久化时自动脱敏。
- **本地文件**：粘贴的图片和卸载时备份的技能放在 `~/.agentmatrix/`（沿用旧名称）。
- **工作区保护**：破坏性 Git 回退与检查点恢复仅允许作用于受管独立任务工作树，防止误删用户主工作目录中的未提交改动。

## 备注

- `productName` / 窗口标题：`Botyard`
- `identifier`：`dev.matrixy.codebench`

# Botyard

> 本地桌面多智能体工作台，支持 Claude Agent SDK、Codex CLI 与 Antigravity CLI 多引擎驱动编码与协作任务。

Botyard 是一个面向真实本地代码库的桌面工作台，将模型配置、权限审批、多 Bot 协作、分屏并行、内置终端、Git Worktree 隔离开发、定时自动化、长期记忆与代码审阅整合在同一界面中：

- **多执行引擎**：支持在 **Claude Agent SDK** 与本机 **Codex CLI** 之间切换，也可为不同 Bot 独立指定引擎与模型；单聊额外支持本机 **Antigravity CLI**（`agy`），暂不支持群聊。
- **多 Bot 群聊与自主协作**：支持自定义角色、系统提示词、独立记忆与技能；支持协调员自动分工、成员 `@` 交接、并行开发、交叉审查以及基于真实 Git Diff 和编译/测试的自动验收。
- **分屏并行与内置终端**：支持双会话并排分屏与可拖拽调宽；右侧工作区面板内置按项目保持的终端、文件编辑与预览、变更 Diff 与运行详情。
- **模型可用性与自动切换**：支持多供应商快捷接入、单配置多模型、一键连接检测与故障自动切换（余额不足、限流、认证/模型异常或服务不可达时，在尚未输出或调用工具前自动切至备用配置）。
- **任务中心、定时自动化与用量统计**：统一查看待处理项、排队/运行任务、检查点与断点续做；内置定时规则自动执行与按日/模型/项目汇总的真实每轮 Token 用量统计。
- **代码变更审阅与回滚**：内置双行号彩色 Unified Diff 审阅视图、多文件快速切换、手动刷新、按文件单独撤销与整轮检查点回退。

核心原则：**真实运行时优先**。所有执行均调用真实 SDK / CLI 运行时与本地 Git 仓库，不返回模拟输出；模型、端点、凭证、工具、权限和工作目录均对用户透明可控。

## 核心功能

- **运行中直接发送、消息队列与并发协同**
  - **Claude SDK 单聊**：运行中按 `Enter` 可直接向当前会话注入补充要求，无需中断重来；按 `⌘ / Ctrl + Enter` 或点击「打断并发送」立即切换请求。
  - **Codex CLI / 群聊**：运行中按 `Enter` 进入待发送队列，支持行内编辑、上移、移除与一键发送。
  - 同项目目录下的并发普通会话会自动同步彼此状态，减少编辑冲突。
- **分屏会话与右侧工作区面板**
  - 支持同时打开两个会话并排分屏，拖拽中间分隔条调整宽度。
  - 右侧面板集中提供**变更**、**文件**（编辑与预览）、**终端**（按项目目录保持会话，切换标签或收起时后台命令持续输出）、**运行详情**以及 Bot 的**待办 / 记忆 / 设置**。
- **长时间没有响应**
  - 超过 2 分钟没有新内容会提示并可直接停止；Claude SDK 引擎超过 10 分钟会自动结束本次运行。等待审批或工具运行期间不计时。
- **普通对话**
  - 不打开项目也能直接聊天；之后可以把对话关联到项目。
  - 支持粘贴图片。Claude SDK 引擎下，没有关联项目或只能对话时图片会直接发给模型（最多 4 张，HEIC 或过大的图片先转成 JPEG）；其他情况发送文件路径。
  - 历史较长时，较早的内容会调用一次模型总结成摘要（总结失败时改为摘录每条开头），并在对话里提示。
- **权限、审批白名单与危险命令确认**
  - 可选默认审批、自动接受编辑、计划模式、不询问、自动判断、跳过权限，并支持记住同类工具调用的审批放行规则。
  - 在「自动接受编辑」和「自动判断」下，删除文件、丢弃改动或历史、推送或发布、管理员权限、影响系统或其他程序、直接运行下载脚本这几类 Bash 命令仍会先询问。这是防误操作的检查，不是沙箱，脚本内部的操作看不到。
- **模型管理与自动降级**
  - 支持多组模型配置（官方端点或 DeepSeek、Kimi、GLM、Qwen、OpenRouter、MiniMax 等兼容 Anthropic 协议的快捷接入）、自动拉取模型列表、推理强度设置与一键「测试连接」。
  - 一个配置可以保存多个模型（例如同一个 DeepSeek 配置下的几个模型），共用地址和 Key，在输入框旁的模型窗口或设置页的配置卡片上点一下即可切换。
  - 可为配置绑定独立备用配置（默认关闭）；仅在主模型尚未输出文本或调用工具前发生服务故障时切换一次，且不跨供应商传递密钥与会话 ID。
- **多 Bot 独立配置与群聊协作**
  - 每个 Bot 可独立配置执行引擎（Claude SDK / Codex CLI）、模型配置、操作权限、外部 MCP 工具、上下文限制、预算上限、角色提示词、长期记忆与 Skills。
  - 群聊支持共享目录或 **Git Worktree 隔离并行开发**，合并前提供 Diff 检查与人工确认，验收失败支持自动返工。
- **代码变更审阅与回滚**
  - 变更卡片支持双行号红绿着色 Diff 预览、上下文件切换、折叠与手动刷新。
  - 独立任务工作树支持 **按文件单独撤销** 以及 **本轮检查点回退**（同时覆盖 Claude SDK 与 Codex CLI 隔离任务），主目录共享模式默认保护未提交改动不被一键覆盖。
- **任务中心、定时自动化与用量统计**
  - 侧栏「任务」页集成**任务**、**定时**、**用量**三个视图：统一查看待处理项、审批、排队、运行与历史任务，支持停止、重试、跳转审批、声音提示与系统通知。
  - 支持创建定时自动化规则，按设定的时间间隔自动在指定项目运行任务。
  - 用量统计按 7 天 / 30 天维度展示每日、各模型与各项目的运行次数、成功率、耗时以及基于每轮真实增量的 Token 消耗。
  - 单聊与群聊任务异常中断或重启后，可在原会话或侧栏「任务」页点击「从中断处继续」恢复执行。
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
- **全文搜索、大纲、引用与上下文管理**
  - 点击侧栏「搜索」或按 ⌘K，可搜索命令、会话、消息、工具记录、代码、附件与变更路径，并可从任意消息创建分支。
  - 支持长对话**大纲目录**快速跳转、**划选回复文本一键引用**到输入框，以及基于上下文的后续提问建议与提示词模板。
  - 输入框旁实时展示上下文用量，支持压缩与清空；项目级约定可直接写入根目录 `CLAUDE.md`。
  - Claude SDK 自动压缩上下文时，对话里会显示提示；带独立策略的 Bot 只带了部分历史时也会提示。Codex 引擎和群聊目前没有这类提示。
- **分享与文件预览**
  - 聊天记录可导出为 Markdown 或 PDF，只包含消息正文和发言人，分享前请自行检查敏感信息。
  - 对话里引用的文件可以在右侧面板预览。
- **外观**
  - 浅色、深色或跟随系统，内置 14 套配色主题（含极简蓝白、素白、护眼·豆绿、护眼·米黄等）。
  - 支持系统字体选择、整体界面缩放、紧凑模式与文字调细。

## 技术架构

```text
React 桌面 UI (apps/desktop)
  -> AgentClient / CodexClient / AgyClient
  -> Tauri 命令桥 (src-tauri)
  -> TypeScript Sidecar (apps/agent-sidecar) / 本地 Codex CLI / 本地 Antigravity CLI
  -> Claude Agent SDK query() / codex exec / agy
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
  - Antigravity CLI（可选）：本机安装 `agy` 并完成登录（仅用于单聊）

## 安装与运行

```bash
# 安装依赖
pnpm install

# 启动开发模式（热重载；会自动准备随应用打包的 Node）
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

推送到 `main` 或提交 PR 时，GitHub Actions 会运行以上检查（`.github/workflows/ci.yml`）。

## 安全与数据存储

- **密钥隔离**：模型 API Key 在桌面端通过系统钥匙串保存，不会写入本地 SQLite 设置数据库；MCP 环境变量中的敏感字段在持久化时自动脱敏。
- **本地文件**：粘贴的图片和卸载时备份的技能放在 `~/.agentmatrix/`（沿用旧名称）。
- **聊天记录**：保存在 `~/.agentmatrix/settings.db`，每个对话单独一行。从旧版本升级时，原数据会在同一数据库里留一份备份（`workspace_state_v1`）；升级后的记录旧版本读不到。
- **工作区保护**：破坏性 Git 回退与检查点恢复仅允许作用于受管独立任务工作树，防止误删用户主工作目录中的未提交改动。

## 备注

- `productName` / 窗口标题：`Botyard`
- `identifier`：`dev.matrixy.codebench`

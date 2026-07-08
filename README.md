# Codebench

> 本地桌面工作台，基于 Claude Agent SDK 运行编码智能体（coding agent）。

Codebench 不是 Codex 的克隆，而是借用 Codex 高效的「桌面智能体」工作流，并把产品形态围绕 Claude Code 与 Claude Agent SDK 来设计：

- 在真实工作区中运行编码智能体的本地桌面工作台。
- 对模型、端点、凭证、工具、权限和工作目录提供可见的控制面。
- 任务 / 运行历史系统，让智能体的工作可检查、可恢复。
- 面向未来的多智能体工作流：规划、实现、审查可分离。

核心原则：**真实运行时优先**。产品调用 Claude Agent SDK sidecar 执行真实运行，不返回任何模拟（mock）的智能体输出。模型、密钥、端点、工作区、权限模式等凡是会影响执行的因素，都必须可被用户看到并修改。

## 技术架构

```text
React 桌面 UI
  -> AgentClient
  -> Tauri shell 命令桥
  -> TypeScript sidecar
  -> Claude Agent SDK query()
  -> 归一化 NDJSON 事件
  -> React 运行态
```

仓库是一个 pnpm 单体仓库（monorepo）：

| 路径 | 说明 |
|------|------|
| `apps/desktop` | React + Vite 前端（Tauri WebView） |
| `apps/agent-sidecar` | TypeScript sidecar，封装 Claude Agent SDK |
| `packages/protocol` | 前后端共享协议类型 |
| `src-tauri` | Tauri（Rust）壳层，打包与原生能力 |

## 环境要求

- **Node.js** ≥ 20（使用 pnpm 包管理，`packageManager` 已锁定 `pnpm@11.7.0`）
- **Rust** 工具链（稳定版，含 `cargo`、`rustc`）
- **Tauri 2 系统依赖**：参见 [Tauri 2 前置要求](https://v2.tauri.app/start/prerequisites/)（macOS 需 Command Line Tools）
- **Claude Agent SDK** 凭证：`ANTHROPIC_API_KEY` 与可选的 `ANTHROPIC_BASE_URL`

## 安装依赖

```bash
pnpm install
```

## 开发与构建

### 启动开发模式（带热重载）

```bash
pnpm dev
```

等价于 `tauri dev`：先构建前端 dev server，再启动 Rust 壳层并打开窗口。

### 仅构建前端（desktop app）

```bash
pnpm --filter @app/desktop build
```

### 仅构建 sidecar

```bash
pnpm --filter @app/agent-sidecar build
```

### 生产构建（打包为桌面应用）

```bash
pnpm build
```

等价于 `pnpm -r build && tauri build`，会依次：

1. 递归构建所有 workspace 包（`desktop`、`agent-sidecar`、`protocol`）；
2. 由 Tauri 打包为原生应用（默认 macOS `.app`）。

构建产物位于 `src-tauri/target/release/bundle/`。

## 测试、类型检查与 Lint

```bash
# 运行全部测试
pnpm test

# 类型检查（递归）
pnpm typecheck

# Lint（递归）
pnpm lint
```

> 说明：当前 `typecheck` / `lint` 主要通过 `tsc --noEmit` 实现；测试使用 Vitest。

## 配置运行时

运行后，在设置抽屉中可配置（均为运行时设置，密钥默认仅驻留内存，不写入磁盘）：

- API Key（`ANTHROPIC_API_KEY`）
- Base URL（`ANTHROPIC_BASE_URL`）
- 模型选择器 + 自定义模型 ID + 回退模型
- 工作目录（cwd）
- 最大轮数（max turns）
- 权限模式（permission mode）
- 允许 / 禁止的工具

## 目录与文档

| 文档 | 说明 |
|------|------|
| `docs/product-plan.md` | 产品定位、能力基线、功能地图与交付阶段 |
| `docs/codex-tool-analysis.md` | 与 Cursor / Windsurf / Codex CLI 等的对比分析 |

## 备注

- `identifier`：`dev.matrixy.codebench`
- `productName` / 窗口标题：`Codebench`
- 存储键前缀：`codebench.runSettings`、`codebench.workspaceState`

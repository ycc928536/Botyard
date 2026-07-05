import type { ChangedFile, Project, TranscriptItem } from "../types/app";

export const projects: Project[] = [
  {
    id: "claude_code_desktop",
    name: "claude_code_desktop",
    threads: [
      { id: "thread-create-client", title: "创建 Claude Code 客户端", age: "11 分", status: "active" },
      { id: "thread-compare", title: "比较 Claude Code 和 Codex", age: "1 小时", status: "idle" },
      { id: "thread-sdk", title: "检查 Agent SDK 接入方式", age: "昨天", status: "idle" }
    ]
  },
  {
    id: "hdsb-dadi-front-ui",
    name: "hdsb-dadi-front-ui",
    threads: [
      { id: "thread-hardcoded-backend", title: "查找后台地址写死位置", age: "3 天", status: "idle" },
      { id: "thread-new", title: "新对话", age: "2 个月", status: "idle" }
    ]
  },
  {
    id: "walissh-client",
    name: "walissh-client",
    threads: [{ id: "thread-polish-page", title: "优化页面设计", age: "4 天", status: "done" }]
  }
];

export const initialTranscript: TranscriptItem[] = [
  {
    id: "m1",
    text: "验证中文文档及 pnpm 的依赖恢复，并让沙箱网络重试等待重试。我先把它停住，再用授权网络模式恢复一次，然后再跑 typecheck 和 dev server。"
  },
  {
    id: "m2",
    text: "根因是刚才新增/删除 workspace package 后 lockfile 状态变动，pnpm 想恢复依赖。我会用授权网络跑非冻结 install。"
  },
  { id: "m3", text: "依赖恢复好了。现在验证 MVP 的 TypeScript 编译。" },
  { id: "m4", text: "Typecheck 通过。现在启动 Vite dev server，让你先在浏览器里看 MVP。" },
  {
    id: "m5",
    text: "MVP 已经在 http://127.0.0.1:1420/ 跑起来了。接下来我会做一次本地 build/typecheck 级别验证，并提交这个可看版本。"
  }
];

export const initialChangedFiles: ChangedFile[] = [
  { path: "apps/desktop/src/App.tsx", plus: 214, minus: 72 },
  { path: "apps/desktop/src/styles.css", plus: 376, minus: 209 },
  { path: "src-tauri/tauri.conf.json", plus: 8, minus: 0 },
  { path: "apps/agent-sidecar/src/index.ts", plus: 42, minus: 0 },
  { path: "packages/protocol/src/types.ts", plus: 95, minus: 0 },
  { path: "docs/superpowers/plans/implementation.md", plus: 121, minus: 13 }
];

export const nextRunFiles: ChangedFile[] = [
  { path: "apps/desktop/src/types/app.ts", plus: 39, minus: 0 },
  { path: "apps/desktop/src/data/mockData.ts", plus: 78, minus: 0 },
  { path: "apps/desktop/src/components/DiffCard.tsx", plus: 86, minus: 0 },
  { path: "apps/desktop/src/App.tsx", plus: 102, minus: 118 }
];

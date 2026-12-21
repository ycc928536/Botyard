import { beforeEach, expect, it, vi } from "vitest";
import { appendToClaudeMd, legacyKnowledgeKey, pendingKnowledgeNotes, discardKnowledgeNote } from "./knowledgeMigration";

beforeEach(() => {
  localStorage.clear();
});

it("finds only non-empty legacy notes for known projects", () => {
  localStorage.setItem(legacyKnowledgeKey("alpha"), "构建命令是 pnpm build");
  localStorage.setItem(legacyKnowledgeKey("blank"), "   ");
  localStorage.setItem(legacyKnowledgeKey("gone"), "已删除项目的笔记");
  localStorage.setItem("unrelated.key", "忽略");

  const projects = [
    { id: "alpha", name: "甲", path: "/repo/alpha" },
    { id: "blank", name: "乙", path: "/repo/blank" }
  ];
  expect(pendingKnowledgeNotes(projects)).toEqual([
    { projectId: "alpha", projectName: "甲", path: "/repo/alpha", notes: "构建命令是 pnpm build" }
  ]);
});

it("ignores projects that have no folder to write into", () => {
  localStorage.setItem(legacyKnowledgeKey("nopath"), "笔记");
  expect(pendingKnowledgeNotes([{ id: "nopath", name: "无路径" }])).toEqual([]);
});

it("appends under a heading and keeps existing CLAUDE.md content", async () => {
  const invoke = vi.fn(async (command: string, _args?: Record<string, unknown>) =>
    command === "read_file" ? "# 项目说明\n\n原有内容\n" : undefined);
  await appendToClaudeMd({ projectId: "alpha", projectName: "甲", path: "/repo/alpha", notes: "构建命令是 pnpm build" }, invoke);

  const write = invoke.mock.calls.find(([command]) => command === "write_file");
  expect(write?.[1]).toMatchObject({ cwd: "/repo/alpha", path: "CLAUDE.md" });
  const content = String(write?.[1]?.content);
  expect(content.startsWith("# 项目说明\n\n原有内容\n")).toBe(true);
  expect(content).toContain("## 项目笔记（自工作台迁移）");
  expect(content).toContain("构建命令是 pnpm build");
  // The note is only dropped once the write succeeds.
  expect(localStorage.getItem(legacyKnowledgeKey("alpha"))).toBeNull();
});

it("creates CLAUDE.md when the project has none", async () => {
  const invoke = vi.fn(async (command: string, _args?: Record<string, unknown>) => {
    if (command === "read_file") throw new Error("No such file");
    return undefined;
  });
  await appendToClaudeMd({ projectId: "beta", projectName: "乙", path: "/repo/beta", notes: "部署前先跑测试" }, invoke);

  const write = invoke.mock.calls.find(([command]) => command === "write_file");
  const content = String(write?.[1]?.content);
  expect(content.startsWith("## 项目笔记（自工作台迁移）")).toBe(true);
  expect(content).toContain("部署前先跑测试");
});

it("keeps the legacy note when the write fails", async () => {
  localStorage.setItem(legacyKnowledgeKey("alpha"), "重要笔记");
  const invoke = vi.fn(async (command: string, _args?: Record<string, unknown>) => {
    if (command === "read_file") return "";
    throw new Error("磁盘只读");
  });
  await expect(appendToClaudeMd(
    { projectId: "alpha", projectName: "甲", path: "/repo/alpha", notes: "重要笔记" }, invoke
  )).rejects.toThrow("磁盘只读");
  expect(localStorage.getItem(legacyKnowledgeKey("alpha"))).toBe("重要笔记");
});

it("discards a note only when the user asks", () => {
  localStorage.setItem(legacyKnowledgeKey("alpha"), "不再需要");
  discardKnowledgeNote("alpha");
  expect(localStorage.getItem(legacyKnowledgeKey("alpha"))).toBeNull();
});

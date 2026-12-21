import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTaskWorktree, loadGitDiffSummary, loadGitFilePatch, restoreGitChanges } from "./gitDiff";

const invokeMock = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock
}));

describe("git diff service", () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it("loads changed files from the Tauri git diff command", async () => {
    invokeMock.mockResolvedValue([
      { path: "apps/desktop/src/App.tsx", plus: 12, minus: 4, status: "mixed" },
      { path: "src-tauri/src/lib.rs", plus: 8, minus: 1, status: "staged" }
    ]);

    await expect(loadGitDiffSummary("/Users/matrixy/project")).resolves.toEqual([
      { path: "apps/desktop/src/App.tsx", plus: 12, minus: 4, status: "mixed" },
      { path: "src-tauri/src/lib.rs", plus: 8, minus: 1, status: "staged" }
    ]);
    expect(invokeMock).toHaveBeenCalledWith("load_git_diff_summary", { cwd: "/Users/matrixy/project" });
  });

  it("returns an empty list when the command is unavailable", async () => {
    invokeMock.mockRejectedValue(new Error("not in tauri"));

    await expect(loadGitDiffSummary("/Users/matrixy/project")).resolves.toEqual([]);
  });

  it("loads a per-file patch from Tauri", async () => {
    invokeMock.mockResolvedValue({
      sections: [
        { title: "未暂存变更", patch: "diff --git a/apps/desktop/src/App.tsx b/apps/desktop/src/App.tsx\n+worktree" },
        { title: "已暂存变更", patch: "diff --git a/apps/desktop/src/App.tsx b/apps/desktop/src/App.tsx\n+index" }
      ]
    });

    await expect(loadGitFilePatch("/Users/matrixy/project", "apps/desktop/src/App.tsx", "mixed")).resolves.toEqual({
      sections: [
        { title: "未暂存变更", patch: "diff --git a/apps/desktop/src/App.tsx b/apps/desktop/src/App.tsx\n+worktree" },
        { title: "已暂存变更", patch: "diff --git a/apps/desktop/src/App.tsx b/apps/desktop/src/App.tsx\n+index" }
      ]
    });
    expect(invokeMock).toHaveBeenCalledWith("load_git_file_patch", {
      cwd: "/Users/matrixy/project",
      path: "apps/desktop/src/App.tsx",
      status: "mixed"
    });
  });

  it("creates an isolated task worktree through Tauri", async () => {
    invokeMock.mockResolvedValue({
      cwd: "/tmp/codebench/worktrees/task-123",
      branch: "codebench/task-123"
    });

    await expect(createTaskWorktree("/Users/matrixy/project", "task-123")).resolves.toEqual({
      cwd: "/tmp/codebench/worktrees/task-123",
      branch: "codebench/task-123"
    });
    expect(invokeMock).toHaveBeenCalledWith("create_task_worktree", {
      cwd: "/Users/matrixy/project",
      taskId: "task-123"
    });
  });

  it("restores selected tracked and untracked files through Tauri", async () => {
    invokeMock.mockResolvedValue(undefined);
    const files = [
      { path: "apps/desktop/src/App.tsx", plus: 12, minus: 4, status: "mixed" as const },
      { path: "notes/draft.md", plus: 0, minus: 0, status: "untracked" as const }
    ];

    await expect(restoreGitChanges("/Users/matrixy/project", files)).resolves.toBeUndefined();
    expect(invokeMock).toHaveBeenCalledWith("restore_git_changes", {
      cwd: "/Users/matrixy/project",
      files
    });
  });
});

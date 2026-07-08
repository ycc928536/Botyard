import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceState } from "../types/app";
import { loadWorkspaceState, normalizeWorkspaceState, persistWorkspaceState } from "./workspaceStore";

const invokeMock = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock
}));

const defaultWorkspaceState: WorkspaceState = {
  activeThreadId: "thread-default",
  projects: [
    {
      id: "project-default",
      name: "default",
      path: "/tmp/default",
      threads: [{ id: "thread-default", title: "新对话", age: "刚刚", status: "active" }]
    }
  ],
  runStateByThread: {
    "thread-default": {
      transcript: [],
      events: [],
      changedFiles: [],
      approval: "pending",
      expandedFiles: false,
      status: "idle"
    }
  }
};

describe("workspace store", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    localStorage.clear();
  });

  it("loads workspace state from the Tauri SQLite command", async () => {
    invokeMock.mockResolvedValue({
      activeThreadId: "thread-1",
      projects: [
        {
          id: "project-1",
          name: "demo-app",
          path: "/Users/matrixy/demo-app",
          threads: [{ id: "thread-1", title: "实现登录", age: "刚刚", status: "active" }]
        }
      ],
      runStateByThread: {
        "thread-1": {
          transcript: [{ id: "message-1", text: "hello", tone: "user" }],
          changedFiles: [],
          approval: "pending",
          expandedFiles: false,
          status: "complete"
        }
      }
    });

    const state = await loadWorkspaceState(defaultWorkspaceState);

    expect(invokeMock).toHaveBeenCalledWith("load_workspace_state");
    expect(state.activeThreadId).toBe("thread-1");
    expect(state.projects[0]).toMatchObject({
      name: "demo-app",
      path: "/Users/matrixy/demo-app"
    });
    expect(state.runStateByThread["thread-1"].transcript[0]).toMatchObject({
      text: "hello",
      tone: "user"
    });
  });

  it("persists workspace state through the Tauri command", async () => {
    invokeMock.mockResolvedValue(null);

    await persistWorkspaceState(defaultWorkspaceState);

    expect(invokeMock).toHaveBeenCalledWith("save_workspace_state", {
      state: defaultWorkspaceState
    });
  });

  it("falls back to localStorage when Tauri commands are unavailable", async () => {
    invokeMock.mockRejectedValue(new Error("not in tauri"));

    await persistWorkspaceState(defaultWorkspaceState);

    expect(localStorage.getItem("codebench.workspaceState")).toContain("project-default");
  });

  it("normalizes invalid state and resets running threads to idle", () => {
    const state = normalizeWorkspaceState({
      activeThreadId: "thread-1",
      projects: [
        {
          id: "project-1",
          name: "demo-app",
          path: "/Users/matrixy/demo-app",
          threads: [{ id: "thread-1", title: "新对话", age: "刚刚", status: "active" }]
        }
      ],
      runStateByThread: {
        "thread-1": {
          transcript: [{ id: "message-1", text: "pending task" }],
          events: [],
          changedFiles: [],
          approval: "pending",
          expandedFiles: false,
          status: "running"
        }
      }
    }, defaultWorkspaceState);

    expect(state.activeThreadId).toBe("thread-1");
    expect(state.runStateByThread["thread-1"].status).toBe("idle");
  });
});

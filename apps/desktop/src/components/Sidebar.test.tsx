import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Sidebar } from "./Sidebar";
import type { Project } from "../types/app";

const projects: Project[] = [
  {
    id: "codebench",
    name: "Codebench",
    path: "/Users/dev/Documents/Codex/claude_code_desktop",
    threads: [
      { id: "thread-audit", title: "SDK 审计补齐", age: "今天", status: "active" },
      { id: "thread-ui", title: "界面收敛优化", age: "昨天", status: "idle" }
    ]
  },
  {
    id: "sidecar",
    name: "Agent Sidecar",
    path: "/Users/dev/Documents/Codex/sidecar-runtime",
    threads: [
      { id: "thread-runtime", title: "运行队列恢复", age: "周一", status: "idle" },
      { id: "thread-packaging", workspaceMode: "isolated", branch: "feature/assets", title: "打包资源检查", age: "上周", updatedAt: Date.now() - 10 * 86_400_000, status: "idle" }
    ]
  }
];

function renderSidebar(overrides: Partial<Parameters<typeof Sidebar>[0]> = {}) {
  const props: Parameters<typeof Sidebar>[0] = {
    activeProjectId: "codebench",
    activeThreadId: "thread-audit",
    isSettingsOpen: false,
    onNewIsolatedTask: vi.fn(),
    onNewThread: vi.fn(),
    onOpenProject: vi.fn(),
    onSelectProject: vi.fn(),
    onToggleSettings: vi.fn(),
    onSelectThread: vi.fn(),
    projects,
    ...overrides
  };

  render(<Sidebar {...props} />);
  return props;
}

describe("Sidebar", () => {
  it("starts a chat in the active project even when it is filtered out", async () => {
    const user = userEvent.setup();
    const props = renderSidebar();
    await user.type(screen.getByLabelText("搜索项目或线程"), "资源");
    await user.click(screen.getByText("新建对话"));
    expect(props.onNewThread).toHaveBeenCalledWith("codebench");
    expect(screen.getByLabelText("搜索项目或线程")).toHaveValue("");
    expect(screen.getByRole("button", { name: "当前工作区对话" })).toBeEnabled();
  });

  it("finds collapsed project chats through search without a recent section", async () => {
    const user = userEvent.setup();
    const props = renderSidebar();
    expect(screen.queryByText("运行队列恢复")).toBeNull();
    await user.type(screen.getByLabelText("搜索项目或线程"), "运行队列");
    await user.click(screen.getByTitle("运行队列恢复"));
    expect(props.onSelectThread).toHaveBeenCalledWith("thread-runtime");
    expect(screen.queryByRole("region", { name: "最近对话" })).toBeNull();
  });

  it("requires confirmation to delete and shows no archive", async () => {
    const user = userEvent.setup();
    const props = renderSidebar({
      onArchiveProject: vi.fn()
    });
    const dialog = document.querySelector<HTMLDialogElement>("dialog.project-dialog:not(.group-delete-dialog)")!;
    dialog.showModal = () => { dialog.open = true; };
    dialog.close = () => { dialog.open = false; };
    await user.click(screen.getByLabelText("Codebench 的更多操作"));
    await user.click(screen.getByText("删除项目"));
    expect(props.onArchiveProject).not.toHaveBeenCalled();
    expect(screen.getByText(/本地文件不会删除/)).toBeInTheDocument();
    await user.click(screen.getByText("确认删除项目"));
    expect(props.onArchiveProject).toHaveBeenCalledWith("codebench");
    expect(screen.queryByText(/已移除的项目/)).toBeNull();
  });

  it("protects running projects and filters bots by attention", async () => {
    const user = userEvent.setup();
    renderSidebar({ onArchiveProject: vi.fn(), blockedProjectIds: ["codebench"],
      bots: [{ id: "one", name: "First" }, { id: "two", name: "Second" }],
      needsYouByBot: { one: 2 }
    });
    await user.click(screen.getByLabelText("Codebench 的更多操作"));
    expect(screen.getByText("删除项目")).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "待处理" }));
    expect(screen.getByText("First")).toBeInTheDocument();
    expect(screen.queryByText("Second")).not.toBeInTheDocument();
  });

  it("combines pending attention with bot search across projects", async () => {
    const user = userEvent.setup();
    renderSidebar({
      attentionThreadIds: ["thread-runtime", "thread-ui"],
      botNamesByThread: { "thread-runtime": "Reviewer", "thread-audit": "Reviewer" }
    });
    await user.click(screen.getByRole("button", { name: "待处理" }));
    expect(screen.getByText("界面收敛优化")).toBeInTheDocument();
    await user.type(screen.getByLabelText("搜索项目或线程"), "review");
    expect(screen.getByText("Reviewer")).toBeInTheDocument();
    expect(screen.getByText("运行队列恢复")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "待处理" })).toBeInTheDocument();
    expect(screen.queryByText("界面收敛优化")).not.toBeInTheDocument();
    expect(screen.queryByText("SDK 审计补齐")).not.toBeInTheDocument();
  });

  it("filters isolated branches and restores the selection on Escape", async () => {
    const user = userEvent.setup();
    renderSidebar();
    await user.click(screen.getByRole("button", { name: "隔离任务" }));
    expect(screen.queryByText("运行队列恢复")).not.toBeInTheDocument();
    const input = screen.getByLabelText("搜索项目或线程");
    await user.type(input, "ASSETS");
    expect(screen.getByText("打包资源检查")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.getByText("SDK 审计补齐").closest("button")).toHaveAttribute("aria-current", "page");
    expect(screen.queryByText("打包资源检查")).not.toBeInTheDocument();
  });

  it("collapses the current project without changing the selected thread", async () => {
    const user = userEvent.setup();
    const props = renderSidebar();
    await user.click(screen.getByText("Codebench"));
    expect(screen.queryByText("SDK 审计补齐")).not.toBeInTheDocument();
    expect(props.onSelectProject).not.toHaveBeenCalled();
  });

  it("keeps the clear action outside the search input label", async () => {
    const user = userEvent.setup();
    renderSidebar();

    const searchInput = screen.getByLabelText("搜索项目或线程");
    await user.type(searchInput, "sdk");

    expect(searchInput.closest("label")).toBeNull();
    expect(screen.getByRole("button", { name: "清空侧栏搜索" })).toBeInTheDocument();
  });

  it("filters projects and threads from a single search box", async () => {
    const user = userEvent.setup();
    renderSidebar();

    await user.type(screen.getByLabelText("搜索项目或线程"), "资源");

    expect(screen.queryByText("Codebench")).not.toBeInTheDocument();
    expect(screen.getByText("Agent Sidecar")).toBeInTheDocument();
    expect(screen.getByText("打包资源检查")).toBeInTheDocument();
    expect(screen.queryByText("运行队列恢复")).not.toBeInTheDocument();
  });

  it("keeps primary chat creation available while searching by age", async () => {
    const user = userEvent.setup();
    renderSidebar();

    await user.type(screen.getByLabelText("搜索项目或线程"), "10 天前");

    expect(screen.getByText("Agent Sidecar")).toBeInTheDocument();
    expect(screen.getByText("打包资源检查")).toBeInTheDocument();
    expect(screen.queryByText("运行队列恢复")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "新隔离任务" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "当前工作区对话" })).toBeEnabled();
  });

  it("restores normal thread actions after clearing search", async () => {
    const user = userEvent.setup();
    renderSidebar();

    await user.type(screen.getByLabelText("搜索项目或线程"), "10 天前");
    await user.click(screen.getByRole("button", { name: "清空侧栏搜索" }));

    expect(screen.getByLabelText("搜索项目或线程")).toHaveValue("");
    expect(screen.getByRole("button", { name: "新隔离任务" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "当前工作区对话" })).toBeInTheDocument();
  });

  it("matches project paths and keeps matched projects expanded", async () => {
    const user = userEvent.setup();
    renderSidebar();

    await user.type(screen.getByLabelText("搜索项目或线程"), "claude_code");

    const project = screen.getByText("Codebench").closest(".project-card");
    expect(project).not.toBeNull();
    expect(within(project as HTMLElement).getByText("SDK 审计补齐")).toBeInTheDocument();
    expect(within(project as HTMLElement).getByText("界面收敛优化")).toBeInTheDocument();
    expect(screen.queryByText("Agent Sidecar")).not.toBeInTheDocument();
  });

  it("shows a useful empty state when no project or thread matches", async () => {
    const user = userEvent.setup();
    renderSidebar();

    await user.type(screen.getByLabelText("搜索项目或线程"), "does-not-exist");

    expect(screen.getByText("没有匹配的项目或线程")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "打开文件夹" })).toBeInTheDocument();
  });
});

it("shows group creation without projects or existing bots", () => {
  renderSidebar({ projects: [], bots: [], chats: [], botActions: <button>新建群聊</button> });
  expect(within(screen.getByRole("region", { name: "Bot 列表" })).getByText("新建群聊")).toBeVisible();
});

it("uses independent chats for bot previews and selectable group rows", async () => {
  const user = userEvent.setup();
  const props = renderSidebar({
    projects: [], bots: [{ id: "bot", name: "Alpha" }], previewByThread: { main: "hello" },
    chats: [
      { id: "main", title: "main", botId: "bot", botMain: true, age: "", status: "idle" },
      { id: "group", title: "group", age: "", status: "idle", team: {
        name: "协作室", coordinatorId: "bot", memberIds: ["bot", "other"],
        mode: "free", allowTemporary: false, goal: "", memory: ""
      } }
    ]
  });
  expect(screen.getByText("hello")).toBeVisible();
  expect(screen.queryByText(/只读/)).toBeNull();
  await user.click(screen.getByText("协作室"));
  expect(props.onSelectThread).toHaveBeenCalledWith("group");
});

it("confirms a single group session without deleting its group", async () => {
  const user = userEvent.setup();
  const team = { name:"项目协作组", memberIds:["a","b"], coordinatorId:"a", allowTemporary:false, mode:"free" as const, goal:"", memory:"" };
  const props = renderSidebar({ chats:[{id:"s1", title:"会话 1", age:"", status:"idle", team}],
    onDeleteSession:vi.fn(), onDeleteGroup:vi.fn() });
  await user.click(screen.getByRole("button", { name: /Bot · 群聊/ }));
  const dialog = document.querySelector<HTMLDialogElement>(".group-delete-dialog")!;
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; };
  await user.click(screen.getByRole("button", {name:"删除会话 会话 1"}));
  expect(props.onDeleteSession).not.toHaveBeenCalled();
  expect(screen.getByText(/最后一个会话/)).toBeVisible();
  await user.click(screen.getByRole("button", {name:"确认删除"}));
  expect(props.onDeleteSession).toHaveBeenCalledWith("s1");
  expect(props.onDeleteGroup).not.toHaveBeenCalled();
});

it("opens only the item list when clicking a bot badge", async () => {
  const props=renderSidebar({bots:[{id:"qa",name:"测试"}], needsYouByBot:{qa:2}, onOpenBot:vi.fn(),onOpenItems:vi.fn()});
  await userEvent.click(screen.getByRole("button", { name: /Bot · 群聊/ }));
  await userEvent.click(screen.getByRole("button",{name:"2 个需要你，打开待办"}));
  expect(props.onOpenItems).toHaveBeenCalledWith("qa");
  expect(props.onOpenBot).not.toHaveBeenCalled();
});

it("separates regular project chats and bot/group chats into dedicated tabs", async () => {
  const user = userEvent.setup();
  renderSidebar({ bots: [{ id: "qa", name: "测试助手" }], botActions: <button>新建群聊</button> });
  expect(screen.getByText("Codebench")).toBeVisible();
  expect(screen.queryByText("测试助手")).toBeNull();
  await user.click(screen.getByRole("button", { name: /Bot · 群聊/ }));
  expect(screen.getByText("测试助手")).toBeVisible();
  expect(screen.queryByText("Codebench")).toBeNull();
  await user.click(screen.getByRole("button", { name: /普通对话/ }));
  expect(screen.getByText("Codebench")).toBeVisible();
  expect(screen.queryByText("测试助手")).toBeNull();
});

it("confirms project session deletion without selecting it", async () => {
  const props=renderSidebar({onDeleteSession:vi.fn()});
  const dialog=document.querySelector<HTMLDialogElement>(".group-delete-dialog")!;
  dialog.showModal=()=>{dialog.open=true;};
  dialog.close=()=>{dialog.open=false;};
  await userEvent.click(screen.getByLabelText("删除会话 界面收敛优化"));
  expect(props.onDeleteSession).not.toHaveBeenCalled();
  await userEvent.click(within(dialog).getByText("确认删除"));
  expect(props.onDeleteSession).toHaveBeenCalledWith("thread-ui");
  expect(props.onSelectThread).not.toHaveBeenCalled();
});

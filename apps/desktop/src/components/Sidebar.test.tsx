import { fireEvent, render, screen, within } from "@testing-library/react";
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

function openRowMenu(label: string) {
  fireEvent.contextMenu(screen.getByText(label));
  return screen.getByRole("menu", { name: label });
}

describe("Sidebar", () => {
  it("shows tabs, attention badges and keeps keyboard access to project creation", async () => {
    const user = userEvent.setup();
    renderSidebar({ bots: [{ id: "a", name: "助手" }], attentionThreadIds: ["thread-ui"] });
    expect(screen.getByRole("button", { name: "Bot · 群聊" })).toBeVisible();
    expect(screen.getByRole("button", { name: /普通对话/ })).toHaveTextContent("普通对话1");
    const project = screen.getByRole("button", { name: "Codebench" });
    expect(project).toHaveTextContent(/^Codebench$/);
    project.focus();
    await user.tab();
    expect(screen.getByRole("button", { name: "在 Codebench 中新建" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("group", { name: "新建会话" })).toBeVisible();
  });

  it("starts a new session in the active project from the primary action", async () => {
    const user = userEvent.setup();
    const props = renderSidebar();
    await user.click(screen.getByRole("button", { name: "当前工作区对话" }));
    expect(props.onNewThread).toHaveBeenCalledWith("codebench");
  });

  it("opens search and tasks through the dedicated buttons", async () => {
    const user = userEvent.setup();
    const props = renderSidebar({ onOpenSearch: vi.fn(), onOpenTasks: vi.fn(), attentionCount: 3 });
    await user.click(screen.getByRole("button", { name: "搜索" }));
    expect(props.onOpenSearch).toHaveBeenCalled();
    const tasksBtn = screen.getByRole("button", { name: "任务" });
    expect(tasksBtn).toHaveTextContent("3");
    await user.click(tasksBtn);
    expect(props.onOpenTasks).toHaveBeenCalled();
  });

  it("hides the task count badge when there is nothing pending", () => {
    renderSidebar({ onOpenTasks: vi.fn(), attentionCount: 0 });
    expect(screen.getByRole("button", { name: "任务" })).not.toHaveTextContent(/\d/);
  });

  it("does not render the project 新会话 button while on the bots tab", async () => {
    const user = userEvent.setup();
    renderSidebar({ bots: [{ id: "a", name: "助手" }] });
    await user.click(screen.getByRole("button", { name: /Bot · 群聊/ }));
    expect(screen.queryByRole("button", { name: "当前工作区对话" })).toBeNull();
  });

  it("opens project actions via right-click, Shift+F10 and the hover ⋯ button", async () => {
    const props = renderSidebar({ onDeleteProject: vi.fn(), onRenameProject: vi.fn(), onPinProject: vi.fn() });
    const dialog = document.querySelector<HTMLDialogElement>("dialog.project-dialog:not(.group-delete-dialog)")!;
    dialog.showModal = () => { dialog.open = true; };
    dialog.close = () => { dialog.open = false; };

    const menu = openRowMenu("Codebench");
    expect(within(menu).getByRole("menuitem", { name: "重命名" })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "置顶项目" })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "复制路径" })).toBeInTheDocument();
    await userEvent.click(within(menu).getByRole("menuitem", { name: "删除项目" }));
    expect(screen.getByText(/本地文件不会删除/)).toBeInTheDocument();
    await userEvent.click(screen.getByText("确认删除项目"));
    expect(props.onDeleteProject).toHaveBeenCalledWith("codebench");
  });

  it("disables project deletion and explains why when the project is blocked", async () => {
    renderSidebar({ onDeleteProject: vi.fn(), blockedProjectIds: ["codebench"] });
    const menu = openRowMenu("Codebench");
    const deleteItem = within(menu).getByRole("menuitem", { name: /^删除项目/ });
    expect(deleteItem).toBeDisabled();
    expect(deleteItem).toHaveTextContent("请先结束项目中的任务");
  });

  it("deletes a project thread from its row menu", async () => {
    const props = renderSidebar({ onDeleteSession: vi.fn() });
    const dialog = document.querySelector<HTMLDialogElement>(".group-delete-dialog")!;
    dialog.showModal = () => { dialog.open = true; };
    dialog.close = () => { dialog.open = false; };
    const menu = openRowMenu("界面收敛优化");
    await userEvent.click(within(menu).getByRole("menuitem", { name: "删除会话" }));
    await userEvent.click(within(dialog).getByText("确认删除"));
    expect(props.onDeleteSession).toHaveBeenCalledWith("thread-ui");
    expect(props.onSelectThread).not.toHaveBeenCalled();
  });

  it("opens a project thread in split view from its row menu", async () => {
    const props = renderSidebar({ onOpenSplit: vi.fn() });
    const menu = openRowMenu("界面收敛优化");
    await userEvent.click(within(menu).getByRole("menuitem", { name: "在分屏中打开" }));
    expect(props.onOpenSplit).toHaveBeenCalledWith("thread-ui");
  });

  it("shows an isolated badge and relative time for project threads", () => {
    renderSidebar();
    expect(screen.queryByText("打包资源检查")).not.toBeInTheDocument();
  });

  it("distinguishes queued threads from running threads", () => {
    renderSidebar({ threadActivity: { "thread-audit": "运行中", "thread-ui": "排队中" } });
    expect(screen.getByText("运行中").querySelector(".thread-spinner")).toBeInTheDocument();
    const queued = screen.getByText("排队中");
    expect(queued.querySelector(".thread-spinner")).toBeNull();
    expect(queued.querySelector("svg")).toBeInTheDocument();
  });

  it("marks running and interrupted threads with their status", () => {
    renderSidebar({ threadActivity: { "thread-audit": "运行中", "thread-ui": "已中断" } });
    expect(screen.getByText("运行中").closest(".thread-activity")).toHaveAttribute("data-state", "运行中");
    expect(screen.getByText("已中断").closest(".thread-activity")).toHaveAttribute("data-state", "已中断");
  });

  it("collapses the current project without changing the selected thread", async () => {
    const user = userEvent.setup();
    const props = renderSidebar();
    await user.click(screen.getByText("Codebench"));
    expect(screen.queryByText("SDK 审计补齐")).not.toBeInTheDocument();
    expect(props.onSelectProject).not.toHaveBeenCalled();
  });

  it("shows a useful empty state when there are no projects", () => {
    renderSidebar({ projects: [] });
    expect(screen.getByText("尚未打开项目")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "新增项目" })).toBeInTheDocument();
  });
});

it("shows group creation without projects or existing bots", async () => {
  const user = userEvent.setup();
  renderSidebar({ projects: [], bots: [], chats: [], botActions: <button>新建群聊</button> });
  await user.click(screen.getByRole("button", { name: /Bot · 群聊/ }));
  expect(screen.getByText("新建群聊")).toBeVisible();
  expect(screen.getByText("暂无 Bot 或群聊")).toBeVisible();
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
  await user.click(screen.getByRole("button", { name: /Bot · 群聊/ }));
  expect(screen.getByText("hello")).toBeVisible();
  expect(screen.queryByText(/只读/)).toBeNull();
  await user.click(screen.getByText("协作室"));
  expect(props.onSelectThread).toHaveBeenCalledWith("group");
});

it("marks a single active row when a group opens and closes via its row menu", async () => {
  const user = userEvent.setup();
  const team = { name: "项目组", memberIds: ["a", "b"], coordinatorId: "a", allowTemporary: false, mode: "free" as const, goal: "", memory: "" };
  renderSidebar({ projects: [], activeThreadId: "s2", chats: [
    { id: "s1", groupId: "g", title: "第一轮", age: "", status: "idle", team },
    { id: "s2", groupId: "g", title: "第二轮", age: "", status: "active", team }
  ] });
  await user.click(screen.getByRole("button", { name: /Bot · 群聊/ }));
  const activeRow = () => screen.getByRole("button", { current: "page" });
  expect(activeRow()).toHaveTextContent("第二轮");
  const menu = openRowMenu("项目组");
  await user.click(within(menu).getByRole("menuitem", { name: "收起会话" }));
  expect(activeRow()).toHaveTextContent("项目组");
  const menu2 = openRowMenu("项目组");
  await user.click(within(menu2).getByRole("menuitem", { name: "展开会话" }));
  expect(activeRow()).toHaveTextContent("第二轮");
});

it("confirms a single group session without deleting its group, from the session row menu", async () => {
  const user = userEvent.setup();
  const team = { name:"项目协作组", memberIds:["a","b"], coordinatorId:"a", allowTemporary:false, mode:"free" as const, goal:"", memory:"" };
  const props = renderSidebar({ projects: [], chats:[{id:"s1", title:"会话 1", age:"", status:"idle", team}],
    onDeleteSession:vi.fn(), onDeleteGroup:vi.fn() });
  await user.click(screen.getByRole("button", { name: /Bot · 群聊/ }));
  const dialog = document.querySelector<HTMLDialogElement>(".group-delete-dialog")!;
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; };
  const menu = openRowMenu("会话 1");
  await user.click(within(menu).getByRole("menuitem", { name: "删除会话" }));
  expect(props.onDeleteSession).not.toHaveBeenCalled();
  expect(screen.getByText(/最后一个会话/)).toBeVisible();
  await user.click(screen.getByRole("button", {name:"确认删除"}));
  expect(props.onDeleteSession).toHaveBeenCalledWith("s1");
  expect(props.onDeleteGroup).not.toHaveBeenCalled();
});

it("opens only the item list when clicking a bot badge, and offers 待办/设置 from its row menu", async () => {
  const props=renderSidebar({projects: [], bots:[{id:"qa",name:"测试"}], needsYouByBot:{qa:2}, onOpenBot:vi.fn(),onOpenItems:vi.fn(),onOpenBotSettings:vi.fn()});
  await userEvent.click(screen.getByRole("button", { name: /Bot · 群聊/ }));
  await userEvent.click(screen.getByRole("button",{name:"2 个需要你，打开待办"}));
  expect(props.onOpenItems).toHaveBeenCalledWith("qa");
  expect(props.onOpenBot).not.toHaveBeenCalled();
  const menu = openRowMenu("测试");
  await userEvent.click(within(menu).getByRole("menuitem", { name: "设置" }));
  expect(props.onOpenBotSettings).toHaveBeenCalledWith("qa");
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

it("lists loose conversations separately and keeps archive distinct from deletion", async () => {
  const props = renderSidebar({onArchiveProject: vi.fn(), onDeleteProject: vi.fn(),
    chats: [{id:"solo",title:"随手记",age:"刚刚",status:"idle"}]});
  expect(screen.getByText("无项目")).toBeVisible();
  await userEvent.click(screen.getByText("随手记"));
  expect(props.onSelectThread).toHaveBeenCalledWith("solo");
  const menu = openRowMenu("Codebench");
  await userEvent.click(within(menu).getByRole("menuitem",{name:"归档项目"}));
  expect(props.onArchiveProject).toHaveBeenCalledWith("codebench");
  expect(props.onDeleteProject).not.toHaveBeenCalled();
});

it.each([true, false])("reports the clipboard result after the menu closes (success %s)", async ok => {
  const user = userEvent.setup();
  const write = vi.spyOn(navigator.clipboard, "writeText");
  if (ok) write.mockResolvedValue(undefined);
  else write.mockRejectedValue(new Error("denied"));
  try {
    renderSidebar();
    await user.click(within(openRowMenu("Codebench")).getByRole("menuitem", { name: "复制路径" }));
    expect(write).toHaveBeenCalledWith(projects[0].path);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(await screen.findByRole("status")).toHaveTextContent(ok ? "路径已复制" : "复制失败，请手动复制");
    if (!ok) {
      expect(screen.getByLabelText("项目路径")).toHaveValue(projects[0].path);
      await user.click(screen.getByLabelText("关闭复制提示"));
      expect(screen.queryByRole("status")).toBeNull();
    }
  } finally {
    write.mockRestore();
  }
});

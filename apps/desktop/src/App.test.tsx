import { readFileSync } from "node:fs";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import type { AgentClient, AgentEvent } from "./services/agentClient";

const styles = readFileSync("src/styles.css", "utf8");

const { invokeMock, openDialogMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
  openDialogMock: vi.fn()
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: openDialogMock
}));

function createStreamingClient(events: AgentEvent[]): AgentClient {
  return {
    async *submit() {
      for (const event of events) {
        yield event;
      }
    }
  };
}

function changeField(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

describe("App MVP interactions", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue(null);
    openDialogMock.mockReset();
    openDialogMock.mockResolvedValue(null);
  });

  it("switches from picker to settings, copies a builtin, guards edits and navigates tabs", async () => {
    const user=userEvent.setup();
    render(<App agentClient={createStreamingClient([])}/>);
    const dialog=document.querySelector("dialog.bot-picker") as HTMLDialogElement;
    dialog.showModal=()=>dialog.setAttribute("open","");
    dialog.close=()=>dialog.removeAttribute("open");
    await user.click(screen.getByRole("button",{name:/切换 Bot，当前/}));
    expect(within(dialog).queryByText("编辑")).toBeNull();
    await user.click(within(dialog).getByLabelText("设置 架构规划师"));
    expect(screen.getByRole("tab",{name:"设置",selected:true})).toBeVisible();
    expect(screen.queryByRole("tab",{name:"待办"})).toBeNull();
    await user.click(screen.getByRole("button",{name:"复制"}));
    const name=await screen.findByDisplayValue("架构规划师 副本");
    expect(screen.getAllByRole("tab")).toHaveLength(4);
    expect(screen.getByRole("button",{name:"保存"})).toBeDisabled();
    await user.type(name,"X");
    const confirm=vi.spyOn(window,"confirm").mockReturnValueOnce(false).mockReturnValue(true);
    const tab=screen.getByRole("tab",{name:"设置"});
    fireEvent.keyDown(tab,{key:"ArrowRight"});
    expect(name).toBeVisible();
    fireEvent.keyDown(tab,{key:"ArrowRight"});
    expect(screen.getByRole("tab",{name:"活动"})).toHaveFocus();
    expect(screen.getByText("本轮暂无子任务或运行中的进程。")).toBeVisible();
    confirm.mockRestore();
    await user.click(screen.getByRole("tab",{name:"待办"}));
    await user.click(screen.getByRole("button", { name: /普通对话/ }));
    await user.click(within(screen.getByRole("complementary", { name: "Sessions" })).getByTitle("新对话"));
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByRole("complementary",{name:"右侧面板"})).toBeNull();
  });

  it("opens settings immediately after creating a Bot", async () => {
    render(<App agentClient={createStreamingClient([])}/>);
    const dialog=document.querySelector("dialog.bot-picker") as HTMLDialogElement;
    dialog.showModal=()=>dialog.setAttribute("open","");
    dialog.close=()=>dialog.removeAttribute("open");
    fireEvent.click(screen.getByRole("button",{name:/切换 Bot，当前/}));
    fireEvent.click(within(dialog).getByText("新建 Bot"));
    changeField("名称","质量检查");
    changeField("角色指令","测试");
    fireEvent.click(within(dialog).getByText("保存并使用"));
    expect(await screen.findByRole("tab",{name:"设置",selected:true})).toBeVisible();
    expect(screen.getByLabelText("名称")).toHaveValue("质量检查");
  });

  it("migrates Bot and group history and continues chatting without restoring the archived project", async () => {
    const user = userEvent.setup();
    localStorage.setItem("codebench.bots.v1", JSON.stringify([
      { id: "qa", name: "验证助手", instructions: "检查异常路径", memory: "" }
    ]));
    invokeMock.mockImplementation(async command => command === "load_workspace_state" ? {
      projects: [{ id: "p", name: "测试仓库", archived: true, path: "/repo", lastThreadId: "direct", threads: [
        { id: "direct", botId: "qa", botMain: true },
        { id: "group", team: { name: "验证组", memberIds: ["qa"], coordinatorId: "qa", mode: "free", allowTemporary: false } }
      ] }],
      runStateByThread: {
        direct: { transcript: [{ text: "主聊天历史" }] },
        group: { transcript: [{ text: "群聊历史" }] }
      }
    } : null);
    const submit = vi.fn(async function* () {
      yield { type: "result", subtype: "success", result: "新的回答" } satisfies AgentEvent;
    });
    render(<App agentClient={{ submit }} />);
    await user.click(await screen.findByTitle("验证助手 的主聊天"));
    expect(within(screen.getByLabelText("Conversation")).getByText("主聊天历史")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /验证组.*群聊/ }));
    expect(within(screen.getByLabelText("Conversation")).getByText("群聊历史")).toBeInTheDocument();
    expect(screen.getByLabelText("关联项目")).toHaveValue("");
    await user.type(screen.getByLabelText("任务输入"), "继续聊{Enter}");
    await screen.findByText("新的回答", { selector: ".conversation *" });
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ cwd: undefined, tools: [], mcpServers: {} }));
    expect(screen.queryByText(/已移除的项目/)).toBeNull();
    const picker = screen.getByLabelText("关联项目");
    await waitFor(()=>expect(picker).toBeEnabled());
    openDialogMock.mockResolvedValueOnce("/repo");
    await user.selectOptions(picker, "@folder");
    expect(picker).toHaveValue("p");
    expect(screen.getByLabelText("Conversation")).toHaveTextContent("群聊历史");
    await user.type(screen.getByLabelText("任务输入"), "查看项目{Enter}");
    await waitFor(()=>expect(submit).toHaveBeenLastCalledWith(expect.objectContaining({ cwd: "/repo", threadId: "group" })));
    await waitFor(()=>expect(picker).toBeEnabled());
    await user.selectOptions(picker, "@folder");
    expect(picker).toHaveValue("p");
    openDialogMock.mockResolvedValueOnce("/other/新仓库");
    await user.selectOptions(picker, "@folder");
    expect(await within(picker).findByText("新仓库")).toBeInTheDocument();
    expect(picker).toHaveDisplayValue("新仓库");
    expect(screen.getByLabelText("Conversation")).toHaveTextContent("群聊历史");
  });

  it("runs a disk-backed Bot with its home, memory preamble and a needs-you badge", async () => {
    const user = userEvent.setup();
    const client = { submit: vi.fn(async function* () {
      yield { type: "result", subtype: "success", result: "完成" } satisfies AgentEvent;
    }) };
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    try {
      invokeMock.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
        if (command === "list_bots") return [{
          id: "bot-1", path: "/home/.agentmatrix/bots/bot-1", soul: "检查异常路径",
          memory: "# Memory\n\n- 2026-12-18 用户偏好中文汇报\n",
          bot_json: { id: "bot-1", name: "磁盘助手", firstRunDone: true }
        }];
        if (command === "read_bot_file" && args?.rel === "items.json") return JSON.stringify([
          { id: "i1", title: "发布", doneMeans: "", status: "needs_you", ask: "发布吗？", options:["确认发布"], createdAt: "t", updatedAt: "t" }
        ]);
        return null;
      });
      render(<App agentClient={client} />);
      const dialog = document.querySelector("dialog.bot-picker") as HTMLDialogElement;
      dialog.showModal = () => dialog.setAttribute("open", "");
      dialog.close = () => dialog.removeAttribute("open");
      await user.click(screen.getByRole("button", { name: /切换 Bot，当前/ }));
      expect(await within(dialog).findByText("需要你 1")).toBeInTheDocument();
      await user.click(within(dialog).getByRole("button", { name: /磁盘助手.*检查异常路径/ }));
      await user.type(screen.getByLabelText("任务输入"), "开始{Enter}");
      expect(client.submit).toHaveBeenCalledWith(expect.objectContaining({
        botHome: "/home/.agentmatrix/bots/bot-1",
        systemPrompt: expect.stringMatching(/记忆笔记[\s\S]*用户偏好中文汇报/)
      }));
      await user.click(screen.getByRole("button", { name: /Bot · 群聊/ }));
      await user.click(await screen.findByRole("button",{name:"1 个需要你，打开待办"}));
      expect(screen.getByRole("tab",{name:/待办/,selected:true})).toBeVisible();
      await user.click(screen.getByRole("button",{name:"确认发布"}));
      expect(await screen.findByText("确认发布",{selector:".conversation *:not(button)"})).toBeVisible();
      expect(screen.getByRole("tab",{name:/待办/,selected:true})).toBeVisible();
    } finally {
      delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    }
  });

  it("keeps drafts per thread and passes only the bound Bot instructions to the SDK", async () => {
    const user = userEvent.setup();
    const client = { submit: vi.fn(async function* () {
      yield { type: "result", subtype: "success", result: "完成" } satisfies AgentEvent;
    }) };
    localStorage.setItem("codebench.bots.v1", JSON.stringify([
      { id: "qa", name: "验证助手", instructions: "检查异常路径", memory: "使用中文汇报" }
    ]));
    render(<App agentClient={client} />);
    await user.type(screen.getByLabelText("任务输入"), "旧草稿");
    await user.click(screen.getByRole("button", { name: "当前工作区对话" }));
    expect(screen.getByLabelText("任务输入")).toHaveValue("");
    const dialog = document.querySelector("dialog.bot-picker") as HTMLDialogElement;
    dialog.showModal = () => dialog.setAttribute("open", "");
    dialog.close = () => dialog.removeAttribute("open");
    await user.click(screen.getByRole("button", { name: /切换 Bot，当前/ }));
    await user.click(within(dialog).getByRole("button", { name: /验证助手.*检查异常路径/ }));
    await user.type(screen.getByLabelText("任务输入"), "验证{Enter}");
    expect(client.submit).toHaveBeenCalledWith(expect.objectContaining({
      prompt: "验证", systemPrompt: expect.stringMatching(/验证助手[\s\S]*检查异常路径[\s\S]*使用中文汇报/)
    }));
    await user.click(screen.getByRole("button", { name: /普通对话/ }));
    await user.click(within(screen.getByRole("complementary", { name: "Sessions" })).getByTitle("新对话"));
    expect(screen.getByLabelText("任务输入")).toHaveValue("旧草稿");
    expect(screen.getByRole("button", { name: "切换 Bot，当前为默认助手" })).toBeInTheDocument();
  });

  it("renders a simplified standalone agent console shell", async () => {
    const user = userEvent.setup();
    render(<App />);

    expect(screen.getByRole("complementary", { name: "Sessions" })).toBeInTheDocument();
    expect(screen.getByRole("main", { name: "Agent Console" })).toBeInTheDocument();
    expect(screen.queryByRole("complementary", { name: "Projects and threads" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "运行设置" }));

    expect(screen.getByRole("dialog", { name: "设置中心" })).toBeInTheDocument();
    expect(screen.queryByRole("complementary", { name: "运行配置" })).not.toBeInTheDocument();
  });

  it("opens a centered settings center with model, appearance, run, and MCP pages", async () => {
    const user = userEvent.setup();
    render(<App agentClient={createStreamingClient([])} />);

    await user.click(screen.getByRole("button", { name: "运行设置" }));

    const dialog = screen.getByRole("dialog", { name: "设置中心" });
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveClass("settings-center");
    expect(screen.getByRole("tab", { name: "模型" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "外观" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "运行" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "MCP" })).toBeInTheDocument();
    expect(screen.queryByRole("complementary", { name: "运行配置" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "外观" }));
    expect(screen.getByRole("heading", { name: "外观" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "石墨" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "午夜" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "暖纸" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "高对比" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "青色" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "琥珀" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "橙色" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "紫色" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "午夜" }));
    await user.click(screen.getByRole("button", { name: "琥珀" }));
    await user.click(screen.getByLabelText("紧凑模式"));

    expect(document.querySelector(".codex-window")).toHaveAttribute("data-theme", "midnight");
    expect(document.querySelector(".codex-window")).toHaveAttribute("data-accent", "amber");
    expect(invokeMock).toHaveBeenCalledWith("save_run_settings", expect.objectContaining({
      settings: expect.objectContaining({
        appearance: expect.objectContaining({
          theme: "midnight",
          accentColor: "amber",
          compactMode: true
        })
      })
    }));

    await user.click(screen.getByRole("tab", { name: "运行" }));
    expect(screen.getByRole("heading", { name: "运行" })).toBeInTheDocument();
    await user.clear(screen.getByLabelText("工作目录"));
    await user.type(screen.getByLabelText("工作目录"), "/Users/matrixy/project");

    expect(invokeMock).toHaveBeenCalledWith("save_run_settings", expect.objectContaining({
      settings: expect.objectContaining({
        cwd: "/Users/matrixy/project"
      })
    }));

    await user.click(screen.getByRole("tab", { name: "MCP" }));
    expect(screen.getByRole("heading", { name: "MCP" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "新增 MCP Server" }));
    await user.type(screen.getByLabelText("MCP 名称"), "Filesystem");
    await user.type(screen.getByLabelText("MCP 可执行命令"), "npx");
    await user.type(screen.getByLabelText("MCP 启动参数"), "-y\n@modelcontextprotocol/server-filesystem");
    await user.type(screen.getByLabelText("MCP 环境变量"), "ROOT=/Users/matrixy");
    await user.click(screen.getByRole("button", { name: "保存 MCP" }));

    expect(screen.getByText("Filesystem")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("save_run_settings", expect.objectContaining({
      settings: expect.objectContaining({
        mcpServers: expect.arrayContaining([
          expect.objectContaining({
            name: "Filesystem",
            command: "npx -y @modelcontextprotocol/server-filesystem",
            env: "ROOT=/Users/matrixy",
            enabled: true
          })
        ])
      })
    }));
  });

  it("groups advanced run settings into scannable SDK sections", async () => {
    const user = userEvent.setup();
    render(<App agentClient={createStreamingClient([])} />);

    await user.click(screen.getByRole("button", { name: "运行设置" }));
    await user.click(screen.getByRole("tab", { name: "运行" }));

    expect(screen.getByRole("heading", { name: "基础运行" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Raw SDK Options JSON")).not.toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "工具与子 Agent" }));
    expect(screen.getByLabelText("Agents JSON")).toHaveClass("code-textarea");
    await user.type(screen.getByLabelText("搜索设置"), "json");
    await user.click(screen.getByRole("tab", { name: "高级配置" }));
    expect(screen.getByLabelText("Raw SDK Options JSON")).toHaveClass("code-textarea");
  });

  it("keeps the idle header focused on the conversation and Bot", () => {
    render(<App agentClient={createStreamingClient([])} />);
    const header = screen.getByRole("banner");
    expect(header).toHaveAttribute("title", "/Users/matrixy/Documents/Codex/claude_code_desktop");
    expect(within(header).queryByLabelText("运行摘要")).not.toBeInTheDocument();
    expect(within(header).getByRole("button", {name:/切换 Bot/})).toBeInTheDocument();
    expect(within(header).queryByText("群聊")).not.toBeInTheDocument();
  });

  it("uses the dark workbench appearance as the default first-run UI", () => {
    render(<App agentClient={createStreamingClient([])} />);

    expect(document.querySelector(".codex-window")).toHaveAttribute("data-theme", "dark");
    expect(document.querySelector(".codex-window")).toHaveAttribute("data-accent", "cyan");
  });

  it("renders a compact empty workbench state instead of a blank conversation", () => {
    render(<App agentClient={createStreamingClient([])} />);

    const emptyWorkbench = screen.getByRole("region", { name: "空工作台" });
    expect(within(emptyWorkbench).getByText("今天想做点什么？")).toBeInTheDocument();
    expect(within(emptyWorkbench).getByText("AgentMatrix")).toBeInTheDocument();
    expect(within(emptyWorkbench).queryByText("Claude Sonnet")).not.toBeInTheDocument();
    expect(screen.getByRole("button",{name:"权限模式 默认审批"})).toBeInTheDocument();
  });

  it("opens run details with live event counts and recent event metadata", async () => {
    const user = userEvent.setup();
    render(
      <App
        agentClient={createStreamingClient([
          { type: "session_start", sessionId: "details-session" },
          { type: "tool_start", toolUseId: "tool-read", name: "Read", input: { file_path: "apps/desktop/src/App.tsx" } },
          { type: "tool_delta", toolUseId: "tool-read", delta: "读取 App.tsx" },
          {
            type: "approval_request",
            approvalId: "approval-bash-1",
            toolName: "Bash",
            message: "Bash 需要在桌面端批准后才能执行。",
            input: { command: "pnpm test" }
          },
          { type: "error", message: "sidecar unavailable" }
        ])}
      />
    );

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "打开运行详情");
    await user.click(screen.getByRole("button", { name: "Send message" }));
    expect(await screen.findByText(/sidecar unavailable/)).toBeInTheDocument();

    const detailsButton = screen.getByRole("button", { name: "运行详情" });
    expect(detailsButton).toHaveAttribute("aria-pressed", "false");
    await user.click(detailsButton);
    expect(detailsButton).toHaveAttribute("aria-pressed", "true");

    const panel = screen.getByRole("complementary", { name: "运行详情" });
    expect(within(panel).getByText("details-session")).toBeInTheDocument();
    expect(within(panel).getByText("事件")).toBeInTheDocument();
    expect(within(panel).getByText("5")).toBeInTheDocument();
    expect(within(panel).getByText("工具调用")).toBeInTheDocument();
    expect(within(panel).getByText("审批请求")).toBeInTheDocument();
    expect(within(panel).getAllByText("错误").length).toBeGreaterThan(0);
    expect(within(panel).getAllByText("1")).toHaveLength(3);
    expect(within(panel).getByText("tool_start · Read")).toBeInTheDocument();
    expect(within(panel).getByText("approval_request · Bash")).toBeInTheDocument();
    expect(within(panel).getByText("error · sidecar unavailable")).toBeInTheDocument();
  });

  it("keeps file editor and run details panels mutually exclusive", async () => {
    const user = userEvent.setup();
    invokeMock.mockImplementation((command: string) => (
      command === "list_directory" ? Promise.resolve([]) : Promise.resolve(null)
    ));
    render(<App agentClient={createStreamingClient([])} />);

    const fileEditorButton = screen.getByRole("button", { name: "文件编辑器" });
    const runDetailsButton = screen.getByRole("button", { name: "运行详情" });

    await user.click(fileEditorButton);
    expect(fileEditorButton).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("选择左侧文件进行编辑")).toBeInTheDocument();
    expect(screen.queryByRole("complementary", { name: "运行详情" })).not.toBeInTheDocument();

    await user.click(runDetailsButton);
    expect(fileEditorButton).toHaveAttribute("aria-pressed", "false");
    expect(runDetailsButton).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByText("选择左侧文件进行编辑")).not.toBeInTheDocument();
    expect(screen.getByRole("complementary", { name: "运行详情" })).toBeInTheDocument();

    const toggle=screen.getByRole("button",{name:"子任务与进程"});
    await user.click(toggle);
    expect(screen.getByRole("dialog",{name:"子任务与进程"})).toBeVisible();
    await user.click(runDetailsButton);
    expect(screen.queryByRole("dialog",{name:"子任务与进程"})).toBeNull();
    expect(screen.queryByRole("tablist")).toBeNull();
    await user.click(toggle);
    await user.click(fileEditorButton);
    expect(fileEditorButton).toHaveAttribute("aria-pressed", "true");
    expect(runDetailsButton).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("选择左侧文件进行编辑")).toBeInTheDocument();
    expect(screen.queryByRole("complementary", { name: "运行详情" })).not.toBeInTheDocument();
  });

  it("submits enabled MCP servers as SDK stdio configs", async () => {
    const user = userEvent.setup();
    const client = {
      submit: vi.fn(async function* () {
        yield { type: "result", subtype: "success", result: "MCP 已接入。", usage: { changedFiles: [] } } satisfies AgentEvent;
      })
    } satisfies AgentClient;
    render(<App agentClient={client} />);

    await user.click(screen.getByRole("button", { name: "运行设置" }));
    await user.click(screen.getByRole("tab", { name: "MCP" }));
    await user.type(screen.getByLabelText("MCP 名称"), "Filesystem");
    await user.type(screen.getByLabelText("MCP 可执行命令"), "npx");
    await user.type(screen.getByLabelText("MCP 启动参数"), "-y\n@modelcontextprotocol/server-filesystem\n/tmp/project");
    await user.type(screen.getByLabelText("MCP 环境变量"), "ROOT=/Users/matrixy/project\nTOKEN=abc=123");
    await user.click(screen.getByRole("button", { name: "保存 MCP" }));
    await user.click(screen.getByRole("button", { name: "关闭运行设置" }));

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "列出 MCP 工具");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect(client.submit).toHaveBeenCalledWith(expect.objectContaining({
      mcpServers: {
        Filesystem: {
          type: "stdio",
          command: "npx",
          args: ["-y", "@modelcontextprotocol/server-filesystem", "/tmp/project"],
          env: {
            ROOT: "/Users/matrixy/project",
            TOKEN: "abc=123"
          }
        }
      }
    }));
  });

  it("allows editing an existing MCP server with structured fields", async () => {
    const user = userEvent.setup();
    render(<App agentClient={createStreamingClient([])} />);

    await user.click(screen.getByRole("button", { name: "运行设置" }));
    await user.click(screen.getByRole("tab", { name: "MCP" }));
    await user.type(screen.getByLabelText("MCP 名称"), "Filesystem");
    await user.type(screen.getByLabelText("MCP 可执行命令"), "npx");
    await user.type(screen.getByLabelText("MCP 启动参数"), "-y\n@modelcontextprotocol/server-filesystem");
    await user.click(screen.getByRole("button", { name: "保存 MCP" }));

    await user.click(screen.getByRole("button", { name: "编辑" }));
    expect(screen.getByRole("heading", { name: "编辑 MCP Server" })).toBeInTheDocument();
    expect(screen.getByLabelText("MCP 可执行命令")).toHaveValue("npx");
    expect(screen.getByLabelText("MCP 启动参数")).toHaveValue("-y\n@modelcontextprotocol/server-filesystem");

    await user.clear(screen.getByLabelText("MCP 启动参数"));
    await user.type(screen.getByLabelText("MCP 启动参数"), "-y\n@modelcontextprotocol/server-filesystem\n/tmp/project");
    await user.click(screen.getByRole("button", { name: "保存修改" }));

    expect(invokeMock).toHaveBeenCalledWith("save_run_settings", expect.objectContaining({
      settings: expect.objectContaining({
        mcpServers: expect.arrayContaining([
          expect.objectContaining({
            name: "Filesystem",
            command: "npx -y @modelcontextprotocol/server-filesystem /tmp/project"
          })
        ])
      })
    }));
  });

  it("configures skills and local plugins through helper editors", async () => {
    const user = userEvent.setup();
    const client = {
      submit: vi.fn(async function* () {
        yield { type: "result", subtype: "success", result: "扩展能力已接入。", usage: { changedFiles: [] } } satisfies AgentEvent;
      })
    } satisfies AgentClient;
    render(<App agentClient={client} />);

    await user.click(screen.getByRole("button", { name: "运行设置" }));
    await user.click(screen.getByRole("tab", { name: "运行" }));

    await user.click(screen.getByRole("tab", { name: "Skills 技能" }));
    await user.click(screen.getByRole("button", { name: "指定列表" }));
    changeField("Skills 列表", "openai-docs\nbrowser:control-in-app-browser");
    await user.click(screen.getByRole("tab", { name: "插件" }));
    changeField("本地 Plugins 路径", "/workspace/plugin-a\n/workspace/plugin-b");
    await user.click(screen.getByLabelText("关闭运行设置"));

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "检查扩展能力");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect(client.submit).toHaveBeenCalledWith(expect.objectContaining({
      skills: ["openai-docs", "browser:control-in-app-browser"],
      plugins: [
        { type: "local", path: "/workspace/plugin-a" },
        { type: "local", path: "/workspace/plugin-b" }
      ]
    }));
  });

  it("submits advanced Claude Agent SDK settings as structured request options", async () => {
    const user = userEvent.setup();
    const client = {
      submit: vi.fn(async function* () {
        yield { type: "result", subtype: "success", result: "高级 SDK 选项已接入。", usage: { changedFiles: [] } } satisfies AgentEvent;
      })
    } satisfies AgentClient;
    render(<App agentClient={client} />);

    await user.click(screen.getByRole("button", { name: "运行设置" }));
    await user.click(screen.getByRole("tab", { name: "运行" }));
    await user.click(screen.getByRole("tab", { name: "工具与子 Agent" }));
    await user.type(screen.getByLabelText("附加目录"), "/workspace/shared\n/workspace/docs");
    await user.clear(screen.getByLabelText("内置工具集"));
    await user.type(screen.getByLabelText("内置工具集"), "preset:claude_code");
    changeField("工具别名 JSON", JSON.stringify({ Bash: "mcp__workspace__bash" }));
    await user.type(screen.getByLabelText("主 Agent"), "planner");
    changeField("Agents JSON", JSON.stringify({
      planner: {
        description: "Plans work",
        prompt: "Plan before coding",
        tools: ["Read"]
      }
    }));
    await user.click(screen.getByLabelText("转发子 Agent 文本"));
    await user.click(screen.getByLabelText("子 Agent 进度摘要"));
    await user.click(screen.getByRole("tab", { name: "会话与安全" }));
    await user.click(screen.getByLabelText("继续最近会话"));
    await user.click(screen.getByLabelText("恢复时 Fork 会话"));
    await user.type(screen.getByLabelText("恢复到消息 ID"), "message-uuid");
    await user.click(screen.getByLabelText("持久化 SDK 会话"));
    await user.click(screen.getByLabelText("启用文件 Checkpoint"));
    changeField("Sandbox JSON", JSON.stringify({ enabled: true, autoAllowBashIfSandboxed: true }));
    await user.click(screen.getByRole("tab", { name: "推理与预算" }));
    changeField("Thinking JSON", JSON.stringify({ type: "adaptive" }));
    await user.type(screen.getByLabelText("推理强度"), "high");
    await user.type(screen.getByLabelText("最大思考 Token"), "4096");
    await user.type(screen.getByLabelText("最大预算 USD"), "1.25");
    await user.clear(screen.getByLabelText("任务预算 Token"));
    await user.type(screen.getByLabelText("任务预算 Token"), "12000");
    await user.click(screen.getByRole("tab", { name: "高级配置" }));
    await user.selectOptions(screen.getByLabelText("选择 SDK 参数"), "6");
    changeField("Plugins JSON", JSON.stringify([{ type: "local", path: "/workspace/plugin" }]));
    await user.clear(screen.getByLabelText("Skills"));
    await user.type(screen.getByLabelText("Skills"), "all");
    await user.selectOptions(screen.getByLabelText("选择 SDK 参数"), "1");
    changeField("Settings JSON", JSON.stringify({ permissions: { allow: ["Read(*)"] } }));
    await user.selectOptions(screen.getByLabelText("选择 SDK 参数"), "2");
    changeField("Managed Settings JSON", JSON.stringify({ sandbox: { enabled: true } }));
    await user.type(screen.getByLabelText("设置来源"), "user,project");
    await user.click(screen.getByRole("tab", { name: "运行环境" }));
    await user.click(screen.getByLabelText("提示建议"));
    await user.click(screen.getByLabelText("Hook 事件"));
    await user.click(screen.getByLabelText("Debug 日志"));
    await user.type(screen.getByLabelText("Debug 文件"), "/tmp/claude-debug.log");
    await user.click(screen.getByRole("tab", { name: "高级配置" }));
    await user.selectOptions(screen.getByLabelText("选择 SDK 参数"), "5");
    changeField("Extra Args JSON", JSON.stringify({ verbose: null }));
    await user.click(screen.getByRole("tab", { name: "运行环境" }));
    await user.type(screen.getByLabelText("Betas"), "context-1m-2025-08-07");
    await user.type(screen.getByLabelText("Claude Code 可执行文件"), "/usr/local/bin/claude");
    await user.selectOptions(screen.getByLabelText("JS Runtime"), "node");
    await user.type(screen.getByLabelText("Runtime 参数"), "--no-warnings");
    await user.click(screen.getByRole("tab", { name: "高级配置" }));
    await user.selectOptions(screen.getByLabelText("选择 SDK 参数"), "3");
    changeField("Output Format JSON", JSON.stringify({ type: "text" }));
    await user.selectOptions(screen.getByLabelText("选择 SDK 参数"), "4");
    changeField("Tool Config JSON", JSON.stringify({ askUserQuestion: { previewFormat: "html" } }));
    await user.type(screen.getByLabelText("权限提示 MCP 工具"), "mcp__approval__prompt");
    await user.type(screen.getByLabelText("Plan 模式说明"), "只产出计划。");
    await user.selectOptions(screen.getByLabelText("选择 SDK 参数"), "0");
    changeField("Raw SDK Options JSON", JSON.stringify({ allowDangerouslySkipPermissions: true }));
    await user.click(screen.getByLabelText("关闭运行设置"));

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "用高级 SDK 选项运行");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect(client.submit).toHaveBeenCalledWith(expect.objectContaining({
      additionalDirectories: ["/workspace/shared", "/workspace/docs"],
      tools: { type: "preset", preset: "claude_code" },
      toolAliases: { Bash: "mcp__workspace__bash" },
      agent: "planner",
      agents: {
        planner: {
          description: "Plans work",
          prompt: "Plan before coding",
          tools: ["Read"]
        }
      },
      forwardSubagentText: true,
      agentProgressSummaries: true,
      continue: true,
      forkSession: true,
      resumeSessionAt: "message-uuid",
      persistSession: false,
      enableFileCheckpointing: true,
      sandbox: { enabled: true, autoAllowBashIfSandboxed: true },
      thinking: { type: "adaptive" },
      effort: "high",
      maxThinkingTokens: 4096,
      maxBudgetUsd: 1.25,
      taskBudget: { total: 12000 },
      plugins: [{ type: "local", path: "/workspace/plugin" }],
      skills: "all",
      settings: { permissions: { allow: ["Read(*)"] } },
      managedSettings: { sandbox: { enabled: true } },
      settingSources: ["user", "project"],
      promptSuggestions: true,
      includeHookEvents: true,
      debug: true,
      debugFile: "/tmp/claude-debug.log",
      extraArgs: { verbose: null },
      betas: ["context-1m-2025-08-07"],
      pathToClaudeCodeExecutable: "/usr/local/bin/claude",
      executable: "node",
      executableArgs: ["--no-warnings"],
      outputFormat: { type: "text" },
      toolConfig: { askUserQuestion: { previewFormat: "html" } },
      permissionPromptToolName: "mcp__approval__prompt",
      planModeInstructions: "只产出计划。",
      allowDangerouslySkipPermissions: true,
      sdkOptions: { allowDangerouslySkipPermissions: true }
    }));
  });

  it("creates a local thread from the sidebar", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("button", { name: "当前工作区对话" }));

    expect(screen.getByRole("region", { name: "空工作台" })).toBeInTheDocument();
    expect(screen.getByLabelText("任务输入")).toHaveValue("");
    expect(screen.getAllByTitle("新对话").length).toBeGreaterThanOrEqual(2);
  });

  it("creates an isolated task and runs the agent in its worktree", async () => {
    const user = userEvent.setup();
    const client = {
      submit: vi.fn(async function* () {
        yield { type: "result", subtype: "success", result: "隔离任务完成。", usage: { changedFiles: [] } } satisfies AgentEvent;
      })
    } satisfies AgentClient;
    invokeMock.mockImplementation((command: string) => {
      if (command === "create_task_worktree") {
        return Promise.resolve({ cwd: "/tmp/codebench/worktrees/task-test", branch: "codebench/task-task-test" });
      }
      return Promise.resolve(null);
    });
    render(<App agentClient={client} />);

    await user.click(screen.getByRole("button", { name: "新隔离任务" }));
    expect(await screen.findByText("已创建隔离工作区：/tmp/codebench/worktrees/task-test")).toBeInTheDocument();

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "在隔离目录中运行");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect(client.submit).toHaveBeenCalledWith(expect.objectContaining({
      cwd: "/tmp/codebench/worktrees/task-test"
    }));
  });

  it("opens a project folder and uses it as the run cwd", async () => {
    const user = userEvent.setup();
    const client = {
      submit: vi.fn(async function* () {
        yield { type: "result", subtype: "success", result: "已在项目目录运行。", usage: { changedFiles: [] } } satisfies AgentEvent;
      })
    } satisfies AgentClient;
    openDialogMock.mockResolvedValue("/Users/matrixy/Documents/demo-app");
    render(<App agentClient={client} />);

    await user.click(screen.getByRole("button", { name: "打开文件夹" }));

    expect(await within(screen.getByRole("complementary", { name: "Sessions" })).findByText("demo-app")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "空工作台" })).getByText("demo-app")).toHaveAttribute("title", "/Users/matrixy/Documents/demo-app");
    expect(screen.getAllByTitle("/Users/matrixy/Documents/demo-app")).toHaveLength(3);
    expect(screen.queryByRole("button", { name: "Local Workspace" })).not.toBeInTheDocument();
    expect(screen.getByText("已打开项目：/Users/matrixy/Documents/demo-app")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("save_run_settings", expect.objectContaining({
      settings: expect.objectContaining({
        cwd: "/Users/matrixy/Documents/demo-app"
      })
    }));

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "分析这个项目");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect(client.submit).toHaveBeenCalledWith(expect.objectContaining({
      cwd: "/Users/matrixy/Documents/demo-app",
      prompt: "分析这个项目"
    }));
  });

  it("starts without seeded demo threads or transcript", () => {
    render(<App />);

    expect(screen.getByRole("button", { name: "新对话刚刚" })).toHaveClass("active");
    expect(screen.queryByText("比较 Claude Code 和 Codex")).not.toBeInTheDocument();
    expect(screen.queryByText("验证中文文档及 pnpm 的依赖恢复")).not.toBeInTheDocument();
  });

  it("keeps empty prompts disabled and submits a prompt with Enter", async () => {
    const user = userEvent.setup();
    render(
      <App
        agentClient={createStreamingClient([
          { type: "session_start", sessionId: "session-test" },
          { type: "text_delta", text: "我会读取上下文。" },
          { type: "tool_start", toolUseId: "tool-1", name: "Read", input: "apps/desktop/src/App.tsx" },
          { type: "tool_delta", toolUseId: "tool-1", delta: "读取 1 个文件" },
          { type: "tool_stop", toolUseId: "tool-1", content: "完成" },
          {
            type: "result",
            subtype: "success",
            result: "生成了客户端抽象。",
            usage: {
              changedFiles: [
                { path: "apps/desktop/src/services/agentClient.ts", plus: 87, minus: 0 },
                { path: "apps/desktop/src/App.tsx", plus: 34, minus: 18 },
                { path: "apps/desktop/src/App.test.tsx", plus: 61, minus: 9 },
                { path: "apps/desktop/src/styles.css", plus: 28, minus: 0 }
              ]
            }
          }
        ])}
      />
    );
    const composer = screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文");
    const sendButton = screen.getByRole("button", { name: "Send message" });

    expect(sendButton).toBeDisabled();

    await user.type(composer, "把侧边栏变成可交互");
    expect(sendButton).toBeEnabled();
    await user.keyboard("{Enter}");

    expect(composer).toHaveValue("");
    expect(screen.getAllByText("把侧边栏变成可交互").length).toBeGreaterThan(0);
    expect(await screen.findByText("我会读取上下文。")).toBeInTheDocument();
    // Start, progress and result of one tool call render as a single action row.
    const readRow = document.querySelector<HTMLElement>('.tool-call[data-kind="read"]');
    expect(readRow).toHaveTextContent(/读取\s*App\.tsx/);
    expect(readRow?.querySelector("[title]")).toHaveAttribute("title", "apps/desktop/src/App.tsx");
    await user.click(within(readRow!).getByRole("button", { expanded: false }));
    expect(within(readRow!).getByText("完成")).toBeInTheDocument();
    expect(screen.getByText("已编辑 4 个文件")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "再显示 1 个文件⌄" })).toBeInTheDocument();
    expect(screen.getByText("生成了客户端抽象。")).toBeInTheDocument();
    expect(screen.getByText("已完成")).toBeInTheDocument();
  });

  it("names a new thread from its first task while it is queued", async () => {
    const user = userEvent.setup();
    render(<App agentClient={createStreamingClient([])} />);

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "为线程生成一个准确标题");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect(await screen.findByRole("button", { name: "为线程生成一个准确标题刚刚" })).toBeInTheDocument();
  });

  it("collapses long tool code output and uses command styling for shell tools", async () => {
    const user = userEvent.setup();
    render(
      <App
        agentClient={createStreamingClient([
          { type: "session_start", sessionId: "tool-ui-session" },
          { type: "tool_start", toolUseId: "tool-read", name: "Read", input: "/tmp/JobStatisticsService.java" },
          {
            type: "tool_stop",
            toolUseId: "tool-read",
            content: "package com.example;\n\nimport java.util.List;\n\npublic interface JobStatisticsService {\n  void statistics(List<String> lines);\n}"
          },
          { type: "tool_start", toolUseId: "tool-bash", name: "Bash", input: { command: "pnpm --filter @app/desktop test" } },
          { type: "result", subtype: "success", result: "完成。", usage: { changedFiles: [] } }
        ])}
      />
    );

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "查看工具输出");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect(await screen.findByText("运行 1 条命令 · 读取 1 个文件")).toBeInTheDocument();
    expect(screen.getByText("pnpm --filter @app/desktop test")).toBeInTheDocument();
    // Output stays folded until the row is opened.
    const readRow = document.querySelector<HTMLElement>('.tool-call[data-kind="read"]')!;
    expect(readRow.querySelector("pre")).toBeNull();
    await user.click(within(readRow).getByRole("button", { expanded: false }));
    expect(readRow.querySelector("pre")).toHaveTextContent("package com.example;");
    // The command never reported a result; the finished run settles it instead of leaving a spinner.
    expect(document.querySelector('.tool-call[data-kind="command"]')).toHaveAttribute("data-status", "done");
  });

  it("shows running status while a stream is open", async () => {
    const user = userEvent.setup();
    let releaseStream: () => void = () => undefined;
    const streamFinished = new Promise<void>((resolve) => {
      releaseStream = resolve;
    });
    const client = {
      async *submit() {
        yield { type: "session_start", sessionId: "running-session" } satisfies AgentEvent;
        await streamFinished;
        yield { type: "result", subtype: "success", result: "完成等待中的流。", usage: { changedFiles: [] } } satisfies AgentEvent;
      }
    } satisfies AgentClient;

    render(<App agentClient={client} />);

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "保持运行状态");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect(await screen.findByText("运行中")).toBeInTheDocument();

    releaseStream();
    expect(await screen.findByText("完成等待中的流。")).toBeInTheDocument();
  });

  it("queues another thread's task and cancels it before the sidecar starts", async () => {
    const user = userEvent.setup();
    let releaseFirst: () => void = () => undefined;
    const firstFinished = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const client = {
      submit: vi.fn(async function* (request) {
        if (request.prompt === "first task") {
          await firstFinished;
        }
        yield { type: "result", subtype: "success", result: `${request.prompt} complete`, usage: { changedFiles: [] } } satisfies AgentEvent;
      }),
      cancel: vi.fn(async () => undefined)
    } satisfies AgentClient;

    render(<App agentClient={client} />);

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "first task");
    await user.click(screen.getByRole("button", { name: "Send message" }));
    await screen.findByText("运行中");

    await user.click(screen.getByRole("button", { name: "当前工作区对话" }));
    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "queued task");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect(await screen.findByText("排队中")).toBeInTheDocument();
    expect(client.submit).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "取消排队" }));

    expect(await screen.findByText("已取消")).toBeInTheDocument();
    expect(client.cancel).not.toHaveBeenCalled();
    releaseFirst();
    await user.click(screen.getByRole("button", { name: "first task刚刚" }));
    await screen.findByText("first task complete");
    expect(client.submit).toHaveBeenCalledTimes(1);
  });

  it("can cancel the active run through the agent client", async () => {
    const user = userEvent.setup();
    let releaseStream: () => void = () => undefined;
    const streamFinished = new Promise<void>((resolve) => {
      releaseStream = resolve;
    });
    const client = {
      submit: vi.fn(async function* () {
        yield { type: "session_start", sessionId: "cancel-session" } satisfies AgentEvent;
        await streamFinished;
      }),
      cancel: vi.fn(async () => {
        releaseStream();
      })
    } satisfies AgentClient;

    render(<App agentClient={client} />);

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "运行很久");
    await user.click(screen.getByRole("button", { name: "Send message" }));
    await screen.findByText("运行中");
    await user.click(screen.getByRole("button", { name: "停止生成" }));

    expect(client.cancel).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("已取消")).toBeInTheDocument();
  });

  it("marks the run cancelled immediately even if the sidecar cancel promise hangs", async () => {
    const user = userEvent.setup();
    const neverSettles = new Promise<void>(() => undefined);
    const client = {
      submit: vi.fn(async function* () {
        yield { type: "session_start", sessionId: "cancel-hangs-session" } satisfies AgentEvent;
        await neverSettles;
      }),
      cancel: vi.fn(async () => {
        await neverSettles;
      })
    } satisfies AgentClient;

    render(<App agentClient={client} />);

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "卡住的运行");
    await user.click(screen.getByRole("button", { name: "Send message" }));
    await screen.findByText("运行中");
    await user.click(screen.getByRole("button", { name: "停止生成" }));

    expect(client.cancel).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("已取消")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文")).toBeEnabled();
  });

  it("resumes the previous Claude session for follow-up prompts in the same thread", async () => {
    const user = userEvent.setup();
    const client = {
      submit: vi.fn(async function* () {
        yield { type: "session_start", sessionId: "resume-session" } satisfies AgentEvent;
        yield { type: "result", subtype: "success", result: "完成。", usage: { changedFiles: [] } } satisfies AgentEvent;
      })
    } satisfies AgentClient;

    render(<App agentClient={client} />);

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "第一轮");
    await user.click(screen.getByRole("button", { name: "Send message" }));
    expect(await screen.findByText("已完成")).toBeInTheDocument();

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "继续");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect(client.submit).toHaveBeenNthCalledWith(2, expect.objectContaining({
      sessionId: "resume-session",
      prompt: "继续"
    }));
  });

  it("merges consecutive text deltas into one assistant message", async () => {
    const user = userEvent.setup();
    render(
      <App
        agentClient={createStreamingClient([
          { type: "session_start", sessionId: "delta-session" },
          { type: "text_delta", text: "你好" },
          { type: "text_delta", text: "！" },
          { type: "text_delta", text: "有什么可以帮你的？" },
          { type: "result", subtype: "success", result: "完成。", usage: { changedFiles: [] } }
        ])}
      />
    );

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "测试分片");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect(await screen.findByText("你好！有什么可以帮你的？")).toBeInTheDocument();
    expect(screen.queryByText("你好")).not.toBeInTheDocument();
  });

  it("does not render a successful result summary when it duplicates streamed assistant text", async () => {
    const user = userEvent.setup();
    const greeting = "你好！👋 有什么我可以帮你的吗？";

    render(
      <App
        agentClient={createStreamingClient([
          { type: "session_start", sessionId: "duplicate-result-session" },
          { type: "text_delta", text: greeting },
          { type: "result", subtype: "success", result: greeting, usage: { changedFiles: [] } }
        ])}
      />
    );

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "你好");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect(await screen.findByText(greeting)).toBeInTheDocument();
    expect(screen.getAllByText(greeting)).toHaveLength(1);
  });

  it("does not render streaming tool JSON fragments as transcript messages", async () => {
    const user = userEvent.setup();
    render(
      <App
        agentClient={createStreamingClient([
          { type: "session_start", sessionId: "tool-json-session" },
          {
            type: "tool_start",
            toolUseId: "tool-1",
            name: "Read",
            input: { file_path: "/Users/matrixy/Downloads/build_docker.sh" }
          },
          { type: "tool_delta", toolUseId: "tool-1", delta: { partialJson: "{\"file_path\":\"" } },
          { type: "tool_delta", toolUseId: "tool-1", delta: { partialJson: "/Users" } },
          { type: "tool_delta", toolUseId: "tool-1", delta: { partialJson: "/matrixy/Downloads/build_docker.sh\"}" } },
          { type: "tool_delta", toolUseId: "tool-1", delta: "{\"partialJson\":\"legacy string fragment\"}" },
          { type: "tool_stop", toolUseId: "tool-1", content: "读取完成" },
          { type: "result", subtype: "success", result: "完成。", usage: { changedFiles: [] } }
        ])}
      />
    );

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "这个脚本有啥用");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect(await screen.findByText("build_docker.sh")).toBeInTheDocument();
    expect(screen.getByTitle("/Users/matrixy/Downloads/build_docker.sh")).toBeInTheDocument();
    expect(screen.queryByText(/partialJson/)).not.toBeInTheDocument();
  });

  it("renders assistant markdown and multiline tool output as structured transcript content", async () => {
    const user = userEvent.setup();
    const fileOutput = [
      "1\t#!/bin/bash",
      "2\tread -r -p \"请输入Docker镜像版本:\" version",
      "3\techo \"即将构建的 server 镜像：powerjob-server:$version\""
    ].join("\n");
    const analysis = [
      "## 文件分析：`build_docker.sh`",
      "",
      "这是一个用于 **PowerJob** 项目的 Docker 镜像构建脚本。",
      "",
      "```bash",
      "mvn clean package -Pdev -DskipTests -U -e",
      "```",
      "",
      "| # | 问题 |",
      "|---|------|",
      "| 1 | Agent 镜像未构建 |"
    ].join("\n");

    render(
      <App
        agentClient={createStreamingClient([
          { type: "session_start", sessionId: "format-session" },
          {
            type: "approval_request",
            approvalId: "approval-read-1",
            toolName: "Read",
            input: { file_path: "/Users/matrixy/Downloads/build_docker.sh" }
          },
          { type: "tool_stop", toolUseId: "tool-1", content: fileOutput },
          { type: "result", subtype: "success", result: analysis, usage: { changedFiles: [] } }
        ])}
      />
    );

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "分析脚本");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect(await screen.findByText("Read 需要审批")).toBeInTheDocument();
    const toolOutput = document.querySelector(".tool-output-body");
    expect(toolOutput?.textContent).toBe(fileOutput);
    expect(toolOutput).toHaveClass("tool-output-body");
    expect(screen.getByRole("heading", { name: "文件分析：build_docker.sh", level: 2 })).toBeInTheDocument();
    expect(document.querySelector(".markdown-code-body")).toHaveTextContent("mvn clean package -Pdev -DskipTests -U -e");
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.queryByText(/## 文件分析/)).not.toBeInTheDocument();
  });

  it("renders selected context as file references instead of raw prompt text", async () => {
    const user = userEvent.setup();
    render(
      <App
        agentClient={createStreamingClient([
          { type: "session_start", sessionId: "context-display-session" },
          { type: "result", subtype: "success", result: "我会参考这个文件。", usage: { changedFiles: [] } }
        ])}
      />
    );

    await user.type(
      screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"),
      "请参考：/Users/matrixy/Downloads/build_docker.sh\n这个脚本有啥用"
    );
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect(await screen.findByText("build_docker.sh")).toBeInTheDocument();
    expect(screen.getByText("/Users/matrixy/Downloads/build_docker.sh")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Conversation" })).getByText("这个脚本有啥用")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "这个脚本有啥用刚刚" })).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Conversation" })).queryByText(/请参考：\/Users\/matrixy/)).not.toBeInTheDocument();
  });

  it("keeps enough conversation padding so the composer does not cover the last response", () => {
    expect(styles).toMatch(/\.conversation\s*{[^}]*padding:\s*28px 36px 284px;/);
  });

  it("keeps the composer compact in the empty state", () => {
    expect(styles).toMatch(/\.composer-stack\s*{[^}]*width:\s*min\(820px,\s*calc\(100% - 96px\)\)/);
    expect(styles).toMatch(/\.composer textarea\s*{[^}]*min-height:\s*64px;/);
    expect(styles).toMatch(/\.composer-footer\s*{[^}]*padding:\s*9px 12px;/);
  });

  it("defines a complete dark theme instead of a flat hard-black repaint", () => {
    expect(styles).toMatch(/--app-bg:\s*#101114;/);
    expect(styles).toMatch(/--panel-bg:\s*#15171b;/);
    expect(styles).toMatch(/--surface-bg:\s*#1d2026;/);
    expect(styles).toMatch(/\.codex-window\[data-theme="graphite"\]/);
    expect(styles).toMatch(/\.codex-window\[data-theme="midnight"\]/);
    expect(styles).toMatch(/\.codex-window\[data-theme="warm"\]/);
    expect(styles).toMatch(/\.codex-window\[data-theme="contrast"\]/);
    expect(styles).toMatch(/\.theme-options/);
    expect(styles).toMatch(/\.codex-window\[data-theme="dark"\]\s+\.title-cluster strong/);
    expect(styles).toMatch(/\.codex-window\[data-theme="dark"\]\s+\.project-row\.active/);
    expect(styles).toMatch(/\.codex-window\[data-theme="dark"\]\s+\.model-summary/);
    expect(styles).toMatch(/\.codex-window\[data-theme="dark"\]\s+\.primary-action/);
  });

  it("uses global accent variables across controls instead of isolated button colors", () => {
    expect(styles).toMatch(/--accent-contrast:\s*#ffffff;/);
    expect(styles).toMatch(/\.codex-window\[data-accent="cyan"\]/);
    expect(styles).toMatch(/\.codex-window\[data-accent="amber"\]/);
    expect(styles).toMatch(/\.codex-window\[data-accent="orange"\]/);
    expect(styles).toMatch(/\.codex-window\[data-accent="purple"\]/);
    expect(styles).toMatch(/button:focus-visible[\s\S]*var\(--accent-ring\)/);
    expect(styles).toMatch(/\.primary-action[\s\S]*var\(--accent-color\)/);
    expect(styles).toMatch(/\.profile-badge[\s\S]*var\(--accent-soft\)/);
    expect(styles).toMatch(/\.model-summary[\s\S]*var\(--accent-soft\)/);
  });

  it("switches SDK permission mode from the composer approval menu", async () => {
    const user = userEvent.setup();
    const client = {
      submit: vi.fn(async function* () {
        yield { type: "result", subtype: "success", result: "已使用审批模式。", usage: { changedFiles: [] } } satisfies AgentEvent;
      })
    } satisfies AgentClient;

    render(<App agentClient={client} />);

    await user.click(screen.getByRole("button", { name: "权限模式 默认审批" }));
    await user.click(screen.getByRole("menuitem", { name: "自动接受编辑" }));

    expect(screen.getByRole("button", { name: "权限模式 自动接受编辑" })).toBeInTheDocument();

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "修改文件");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect(client.submit).toHaveBeenCalledWith(expect.objectContaining({
      permissionMode: "acceptEdits",
      prompt: "修改文件",
      systemPrompt: expect.stringContaining("You are a pragmatic senior software engineering agent")
    }));
  });

  it("sends the built-in system prompt and appends user system instructions", async () => {
    const user = userEvent.setup();
    const client = {
      submit: vi.fn(async function* () {
        yield { type: "result", subtype: "success", result: "已使用系统提示。", usage: { changedFiles: [] } } satisfies AgentEvent;
      })
    } satisfies AgentClient;

    render(<App agentClient={client} />);

    await user.click(screen.getByRole("button", { name: "运行设置" }));
    await user.click(screen.getByRole("tab", { name: "运行" }));
    await user.type(screen.getByLabelText("附加系统提示"), "所有回答先给风险，再给方案。");
    await user.click(screen.getByLabelText("关闭运行设置"));

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "分析项目");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect(client.submit).toHaveBeenCalledWith(expect.objectContaining({
      prompt: "分析项目",
      systemPrompt: expect.stringContaining("You are a pragmatic senior software engineering agent")
    }));
    expect(client.submit).toHaveBeenCalledWith(expect.objectContaining({
      systemPrompt: expect.stringContaining("Additional user system instructions:\n所有回答先给风险，再给方案。")
    }));
  });

  it("adds context references from the native picker", async () => {
    const user = userEvent.setup();
    const client = {
      submit: vi.fn(async function* () {
        yield { type: "result", subtype: "success", result: "已读取上下文。", usage: { changedFiles: [] } } satisfies AgentEvent;
      })
    } satisfies AgentClient;
    openDialogMock.mockResolvedValueOnce([
      "/Users/matrixy/project/src/App.tsx",
      "/Users/matrixy/project/README.md"
    ]);
    render(<App agentClient={client} />);

    await user.click(screen.getByRole("button", { name: "添加上下文" }));

    expect(openDialogMock).toHaveBeenCalledWith({
      directory: false,
      multiple: true,
      title: "选择要添加到上下文的文件"
    });
    expect(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文")).toHaveValue("");
    expect(screen.getByText("App.tsx")).toBeInTheDocument();
    expect(screen.getByText("README.md")).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "添加上下文" })).not.toBeInTheDocument();

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "总结一下");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect(client.submit).toHaveBeenCalledWith(expect.objectContaining({
      prompt: "请参考：/Users/matrixy/project/src/App.tsx\n请参考：/Users/matrixy/project/README.md\n总结一下"
    }));
  });

  it("falls back to manual context entry when the native picker is unavailable", async () => {
    const user = userEvent.setup();
    openDialogMock.mockRejectedValueOnce(new Error("dialog plugin unavailable"));
    render(<App agentClient={createStreamingClient([])} />);

    await user.click(screen.getByRole("button", { name: "添加上下文" }));
    expect(screen.getByRole("dialog", { name: "添加上下文" })).toBeInTheDocument();

    await user.type(screen.getByLabelText("文件或目录路径"), "apps/desktop/src/App.tsx");
    await user.click(screen.getByRole("button", { name: "添加到输入" }));

    expect(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文")).toHaveValue("");
    expect(screen.getByText("App.tsx")).toBeInTheDocument();
  });

  it("removes selected context references from the composer", async () => {
    const user = userEvent.setup();
    openDialogMock.mockResolvedValueOnce("/Users/matrixy/project/src/App.tsx");
    render(<App agentClient={createStreamingClient([])} />);

    await user.click(screen.getByRole("button", { name: "添加上下文" }));
    expect(screen.getByText("App.tsx")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "移除上下文 App.tsx" }));

    expect(screen.queryByText("App.tsx")).not.toBeInTheDocument();
  });

  it("renders the context dialog outside of the composer form", async () => {
    const user = userEvent.setup();
    openDialogMock.mockRejectedValueOnce(new Error("dialog plugin unavailable"));
    render(<App agentClient={createStreamingClient([])} />);

    await user.click(screen.getByRole("button", { name: "添加上下文" }));

    const composer = document.querySelector(".composer");
    const dialog = screen.getByRole("dialog", { name: "添加上下文" });
    expect(composer).not.toContainElement(dialog);
  });

  it("creates and switches model profiles for sidecar requests", async () => {
    const user = userEvent.setup();
    const client = {
      submit: vi.fn(async function* () {
        yield { type: "result", subtype: "success", result: "已按指定模型运行。", usage: { changedFiles: [] } } satisfies AgentEvent;
      })
    } satisfies AgentClient;

    render(<App agentClient={client} />);

    await user.click(screen.getByRole("button", { name: "运行设置" }));
    expect(screen.getByRole("dialog", { name: "设置中心" })).toBeInTheDocument();
    expect(screen.queryByLabelText("工作目录")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("最大轮次")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("权限模式")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("允许工具")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("禁用工具")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("附加系统提示")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "新增模型配置" }));
    expect(screen.getByRole("dialog", { name: "新增模型配置" })).toBeInTheDocument();
    await user.type(screen.getByLabelText("新配置名称"), "Company Gateway");
    await user.type(screen.getByLabelText("新模型 ID"), "claude-custom-dev");
    await user.type(screen.getByLabelText("新备用模型"), "claude-sonnet-fallback");
    await user.type(screen.getByLabelText("新 API 地址"), "https://gateway.example.test");
    await user.type(screen.getByLabelText("新 API Key"), "sk-test");
    await user.click(screen.getByRole("button", { name: "保存并启用" }));

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "用指定模型运行");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect(client.submit).toHaveBeenCalledWith(expect.objectContaining({
      apiKey: "sk-test",
      baseUrl: "https://gateway.example.test",
      fallbackModel: "claude-sonnet-fallback",
      model: "claude-custom-dev",
      prompt: "用指定模型运行"
    }));
  });

  it("quick-switches model profiles from a centered switch dialog", async () => {
    const user = userEvent.setup();
    const client = {
      submit: vi.fn(async function* () {
        yield { type: "result", subtype: "success", result: "已切换模型。", usage: { changedFiles: [] } } satisfies AgentEvent;
      })
    } satisfies AgentClient;
    invokeMock.mockResolvedValue({
      activeModelProfileId: "profile-sonnet",
      modelProfiles: [
        {
          id: "profile-sonnet",
          name: "Claude Official",
          model: "claude-sonnet-4-5",
          fallbackModel: "",
          baseUrl: "https://api.anthropic.com",
          apiKey: ""
        },
        {
          id: "profile-deepseek",
          name: "DeepSeek",
          model: "deepseek-chat",
          fallbackModel: "",
          baseUrl: "https://api.deepseek.com",
          apiKey: ""
        }
      ],
      cwd: "/Users/matrixy/project",
      maxTurns: 4,
      permissionMode: "default",
      allowedTools: "",
      disallowedTools: "",
      systemPrompt: ""
    });

    render(<App agentClient={client} />);

    await user.click(await screen.findByRole("button", { name: "当前模型 Claude Official" }));
    expect(screen.getByRole("dialog", { name: "模型切换" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /启用 DeepSeek/ }));
    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "用 deepseek 跑");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect(client.submit).toHaveBeenCalledWith(expect.objectContaining({
      baseUrl: "https://api.deepseek.com",
      model: "deepseek-chat",
      prompt: "用 deepseek 跑"
    }));
  });

  it("adds a model profile from a nested switch dialog form", async () => {
    const user = userEvent.setup();
    const client = {
      submit: vi.fn(async function* () {
        yield { type: "result", subtype: "success", result: "新增模型已启用。", usage: { changedFiles: [] } } satisfies AgentEvent;
      })
    } satisfies AgentClient;

    render(<App agentClient={client} />);

    await user.click(screen.getByRole("button", { name: /当前模型/ }));
    await user.click(screen.getByRole("button", { name: "新增模型配置" }));

    expect(screen.getByRole("dialog", { name: "新增模型配置" })).toBeInTheDocument();

    await user.type(screen.getByLabelText("新配置名称"), "SSSAiCode");
    await user.type(screen.getByLabelText("新模型 ID"), "sssaicode-v1");
    await user.type(screen.getByLabelText("新 API 地址"), "https://sssaicodeapi.com");
    await user.type(screen.getByLabelText("新 API Key"), "sk-switch-dialog");
    await user.click(screen.getByRole("button", { name: "保存并启用" }));

    expect(screen.queryByRole("dialog", { name: "新增模型配置" })).not.toBeInTheDocument();

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "用新增模型运行");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect(client.submit).toHaveBeenCalledWith(expect.objectContaining({
      apiKey: "sk-switch-dialog",
      baseUrl: "https://sssaicodeapi.com",
      model: "sssaicode-v1",
      prompt: "用新增模型运行"
    }));
  });

  it("fills the model id suggestions from the endpoint's model list", async () => {
    const user = userEvent.setup();
    invokeMock.mockImplementation(async (command: string) => command === "list_models" ? ["deepseek-chat", "deepseek-v4-pro"] : null);
    render(<App agentClient={createStreamingClient([])} />);
    await user.click(screen.getByRole("button", { name: "运行设置" }));
    await user.click(screen.getByRole("button", { name: "新增模型配置" }));
    await user.type(screen.getByLabelText("新 API 地址"), "https://api.deepseek.com/anthropic");
    await user.type(screen.getByLabelText("新 API Key"), "sk-test");
    await user.click(screen.getByRole("button", { name: "获取模型列表" }));
    expect(await screen.findByText(/已获取 2 个模型/)).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("list_models", { baseUrl: "https://api.deepseek.com/anthropic", apiKey: "sk-test" });
    await user.click(screen.getByRole("button", { name: "展开模型 ID列表" }));
    expect(within(screen.getByRole("listbox",{name:"模型 ID列表"})).getAllByRole("option")).toHaveLength(2);
    await user.click(screen.getByRole("option", { name: "deepseek-chat" }));
    expect(screen.getByLabelText("新模型 ID")).toHaveValue("deepseek-chat");
    invokeMock.mockReset();
  });

  it("manages model profiles with card actions inspired by CCSwitch", async () => {
    const user = userEvent.setup();
    render(<App agentClient={createStreamingClient([])} />);

    await user.click(screen.getByRole("button", { name: "运行设置" }));
    await user.click(screen.getByRole("button", { name: "新增模型配置" }));
    await user.type(screen.getByLabelText("新配置名称"), "DeepSeek");
    await user.type(screen.getByLabelText("新模型 ID"), "deepseek-chat");
    await user.type(screen.getByLabelText("新 API 地址"), "https://api.deepseek.com");
    await user.click(screen.getByRole("button", { name: "保存并启用" }));

    // The newly saved profile is active, so its card offers no "启用" action.
    expect(screen.getByRole("button", { name: /编辑 DeepSeek/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /启用 DeepSeek/ })).not.toBeInTheDocument();
    expect(screen.getByText("当前启用")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /复制 DeepSeek/ }));
    expect(screen.getByRole("button", { name: /编辑 DeepSeek Copy/ })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /启用 Claude Sonnet/ }));
    expect(screen.getByText("当前启用")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /编辑 DeepSeek Copy/ }));
    expect(screen.getByRole("dialog", { name: "编辑模型配置" })).toBeInTheDocument();
    expect(screen.getByLabelText("编辑配置名称")).toHaveValue("DeepSeek Copy");
    await user.clear(screen.getByLabelText("编辑配置名称"));
    await user.type(screen.getByLabelText("编辑配置名称"), "DeepSeek Edited");
    await user.click(screen.getByRole("button", { name: "保存修改" }));
    expect(screen.getByRole("button", { name: /编辑 DeepSeek Edited/ })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /删除 DeepSeek Edited/ }));
    expect(screen.queryByRole("button", { name: /DeepSeek Edited/ })).not.toBeInTheDocument();
  });

  it("persists model profiles through the Tauri settings store and hands API keys over for the keychain", async () => {
    const user = userEvent.setup();
    const firstRender = render(<App agentClient={createStreamingClient([])} />);

    await user.click(screen.getByRole("button", { name: "运行设置" }));
    await user.click(screen.getByRole("button", { name: "新增模型配置" }));
    await user.type(screen.getByLabelText("新配置名称"), "Company Gateway");
    await user.type(screen.getByLabelText("新模型 ID"), "deepseek-v4-pro");
    await user.type(screen.getByLabelText("新备用模型"), "claude-fallback");
    await user.type(screen.getByLabelText("新 API 地址"), "https://gateway.example.test");
    await user.type(screen.getByLabelText("新 API Key"), "sk-should-not-persist");
    await user.click(screen.getByRole("button", { name: "保存并启用" }));

    expect(invokeMock).toHaveBeenCalledWith("save_run_settings", expect.objectContaining({
      settings: expect.objectContaining({
        modelProfiles: expect.arrayContaining([
          expect.objectContaining({
            name: "Company Gateway",
            model: "deepseek-v4-pro",
            fallbackModel: "claude-fallback",
            baseUrl: "https://gateway.example.test",
            apiKey: "sk-should-not-persist"
          })
        ])
      })
    }));

    const savedSettings = invokeMock.mock.calls
      .filter(([command]) => command === "save_run_settings")
      .at(-1)?.[1]?.settings;
    // 模拟 Rust 端：密钥进钥匙串，数据库返回的设置里 apiKey 为空（钥匙串在此测试中无条目）。
    const storedSettings = {
      ...savedSettings,
      modelProfiles: savedSettings.modelProfiles.map((profile: object) => ({ ...profile, apiKey: "" }))
    };

    firstRender.unmount();
    invokeMock.mockResolvedValue(storedSettings);
    render(<App agentClient={createStreamingClient([])} />);

    expect(await screen.findByRole("button", { name: "当前模型 Company Gateway" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "运行设置" }));
    await user.click(screen.getByRole("button", { name: /编辑 Company Gateway/ }));
    expect(screen.getByLabelText("编辑模型 ID")).toHaveValue("deepseek-v4-pro");
    expect(screen.getByLabelText("编辑 API 地址")).toHaveValue("https://gateway.example.test");
    expect(screen.getByLabelText("编辑 API Key")).toHaveValue("");
  });

  it("supports diff expansion, approval, and confirmed Git restore", async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    invokeMock.mockImplementation((command: string) => {
      if (command === "create_task_worktree") {
        return Promise.resolve({ cwd: "/tmp/codebench/worktrees/revert", branch: "codebench/task-revert" });
      }
      return Promise.resolve(undefined);
    });
    render(
      <App
        agentClient={createStreamingClient([
          {
            type: "result",
            subtype: "success",
            result: "生成了真实 sidecar 返回的文件变更。",
            usage: {
              changedFiles: [
                { path: "apps/desktop/src/App.tsx", plus: 214, minus: 72 },
                { path: "apps/desktop/src/styles.css", plus: 376, minus: 209 },
                { path: "src-tauri/tauri.conf.json", plus: 8, minus: 0 },
                { path: "apps/agent-sidecar/src/index.ts", plus: 42, minus: 0 },
                { path: "packages/protocol/src/types.ts", plus: 95, minus: 0 },
                { path: "docs/superpowers/plans/implementation.md", plus: 121, minus: 13 }
              ]
            }
          }
        ])}
      />
    );

    await user.click(screen.getByRole("button", { name: "新隔离任务" }));
    await screen.findByText("已创建隔离工作区：/tmp/codebench/worktrees/revert");

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "生成 diff");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    await user.click(await screen.findByRole("button", { name: "再显示 3 个文件⌄" }));
    expect(screen.getByText("docs/superpowers/plans/implementation.md")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "收起文件⌃" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "标记已审阅" }));
    expect(screen.getByText("已标记为审核通过")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "撤销" }));
    expect(invokeMock).toHaveBeenCalledWith("restore_git_changes", expect.objectContaining({
      cwd: "/tmp/codebench/worktrees/revert",
      files: expect.arrayContaining([expect.objectContaining({ path: "apps/desktop/src/App.tsx" })])
    }));
    expect(screen.getByText("已恢复这组 Git 变更。")).toBeInTheDocument();
    confirm.mockRestore();
  });

  it("refreshes changed files from the local git diff when the stream has no diff summary", async () => {
    const user = userEvent.setup();
    invokeMock.mockImplementation((command: string) => {
      if (command === "load_git_diff_summary") {
        return Promise.resolve([
          { path: "apps/desktop/src/App.tsx", plus: 12, minus: 4, status: "mixed" },
          { path: "src-tauri/src/lib.rs", plus: 8, minus: 1, status: "staged" },
          { path: "notes/new-plan.md", plus: 0, minus: 0, status: "untracked" }
        ]);
      }
      if (command === "load_git_file_patch") {
        return Promise.resolve({
          sections: [
            { title: "未暂存变更", patch: "diff --git a/apps/desktop/src/App.tsx b/apps/desktop/src/App.tsx\n+const selected = true;" },
            { title: "已暂存变更", patch: "diff --git a/apps/desktop/src/App.tsx b/apps/desktop/src/App.tsx\n+const staged = true;" }
          ]
        });
      }
      return Promise.resolve(null);
    });
    render(
      <App
        agentClient={createStreamingClient([
          { type: "result", subtype: "success", result: "本地 diff 已刷新。", usage: { changedFiles: [] } }
        ])}
      />
    );

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "刷新真实 diff");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect(await screen.findByText("本地 diff 已刷新。")).toBeInTheDocument();
    expect(await screen.findByText("已编辑 3 个文件")).toBeInTheDocument();
    expect(screen.getByText("apps/desktop/src/App.tsx")).toBeInTheDocument();
    expect(screen.getByText("已暂存+未暂存")).toBeInTheDocument();
    expect(screen.getByText("已暂存")).toBeInTheDocument();
    expect(screen.getByText("未跟踪")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /查看 apps\/desktop\/src\/App\.tsx 的 patch/ }));
    expect(await screen.findAllByText(/diff --git a\/apps\/desktop\/src\/App\.tsx/)).toHaveLength(2);
    expect(screen.getByText("未暂存变更")).toBeInTheDocument();
    expect(screen.getByText("已暂存变更")).toBeInTheDocument();
    expect(screen.getByText(/\+const selected = true;/)).toBeInTheDocument();
    expect(screen.getByText(/\+const staged = true;/)).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("load_git_diff_summary", {
      cwd: "/Users/matrixy/Documents/Codex/claude_code_desktop"
    });
    expect(invokeMock).toHaveBeenCalledWith("load_git_file_patch", {
      cwd: "/Users/matrixy/Documents/Codex/claude_code_desktop",
      path: "apps/desktop/src/App.tsx",
      status: "mixed"
    });
  });

  it("keeps diff review separate from pending tool approval decisions", async () => {
    const user = userEvent.setup();
    const client = {
      submit: vi.fn(async function* () {
        yield { type: "session_start", sessionId: "approval-session" } satisfies AgentEvent;
        yield {
          type: "approval_request",
          approvalId: "approval-edit-1",
          toolName: "Edit",
          input: {
            message: "需要审核 apps/desktop/src/App.tsx 的变更",
            changedFiles: [{ path: "apps/desktop/src/App.tsx", plus: 12, minus: 4 }]
          }
        } satisfies AgentEvent;
      }),
      approve: vi.fn()
    } satisfies AgentClient;
    render(
      <App
        agentClient={client}
      />
    );

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "接入审批事件");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect((await screen.findAllByText("需要审核 apps/desktop/src/App.tsx 的变更")).length).toBeGreaterThan(0);
    expect(screen.getByText("已编辑 1 个文件")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "标记已审阅" }));
    expect(client.approve).not.toHaveBeenCalled();
    expect(screen.getByText("已标记为审核通过")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "允许执行" }));
    expect(client.approve).toHaveBeenCalledWith({
      type: "approval_decision",
      approvalId: "approval-edit-1",
      behavior: "allow"
    });

    expect(client.approve).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "撤销" })).toBeDisabled();
    expect(invokeMock).not.toHaveBeenCalledWith("restore_git_changes", expect.anything());
    expect(screen.getByText("已编辑 1 个文件")).toBeInTheDocument();
  });

  it("styles desktop approval wording as an approval notice", async () => {
    const user = userEvent.setup();
    render(
      <App
        agentClient={createStreamingClient([
          { type: "session_start", sessionId: "desktop-approval-session" },
          {
            type: "approval_request",
            approvalId: "approval-read-desktop-1",
            toolName: "Read",
            message: "Read 需要在桌面端批准后才能执行。",
            input: { file_path: "/Users/hx/CLAUDE/README.md" }
          },
          { type: "result", subtype: "success", result: "等待审批。", usage: { changedFiles: [] } }
        ])}
      />
    );

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "看看项目是什么");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect(await screen.findByText("审批")).toBeInTheDocument();
    expect(screen.getByText("Read 需要在桌面端批准后才能执行。")).toBeInTheDocument();
    expect(document.querySelector(".agent-line.approval-notice")).toBeInTheDocument();
  });

  it("renders explicit approval actions for pending tool permissions", async () => {
    const user = userEvent.setup();
    const client = {
      submit: vi.fn(async function* () {
        yield { type: "session_start", sessionId: "approval-actions-session" } satisfies AgentEvent;
        yield {
          type: "approval_request",
          approvalId: "approval-read-2",
          toolName: "Read",
          message: "Read 需要在桌面端批准后才能执行。",
          input: { file_path: "/Users/hx/CLAUDE/README.md" }
        } satisfies AgentEvent;
      }),
      approve: vi.fn(async () => undefined)
    } satisfies AgentClient;

    render(<App agentClient={client} />);

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "看看项目");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect(await screen.findByRole("article", { name: "需要确认的操作" })).toBeInTheDocument();
    expect(screen.getByText("Agent 想执行「Read」")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "允许执行" }));
    expect(client.approve).toHaveBeenCalledWith({
      type: "approval_decision",
      approvalId: "approval-read-2",
      behavior: "allow"
    });
  });

  it("shows pending feedback while an approval decision is being submitted", async () => {
    const user = userEvent.setup();
    const client = {
      submit: vi.fn(async function* () {
        yield { type: "session_start", sessionId: "approval-actions-pending-session" } satisfies AgentEvent;
        yield {
          type: "approval_request",
          approvalId: "approval-read-pending-1",
          toolName: "Read",
          message: "Read 需要在桌面端批准后才能执行。",
          input: { file_path: "/Users/hx/CLAUDE/README.md" }
        } satisfies AgentEvent;
      }),
      approve: vi.fn(() => new Promise<void>(() => undefined))
    } satisfies AgentClient;

    render(<App agentClient={client} />);

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "看看项目");
    await user.click(screen.getByRole("button", { name: "Send message" }));
    await user.click(await screen.findByRole("button", { name: "允许执行" }));

    expect(screen.getAllByRole("button", { name: "提交中…" })).toHaveLength(2);
  });

  it("reports that the Tauri desktop runtime is required when no client is injected", async () => {
    const user = userEvent.setup();

    render(<App />);

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "连接真实 sidecar");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect(await screen.findByText("需要在 Tauri 桌面端运行，浏览器预览不会连接 Claude Agent SDK sidecar。")).toBeInTheDocument();
    expect(screen.getByText("错误")).toBeInTheDocument();
  });

  it("shows stream errors and re-enables submission", async () => {
    const user = userEvent.setup();
    const client = {
      submit: vi.fn(async function* () {
        yield { type: "session_start", sessionId: "error-session" } satisfies AgentEvent;
        yield { type: "error", message: "sidecar unavailable" } satisfies AgentEvent;
      })
    } satisfies AgentClient;

    render(<App agentClient={client} />);

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "触发错误");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect(await screen.findByText("错误")).toBeInTheDocument();
    expect(screen.getByText("Request failed")).toBeInTheDocument();
    expect(screen.getByText("sidecar unavailable")).toBeInTheDocument();

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "再试一次");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect(client.submit).toHaveBeenCalledTimes(2);
  });

  it("deduplicates matching SDK result and stream API errors", async () => {
    const user = userEvent.setup();
    const apiError = "API Error: 401 {\"error\":{\"message\":\"Invalid API key\"}}";

    render(
      <App
        agentClient={createStreamingClient([
          { type: "session_start", sessionId: "api-error-session" },
          { type: "result", subtype: "error_during_execution", result: apiError, usage: { changedFiles: [] } } as AgentEvent,
          { type: "error", message: apiError }
        ])}
      />
    );

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "触发 API 错误");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect(await screen.findByText("错误")).toBeInTheDocument();
    expect(screen.getAllByText(apiError)).toHaveLength(1);
    expect(screen.queryByText("运行完成。")).not.toBeInTheDocument();
  });

  it("does not render long sidecar command stderr as conversation text", async () => {
    const user = userEvent.setup();
    const sidecarStderr = '$ tsx src/index.ts {"prompt":"explain why the request failed","cwd":"/Users/matrixy/Documents/Codex/claude_code_desktop","model":"claude-sonnet-4-5","maxTurns":4}';

    render(
      <App
        agentClient={createStreamingClient([
          { type: "session_start", sessionId: "sidecar-stderr-session" },
          { type: "error", message: sidecarStderr }
        ])}
      />
    );

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "触发 sidecar stderr");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect(await screen.findByText("错误")).toBeInTheDocument();
    expect(screen.queryByText(sidecarStderr)).not.toBeInTheDocument();
    expect(screen.queryByText(/tsx src\/index\.ts/)).not.toBeInTheDocument();
  });
});

it("queues a follow-up without interruption and forks from a search result", async () => {
  invokeMock.mockReset().mockResolvedValue(null);
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  const prompts:string[]=[];
  const cancel=vi.fn();
  const client:AgentClient={cancel,async *submit(request){
    prompts.push(request.prompt);
    yield {type:"session_start",sessionId:"same-session"};
    if(prompts.length===1) await gate;
    yield {type:"result",subtype:"success",result:"reply-"+prompts.length};
  }};
  const {container}=render(<App agentClient={client}/>);
  const user=userEvent.setup();
  const input=screen.getByLabelText("任务输入");
  await user.type(input,"first{Enter}");
  await screen.findByRole("button",{name:"停止生成"});
  await user.type(input,"second{Enter}");
  expect(prompts).toEqual(["first"]);
  expect(cancel).not.toHaveBeenCalled();
  expect(screen.getByText(/待发送 1/)).toBeInTheDocument();
  release();
  await screen.findByText("reply-2");
  expect(prompts).toEqual(["first","second"]);
  const dialog=container.querySelector<HTMLDialogElement>(".workbench-dialog")!;
  dialog.showModal=()=>{dialog.open=true;};
  dialog.close=()=>{dialog.open=false;};
  await user.type(screen.getByLabelText("搜索项目或线程"),"reply-1{Enter}");
  expect(within(dialog).getByPlaceholderText(/搜索消息/)).toHaveValue("reply-1");
  await user.click(within(dialog).getByRole("button",{name:"从这里分支"}));
  expect(screen.getByLabelText("Conversation")).toHaveTextContent("reply-1");
  expect(screen.getByLabelText("Conversation")).not.toHaveTextContent("reply-2");
  await user.type(screen.getByLabelText("任务输入"),"third{Enter}");
  await screen.findByText("reply-3");
  expect(prompts[2]).toContain("reply-1");
  expect(prompts[2]).not.toContain("reply-2");
});


it("blocks approval retry after the decision times out with no acknowledgement", async () => {
  invokeMock.mockReset().mockResolvedValue(null);
  const client: AgentClient = {
    // Never settles: the decision may or may not have landed on the sidecar.
    approve: vi.fn(() => new Promise<void>(() => undefined)),
    async *submit() {
      yield { type: "session_start", sessionId: "approval-stall-session" };
      yield { type: "approval_request", approvalId: "approval-stall-1", toolName: "Bash", message: "需要批准删除命令", input: { command: "rm -rf build" } };
    }
  };
  render(<App agentClient={client} />);
  const user = userEvent.setup();

  await user.type(screen.getByLabelText("任务输入"), "危险操作{Enter}");
  const card = await screen.findByLabelText("需要确认的操作");
  await user.click(within(card).getByRole("button", { name: "允许执行" }));

  // APPROVAL_DECISION_TIMEOUT_MS is 3s; wait for withTimeout to reject.
  expect(await within(card).findByText(/未收到回执/, {}, { timeout: 6000 })).toBeInTheDocument();
  expect(within(card).getByRole("button", { name: "允许执行" })).toBeDisabled();
  expect(within(card).getByRole("button", { name: "拒绝" })).toBeDisabled();
  expect(client.approve).toHaveBeenCalledTimes(1);
}, 15000);

it("allows approval retry when the decision never reached the sidecar", async () => {
  invokeMock.mockReset().mockResolvedValue(null);
  const client: AgentClient = {
    // Rejects immediately: the decision definitely did not land, so retrying is safe.
    approve: vi.fn(async () => { throw new Error("通道已关闭"); }),
    async *submit() {
      yield { type: "session_start", sessionId: "approval-reject-session" };
      yield { type: "approval_request", approvalId: "approval-reject-1", toolName: "Bash", message: "需要批准构建命令", input: { command: "pnpm build" } };
    }
  };
  render(<App agentClient={client} />);
  const user = userEvent.setup();

  await user.type(screen.getByLabelText("任务输入"), "构建项目{Enter}");
  const card = await screen.findByLabelText("需要确认的操作");
  await user.click(within(card).getByRole("button", { name: "允许执行" }));

  expect(await within(card).findByText(/通道已关闭/)).toBeInTheDocument();
  expect(within(card).getByRole("button", { name: "允许执行" })).toBeEnabled();
});

describe("任务恢复",()=>{
  beforeEach(()=>{invokeMock.mockReset();localStorage.clear();});
  it("waits on startup and saves the next attempt before submitting it with progress instead of stale approval credentials",async()=>{
    const user=userEvent.setup();
    const disk={
      projects:[{id:"p",name:"repo",path:"/repo",threads:[{id:"t",title:"修改代码"}]}],
      activeThreadId:"t",
      taskRunsById:{a:{id:"a",threadId:"t",status:"running",cwd:"/repo",prompt:"更新接口",createdAt:1,startedAt:2}},
      runStateByThread:{t:{status:"running",sessionId:"dead",pendingApprovalId:"old",transcript:[
        {id:"user",tone:"user",text:"更新接口"},
        {id:"edit",tone:"tool",text:"",tool:{name:"Edit",id:"op",target:"src/api.ts",status:"done",output:"hidden-output"}},
        {id:"answer",text:"接口字段已更新"}
      ]}}
    };
    let running=false;
    invokeMock.mockImplementation(async(cmd,args)=>{
      if(cmd==="load_workspace_state") return disk;
      if(cmd==="save_workspace_state") running=Object.values(args.state.taskRunsById).some((t:any)=>t.resumedFrom==="a" && t.status==="running");
      return null;
    });
    const submit=vi.fn(async function*(req){
      expect(running).toBe(true);
      expect(req.prompt).toContain("接口字段已更新");
      expect(req.prompt).toContain("src/api.ts");
      expect(req.prompt).not.toContain("hidden-output");
      expect(req.prompt).toContain("更新接口");
      expect(req.sessionId).toBeUndefined();
      yield {type:"result",subtype:"success",result:"剩余工作已完成"} satisfies AgentEvent;
    }) satisfies AgentClient["submit"];
    render(<App agentClient={{submit}}/>);
    const resume=await screen.findByRole("button",{name:"从中断处继续"});
    expect(submit).not.toHaveBeenCalled();
    await user.click(resume);
    await screen.findByText("剩余工作已完成");
    expect(submit).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button",{name:"从中断处继续"})).toBeNull();
  });
});

it("restores a saved group plan from the task center, waits for confirmation and completes it once",async()=>{
  const {savePlan}=await import("./utils/teamRecovery");
  const {loadBots}=await import("./utils/bots");
  const user=userEvent.setup();
  const team={name:"恢复测试",goal:"检查",memory:"",memberIds:["planner","requirements"],
    coordinatorId:"planner",allowTemporary:false,mode:"confirm" as const};
  const plan=savePlan(team,[{bot:loadBots().find(b=>b.id==="requirements")!,task:"列出验收条件",temporary:false}],true);
  const disk={
    projects:[],chats:[{id:"g",title:"群会话",team}], activeThreadId:"g",
    taskRunsById:{a:{id:"a",threadId:"g",status:"complete",prompt:"梳理需求",teamRecovery:plan,createdAt:1,startedAt:2}},
    runStateByThread:{g:{status:"complete",transcript:[{id:"user",tone:"user",text:"梳理需求"}]}}
  };
  invokeMock.mockReset().mockImplementation(async cmd=>cmd==="load_workspace_state" ? disk : null);
  const submit=vi.fn(async function*(req){
    yield {type:"result",subtype:"success",result:req.prompt.includes("本轮职责")?"已列出条件":"协调完成"} satisfies AgentEvent;
  }) satisfies AgentClient["submit"];
  render(<App agentClient={{submit}}/>);
  await screen.findByRole("button",{name:"查看待确认分工"});
  const dialog=document.querySelector("dialog.workbench-dialog") as HTMLDialogElement;
  dialog.showModal=()=>dialog.setAttribute("open","");
  dialog.close=()=>dialog.removeAttribute("open");
  await user.click(screen.getByRole("button",{name:"任务中心"}));
  await user.click(within(dialog).getByRole("button",{name:"查看待确认分工"}));
  const accept=await screen.findByRole("button",{name:"确认并执行"});
  await waitFor(()=>expect(accept).toBeEnabled());
  expect(submit).not.toHaveBeenCalled();
  await user.click(accept);
  await screen.findByText("协调完成");
  expect(submit).toHaveBeenCalledTimes(2);
  expect(submit.mock.calls[0][0].prompt).toContain("列出验收条件");
});

it("uses the backup selected in the model editor on GLM 1113 and returns to the primary on the next turn",async()=>{
  const user=userEvent.setup();
  const settings={activeModelProfileId:"glm",modelProfiles:[
    {id:"glm",name:"GLM",model:"glm-5.3",baseUrl:"https://open.bigmodel.cn/api/anthropic",apiKey:"test-glm"},
    {id:"deep",name:"DeepSeek",model:"deepseek-flash",baseUrl:"https://api.deepseek.com/anthropic",apiKey:"test-deep"}
  ]};
  invokeMock.mockReset().mockImplementation(async cmd=>cmd==="load_run_settings"?settings:null);
  let calls=0;
  const submit=vi.fn(async function*(req){
    calls++;
    yield {type:"session_start",sessionId:req.model+"-session"} satisfies AgentEvent;
    if (calls===1) yield {type:"error",message:"API Error: Request rejected (429) · [1113][余额不足或无可用资源包]"} satisfies AgentEvent;
    else yield {type:"result",subtype:"success",result:calls===2?"备用回答":"主模型回答"} satisfies AgentEvent;
  }) satisfies AgentClient["submit"];
  render(<App agentClient={{submit}}/>);
  await user.click(await screen.findByRole("button",{name:"当前模型 GLM"}));
  await user.click(screen.getByRole("button",{name:"编辑 GLM"}));
  expect(screen.getByRole("button",{name:"测试连接"})).toBeVisible();
  const select=screen.getByLabelText("故障时切换到");
  expect(select).toHaveValue("");
  await user.selectOptions(select,"deep");
  await user.click(screen.getByRole("button",{name:"保存并启用"}));
  await user.type(screen.getByLabelText("任务输入"),"你好{Enter}");
  await screen.findByText("备用回答");
  expect(screen.getByText(/本次改用 DeepSeek/)).toBeVisible();
  expect(submit.mock.calls[1][0]).toMatchObject({model:"deepseek-flash",apiKey:"test-deep",baseUrl:"https://api.deepseek.com/anthropic"});
  await user.type(screen.getByLabelText("任务输入"),"继续{Enter}");
  await screen.findByText("主模型回答");
  const next=submit.mock.calls[2][0];
  expect(next.model).toBe("glm-5.3");
  expect(next.sessionId).toBeUndefined();
  expect(next.prompt).toContain("备用回答");
});

import { readFileSync } from "node:fs";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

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
    await act(async () => {});
    expect(name).toBeVisible();
    fireEvent.keyDown(tab,{key:"ArrowRight"});
    await waitFor(() => expect(screen.getByRole("tab",{name:"活动"})).toHaveFocus());
    expect(screen.getByText("本轮暂无子任务或运行中的进程。")).toBeVisible();
    confirm.mockRestore();
    await user.click(screen.getByRole("tab",{name:"待办"}));
    await user.click(screen.getByRole("button", { name: /普通对话/ }));
    await user.click(within(screen.getByRole("complementary", { name: "会话侧栏" })).getByTitle("新对话"));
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
    expect(within(screen.getByLabelText("对话内容")).getByText("主聊天历史")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /验证组.*群聊/ }));
    expect(within(screen.getByLabelText("对话内容")).getByText("群聊历史")).toBeInTheDocument();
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
    expect(screen.getByLabelText("对话内容")).toHaveTextContent("群聊历史");
    await user.type(screen.getByLabelText("任务输入"), "查看项目{Enter}");
    await waitFor(()=>expect(submit).toHaveBeenLastCalledWith(expect.objectContaining({ cwd: "/repo", threadId: "group" })));
    await waitFor(()=>expect(picker).toBeEnabled());
    await user.selectOptions(picker, "@folder");
    expect(picker).toHaveValue("p");
    openDialogMock.mockResolvedValueOnce("/other/新仓库");
    await user.selectOptions(picker, "@folder");
    expect(await within(picker).findByText("新仓库")).toBeInTheDocument();
    expect(picker).toHaveDisplayValue("新仓库");
    expect(screen.getByLabelText("对话内容")).toHaveTextContent("群聊历史");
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
    await user.click(within(screen.getByRole("complementary", { name: "会话侧栏" })).getByTitle("新对话"));
    expect(screen.getByLabelText("任务输入")).toHaveValue("旧草稿");
    expect(screen.getByRole("button", { name: "切换 Bot，当前为默认助手" })).toBeInTheDocument();
  });

  it("renders a simplified standalone agent console shell", async () => {
    const user = userEvent.setup();
    render(<App />);

    expect(screen.getByRole("complementary", { name: "会话侧栏" })).toBeInTheDocument();
    expect(screen.getByRole("main", { name: "对话工作区" })).toBeInTheDocument();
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
    expect(screen.getByRole("button", { name: "森林" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "薄荷" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "蜜蜂" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "羊皮纸" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "薄荷" }));
    await user.selectOptions(screen.getByLabelText("亮暗模式"), "dark");
    await user.click(screen.getByLabelText("紧凑模式"));

    expect(document.querySelector(".codex-window")).toHaveAttribute("data-theme", "mint");
    expect(document.querySelector(".codex-window")).toHaveAttribute("data-color-mode", "dark");
    expect(invokeMock).toHaveBeenCalledWith("save_run_settings", expect.objectContaining({
      settings: expect.objectContaining({
        appearance: expect.objectContaining({
          theme: "mint",
          colorMode: "dark",
          compactMode: true
        })
      })
    }));

    await user.click(screen.getByRole("tab", { name: "运行" }));
    expect(screen.getByRole("heading", { name: "运行" })).toBeInTheDocument();
    await user.clear(screen.getByLabelText("工作目录"));
    await user.type(screen.getByLabelText("工作目录"), "/Users/dev/project");

    expect(invokeMock).toHaveBeenCalledWith("save_run_settings", expect.objectContaining({
      settings: expect.objectContaining({
        cwd: "/Users/dev/project"
      })
    }));

    await user.click(screen.getByRole("tab", { name: "MCP" }));
    expect(screen.getByRole("heading", { name: "MCP" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "新增 MCP Server" }));
    await user.type(screen.getByLabelText("MCP 名称"), "Filesystem");
    await user.type(screen.getByLabelText("MCP 可执行命令"), "npx");
    await user.type(screen.getByLabelText("MCP 启动参数"), "-y\n@modelcontextprotocol/server-filesystem");
    await user.type(screen.getByLabelText("MCP 环境变量"), "ROOT=/Users/dev");
    await user.click(screen.getByRole("button", { name: "保存 MCP" }));

    expect(screen.getByText("Filesystem")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("save_run_settings", expect.objectContaining({
      settings: expect.objectContaining({
        mcpServers: expect.arrayContaining([
          expect.objectContaining({
            name: "Filesystem",
            command: "npx -y @modelcontextprotocol/server-filesystem",
            env: "ROOT=/Users/dev",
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
    expect(header).toHaveAttribute("title", "/Users/dev/Documents/Codex/claude_code_desktop");
    expect(within(header).queryByLabelText("运行摘要")).not.toBeInTheDocument();
    expect(within(header).getByRole("button", {name:/切换 Bot/})).toBeInTheDocument();
    expect(within(header).queryByText("群聊")).not.toBeInTheDocument();
  });

  it("uses the parchment light workbench appearance as the default first-run UI", () => {
    render(<App agentClient={createStreamingClient([])} />);

    expect(document.querySelector(".codex-window")).toHaveAttribute("data-theme", "parchment");
    expect(document.querySelector(".codex-window")).toHaveAttribute("data-color-mode", "light");
  });

  it("renders a compact empty workbench state instead of a blank conversation", () => {
    render(<App agentClient={createStreamingClient([])} />);

    const emptyWorkbench = screen.getByRole("region", { name: "空工作台" });
    expect(within(emptyWorkbench).getByText("今天想做点什么？")).toBeInTheDocument();
    expect(within(emptyWorkbench).getByText("Botyard")).toBeInTheDocument();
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
    await user.click(screen.getByRole("button", { name: "发送消息" }));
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
    await user.type(screen.getByLabelText("MCP 环境变量"), "ROOT=/Users/dev/project\nTOKEN=abc=123");
    await user.click(screen.getByRole("button", { name: "保存 MCP" }));
    await user.click(screen.getByRole("button", { name: "关闭运行设置" }));

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "列出 MCP 工具");
    await user.click(screen.getByRole("button", { name: "发送消息" }));

    expect(client.submit).toHaveBeenCalledWith(expect.objectContaining({
      mcpServers: {
        Filesystem: {
          type: "stdio",
          command: "npx",
          args: ["-y", "@modelcontextprotocol/server-filesystem", "/tmp/project"],
          env: {
            ROOT: "/Users/dev/project",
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
    for (const skill of ["openai-docs", "browser:control-in-app-browser"]) {
      changeField("技能名称", skill);
      await user.click(screen.getByRole("button", { name: "加入列表" }));
    }
    await user.click(screen.getByRole("tab", { name: "插件" }));
    changeField("本地 Plugins 路径", "/workspace/plugin-a\n/workspace/plugin-b");
    await user.click(screen.getByLabelText("关闭运行设置"));

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "检查扩展能力");
    await user.click(screen.getByRole("button", { name: "发送消息" }));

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
    await user.click(screen.getByLabelText("持久化 SDK 会话"));
    changeField("Sandbox JSON", JSON.stringify({ enabled: true, autoAllowBashIfSandboxed: true }));
    await user.click(screen.getByRole("tab", { name: "推理与预算" }));
    changeField("Thinking JSON", JSON.stringify({ type: "adaptive" }));
    await user.type(screen.getByLabelText("推理强度"), "high");
    await user.type(screen.getByLabelText("最大思考 Token"), "4096");
    await user.type(screen.getByLabelText("最大预算 USD"), "1.25");
    await user.clear(screen.getByLabelText("任务预算 Token"));
    await user.type(screen.getByLabelText("任务预算 Token"), "12000");
    await user.click(screen.getByRole("tab", { name: "高级配置" }));
    await user.click(screen.getByRole("tab", { name: "插件" }));
    changeField("本地 Plugins 路径", "/workspace/plugin");
    await user.click(screen.getByRole("tab", { name: "Skills 技能" }));
    await user.click(screen.getByRole("button", { name: "全部" }));
    await user.click(screen.getByRole("tab", { name: "高级配置" }));
    await user.selectOptions(screen.getByLabelText("选择 SDK 参数"), "1");
    changeField("Settings JSON", JSON.stringify({ permissions: { allow: ["Read(*)"] } }));
    await user.selectOptions(screen.getByLabelText("选择 SDK 参数"), "2");
    changeField("Managed Settings JSON", JSON.stringify({ sandbox: { enabled: true } }));
    await user.type(screen.getByLabelText("设置来源"), "user,project");
    await user.click(screen.getByRole("tab", { name: "运行环境" }));
    await user.click(screen.getByLabelText("Debug 日志"));
    await user.type(screen.getByLabelText("Debug 文件"), "/tmp/claude-debug.log");
    await user.click(screen.getByRole("tab", { name: "高级配置" }));
    await user.selectOptions(screen.getByLabelText("选择 SDK 参数"), "4");
    changeField("Extra Args JSON", JSON.stringify({ verbose: null }));
    await user.click(screen.getByRole("tab", { name: "运行环境" }));
    await user.type(screen.getByLabelText("Beta 功能"), "context-1m-2025-08-07");
    await user.type(screen.getByLabelText("Claude Code 可执行文件"), "/usr/local/bin/claude");
    await user.selectOptions(screen.getByLabelText("JS 运行时"), "node");
    await user.type(screen.getByLabelText("Runtime 参数"), "--no-warnings");
    await user.click(screen.getByRole("tab", { name: "高级配置" }));
    await user.selectOptions(screen.getByLabelText("选择 SDK 参数"), "3");
    changeField("Tool Config JSON", JSON.stringify({ askUserQuestion: { previewFormat: "html" } }));
    await user.type(screen.getByLabelText("Plan 模式说明"), "只产出计划。");
    await user.selectOptions(screen.getByLabelText("选择 SDK 参数"), "0");
    changeField("Raw SDK Options JSON", JSON.stringify({ allowDangerouslySkipPermissions: true }));
    await user.click(screen.getByLabelText("关闭运行设置"));

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "用高级 SDK 选项运行");
    await user.click(screen.getByRole("button", { name: "发送消息" }));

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
      persistSession: false,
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
      debug: true,
      debugFile: "/tmp/claude-debug.log",
      extraArgs: { verbose: null },
      betas: ["context-1m-2025-08-07"],
      pathToClaudeCodeExecutable: "/usr/local/bin/claude",
      executable: "node",
      executableArgs: ["--no-warnings"],
      toolConfig: { askUserQuestion: { previewFormat: "html" } },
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
    // The untouched chat is reused instead of piling up empty ones.
    expect(screen.getAllByTitle("新对话")).toHaveLength(1);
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
    await user.click(screen.getByRole("button", { name: "发送消息" }));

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
    openDialogMock.mockResolvedValue("/Users/dev/Documents/demo-app");
    render(<App agentClient={client} />);

    await user.click(screen.getByRole("button", { name: "打开文件夹" }));

    expect(await within(screen.getByRole("complementary", { name: "会话侧栏" })).findByText("demo-app")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "空工作台" })).getByText("demo-app")).toHaveAttribute("title", "/Users/dev/Documents/demo-app");
    expect(screen.getAllByTitle("/Users/dev/Documents/demo-app")).toHaveLength(3);
    expect(screen.queryByRole("button", { name: "Local Workspace" })).not.toBeInTheDocument();
    expect(screen.getByText("已打开项目：/Users/dev/Documents/demo-app")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("save_run_settings", expect.objectContaining({
      settings: expect.objectContaining({
        cwd: "/Users/dev/Documents/demo-app"
      })
    }));

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "分析这个项目");
    await user.click(screen.getByRole("button", { name: "发送消息" }));

    expect(client.submit).toHaveBeenCalledWith(expect.objectContaining({
      cwd: "/Users/dev/Documents/demo-app",
      prompt: "分析这个项目"
    }));
  });

  it("starts without seeded demo threads or transcript", () => {
    render(<App />);

    expect(screen.getByRole("button", { name: "新对话" })).toHaveClass("active");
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
    const sendButton = screen.getByRole("button", { name: "发送消息" });

    expect(sendButton).toBeDisabled();

    await user.type(composer, "把侧边栏变成可交互");
    expect(sendButton).toBeEnabled();
    await user.keyboard("{Enter}");

    expect(composer).toHaveValue("");
    expect(screen.getAllByText("把侧边栏变成可交互").length).toBeGreaterThan(0);
    expect(await screen.findByText("我会读取上下文。")).toBeInTheDocument();
    // Tool calls stay collapsed by default until clicked.
    expect(document.querySelector('.tool-call[data-kind="read"]')).toBeNull();
    await user.click(screen.getByRole("button", { name: /读取 1 个文件/ }));
    const readRow = document.querySelector<HTMLElement>('.tool-call[data-kind="read"]');
    expect(readRow).toHaveTextContent(/读取\s*App\.tsx/);
    expect(readRow?.querySelector("[title]")).toHaveAttribute("title", "apps/desktop/src/App.tsx");
    await user.click(within(readRow!).getByRole("button", { expanded: false }));
    expect(within(readRow!).getByText("完成")).toBeInTheDocument();
    expect(screen.getByText("本轮改动 4 个文件")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "再显示 1 个文件⌄" })).toBeInTheDocument();
    expect(screen.getByText("生成了客户端抽象。")).toBeInTheDocument();
    expect(screen.getByText("已完成")).toBeInTheDocument();
  });

  it("names a new thread from its first task while it is queued", async () => {
    const user = userEvent.setup();
    render(<App agentClient={createStreamingClient([])} />);

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "为线程生成一个准确标题");
    await user.click(screen.getByRole("button", { name: "发送消息" }));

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
    await user.click(screen.getByRole("button", { name: "发送消息" }));

    const groupToggle = await screen.findByRole("button", { name: /运行 1 条命令 · 读取 1 个文件/ });
    // Tool group stays collapsed by default until clicked.
    expect(screen.queryByText("pnpm --filter @app/desktop test")).not.toBeInTheDocument();
    await user.click(groupToggle);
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
    await user.click(screen.getByRole("button", { name: "发送消息" }));

    expect(await screen.findByText("运行中")).toBeInTheDocument();

    releaseStream();
    expect(await screen.findByText("完成等待中的流。")).toBeInTheDocument();
  });

  it("serializes tasks from different threads that share a working directory", async () => {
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
    await user.click(screen.getByRole("button", { name: "发送消息" }));
    await screen.findByText("运行中");

    await user.click(screen.getByRole("button", { name: "当前工作区对话" }));
    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "second thread task");
    await user.click(screen.getByRole("button", { name: "发送消息" }));

    expect(client.submit).toHaveBeenCalledTimes(1);
    releaseFirst();
    expect(await screen.findByText("second thread task complete")).toBeInTheDocument();
    expect(client.submit).toHaveBeenCalledTimes(2);
    await user.click(screen.getByRole("button", { name: "first task刚刚" }));
    await screen.findByText("first task complete");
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
    await user.click(screen.getByRole("button", { name: "发送消息" }));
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
    await user.click(screen.getByRole("button", { name: "发送消息" }));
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
    await user.click(screen.getByRole("button", { name: "发送消息" }));
    expect(await screen.findByText("已完成")).toBeInTheDocument();

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "继续");
    await user.click(screen.getByRole("button", { name: "发送消息" }));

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
    await user.click(screen.getByRole("button", { name: "发送消息" }));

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
    await user.click(screen.getByRole("button", { name: "发送消息" }));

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
            input: { file_path: "/Users/dev/Downloads/build_docker.sh" }
          },
          { type: "tool_delta", toolUseId: "tool-1", delta: { partialJson: "{\"file_path\":\"" } },
          { type: "tool_delta", toolUseId: "tool-1", delta: { partialJson: "/Users" } },
          { type: "tool_delta", toolUseId: "tool-1", delta: { partialJson: "/dev/Downloads/build_docker.sh\"}" } },
          { type: "tool_delta", toolUseId: "tool-1", delta: "{\"partialJson\":\"legacy string fragment\"}" },
          { type: "tool_stop", toolUseId: "tool-1", content: "读取完成" },
          { type: "result", subtype: "success", result: "完成。", usage: { changedFiles: [] } }
        ])}
      />
    );

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "这个脚本有啥用");
    await user.click(screen.getByRole("button", { name: "发送消息" }));

    const readToggle = await screen.findByRole("button", { name: /读取 1 个文件/ });
    expect(screen.queryByText("build_docker.sh")).not.toBeInTheDocument();
    await user.click(readToggle);
    expect(screen.getByText("build_docker.sh")).toBeInTheDocument();
    expect(screen.getByTitle("/Users/dev/Downloads/build_docker.sh")).toBeInTheDocument();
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
            input: { file_path: "/Users/dev/Downloads/build_docker.sh" }
          },
          { type: "tool_stop", toolUseId: "tool-1", content: fileOutput },
          { type: "result", subtype: "success", result: analysis, usage: { changedFiles: [] } }
        ])}
      />
    );

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "分析脚本");
    await user.click(screen.getByRole("button", { name: "发送消息" }));

    expect(await screen.findByText("未处理 · Read · /Users/dev/Downloads/build_docker.sh")).toBeInTheDocument();
    expect(document.querySelector(".tool-output-body")).toBeNull();
    await user.click(screen.getByRole("button", { name: /1 条工具记录/ }));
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
      "请参考：/Users/dev/Downloads/build_docker.sh\n这个脚本有啥用"
    );
    await user.click(screen.getByRole("button", { name: "发送消息" }));

    expect(await screen.findByText("build_docker.sh")).toBeInTheDocument();
    expect(screen.queryByText("/Users/dev/Downloads/build_docker.sh")).not.toBeInTheDocument();
    expect(screen.getByTitle("/Users/dev/Downloads/build_docker.sh")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "对话内容" })).getByText("这个脚本有啥用")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "这个脚本有啥用刚刚" })).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "对话内容" })).queryByText(/请参考：\/Users\/dev/)).not.toBeInTheDocument();
  });

  it("keeps enough conversation padding so the composer does not cover the last response", () => {
    expect(styles).toMatch(/\.conversation\s*{[^}]*padding:\s*28px var\(--column-gutter\) 284px;/);
  });

  it("keeps the composer compact in the empty state", () => {
    expect(styles).toMatch(/\.composer-stack\s*{[^}]*width:\s*min\(var\(--column-width\),\s*calc\(100% - 2 \* \(var\(--column-gutter\) \+ var\(--scrollbar-size\)\)\)\)/);
    expect(styles).toMatch(/\.composer textarea\s*{[^}]*min-height:\s*64px;/);
    expect(styles).toMatch(/\.composer-footer\s*{[^}]*padding:\s*9px 12px;/);
  });

  it("defines complete light and dark palettes for the 4 visual themes", () => {
    expect(styles).toMatch(/\.codex-window\[data-theme="forest"\]/);
    expect(styles).toMatch(/\.codex-window\[data-theme="mint"\]/);
    expect(styles).toMatch(/\.codex-window\[data-theme="honey"\]/);
    expect(styles).toMatch(/\.codex-window\[data-theme="parchment"\]/);
    expect(styles).toMatch(/\.codex-window\[data-theme="forest"\]\[data-color-mode="dark"\]/);
    expect(styles).toMatch(/\.codex-window\[data-theme="mint"\]\[data-color-mode="dark"\]/);
    expect(styles).toMatch(/\.codex-window\[data-theme="honey"\]\[data-color-mode="dark"\]/);
    expect(styles).toMatch(/\.codex-window\[data-theme="parchment"\]\[data-color-mode="dark"\]/);
    expect(styles).toMatch(/\.theme-options/);
    expect(styles).toMatch(/\.codex-window\[data-color-mode="dark"\]\s+\.project-row\.active/);
    expect(styles).toMatch(/\.codex-window\[data-color-mode="dark"\]\s+\.primary-action/);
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
    await user.click(screen.getByRole("button", { name: "发送消息" }));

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
    await user.click(screen.getByRole("button", { name: "发送消息" }));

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
      "/Users/dev/project/src/App.tsx",
      "/Users/dev/project/README.md"
    ]);
    render(<App agentClient={client} />);

    await user.click(screen.getByRole("button", { name: "添加上下文" }));
    await user.click(screen.getByRole("menuitem", { name: /^选择文件(?!夹)/ }));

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
    await user.click(screen.getByRole("button", { name: "发送消息" }));

    expect(client.submit).toHaveBeenCalledWith(expect.objectContaining({
      prompt: "请参考：/Users/dev/project/src/App.tsx\n请参考：/Users/dev/project/README.md\n总结一下"
    }));
  });

  it("falls back to manual context entry when the native picker is unavailable", async () => {
    const user = userEvent.setup();
    openDialogMock.mockRejectedValueOnce(new Error("dialog plugin unavailable"));
    render(<App agentClient={createStreamingClient([])} />);

    await user.click(screen.getByRole("button", { name: "添加上下文" }));
    await user.click(screen.getByRole("menuitem", { name: /^选择文件(?!夹)/ }));
    expect(screen.getByRole("dialog", { name: "添加上下文" })).toBeInTheDocument();

    await user.type(screen.getByLabelText("文件或目录路径"), "apps/desktop/src/App.tsx");
    await user.click(screen.getByRole("button", { name: "添加到输入" }));

    expect(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文")).toHaveValue("");
    expect(screen.getByText("App.tsx")).toBeInTheDocument();
  });

  it("adds a folder from the context menu with a folder picker", async () => {
    const user = userEvent.setup();
    openDialogMock.mockResolvedValueOnce(["/Users/dev/project/src"]);
    render(<App agentClient={createStreamingClient([])} />);

    await user.click(screen.getByRole("button", { name: "添加上下文" }));
    await user.click(screen.getByRole("menuitem", { name: /选择文件夹/ }));

    expect(openDialogMock).toHaveBeenCalledWith(expect.objectContaining({ directory: true, multiple: true }));
    expect(screen.getByText("src")).toBeInTheDocument();
  });

  it("removes selected context references from the composer", async () => {
    const user = userEvent.setup();
    openDialogMock.mockResolvedValueOnce("/Users/dev/project/src/App.tsx");
    render(<App agentClient={createStreamingClient([])} />);

    await user.click(screen.getByRole("button", { name: "添加上下文" }));
    await user.click(screen.getByRole("menuitem", { name: /^选择文件(?!夹)/ }));
    expect(screen.getByText("App.tsx")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "移除上下文 App.tsx" }));

    expect(screen.queryByText("App.tsx")).not.toBeInTheDocument();
  });

  it("renders the context dialog outside of the composer form", async () => {
    const user = userEvent.setup();
    openDialogMock.mockRejectedValueOnce(new Error("dialog plugin unavailable"));
    render(<App agentClient={createStreamingClient([])} />);

    await user.click(screen.getByRole("button", { name: "添加上下文" }));
    await user.click(screen.getByRole("menuitem", { name: /^选择文件(?!夹)/ }));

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
    expect(screen.queryByLabelText("免审批工具")).not.toBeInTheDocument();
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
    await user.click(screen.getByRole("button", { name: "发送消息" }));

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
      cwd: "/Users/dev/project",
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
    await user.click(screen.getByRole("button", { name: "发送消息" }));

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
    await user.click(screen.getByRole("button", { name: "发送消息" }));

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

    vi.spyOn(window, "confirm").mockReturnValue(true);
    await user.click(screen.getByRole("button", { name: /复制 DeepSeek/ }));
    // Copying opens the copy for editing and leaves the active profile alone.
    expect(screen.getByRole("dialog", { name: "编辑模型配置" })).toBeInTheDocument();
    expect(screen.getByLabelText("编辑配置名称")).toHaveValue("DeepSeek 副本");
    await user.clear(screen.getByLabelText("编辑配置名称"));
    await user.type(screen.getByLabelText("编辑配置名称"), "DeepSeek Edited");
    await user.click(screen.getByRole("button", { name: "保存修改" }));
    expect(screen.getByRole("button", { name: /编辑 DeepSeek Edited/ })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /删除 DeepSeek Edited/ }));
    await waitFor(() => expect(screen.queryByRole("button", { name: /DeepSeek Edited/ })).not.toBeInTheDocument());
    vi.restoreAllMocks();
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
    await user.click(screen.getByRole("button", { name: "发送消息" }));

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
    const marks: Record<string, string>[] = [{}, { "apps/desktop/src/App.tsx": "1", "src-tauri/src/lib.rs": "1", "notes/new-plan.md": "1" }];
    invokeMock.mockImplementation((command: string) => {
      if (command === "load_git_change_marks") return Promise.resolve(marks.shift());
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
    await user.click(screen.getByRole("button", { name: "发送消息" }));

    expect(await screen.findByText("本地 diff 已刷新。")).toBeInTheDocument();
    expect(await screen.findByText("本轮改动 3 个文件")).toBeInTheDocument();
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
      cwd: "/Users/dev/Documents/Codex/claude_code_desktop"
    });
    expect(invokeMock).toHaveBeenCalledWith("load_git_file_patch", {
      cwd: "/Users/dev/Documents/Codex/claude_code_desktop",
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
        // The real SDK blocks on canUseTool until a decision arrives; never completing here keeps that realistic.
        await new Promise<void>(() => undefined);
      }),
      approve: vi.fn()
    } satisfies AgentClient;
    render(
      <App
        agentClient={client}
      />
    );

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "接入审批事件");
    await user.click(screen.getByRole("button", { name: "发送消息" }));

    expect((await screen.findAllByText("需要审核 apps/desktop/src/App.tsx 的变更")).length).toBeGreaterThan(0);
    expect(screen.getByText("本轮改动 1 个文件")).toBeInTheDocument();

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
    expect(screen.getByText("本轮改动 1 个文件")).toBeInTheDocument();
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
    await user.click(screen.getByRole("button", { name: "发送消息" }));

    expect(await screen.findByText("审批")).toBeInTheDocument();
    expect(screen.getByText("未处理 · Read · /Users/hx/CLAUDE/README.md")).toBeInTheDocument();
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
        // The real SDK blocks on canUseTool until a decision arrives; never completing here keeps that realistic.
        await new Promise<void>(() => undefined);
      }),
      approve: vi.fn(async () => undefined)
    } satisfies AgentClient;

    render(<App agentClient={client} />);

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "看看项目");
    await user.click(screen.getByRole("button", { name: "发送消息" }));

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
        // The real SDK blocks on canUseTool until a decision arrives; never completing here keeps that realistic.
        await new Promise<void>(() => undefined);
      }),
      approve: vi.fn(() => new Promise<void>(() => undefined))
    } satisfies AgentClient;

    render(<App agentClient={client} />);

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "看看项目");
    await user.click(screen.getByRole("button", { name: "发送消息" }));
    await user.click(await screen.findByRole("button", { name: "允许执行" }));

    expect(screen.getAllByRole("button", { name: "提交中…" })).toHaveLength(2);
  });

  it("reports that the Tauri desktop runtime is required when no client is injected", async () => {
    const user = userEvent.setup();

    render(<App />);

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "连接真实 sidecar");
    await user.click(screen.getByRole("button", { name: "发送消息" }));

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
    await user.click(screen.getByRole("button", { name: "发送消息" }));

    expect(await screen.findByText("错误")).toBeInTheDocument();
    expect(screen.getByText("运行失败", { selector: "strong" })).toBeInTheDocument();
    expect(screen.getByText("sidecar unavailable")).toBeInTheDocument();

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "再试一次");
    await user.click(screen.getByRole("button", { name: "发送消息" }));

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
    await user.click(screen.getByRole("button", { name: "发送消息" }));

    expect(await screen.findByText("错误")).toBeInTheDocument();
    expect(document.querySelectorAll(".agent-line.error")).toHaveLength(1);
    expect(screen.getAllByText("模型认证失败")).toHaveLength(1);
    expect(screen.queryByText("运行完成。")).not.toBeInTheDocument();
  });

  it("does not render long sidecar command stderr as conversation text", async () => {
    const user = userEvent.setup();
    const sidecarStderr = '$ tsx src/index.ts {"prompt":"explain why the request failed","cwd":"/Users/dev/Documents/Codex/claude_code_desktop","model":"claude-sonnet-4-5","maxTurns":4}';

    render(
      <App
        agentClient={createStreamingClient([
          { type: "session_start", sessionId: "sidecar-stderr-session" },
          { type: "error", message: sidecarStderr }
        ])}
      />
    );

    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "触发 sidecar stderr");
    await user.click(screen.getByRole("button", { name: "发送消息" }));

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
  expect(screen.getByLabelText("对话内容")).toHaveTextContent("reply-1");
  expect(screen.getByLabelText("对话内容")).not.toHaveTextContent("reply-2");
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
      // The real SDK blocks on canUseTool until a decision arrives; never completing here keeps that realistic.
      await new Promise<void>(() => undefined);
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
      // The real SDK blocks on canUseTool until a decision arrives; never completing here keeps that realistic.
      await new Promise<void>(() => undefined);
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

it("switches the permission mode of a running task and says so", async () => {
  invokeMock.mockReset();
  invokeMock.mockResolvedValue(null);
  localStorage.clear();
  const user = userEvent.setup();
  const setPermissionMode = vi.fn(async () => true);
  const submit = vi.fn(async function* () { await new Promise(() => {}); });
  render(<App agentClient={{ submit, setPermissionMode }} />);
  await user.type(screen.getByRole("textbox", { name: /消息|任务/ }), "改代码");
  await user.click(screen.getByRole("button", { name: "发送消息" }));
  await waitFor(() => expect(submit).toHaveBeenCalled());
  await user.click(screen.getByRole("button", { name: /^权限模式/ }));
  await user.click(screen.getByRole("menuitem", { name: "跳过权限" }));
  expect(setPermissionMode).toHaveBeenCalledWith(expect.any(String), "bypassPermissions");
  expect(await screen.findByText("本轮权限已切换为「跳过权限」")).toBeInTheDocument();
});

it("does not restore files until the desktop app's asynchronous confirm says yes", async () => {
  invokeMock.mockReset();
  localStorage.clear();
  invokeMock.mockImplementation((command: string) => {
    if (command === "create_task_worktree") return Promise.resolve({ cwd: "/tmp/codebench/worktrees/revert", branch: "codebench/task-revert" });
    return Promise.resolve(undefined);
  });
  const confirm = vi.spyOn(window, "confirm").mockImplementation((() => Promise.resolve(false)) as never);
  const user = userEvent.setup();
  render(<App agentClient={createStreamingClient([{ type: "result", subtype: "success", result: "改好了", usage: { changedFiles: [{ path: "a.ts", plus: 1, minus: 0 }] } }])} />);
  await user.click(screen.getByRole("button", { name: "新隔离任务" }));
  await screen.findByText("已创建隔离工作区：/tmp/codebench/worktrees/revert");
  await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "生成 diff");
  await user.click(screen.getByRole("button", { name: "发送消息" }));
  await user.click(await screen.findByRole("button", { name: "撤销" }));
  expect(confirm).toHaveBeenCalled();
  expect(invokeMock).not.toHaveBeenCalledWith("restore_git_changes", expect.anything());
  confirm.mockRestore();
});

it("asks before the file editor closes or the conversation changes over unsaved text", async () => {
  invokeMock.mockReset();
  localStorage.clear();
  invokeMock.mockImplementation((command: string) => {
    if (command === "list_directory") return Promise.resolve([{ name: "a.ts", isDir: false, size: 1 }]);
    if (command === "read_file") return Promise.resolve("A");
    return Promise.resolve(undefined);
  });
  const confirm = vi.spyOn(window, "confirm").mockImplementation((() => Promise.resolve(false)) as never);
  const user = userEvent.setup();
  render(<App agentClient={createStreamingClient([])} />);
  await user.click(screen.getByRole("button", { name: "文件编辑器" }));
  await user.click(await screen.findByRole("treeitem", { name: "a.ts" }));
  await user.type(screen.getByRole("textbox", { name: "文件内容" }), "!");
  await user.click(screen.getByRole("button", { name: "关闭文件编辑器" }));
  await user.click(screen.getByRole("button", { name: "当前工作区对话" }));
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(screen.getByRole("textbox", { name: "文件内容" })).toHaveValue("A!");
  confirm.mockImplementation((() => Promise.resolve(true)) as never);
  await user.click(screen.getByRole("button", { name: "关闭文件编辑器" }));
  await waitFor(() => expect(screen.queryByRole("textbox", { name: "文件内容" })).not.toBeInTheDocument());
  confirm.mockRestore();
});

describe("changed files card", () => {
  type Marks = Record<string, string> | Error;
  const file = (path: string, status = "unstaged") => ({ path, plus: 1, minus: 0, status });
  /** Each turn reads the marks twice: before it starts and after it ends. */
  function repository(marks: Marks[], summary: () => unknown[]) {
    invokeMock.mockReset();
    localStorage.clear();
    invokeMock.mockImplementation(async (command: string) => {
      if (command === "load_git_change_marks") {
        const next = marks.shift();
        if (next instanceof Error) throw next;
        return next;
      }
      if (command === "load_git_diff_summary") return summary();
      if (command === "create_task_worktree") return { cwd: "/tmp/codebench/worktrees/turn", branch: "codebench/task-turn" };
      return undefined;
    });
  }
  async function send(user: ReturnType<typeof userEvent.setup>) {
    await user.type(screen.getByPlaceholderText("描述任务、提出问题，或添加文件作为上下文"), "改一下");
    await user.click(screen.getByRole("button", { name: "发送消息" }));
    expect(await screen.findByText("改好了")).toBeInTheDocument();
    expect(await screen.findByText("已完成")).toBeInTheDocument();
  }
  async function turn() {
    const user = userEvent.setup();
    render(<App agentClient={createStreamingClient([{ type: "result", subtype: "success", result: "改好了", usage: { changedFiles: [] } }])} />);
    await send(user);
    return user;
  }
  const card = () => document.querySelector(".diff-card");

  it("shows nothing when the turn touched none of the uncommitted files", async () => {
    repository([{ "old.ts": "1" }, { "old.ts": "1" }], () => [file("old.ts")]);
    await turn();
    expect(card()).toBeNull();
  });

  it("lists only what this turn added or changed again", async () => {
    repository([{ "old.ts": "1", "again.ts": "1" }, { "old.ts": "1", "again.ts": "2", "new.ts": "1" }],
      () => [file("again.ts"), file("new.ts", "untracked"), file("old.ts")]);
    await turn();
    expect(await screen.findByText("本轮改动 2 个文件")).toBeInTheDocument();
    expect(screen.getByText("again.ts")).toBeInTheDocument();
    expect(screen.getByText("new.ts")).toBeInTheDocument();
    expect(screen.queryByText("old.ts")).not.toBeInTheDocument();
  });

  it("does not bring earlier changes back on refresh, and drops files git no longer lists", async () => {
    let files = [file("new.ts"), file("old.ts")];
    repository([{ "old.ts": "1" }, { "old.ts": "1", "new.ts": "1" }], () => files);
    const user = await turn();
    await screen.findByText("本轮改动 1 个文件");
    await user.click(screen.getByRole("button", { name: "刷新改动" }));
    await waitFor(() => expect(screen.getByText("本轮改动 1 个文件")).toBeInTheDocument());
    expect(screen.queryByText("old.ts")).not.toBeInTheDocument();
    files = [file("old.ts")];
    await user.click(screen.getByRole("button", { name: "刷新改动" }));
    await waitFor(() => expect(card()).toBeNull());
  });

  it.each([
    ["before the turn", [new Error("不是 Git 仓库"), { "new.ts": "1" }]],
    ["after the turn", [{}, new Error("读取失败")]],
  ] as [string, Marks[]][])("shows nothing when the marks cannot be read %s", async (_when, marks) => {
    repository(marks, () => [file("new.ts")]);
    await turn();
    expect(card()).toBeNull();
  });

  it("keeps the whole task's list in an isolated worktree", async () => {
    repository([], () => [file("earlier.ts"), file("new.ts")]);
    const user = userEvent.setup();
    render(<App agentClient={createStreamingClient([{ type: "result", subtype: "success", result: "改好了", usage: { changedFiles: [] } }])} />);
    await user.click(screen.getByRole("button", { name: "新隔离任务" }));
    await screen.findByText("已创建隔离工作区：/tmp/codebench/worktrees/turn");
    await send(user);
    expect(await screen.findByText("本任务共改动 2 个文件")).toBeInTheDocument();
    expect(invokeMock).not.toHaveBeenCalledWith("load_git_change_marks", expect.anything());
  });
});

describe("bundled skills in requests", () => {
  const done = () => ({ submit: vi.fn(async function* (_request: Record<string, unknown>) {
    yield { type: "result", subtype: "success", result: "完成" } satisfies AgentEvent;
  }) });
  const bots = (patch: object) => localStorage.setItem("codebench.bots.v1", JSON.stringify([
    { id: "qa", name: "验证助手", instructions: "检查异常路径", memory: "", ...patch }
  ]));
  beforeEach(() => { invokeMock.mockReset(); invokeMock.mockResolvedValue(null); localStorage.clear(); });
  async function pickBot(user: ReturnType<typeof userEvent.setup>) {
    const dialog = document.querySelector("dialog.bot-picker") as HTMLDialogElement;
    dialog.showModal = () => dialog.setAttribute("open", "");
    dialog.close = () => dialog.removeAttribute("open");
    await user.click(screen.getByRole("button", { name: /切换 Bot，当前/ }));
    await user.click(within(dialog).getByRole("button", { name: /验证助手.*检查异常路径/ }));
  }
  async function send(user: ReturnType<typeof userEvent.setup>, client: ReturnType<typeof done>, text: string) {
    const calls = client.submit.mock.calls.length;
    await user.type(screen.getByLabelText("任务输入"), `${text}{Enter}`);
    await waitFor(() => expect(client.submit).toHaveBeenCalledTimes(calls + 1));
    return client.submit.mock.calls[calls][0];
  }

  it("offers all seven to an ordinary project conversation", async () => {
    const user = userEvent.setup();
    const client = done();
    render(<App agentClient={client} />);
    const request = await send(user, client, "验证");
    expect(request.bundledSkills).toHaveLength(7);
    expect(request.systemPrompt).not.toContain("方法：");
  });

  const chat = (more: object) => localStorage.setItem("codebench.workspaceState", JSON.stringify({
    projects: [], chats: [{ id: "c", title: "新对话", age: "刚刚", status: "active", ...more }], activeThreadId: "c", runStateByThread: {},
  }));

  it.each([["without a project", {}], ["in a model comparison", { comparison: "x" }]])("tells a chat %s that it has no tools", async (_name, thread) => {
    chat(thread);
    const user = userEvent.setup();
    const client = done();
    render(<App agentClient={client} />);
    const request = await send(user, client, "看看代码");
    expect(request.systemPrompt).toContain("仅对话模式");
    expect(request.systemPrompt).not.toContain("You are a pragmatic senior software engineering agent");
  });

  it("does not send Codex the default prompt it already has", async () => {
    localStorage.setItem("codebench.workspaceState", JSON.stringify({
      projects: [{ id: "p", name: "项目", path: "/repo", expanded: true,
        threads: [{ id: "t", title: "新对话", age: "刚刚", status: "active", runtime: "codex" }] }],
      chats: [], activeThreadId: "t", runStateByThread: {},
    }));
    const user = userEvent.setup();
    render(<App agentClient={done()} />);
    await user.type(screen.getByLabelText("任务输入"), "看看代码{Enter}");
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("run_codex_stream", expect.anything()));
    const { prompt } = invokeMock.mock.calls.find(call => call[0] === "run_codex_stream")![1] as { prompt: string };
    expect(prompt).toContain("工作底线");
    expect(prompt).not.toContain("You are a pragmatic senior software engineering agent");
  });

  it("writes a chosen method into the prompt of a chat without a project or a bot", async () => {
    localStorage.setItem("codebench.runSettings", JSON.stringify({ skillsMode: "list", skills: "botyard:meeting-report" }));
    const user = userEvent.setup();
    const client = done();
    localStorage.setItem("codebench.workspaceState", JSON.stringify({
      projects: [], chats: [{ id: "c", title: "新对话", age: "刚刚", status: "active" }], activeThreadId: "c", runStateByThread: {},
    }));
    render(<App agentClient={client} />);
    const request = await send(user, client, "写周报");
    expect(request.cwd).toBeUndefined();
    expect(request.systemPrompt).toContain("方法：会议纪要与周报");
    expect(request.bundledSkills).toBeUndefined();
  });

  it("gives a chat-only bot three methods in the prompt and says once what was left out", async () => {
    bots({ noTools: true, bundledSkills: ["debugging", "test-first", "verify", "clarify"] });
    const user = userEvent.setup();
    const client = done();
    render(<App agentClient={client} />);
    await pickBot(user);
    const request = await send(user, client, "一");
    expect(request.systemPrompt).toContain("方法：完成前验证");
    expect(request.systemPrompt).not.toContain("方法：需求澄清");
    expect(request.bundledSkills).toBeUndefined();
    await screen.findByText("当前只能使用 3 个方法类 Skills，未使用：需求澄清");
    await send(user, client, "二");
    expect(screen.getAllByText("当前只能使用 3 个方法类 Skills，未使用：需求澄清")).toHaveLength(1);
  });

  it("counts inline methods against the bot's input limit", async () => {
    bots({ noTools: true, policy: { inputLimit: 1500 } });
    const user = userEvent.setup();
    const small = done();
    const view = render(<App agentClient={small} />);
    await pickBot(user);
    await send(user, small, "开始");
    view.unmount();
    localStorage.clear();
    bots({ noTools: true, bundledSkills: ["debugging", "test-first", "verify"], policy: { inputLimit: 1500 } });
    const client = done();
    render(<App agentClient={client} />);
    await pickBot(user);
    await user.type(screen.getByLabelText("任务输入"), "开始{Enter}");
    expect((await screen.findAllByText(/的输入超出 1500 字符/)).length).toBeGreaterThan(0);
    expect(client.submit).not.toHaveBeenCalled();
  });

});

it("reuses the empty chat, and stamps the thread when a message is sent", async () => {
    const user = userEvent.setup();
    render(<App agentClient={createStreamingClient([{ type: "result", subtype: "success", result: "好" }])} />);
    const sidebar = screen.getByRole("complementary", { name: "会话侧栏" });
    const threads = () => sidebar.querySelectorAll(".project-thread-line").length;
    const before = threads();
    const add = screen.getByRole("button", { name: "当前工作区对话" });
    await user.click(add);
    await user.click(add);
    await user.click(add);
    expect(threads()).toBe(before);
    expect(sidebar.querySelector("time")).toBeNull();
    await user.type(screen.getByRole("textbox", { name: "任务输入" }), "第一条{Enter}");
    await waitFor(() => expect(sidebar.querySelector("time")).toHaveTextContent("刚刚"));
    await user.click(add);
    expect(threads()).toBe(before + 1);
  });

  it("asks to continue the last session only for a chat without one", async () => {
    localStorage.setItem("codebench.runSettings", JSON.stringify({ continueSession: true }));
    const sent: { continue?: boolean; sessionId?: string }[] = [];
    const client: AgentClient = {
      async *submit(request) {
        sent.push(request);
        yield { type: "session_start", sessionId: "session-9" };
        yield { type: "result", subtype: "success", result: "好" };
      }
    };
    const user = userEvent.setup();
    render(<App agentClient={client} />);
    const input = screen.getByRole("textbox", { name: "任务输入" });
    await user.type(input, "一{Enter}");
    await waitFor(() => expect(sent).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole("button", { name: /停止/ })).toBeNull());
    await user.type(input, "二{Enter}");
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[0]).toMatchObject({ continue: true });
    expect(sent[1].sessionId).toBe("session-9");
    expect(sent[1].continue).toBeUndefined();
  });

it("gives every header control its own key", () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  render(<App agentClient={createStreamingClient([])} />);
  expect(error.mock.calls.filter(call => String(call[0]).includes("same key"))).toEqual([]);
  error.mockRestore();
});

describe("images in a chat without a project", () => {
  const path = "/h/.agentmatrix/attachments/paste-1.png";
  const done = (event: AgentEvent = { type: "result", subtype: "success", result: "完成" }) =>
    ({ submit: vi.fn(async function* (_request: Record<string, unknown>) { yield event; }) });
  beforeEach(() => {
    localStorage.clear();
    invokeMock.mockReset();
    invokeMock.mockImplementation(async (command: string) => command === "save_attachment" ? path : null);
    localStorage.setItem("codebench.workspaceState", JSON.stringify({
      projects: [], chats: [{ id: "c", title: "新对话", age: "刚刚", status: "active" }], activeThreadId: "c", runStateByThread: {},
    }));
  });
  async function paste(client: ReturnType<typeof done>) {
    render(<App agentClient={client} />);
    fireEvent.paste(screen.getByLabelText("任务输入"),
      { clipboardData: { files: [new File([new Uint8Array([1])], "x.png", { type: "image/png" })] } });
    return await screen.findByRole("button", { name: "移除上下文 paste-1.png" });
  }

  it("shows the image, sends it without its path in the text, and again with a follow-up", async () => {
    const user = userEvent.setup();
    const client = done();
    await paste(client);
    await user.click(screen.getByRole("button", { name: "发送消息" }));
    await waitFor(() => expect(client.submit).toHaveBeenCalledTimes(1));
    const first = client.submit.mock.calls[0][0];
    expect(first.images).toEqual([{ path }]);
    expect(first.prompt).toBe("附图 1 张，按时间先后排列，最后 1 张来自本条消息");
    expect(screen.queryByRole("button", { name: "移除上下文 paste-1.png" })).not.toBeInTheDocument();
    await screen.findByText("完成");
    await user.type(screen.getByLabelText("任务输入"), "第二行是什么{Enter}");
    await waitFor(() => expect(client.submit).toHaveBeenCalledTimes(2));
    const second = client.submit.mock.calls[1][0];
    expect(second.images).toEqual([{ path, optional: true }]);
    expect(second.prompt).toContain("第二行是什么");
    expect(second.prompt).not.toContain(path);
  });

  it("sends none once removed", async () => {
    const user = userEvent.setup();
    const client = done();
    await user.click(await paste(client));
    await user.type(screen.getByLabelText("任务输入"), "你好{Enter}");
    await waitFor(() => expect(client.submit).toHaveBeenCalledTimes(1));
    expect(client.submit.mock.calls[0][0]).not.toHaveProperty("images");
  });

  it("keeps the image while a project is linked and unlinked again", async () => {
    localStorage.setItem("codebench.workspaceState", JSON.stringify({
      projects: [{ id: "p", name: "项目", path: "/repo", expanded: true, threads: [{ id: "t", title: "别的", age: "刚刚", status: "idle" }] }],
      chats: [{ id: "c", title: "新对话", age: "刚刚", status: "active" }], activeThreadId: "c", runStateByThread: {},
    }));
    const user = userEvent.setup();
    await paste(done());
    const project = () => screen.getByRole("combobox", { name: "关联项目" });
    await user.selectOptions(project(), "p");
    expect(screen.getByRole("button", { name: "移除上下文 paste-1.png" })).toBeInTheDocument();
    await user.selectOptions(project(), "");
    expect(screen.getByRole("button", { name: "移除上下文 paste-1.png" })).toBeInTheDocument();
  });

  it.each<[string, AgentEvent]>([
    ["an error event", { type: "error", message: "图片读取失败：图片 paste-1.png 超过 3.75 MB" }],
    ["an error result", { type: "result", subtype: "error_api", result: "图片读取失败：一次最多发送 4 张图片" }],
  ])("does not blame the model when the image itself could not be read, after %s", async (_name, event) => {
    const user = userEvent.setup();
    await paste(done(event));
    await user.click(screen.getByRole("button", { name: "发送消息" }));
    expect((await screen.findAllByText(/图片读取失败/)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/当前模型不支持图片/)).not.toBeInTheDocument();
  });

  it.each<[string, AgentEvent]>([
    ["an error event", { type: "error", message: "400 bad request" }],
    ["an error result", { type: "result", subtype: "error_api", result: "400 bad request" }],
  ])("says the model may not take images after %s", async (_name, event) => {
    const user = userEvent.setup();
    await paste(done(event));
    await user.click(screen.getByRole("button", { name: "发送消息" }));
    expect((await screen.findAllByText(/本次带了图片。如果当前模型不支持图片，请换一个支持图片的模型再试。/)).length).toBeGreaterThan(0);
  });

  it("queues a message with an image instead of steering it into the running answer", async () => {
    const user = userEvent.setup();
    const steer = vi.fn(async () => "sent");
    const client = {
      submit: vi.fn(async function* (_request: Record<string, unknown>) { await new Promise(() => {}); }),
      sendPromptToThread: steer,
    };
    render(<App agentClient={client as never} />);
    await user.type(screen.getByLabelText("任务输入"), "开始{Enter}");
    await waitFor(() => expect(client.submit).toHaveBeenCalledTimes(1));
    fireEvent.paste(screen.getByLabelText("任务输入"),
      { clipboardData: { files: [new File([new Uint8Array([1])], "x.png", { type: "image/png" })] } });
    await screen.findByRole("button", { name: "移除上下文 paste-1.png" });
    await user.type(screen.getByLabelText("任务输入"), "再看这张{Enter}");
    expect(await screen.findByText(/待发送 1 · 再看这张/)).toBeInTheDocument();
    expect(steer).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "立即发送" })).not.toBeInTheDocument();
  });
});

describe("cut history", () => {
  const notice = "对话较长，本次只带了最近的部分历史给模型。";
  beforeEach(() => { localStorage.clear(); invokeMock.mockReset(); invokeMock.mockResolvedValue(null); });

  it("says once that a bot without a session only got the recent history", async () => {
    localStorage.setItem("codebench.bots.v1", JSON.stringify([
      { id: "qa", name: "验证助手", instructions: "检查异常路径", memory: "", policy: { learn: true } }
    ]));
    localStorage.setItem("codebench.workspaceState", JSON.stringify({
      projects: [{ id: "p", name: "项目", path: "/tmp/p", threads: [{ id: "t", title: "长任务", age: "刚刚", status: "active", botId: "qa" }] }],
      chats: [], activeThreadId: "t",
      runStateByThread: { t: { transcript: [{ id: "u1", tone: "user", text: "甲".repeat(20000) }, { id: "a1", text: "乙".repeat(20000) }],
        events: [], changedFiles: [], approval: "pending", expandedFiles: false, status: "complete", mcpActivity: {} } },
    }));
    const submit = vi.fn(async function* () { yield { type: "result", subtype: "success", result: "回答" } as AgentEvent; });
    const user = userEvent.setup();
    render(<App agentClient={{ submit }} />);
    await user.type(screen.getByLabelText("任务输入"), "继续{Enter}");
    expect(await screen.findByText(notice)).toBeInTheDocument();
    expect((submit.mock.calls[0] as unknown[])[0]).toMatchObject({ prompt: expect.stringContaining("最近会话记录（供参考）") });
    await screen.findByText("回答");
    await user.type(screen.getByLabelText("任务输入"), "再继续{Enter}");
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(2));
    expect(screen.getAllByText(notice)).toHaveLength(1);
  });
});

describe("long chats", () => {
  const rows = [
    { id: "u1", tone: "user", text: "甲".repeat(20000) }, { id: "a1", text: "乙".repeat(20000) },
  ];
  const seed = (thread: object = {}, more: object = {}) => localStorage.setItem("codebench.workspaceState", JSON.stringify({
    projects: [], chats: [{ id: "c", title: "长对话", age: "刚刚", status: "active", ...thread }], activeThreadId: "c",
    runStateByThread: { c: { transcript: rows, events: [], changedFiles: [], approval: "pending", expandedFiles: false, status: "complete", mcpActivity: {}, ...more } },
  }));
  const answer = () => vi.fn(async function* (request: Record<string, unknown>) {
    yield { type: "result", subtype: "success", result: String(request.systemPrompt).startsWith("把下面的对话压缩") ? "要点摘要" : "回答" } as AgentEvent;
  });
  const send = async (user: ReturnType<typeof userEvent.setup>, text: string) => user.type(screen.getByLabelText("任务输入"), `${text}{Enter}`);
  beforeEach(() => { localStorage.clear(); invokeMock.mockReset(); invokeMock.mockResolvedValue(null); });

  it("summarises the older part once and reuses it", async () => {
    seed();
    const user = userEvent.setup();
    const submit = answer();
    render(<App agentClient={{ submit }} />);
    await send(user, "继续");
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(2));
    expect(submit.mock.calls[0][0].tools).toEqual([]);
    expect(submit.mock.calls[1][0].prompt).toContain("较早对话的摘要（仅供参考）\n要点摘要");
    expect(submit.mock.calls[1][0].prompt).toContain("当前任务：继续");
    expect(await screen.findByText("较早的对话已压缩成摘要，细节可能不完整。")).toBeInTheDocument();
    await screen.findByText("回答");
    await send(user, "再继续");
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(3));
    expect(submit.mock.calls[2][0].prompt).toContain("要点摘要");
    expect(submit.mock.calls[2][0].prompt).toContain("用户：继续\n助手：回答");
    expect(screen.getAllByText("较早的对话已压缩成摘要，细节可能不完整。")).toHaveLength(1);
  });

  it("still sends the message with excerpts when summarising fails", async () => {
    seed();
    const user = userEvent.setup();
    const submit = vi.fn(async function* (request: Record<string, unknown>) {
      yield (String(request.systemPrompt).startsWith("把下面的对话压缩")
        ? { type: "error", message: "no" } : { type: "result", subtype: "success", result: "回答" }) as AgentEvent;
    });
    render(<App agentClient={{ submit }} />);
    await send(user, "继续");
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(2));
    expect(submit.mock.calls[1][0].prompt).toContain("较早对话的摘要（仅供参考）\n用户：甲");
    expect(await screen.findByText("较早的对话已摘录要点，细节可能不完整。")).toBeInTheDocument();
  });

  it("sends nothing more when stopped while summarising", async () => {
    seed();
    const user = userEvent.setup();
    const submit = vi.fn(async function* (_request: Record<string, unknown>) { await new Promise(() => {}); });
    render(<App agentClient={{ submit }} />);
    await send(user, "继续");
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    await user.click(screen.getByRole("button", { name: "停止生成" }));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 400)); });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "停止生成" })).not.toBeInTheDocument();
  });

  it.each([
    ["in a model comparison", () => seed({ comparison: "x" })],
    ["after the context was cleared", () => seed({ contextStart: "a1", chatSummary: { text: "过期摘要", until: "u1" } })],
  ])("does not summarise %s", async (_name, setup) => {
    setup();
    const user = userEvent.setup();
    const submit = answer();
    render(<App agentClient={{ submit }} />);
    await send(user, "继续");
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(submit.mock.calls[0][0].prompt).not.toContain("较早对话的摘要");
    expect(submit.mock.calls[0][0].prompt).not.toContain("过期摘要");
  });

  it("leaves a conversation in a project as it was", async () => {
    localStorage.setItem("codebench.workspaceState", JSON.stringify({
      projects: [{ id: "p", name: "项目", path: "/repo", expanded: true, threads: [{ id: "t", title: "长", age: "刚刚", status: "active" }] }],
      chats: [], activeThreadId: "t", runStateByThread: { t: { transcript: rows, events: [], changedFiles: [], approval: "pending", expandedFiles: false, status: "complete", mcpActivity: {} } },
    }));
    const user = userEvent.setup();
    const submit = answer();
    render(<App agentClient={{ submit }} />);
    await send(user, "继续");
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(submit.mock.calls[0][0].prompt).toBe("继续");
  });
});

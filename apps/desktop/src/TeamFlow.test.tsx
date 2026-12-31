import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { App } from "./App";
import type { AgentSubmitRequest } from "./services/agentClient";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));

async function setup(mode: string) {
  const requests: AgentSubmitRequest[] = [];
  const client = { async *submit(request: AgentSubmitRequest) {
    requests.push(request);
    const result = requests.length === 1 && mode !== "free"
      ? JSON.stringify({ tasks: [{ botId: "engineer", task: "检查实现" }] })
      : "执行结果" + requests.length;
    yield { type: "result" as const, subtype: "success", result };
  }};
  const {container} = render(<App agentClient={client}/>);
  await waitFor(() => expect(container.firstChild).not.toHaveAttribute("inert"));
  fireEvent.click(screen.getByRole("button", {name: /Bot · 群聊/}));
  const dialog = container.querySelector<HTMLDialogElement>(".team-dialog")!;
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; };
  fireEvent.click(screen.getByRole("button", {name: "新建群聊"}));
  fireEvent.change(within(dialog).getByLabelText(/协作模式/), { target: { value: mode } });
  fireEvent.click(within(dialog).getByRole("button", {name: "创建群聊"}));
  return requests;
}

describe("team execution", () => {
  it("keeps one group with independent histories and drafts across sessions", async () => {
    const requests = await setup("free");
    const send = (text: string) => {
      fireEvent.change(screen.getByLabelText("任务输入"), { target: { value: text } });
      fireEvent.click(screen.getByLabelText("发送消息"));
    };
    send("@开发工程师 第一段独立内容");
    await waitFor(() => expect(requests).toHaveLength(1));
    fireEvent.change(screen.getByLabelText("任务输入"), { target: { value: "草稿一" } });
    const sidebar = screen.getByRole("complementary", { name: "会话侧栏" });
    fireEvent.contextMenu(within(sidebar).getByText("协作群聊"));
    fireEvent.click(screen.getByRole("menuitem", { name: "新开会话" }));
    expect(screen.getByLabelText("任务输入")).toHaveValue("");
    expect(screen.getByLabelText("对话内容")).not.toHaveTextContent("第一段独立内容");
    expect(document.querySelectorAll(".bot-row-item")).toHaveLength(1);
    send("@开发工程师 第二段内容");
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[1].threadId).not.toEqual(requests[0].threadId);
    expect(requests[1].prompt).not.toContain("第一段独立内容");
    fireEvent.click(document.querySelector(`[data-thread-id="${requests[0].threadId}"]`)!);
    expect(screen.getByLabelText("任务输入")).toHaveValue("草稿一");
    expect(screen.getByLabelText("对话内容")).toHaveTextContent("第一段独立内容");
  });

  it.each(["auto","confirm","reject","free"])("routes %s through the real task queue", async mode => {
    const requests = await setup(mode === "reject" ? "confirm" : mode);
    await screen.findByLabelText("任务输入");
    fireEvent.change(screen.getByLabelText("任务输入"), {target:{value: "@开发工程师 检查实现"}});
    fireEvent.click(screen.getByLabelText("发送消息"));
    if (mode === "confirm" || mode === "reject") {
      const action = await screen.findByText(mode === "confirm" ? "确认并执行" : "拒绝计划");
      await waitFor(() => expect(action).toBeEnabled());
      expect(requests).toHaveLength(1);
      fireEvent.click(action);
      if (mode === "reject") {
        await screen.findByText(/已拒绝计划/);
        expect(requests).toHaveLength(1);
        return;
      }
    }
    await waitFor(() => expect(requests).toHaveLength(mode === "free" ? 1 : 3));
    expect(requests[mode === "free" ? 0 : 1].systemPrompt).toContain("开发工程师");
    if (mode !== "free") {
      expect(requests[0].tools).toEqual([]);
      expect(requests[2].prompt).toContain("执行结果2");
    }
  });

  it("keeps the pending plan's 确认并执行 button visible and clickable while the right panel is closed", async () => {
    localStorage.setItem("botyard.panel.v2", JSON.stringify({ open: false, tab: "overview" }));
    await setup("confirm");
    await screen.findByLabelText("任务输入");
    fireEvent.change(screen.getByLabelText("任务输入"), {target:{value: "@开发工程师 检查实现"}});
    fireEvent.click(screen.getByLabelText("发送消息"));
    expect(screen.queryByRole("complementary", { name: "右侧面板" })).toBeNull();
    const confirm = await screen.findByRole("button", { name: "确认并执行" });
    await waitFor(() => expect(confirm).toBeEnabled());
    expect(screen.queryByRole("complementary", { name: "右侧面板" })).toBeNull();
  });

  it("shows 确认并执行 again after jumping back from the pending-plan entry on the tasks page", async () => {
    await setup("confirm");
    await screen.findByLabelText("任务输入");
    fireEvent.change(screen.getByLabelText("任务输入"), {target:{value: "@开发工程师 检查实现"}});
    fireEvent.click(screen.getByLabelText("发送消息"));
    await screen.findByRole("button", { name: "确认并执行" });
    fireEvent.click(screen.getByRole("button", { name: "任务" }));
    const tasksPage = await screen.findByLabelText("任务页");
    const pending = within(tasksPage).getByText("待确认分工");
    fireEvent.click(pending.closest("button")!);
    expect(screen.queryByLabelText("任务页")).toBeNull();
    const confirm = await screen.findByRole("button", { name: "确认并执行" });
    await waitFor(() => expect(confirm).toBeEnabled());
  });
});

it("interrupts the active group turn and sends the correction without mixing late output", async () => {
  const calls: AgentSubmitRequest[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const client = {
    cancel: vi.fn(async () => release()),
    async *submit(request: AgentSubmitRequest) {
      calls.push(request);
      if (calls.length === 1) await gate;
      yield {type: "result" as const, subtype: "success", result: calls.length === 1 ? "过期结果" : "新的结果"};
    }
  };
  const {container} = render(<App agentClient={client}/>);
  await waitFor(() => expect(container.firstChild).not.toHaveAttribute("inert"));
  fireEvent.click(screen.getByRole("button", {name: /Bot · 群聊/}));
  const dialog = container.querySelector<HTMLDialogElement>(".team-dialog")!;
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; };
  fireEvent.click(screen.getByRole("button", {name: "新建群聊"}));
  fireEvent.change(within(dialog).getByLabelText(/协作模式/), {target: {value: "free"}});
  fireEvent.click(within(dialog).getByRole("button", {name: "创建群聊"}));
  const input = screen.getByLabelText("任务输入");
  fireEvent.change(input, {target:{value:"@开发工程师 检查连接器"}});
  fireEvent.keyDown(input, {key:"Enter"});
  await waitFor(() => expect(calls).toHaveLength(1));
  fireEvent.change(input, {target:{value:"@开发工程师 先不改代码"}});
  fireEvent.click(screen.getByRole("button", {name:"打断并发送"}));
  await waitFor(() => expect(calls).toHaveLength(2));
  expect(client.cancel).toHaveBeenCalledWith(calls[0].threadId);
  expect(calls[1].prompt).toContain("检查连接器");
  expect(calls[1].prompt).toContain("先不改代码");
  await waitFor(() => expect(screen.getByLabelText("对话内容")).toHaveTextContent("新的结果"));
  expect(screen.getByLabelText("对话内容")).not.toHaveTextContent("过期结果");
});

it("shows the error again when a retry fails the same way", async () => {
  const client = { async *submit() {
    yield {type: "result" as const, subtype: "error_api", result: "Not logged in · Please run /login", errors: ["Not logged in · Please run /login"]};
  }};
  const {container} = render(<App agentClient={client}/>);
  await waitFor(() => expect(container.firstChild).not.toHaveAttribute("inert"));
  fireEvent.click(screen.getByRole("button", {name: /Bot · 群聊/}));
  const dialog = container.querySelector<HTMLDialogElement>(".team-dialog")!;
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; };
  fireEvent.click(screen.getByRole("button", {name: "新建群聊"}));
  fireEvent.change(within(dialog).getByLabelText(/协作模式/), {target: {value: "confirm"}});
  fireEvent.click(within(dialog).getByRole("button", {name: "创建群聊"}));
  const input = screen.getByLabelText("任务输入");
  for (const text of ["第一次", "继续", "再继续"]) {
    fireEvent.change(input, {target:{value:text}});
    fireEvent.keyDown(input, {key:"Enter"});
    await waitFor(() => expect(screen.getAllByText("模型认证失败").length).toBeGreaterThan(["第一次","继续","再继续"].indexOf(text)));
  }
});

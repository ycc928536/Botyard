import { fireEvent, render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PERMISSION_MODE_OPTIONS } from "../constants";
import { expect, it, vi } from "vitest";
import { Composer } from "./Composer";

function setup() {
  const onSubmit = vi.fn();
  const onPermissionModeChange = vi.fn();
  render(<Composer value="测试" modelLabel="test" contextReferences={[]} permissionMode="default"
    onChange={vi.fn()} onAddContext={vi.fn()} onRemoveContext={vi.fn()}
    onOpenModelSwitch={vi.fn()} onSubmit={onSubmit} onPermissionModeChange={onPermissionModeChange} />);
  return { onSubmit, onPermissionModeChange };
}

it("keeps composing, multiline and repeated Enter events from sending", () => {
  const { onSubmit } = setup();
  const editor = screen.getByRole("textbox");
  for (const props of [{ isComposing: true }, { keyCode: 229 }, { shiftKey: true }, { repeat: true }]) {
    fireEvent.keyDown(editor, { key: "Enter", ...props });
  }
  expect(onSubmit).not.toHaveBeenCalled();
  fireEvent.keyDown(editor, { key: "Enter" });
  expect(onSubmit).toHaveBeenCalledTimes(1);
});

it("supports arrow navigation and dismisses permissions without changing mode", () => {
  const { onPermissionModeChange } = setup();
  const trigger = screen.getByRole("button", { name: /权限模式/ });
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  const items = screen.getAllByRole("menuitem");
  expect(document.activeElement).toBe(items[0]);
  fireEvent.keyDown(items[0]!, { key: "ArrowUp" });
  expect(document.activeElement).toBe(items.at(-1));
  fireEvent.keyDown(items.at(-1)!, { key: "Escape" });
  expect(document.activeElement).toBe(trigger);
  expect(screen.queryByRole("menu")).toBeNull();
  fireEvent.click(trigger);
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole("menu")).toBeNull();
  expect(onPermissionModeChange).not.toHaveBeenCalled();
});

it("sends follow-ups while keeping the model locked and stop accessible", () => {
  const onStop = vi.fn();
  const onSubmit = vi.fn();
  const onChange = vi.fn();
  const props = {
    value: "草稿", modelLabel: "model", contextReferences: [], permissionMode: "default" as const,
    onChange, onSubmit, onStop, onAddContext: vi.fn(), onRemoveContext: vi.fn(),
    onOpenModelSwitch: vi.fn(), onPermissionModeChange: vi.fn()
  };
  const view = render(<Composer {...props} />);
  const input = screen.getByRole("textbox");
  expect(input).toBeEnabled();
  fireEvent.change(input, { target: { value: "下一条任务" } });
  expect(onChange).toHaveBeenCalledWith("下一条任务");
  fireEvent.keyDown(input, { key: "Enter" });
  expect(onSubmit).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "打断并发送" }));
  expect(onSubmit).toHaveBeenCalledTimes(2);
  onSubmit.mockClear();
  expect(screen.getByRole("button", { name: /当前模型/ })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "停止生成" }));
  expect(onStop).toHaveBeenCalledOnce();
  view.rerender(<Composer {...props} disabled />);
  expect(input).toBeDisabled();
  expect(screen.getByRole("button", { name: "添加上下文" })).toBeDisabled();
  view.rerender(<Composer {...props} onStop={undefined} />);
  fireEvent.keyDown(input, { key: "Enter" });
  expect(onSubmit).toHaveBeenCalledOnce();
});

it("stores pasted images and attaches them as context files", async () => {
  const invoke = vi.fn(async () => "/home/u/.agentmatrix/attachments/paste-1.png");
  vi.doMock("@tauri-apps/api/core", () => ({ invoke }));
  vi.resetModules();
  const { Composer: Fresh } = await import("./Composer");
  const onAddContext = vi.fn();
  render(<Fresh value="" modelLabel="m" contextReferences={[]} permissionMode="default" onChange={vi.fn()}
    onAddContext={onAddContext} onRemoveContext={vi.fn()} onOpenModelSwitch={vi.fn()} onSubmit={vi.fn()} onPermissionModeChange={vi.fn()} />);
  const file = new File([new Uint8Array([1, 2, 3])], "x.png", { type: "image/png" });
  fireEvent.paste(screen.getAllByRole("textbox").at(-1)!, { clipboardData: { files: [file] } });
  await vi.waitFor(() => expect(onAddContext).toHaveBeenCalledWith("/home/u/.agentmatrix/attachments/paste-1.png"));
  expect(invoke).toHaveBeenCalledWith("save_attachment", expect.any(Uint8Array), { headers: { "x-ext": "png" } });
  vi.doUnmock("@tauri-apps/api/core");
});

it("lists group members and inserts a keyboard selection without sending", () => {
  const onChange = vi.fn(), onSubmit = vi.fn();
  const props = {onChange,onSubmit, modelLabel:"test",contextReferences:[],permissionMode:"default" as const,
    onAddContext:vi.fn(),onRemoveContext:vi.fn(),onOpenModelSwitch:vi.fn(),onPermissionModeChange:vi.fn(),
    members:[{id:"a",name:"架构师",lead:true},{id:"b",name:"开发",lead:false}]};
  const {rerender} = render(<Composer {...props} value="请 @ 执行"/>);
  const input=screen.getByRole("textbox") as HTMLTextAreaElement;
  input.focus();
  input.setSelectionRange(3,3);
  fireEvent.select(input);
  expect(screen.getAllByRole("option")).toHaveLength(2);
  fireEvent.keyDown(input,{key:"ArrowDown"});
  fireEvent.keyDown(input,{key:"Enter"});
  expect(onChange).toHaveBeenCalledWith("请 @开发 执行");
  expect(onSubmit).not.toHaveBeenCalled();
  rerender(<Composer {...props} value="@架"/>);
  input.setSelectionRange(2,2);
  fireEvent.select(input);
  expect(screen.getAllByRole("option")).toHaveLength(1);
  fireEvent.click(screen.getByRole("option"));
  expect(onChange).toHaveBeenCalledWith("@架构师 ");
});

it("shows direct send hint and button when steerEnabled is active during a run", () => {
  const onSubmit = vi.fn();
  render(
    <Composer
      value="需要最小化改动"
      modelLabel="glm-5.4"
      contextReferences={[]}
      permissionMode="acceptEdits"
      queueEnabled
      steerEnabled
      onStop={vi.fn()}
      onChange={vi.fn()}
      onAddContext={vi.fn()}
      onRemoveContext={vi.fn()}
      onOpenModelSwitch={vi.fn()}
      onPermissionModeChange={vi.fn()}
      onSubmit={onSubmit}
    />
  );
  expect(screen.getByText("Enter 直接发送 · ⌘/Ctrl ↵ 打断")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "直接发送" }));
  expect(onSubmit).toHaveBeenCalledTimes(1);
  expect(onSubmit).toHaveBeenCalledWith();
});

it("fits the input to fractional content without a stray scrollbar", () => {
  let content = 46.4;
  const height = vi.spyOn(HTMLTextAreaElement.prototype, "scrollHeight", "get").mockImplementation(() => Math.floor(content) + 0);
  const inner = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) {
    return Math.min(280, Number.parseFloat(this.style.height) || 0);
  });
  const outer = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    return Math.min(280, Number.parseFloat(this.style.height) || 0) + 2;
  });
  setup();
  const input = screen.getAllByRole("textbox").at(-1)!;
  expect(input.style.height).toBe("48px");
  expect(input.style.overflowY).toBe("hidden");

  content = 900;
  cleanup();
  setup();
  expect(screen.getByRole("textbox").style.overflowY).toBe("auto");
  height.mockRestore(); inner.mockRestore(); outer.mockRestore();
});

it("explains every permission mode in the menu", async () => {
  const props = setup();
  await userEvent.click(screen.getByRole("button", { name: /权限模式/ }));
  for (const mode of PERMISSION_MODE_OPTIONS) {
    expect(mode.description).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: new RegExp(mode.label) })).toHaveTextContent(mode.description);
  }
});

it("does not promise what auto mode will run", () => {
  expect(PERMISSION_MODE_OPTIONS.find(mode => mode.value === "auto")?.description).toBe("由模型判断每个操作，可能直接执行，也可能拦下，删除、还原、推送等会先问你");
});

it("invites pasting an image in a chat-only conversation", () => {
  const props = { value: "", modelLabel: "m", contextReferences: [], permissionMode: "default" as const, onChange: vi.fn(),
    onAddContext: vi.fn(), onRemoveContext: vi.fn(), onOpenModelSwitch: vi.fn(), onSubmit: vi.fn(), onPermissionModeChange: vi.fn() };
  const { rerender } = render(<Composer {...props} chatOnly />);
  expect(screen.getByRole("textbox")).toHaveAttribute("placeholder", "输入消息，也可以粘贴图片");
  rerender(<Composer {...props} />);
  expect(screen.getByRole("textbox")).toHaveAttribute("placeholder", "描述任务、提出问题，或添加文件作为上下文");
});

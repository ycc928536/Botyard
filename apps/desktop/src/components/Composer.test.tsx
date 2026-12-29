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

it("switches between the models of the endpoint in place, and opens the dialog for anything else", async () => {
  const user = userEvent.setup();
  const onSelect = vi.fn();
  const onOpenModelSwitch = vi.fn();
  const props = { value: "", modelLabel: "DeepSeek", modelDetail: "SDK · flash", contextReferences: [], permissionMode: "default" as const,
    onChange: vi.fn(), onSubmit: vi.fn(), onAddContext: vi.fn(), onRemoveContext: vi.fn(), onOpenModelSwitch, onPermissionModeChange: vi.fn() };
  const choices = { source: "DeepSeek", current: "flash", models: ["flash", "pro"], onSelect };
  const view = render(<Composer {...props} modelChoices={choices} />);
  const button = screen.getByRole("button", { name: "当前模型 DeepSeek" });
  await user.click(button);
  expect(screen.getByRole("menuitemradio", { name: "flash" })).toBeChecked();
  await user.keyboard("{ArrowDown}{Enter}");
  expect(onSelect).toHaveBeenCalledExactlyOnceWith("pro");
  expect(screen.queryByRole("menu")).toBeNull();
  expect(screen.getByRole("textbox")).toHaveFocus();
  await user.click(button);
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("menu")).toBeNull();
  expect(button).toHaveFocus();
  expect(onOpenModelSwitch).not.toHaveBeenCalled();
  await user.click(button);
  await user.click(screen.getByRole("menuitem", { name: "更换接入或添加模型…" }));
  expect(onOpenModelSwitch).toHaveBeenCalledTimes(1);
  view.rerender(<Composer {...props} modelChoices={{ ...choices, models: ["flash"] }} />);
  await user.click(button);
  expect(onOpenModelSwitch).toHaveBeenCalledTimes(2);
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
  content = 69;
  fireEvent.resize(window);
  expect(input.style.height).toBe("71px");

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

it("expands and collapses the composer editor via the expand button and Escape", () => {
  const { container } = render(
    <Composer
      value="一段很长的需求说明"
      modelLabel="test"
      contextReferences={[]}
      permissionMode="default"
      onChange={vi.fn()}
      onAddContext={vi.fn()}
      onRemoveContext={vi.fn()}
      onOpenModelSwitch={vi.fn()}
      onSubmit={vi.fn()}
      onPermissionModeChange={vi.fn()}
    />
  );
  const form = container.querySelector("form.composer")!;
  const toggle = screen.getByRole("button", { name: "展开输入框" });
  fireEvent.click(toggle);
  expect(form).toHaveAttribute("data-expanded", "true");
  expect(screen.getByRole("button", { name: "收起输入框" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
  expect(form).not.toHaveAttribute("data-expanded");
});

it("attaches workspace files via @ fuzzy search and file drag-and-drop", async () => {
  const invoke = vi.fn(async (cmd: string) => cmd === "search_workspace_files" ? ["src/App.tsx", "src/components/Composer.tsx"] : []);
  vi.doMock("@tauri-apps/api/core", () => ({ invoke }));
  vi.resetModules();
  const { Composer: Fresh } = await import("./Composer");
  const onChange = vi.fn();
  const onAddContext = vi.fn();
  const { container } = render(
    <Fresh
      cwd="/repo"
      value="请看 @comp"
      modelLabel="m"
      contextReferences={[]}
      permissionMode="default"
      onChange={onChange}
      onAddContext={onAddContext}
      onRemoveContext={vi.fn()}
      onOpenModelSwitch={vi.fn()}
      onSubmit={vi.fn()}
      onPermissionModeChange={vi.fn()}
    />
  );
  const input = screen.getAllByRole("textbox").at(-1) as HTMLTextAreaElement;
  input.focus();
  input.setSelectionRange(8, 8);
  fireEvent.select(input);
  await vi.waitFor(() => expect(screen.getByText("Composer.tsx")).toBeInTheDocument());
  fireEvent.click(screen.getByText("Composer.tsx"));
  expect(onAddContext).toHaveBeenCalledWith("src/components/Composer.tsx");
  expect(onChange).toHaveBeenCalledWith("请看 ");

  const form = container.querySelector("form.composer")!;
  fireEvent.drop(form, {
    dataTransfer: {
      files: [],
      getData: (type: string) => type === "text/uri-list" ? "file:///Users/dev/demo/README.md\n" : ""
    }
  });
  expect(onAddContext).toHaveBeenCalledWith("/Users/dev/demo/README.md");
  vi.doUnmock("@tauri-apps/api/core");
});

it("renders Claude-style inline ghost text accepted by Tab or ArrowRight and expands slash templates", () => {
  const onChange = vi.fn();
  const { rerender, container } = render(
    <Composer
      value=""
      modelLabel="m"
      contextReferences={[]}
      permissionMode="default"
      ghostSuggestion="请运行相关测试验证改动。"
      onChange={onChange}
      onAddContext={vi.fn()}
      onRemoveContext={vi.fn()}
      onOpenModelSwitch={vi.fn()}
      onSubmit={vi.fn()}
      onPermissionModeChange={vi.fn()}
    />
  );
  const input = screen.getByRole("textbox") as HTMLTextAreaElement;
  expect(container.querySelector(".composer-ghost-text")).toHaveTextContent("请运行相关测试验证改动。");
  expect(input).toHaveAttribute("data-has-ghost", "true");
  fireEvent.keyDown(input, { key: "Tab" });
  expect(onChange).toHaveBeenCalledWith("请运行相关测试验证改动。");
  onChange.mockClear();
  fireEvent.keyDown(input, { key: "ArrowRight" });
  expect(onChange).toHaveBeenCalledWith("请运行相关测试验证改动。");

  rerender(
    <Composer
      value="/rev"
      modelLabel="m"
      contextReferences={[]}
      permissionMode="default"
      onChange={onChange}
      onAddContext={vi.fn()}
      onRemoveContext={vi.fn()}
      onOpenModelSwitch={vi.fn()}
      onSubmit={vi.fn()}
      onPermissionModeChange={vi.fn()}
    />
  );
  expect(container.querySelector(".composer-ghost")).toBeNull();
  input.focus();
  input.setSelectionRange(4, 4);
  fireEvent.select(input);
  fireEvent.click(screen.getByRole("option", { name: /\/review/ }));
  expect(onChange).toHaveBeenCalledWith(expect.stringContaining("尚未提交的改动"));
});

it("lets the user switch reasoning effort from the standalone composer pill", async () => {
  const user = userEvent.setup();
  const onEffortChange = vi.fn();
  render(
    <Composer
      value=""
      modelLabel="DeepSeek"
      modelDetail="SDK · deepseek-flash"
      runtime="sdk"
      effort="medium"
      onEffortChange={onEffortChange}
      contextReferences={[]}
      permissionMode="default"
      onChange={vi.fn()}
      onSubmit={vi.fn()}
      onAddContext={vi.fn()}
      onRemoveContext={vi.fn()}
      onOpenModelSwitch={vi.fn()}
      onPermissionModeChange={vi.fn()}
    />
  );
  await user.click(screen.getByRole("button", { name: "推理强度 中" }));
  await user.click(screen.getByRole("menuitemradio", { name: /high/ }));
  expect(onEffortChange).toHaveBeenCalledWith("high");
});

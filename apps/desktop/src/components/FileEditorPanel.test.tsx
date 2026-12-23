import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FileEditorPanel } from "./FileEditorPanel";

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

const dir = (name: string) => ({ name, isDir: true, size: 0 });
const file = (name: string) => ({ name, isDir: false, size: 1 });
const contents: Record<string, string> = { "a.ts": "A", "b.ts": "B", "src/c.ts": "C" };

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (command: string, args: { path: string }) => {
    if (command === "list_directory") return args.path === "" ? [dir("src"), file("a.ts"), file("b.ts")] : [file("c.ts")];
    if (command === "read_file") return contents[args.path];
    return undefined;
  });
});
afterEach(() => vi.restoreAllMocks());

const flush = () => act(async () => {});
async function show(onDirtyChange = vi.fn()) {
  render(<FileEditorPanel cwd="/p" onClose={vi.fn()} onDirtyChange={onDirtyChange} />);
  await flush();
  return onDirtyChange;
}
const item = (name: string) => screen.getByRole("treeitem", { name });
const click = async (name: string) => { fireEvent.click(item(name)); await flush(); };
const box = () => screen.getByRole("textbox", { name: "文件内容" });
const edit = (value: string) => fireEvent.change(box(), { target: { value } });

describe("FileEditorPanel", () => {
  it("asks before opening another file over unsaved text", async () => {
    const onDirtyChange = await show();
    await click("a.ts");
    edit("changed");
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    const confirm = vi.spyOn(window, "confirm").mockImplementation((() => Promise.resolve(false)) as never);
    await click("b.ts");
    expect(box()).toHaveValue("changed");
    confirm.mockImplementation((() => Promise.resolve(true)) as never);
    await click("b.ts");
    expect(box()).toHaveValue("B");
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
  });

  it("keeps text typed during a save marked as unsaved", async () => {
    await show();
    await click("a.ts");
    edit("one");
    let finish = () => {};
    invokeMock.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    edit("two");
    finish();
    await flush();
    expect(screen.getByText("未保存")).toBeInTheDocument();
  });

  it.each([true, false])("keeps a slow save (succeeds: %s) away from the file opened meanwhile", async succeeds => {
    const onDirtyChange = await show();
    await click("a.ts");
    edit("A2");
    let finish = () => {};
    invokeMock.mockImplementationOnce(() => new Promise<void>((resolve, reject) => {
      finish = succeeds ? resolve : () => reject("磁盘已满");
    }));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await click("b.ts");
    finish();
    await flush();
    expect(box()).toHaveValue("B");
    expect(screen.queryByText("未保存")).not.toBeInTheDocument();
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
    // A failure is still reported, but under the name of the file it belongs to.
    if (succeeds) expect(screen.queryByText(/磁盘已满/)).not.toBeInTheDocument();
    else expect(screen.getByText("保存 a.ts 失败：磁盘已满")).toBeInTheDocument();
  });

  it("saves with Cmd+S", async () => {
    await show();
    await click("a.ts");
    edit("x");
    fireEvent.keyDown(box(), { key: "s", metaKey: true });
    await flush();
    expect(invokeMock).toHaveBeenCalledWith("write_file", { cwd: "/p", path: "a.ts", content: "x" });
  });

  it("does not let a slow earlier file replace a later one", async () => {
    await show();
    let finishA = (_: string) => {};
    invokeMock.mockImplementationOnce(() => new Promise<string>(resolve => { finishA = resolve; }));
    fireEvent.click(item("a.ts"));
    await click("b.ts");
    finishA("late A");
    await flush();
    expect(box()).toHaveValue("B");
  });

  it.each(["", "src"])("shows why directory %j failed and retries", async path => {
    let fail = true;
    const normal = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation(async (command: string, args: { path: string }) => {
      if (command === "list_directory" && args.path === path && fail) throw "没有权限";
      return normal(command, args);
    });
    await show();
    if (path) await click("src");
    expect(screen.getByRole("alert")).toHaveTextContent("没有权限");
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    await flush();
    expect(item(path ? "c.ts" : "a.ts")).toBeInTheDocument();
  });

  it("is a keyboard-driven tree", async () => {
    await show();
    const tree = screen.getByRole("tree");
    const key = async (name: string) => { fireEvent.keyDown(document.activeElement!, { key: name }); await flush(); };
    act(() => item("src").focus());
    await key("ArrowRight");
    expect(item("src")).toHaveAttribute("aria-expanded", "true");
    await key("ArrowDown");
    expect(within(tree).getByRole("treeitem", { name: "c.ts" })).toHaveFocus();
    await key("Enter");
    expect(box()).toHaveValue("C");
    act(() => item("c.ts").focus());
    await key("ArrowLeft");
    expect(item("src")).toHaveFocus();
    await key("ArrowLeft");
    expect(item("src")).toHaveAttribute("aria-expanded", "false");
    await key("ArrowDown");
    expect(item("a.ts")).toHaveFocus();
    await key("ArrowUp");
    expect(item("src")).toHaveFocus();
  });

  it("names its controls", async () => {
    await show();
    await click("a.ts");
    expect(screen.getByRole("button", { name: "关闭文件编辑器" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "保存" })).toBeInTheDocument();
  });
});

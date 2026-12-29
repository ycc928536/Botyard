import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ShortcutSettings, useWorkbenchShortcuts } from "./ShortcutSettings";


it("updates bindings, rejects duplicates and restores defaults", () => {
  const sidebar = vi.fn();
  function Harness() {
    useWorkbenchShortcuts({ sidebar, panel: vi.fn(), newChat: vi.fn(), settings: vi.fn(), details: vi.fn() });
    return <ShortcutSettings />;
  }
  render(<Harness />);
  const button = screen.getByRole("button", { name: "修改切换侧边栏快捷键" });
  fireEvent.click(button);
  fireEvent.keyDown(button, { key: "k", ctrlKey: true });
  expect(screen.getByRole("status")).toHaveTextContent("已用于");
  fireEvent.keyDown(button, { key: "j", metaKey: true });
  fireEvent.keyDown(window, { key: "b", ctrlKey: true });
  expect(sidebar).not.toHaveBeenCalled();
  fireEvent.keyDown(window, { key: "j", ctrlKey: true });
  expect(sidebar).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText("恢复默认快捷键"));
  fireEvent.keyDown(window, { key: "b", ctrlKey: true });
  expect(sidebar).toHaveBeenCalledTimes(2);
});

it("rebinds the search and ignores shortcuts inside dialogs", () => {
  const search = vi.fn();
  function Harness() {
    useWorkbenchShortcuts({palette: search, sidebar: vi.fn(), panel: vi.fn(), newChat: vi.fn(), settings: vi.fn(), details: vi.fn()});
    return <><dialog/><ShortcutSettings /></>;
  }
  const { container } = render(<Harness />);
  const dialog = container.querySelector("dialog")!;
  const button = screen.getByRole("button", { name: "修改搜索快捷键" });
  fireEvent.click(button);
  fireEvent.keyDown(button, { key: "j", ctrlKey: true, shiftKey: true });
  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  expect(search).not.toHaveBeenCalled();
  fireEvent.keyDown(window, { key: "j", ctrlKey: true, shiftKey: true });
  expect(search).toHaveBeenCalledTimes(1);
  dialog.open = true;
  fireEvent.keyDown(window, { key: "j", ctrlKey: true, shiftKey: true });
  expect(search).toHaveBeenCalledTimes(1);
});

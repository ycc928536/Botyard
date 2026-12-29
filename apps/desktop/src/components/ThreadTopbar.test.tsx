import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ThreadTopbar } from "./ThreadTopbar";

it("offers rename, comparison, sharing, binding and directory actions", () => {
  const directory = vi.fn(), split = vi.fn();
  render(<ThreadTopbar title="会话" onRename={vi.fn()} messages={[]} onToggleSplit={split}
    binding={<button>绑定 Bot</button>} onDirectory={directory} />);
  const dialog = screen.getByLabelText("编辑会话名称") as HTMLDialogElement;
  dialog.showModal = vi.fn();
  fireEvent.doubleClick(screen.getByText("会话"));
  expect(dialog.showModal).toHaveBeenCalledOnce();
  const open = () => fireEvent.click(screen.getByLabelText("更多会话操作"));
  open();
  expect(screen.getByText("绑定 Bot")).toBeVisible();
  expect(screen.getByLabelText("分享聊天记录")).toBeVisible();
  fireEvent.click(screen.getByText("重命名"));
  expect(dialog.showModal).toHaveBeenCalledTimes(2);
  open();
  fireEvent.click(screen.getByText("分屏对比"));
  expect(split).toHaveBeenCalledOnce();
  for (const label of ["在编辑器中打开","在终端中打开目录","打开所在文件夹"]) {
    open();
    fireEvent.click(screen.getByText(label));
  }
  expect(directory.mock.calls).toEqual([["editor"],["terminal"],["finder"]]);
});

it("omits unavailable actions", () => {
  render(<ThreadTopbar title="独立聊天" messages={[]} />);
  fireEvent.click(screen.getByLabelText("更多会话操作"));
  expect(screen.queryByText(/重命名|分屏对比|绑定 Bot|打开/)).toBeNull();
});

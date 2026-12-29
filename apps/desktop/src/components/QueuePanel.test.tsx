import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { expect, it, vi } from "vitest";
import { QueuePanel, type QueuedPrompt } from "./QueuePanel";

let change: (edit: (items: QueuedPrompt[]) => QueuedPrompt[]) => void;
function Harness({ onSendNow }: { onSendNow?: (item: QueuedPrompt) => void }) {
  const [items, setItems] = useState<QueuedPrompt[]>([{ prompt: "一" }, { prompt: "二" }, { prompt: "三" }]);
  change = setItems;
  return <QueuePanel items={items} onChange={setItems} onSendNow={onSendNow} />;
}
const rows = () => screen.getAllByText(/^待发送/).map(row => row.textContent);

it("reorders and removes messages", () => {
  render(<Harness />);
  fireEvent.click(screen.getAllByRole("button", { name: "上移" })[1]!);
  expect(rows()).toEqual(["待发送 1 · 一", "待发送 2 · 三", "待发送 3 · 二"]);
  fireEvent.click(screen.getAllByRole("button", { name: "移除" })[0]!);
  expect(rows()).toEqual(["待发送 1 · 三", "待发送 2 · 二"]);
});

it("saves an edit to the right message when the queue advances meanwhile", () => {
  render(<Harness />);
  fireEvent.click(screen.getAllByRole("button", { name: "编辑" })[1]!);
  act(() => change(items => items.slice(1)));
  fireEvent.change(screen.getByLabelText("编辑待发送消息"), { target: { value: "改过的二" } });
  fireEvent.click(screen.getByRole("button", { name: "保存" }));
  expect(rows()).toEqual(["待发送 1 · 改过的二", "待发送 2 · 三"]);
});

it("offers to send now only when a turn can take the message", () => {
  const send = vi.fn();
  const { unmount } = render(<Harness />);
  expect(screen.queryByRole("button", { name: "立即发送" })).toBeNull();
  unmount();
  render(<Harness onSendNow={send} />);
  fireEvent.click(screen.getAllByRole("button", { name: "立即发送" })[0]!);
  expect(send).toHaveBeenCalledWith({ prompt: "一" });
});

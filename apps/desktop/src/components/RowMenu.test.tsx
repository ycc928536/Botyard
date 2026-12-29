import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { RowMenu, type RowAction } from "./RowMenu";

function actions(overrides: Partial<RowAction>[] = []): RowAction[] {
  return [
    { label: "重命名", run: vi.fn() },
    { label: "置顶", run: vi.fn() },
    { label: "删除", run: vi.fn(), disabled: true, danger: true },
    ...overrides as RowAction[],
  ];
}

function renderRow(rowActions = actions()) {
  render(<RowMenu label="项目 A" actions={rowActions}>
    <button>项目 A</button>
  </RowMenu>);
  return rowActions;
}

it("opens via right-click", () => {
  renderRow();
  fireEvent.contextMenu(screen.getByText("项目 A"));
  expect(screen.getByRole("menu", { name: "项目 A" })).toBeInTheDocument();
  expect(screen.getByRole("menuitem", { name: "重命名" })).toBeInTheDocument();
});

it("opens via Shift+F10", () => {
  renderRow();
  fireEvent.keyDown(screen.getByText("项目 A"), { key: "F10", shiftKey: true });
  expect(screen.getByRole("menu", { name: "项目 A" })).toBeInTheDocument();
});

it("opens via the hover/focus ⋯ button and toggles closed on a second click", () => {
  renderRow();
  const more = screen.getByRole("button", { name: "项目 A 操作" });
  fireEvent.click(more);
  expect(screen.getByRole("menu", { name: "项目 A" })).toBeInTheDocument();
  fireEvent.click(more);
  expect(screen.queryByRole("menu")).toBeNull();
});

it("moves focus between enabled items with the arrow keys, skipping disabled ones", () => {
  renderRow();
  fireEvent.click(screen.getByRole("button", { name: "项目 A 操作" }));
  const menu = screen.getByRole("menu", { name: "项目 A" });
  expect(screen.getByRole("menuitem", { name: "重命名" })).toHaveFocus();
  fireEvent.keyDown(menu, { key: "ArrowDown" });
  expect(screen.getByRole("menuitem", { name: "置顶" })).toHaveFocus();
  fireEvent.keyDown(menu, { key: "ArrowDown" });
  expect(screen.getByRole("menuitem", { name: "重命名" })).toHaveFocus();
  fireEvent.keyDown(menu, { key: "ArrowUp" });
  expect(screen.getByRole("menuitem", { name: "置顶" })).toHaveFocus();
});

it("returns focus to the row after Escape", () => {
  renderRow();
  fireEvent.contextMenu(screen.getByText("项目 A"));
  const menu = screen.getByRole("menu", { name: "项目 A" });
  fireEvent.keyDown(menu, { key: "Escape" });
  expect(screen.queryByRole("menu")).toBeNull();
  expect(screen.getByText("项目 A").closest(".row-menu")).toHaveFocus();
});

it("does not run a disabled action when clicked", () => {
  const rowActions = renderRow();
  fireEvent.click(screen.getByRole("button", { name: "项目 A 操作" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "删除" }));
  expect(rowActions[2]!.run).not.toHaveBeenCalled();
  expect(screen.getByRole("menu", { name: "项目 A" })).toBeInTheDocument();
});

it("closes on a real click on the ⋯ button, pointerdown-outside and all", () => {
  renderRow();
  const more = screen.getByRole("button", { name: "项目 A 操作" });
  fireEvent.pointerDown(more);
  fireEvent.click(more);
  expect(screen.getByRole("menu", { name: "项目 A" })).toBeInTheDocument();
  // A real click dispatches pointerdown before click; the outside-click handler must not
  // treat the trigger's own pointerdown as "outside" and race the click into reopening it.
  fireEvent.pointerDown(more);
  fireEvent.click(more);
  expect(screen.queryByRole("menu")).toBeNull();
});

it("keeps the menu inside the viewport when opened near an edge", () => {
  const originalWidth = window.innerWidth;
  const originalHeight = window.innerHeight;
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 400 });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 300 });
  const rect = { width: 220, height: 160, top: 0, left: 0, right: 220, bottom: 160, x: 0, y: 0, toJSON() {} } as DOMRect;
  const rectSpy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(rect);
  try {
    renderRow();
    fireEvent.contextMenu(screen.getByText("项目 A"), { clientX: 390, clientY: 290 });
    const menu = screen.getByRole("menu", { name: "项目 A" });
    expect(parseFloat(menu.style.left)).toBeLessThanOrEqual(400 - 220);
    expect(parseFloat(menu.style.top)).toBeLessThanOrEqual(300 - 160);
  } finally {
    rectSpy.mockRestore();
    Object.defineProperty(window, "innerWidth", { configurable: true, value: originalWidth });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: originalHeight });
  }
});

it("uses a component-scoped popup class instead of a generic global one", () => {
  renderRow();
  fireEvent.click(screen.getByRole("button", { name: "项目 A 操作" }));
  expect(screen.getByRole("menu", { name: "项目 A" })).not.toHaveClass("menu");
});

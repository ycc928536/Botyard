import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { RightPanel } from "./RightPanel";

it("shows the tab labels and badges", () => {
  render(<RightPanel tabs={["changes", "files", "run"]} tab="changes" badges={{ changes: 3 }}
    onTab={() => {}} onClose={() => {}}>内容</RightPanel>);
  expect(screen.getByRole("tab", { name: "变更3" })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("tab", { name: "文件" })).toHaveAttribute("aria-selected", "false");
  expect(screen.getByText("内容")).toBeInTheDocument();
});

it("switches tabs with the arrow keys, wrapping at the ends", () => {
  const onTab = vi.fn();
  render(<RightPanel tabs={["changes", "files", "run"]} tab="changes" onTab={onTab} onClose={() => {}}>内容</RightPanel>);
  fireEvent.keyDown(screen.getByRole("tab", { name: "变更" }), { key: "ArrowLeft" });
  expect(onTab).toHaveBeenCalledWith("run");
  fireEvent.keyDown(screen.getByRole("tab", { name: "变更" }), { key: "ArrowRight" });
  expect(onTab).toHaveBeenCalledWith("files");
});

it("closes via the close button", () => {
  const onClose = vi.fn();
  render(<RightPanel tabs={["run"]} tab="run" onTab={() => {}} onClose={onClose}>内容</RightPanel>);
  fireEvent.click(screen.getByRole("button", { name: "关闭右侧面板" }));
  expect(onClose).toHaveBeenCalled();
});

it("stays in the document but hidden, keeping persistent content mounted, when hidden is set", () => {
  render(<RightPanel tabs={["run"]} tab="run" hidden onTab={() => {}} onClose={() => {}}
    persistent={<div>终端内容</div>}>内容</RightPanel>);
  const panel = screen.getByText("终端内容").closest(".right-panel")!;
  expect(panel).toHaveAttribute("hidden");
  expect(screen.getByText("终端内容")).toBeInTheDocument();
});

it("shows a title and back button instead of tabs while previewing a file", () => {
  const onBack = vi.fn();
  render(<RightPanel tabs={["files"]} tab="files" title="app.tsx" onBack={onBack}
    onTab={() => {}} onClose={() => {}}>预览</RightPanel>);
  expect(screen.queryByRole("tab")).toBeNull();
  expect(screen.getByText("app.tsx")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /返回/ }));
  expect(onBack).toHaveBeenCalled();
});

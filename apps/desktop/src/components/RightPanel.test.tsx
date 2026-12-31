import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { RightPanel } from "./RightPanel";
import { RightPanelOverview } from "./RightPanelOverview";

it("renders overview as a floating dropdown card without a back button", () => {
  render(
    <RightPanel
      tabs={["overview", "changes", "files", "terminal", "plugins", "run"]}
      tab="overview"
      onTab={() => {}}
      onClose={() => {}}
    >
      概览内容
    </RightPanel>
  );
  expect(screen.getByRole("complementary", { name: "右侧面板" })).toHaveClass("is-popover");
  expect(screen.getByText("概览")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /概览/ })).toBeNull();
  expect(screen.getByText("概览内容")).toBeInTheDocument();
});

it("shows a docked panel with back-to-overview button and title on drill-down views", () => {
  const onTab = vi.fn();
  render(
    <RightPanel
      tabs={["overview", "changes", "files", "run"]}
      tab="changes"
      onTab={onTab}
      onClose={() => {}}
    >
      差异视图
    </RightPanel>
  );
  expect(screen.getByRole("complementary", { name: "右侧面板" })).not.toHaveClass("is-popover");
  expect(screen.getByText("审查")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /概览/ }));
  expect(onTab).toHaveBeenCalledWith("overview");
});

it("switches views through the overflow menu", () => {
  const onTab = vi.fn();
  render(
    <RightPanel
      tabs={["overview", "changes", "files", "plugins", "run"]}
      tab="changes"
      badges={{ todo: 2 }}
      onTab={onTab}
      onClose={() => {}}
    >
      内容
    </RightPanel>
  );
  fireEvent.click(screen.getByRole("button", { name: "切换右侧视图" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "插件" }));
  expect(onTab).toHaveBeenCalledWith("plugins");
});

it("closes via the close button", () => {
  const onClose = vi.fn();
  render(<RightPanel tabs={["overview", "run"]} tab="overview" onTab={() => {}} onClose={onClose}>内容</RightPanel>);
  fireEvent.click(screen.getByRole("button", { name: "关闭右侧面板" }));
  expect(onClose).toHaveBeenCalled();
});

it("stays in the document but hidden, keeping persistent content mounted, when hidden is set", () => {
  render(
    <RightPanel tabs={["overview", "run"]} tab="overview" hidden onTab={() => {}} onClose={() => {}} persistent={<div>终端内容</div>}>
      内容
    </RightPanel>
  );
  const panel = screen.getByText("终端内容").closest(".right-panel")!;
  expect(panel).toHaveAttribute("hidden");
  expect(screen.getByText("终端内容")).toBeInTheDocument();
});

it("shows a title and back button while previewing a file", () => {
  const onBack = vi.fn();
  render(
    <RightPanel tabs={["overview", "files"]} tab="files" title="app.tsx" onBack={onBack} onTab={() => {}} onClose={() => {}}>
      预览
    </RightPanel>
  );
  expect(screen.getByText("app.tsx")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /返回/ }));
  expect(onBack).toHaveBeenCalled();
});

it("renders diff totals, subagents, and background tasks in RightPanelOverview", () => {
  const onSelectTab = vi.fn();
  const onSelectSubagent = vi.fn();
  const onSelectTask = vi.fn();
  render(
    <RightPanelOverview
      tabs={["overview", "changes", "files", "terminal", "plugins", "run"]}
      changedFiles={[{ path: "a.ts", plus: 120, minus: 15 }, { path: "b.ts", plus: 30, minus: 5 }]}
      mcpActiveCount={2}
      runStatus="complete"
      subagents={[
        { id: "s1", title: "Sidecar & Rust Backend Auditor", phase: "done", kind: "tool" },
        { id: "s2", title: "Frontend Performance Auditor", phase: "running", kind: "tool" }
      ]}
      backgroundTasks={[
        { id: "t1", title: "Run Vitest suites per package", phase: "done", source: "shell" },
        { id: "t2", title: "Run Rust clippy checks", phase: "stopped", source: "shell" }
      ]}
      onSelectTab={onSelectTab}
      onSelectSubagent={onSelectSubagent}
      onSelectTask={onSelectTask}
    />
  );

  expect(screen.getByText("+150")).toBeInTheDocument();
  expect(screen.getByText("-20")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /审查/ }));
  expect(onSelectTab).toHaveBeenCalledWith("changes");

  // Subagents & background tasks start compact/collapsed in the dropdown card
  expect(screen.queryByRole("button", { name: "Sidecar & Rust Backend Auditor" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /子智能体/ }));
  fireEvent.click(screen.getByRole("button", { name: "Sidecar & Rust Backend Auditor" }));
  expect(onSelectSubagent).toHaveBeenCalledWith(expect.objectContaining({ id: "s1" }));

  fireEvent.click(screen.getByRole("button", { name: /后台任务/ }));
  fireEvent.click(screen.getByRole("button", { name: "Run Vitest suites per package" }));
  expect(onSelectTask).toHaveBeenCalledWith(expect.objectContaining({ id: "t1" }));

  // Clicking 后台任务 again collapses its rows
  fireEvent.click(screen.getByRole("button", { name: /后台任务/ }));
  expect(screen.queryByRole("button", { name: "Run Vitest suites per package" })).toBeNull();
});

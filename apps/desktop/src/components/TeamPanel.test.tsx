import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { loadBots } from "../utils/bots";
import { TeamPanel, TeamSteps, type TeamProgress } from "./TeamPanel";

const team = { name: "项目组", coordinatorId: "planner", memberIds: ["planner", "engineer", "reviewer"],
  mode: "auto" as const, allowTemporary: false, goal: "", memory: "" };

describe("TeamPanel", () => {
  it("marks several concurrently running steps and the finished ones", () => {
    const progress: TeamProgress = {
      phase: "working", index: 1, running: [1, 2], done: [0],
      steps: [{ name: "架构规划师", task: "拆分" }, { name: "开发工程师", task: "实现" }, { name: "代码审查员", task: "审查" }]
    };
    render(<>
      <TeamPanel team={team} bots={loadBots()} progress={progress} busy onMention={vi.fn()} onKeep={vi.fn()} />
      <TeamSteps progress={progress} busy onConfirm={vi.fn()} onReject={vi.fn()} />
    </>);
    expect(screen.queryByRole("list")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^分工 · 执行中/ }));
    const steps = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(steps.map(step => step.getAttribute("aria-current"))).toEqual([null, "step", "step"]);
    expect(steps[0]).toHaveTextContent("✓");
    expect(screen.getByRole("status")).toHaveTextContent("执行中 3/3");
  });
});

it("avoids duplicating the thread title and cancellation status while retaining the plan", () => {
  const progress: TeamProgress = { phase: "stopped", index: 0, running: [0], steps: [{ name: "规划师", task: "分解任务" }] };
  render(<>
    <TeamPanel team={team} bots={loadBots()} progress={progress} busy={false} onMention={vi.fn()} onKeep={vi.fn()} />
    <TeamSteps progress={progress} busy={false} onConfirm={vi.fn()} onReject={vi.fn()} />
  </>);
  expect(screen.queryByText(/项目组|已停止|执行中/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /分工记录/ }));
  expect(screen.getByText("分解任务")).toBeVisible();
});

it("opens a new decision after a previous plan was manually collapsed", () => {
  const props = { busy: false, onConfirm: vi.fn(), onReject: vi.fn() };
  const plan: TeamProgress = { phase: "waiting", index: 0, steps: [{ name: "规划师", task: "分解" }] };
  const view = render(<TeamSteps {...props} progress={plan} />);
  fireEvent.click(screen.getByRole("button", { name: /待确认分工/ }));
  view.rerender(<TeamSteps {...props} />);
  view.rerender(<TeamSteps {...props} progress={plan} />);
  fireEvent.click(screen.getByRole("button", { name: "确认并执行" }));
  expect(props.onConfirm).toHaveBeenCalledOnce();
});

import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { ToolCallRow, summarizeToolCalls } from "./ToolCallRow";
import type { ToolCall } from "../types/app";

const call = (patch: Partial<ToolCall>): ToolCall => ({ id: "t", name: "Bash", status: "done", ...patch });

describe("ToolCallRow", () => {
  it("summarizes a run of calls by kind", () => {
    expect(summarizeToolCalls([call({}), call({ name: "Read" }), call({ name: "Read" }), call({ name: "Edit" })]))
      .toBe("运行 1 条命令 · 读取 2 个文件 · 编辑 1 个文件");
  });

  it("shows a running call as interrupted once the run is over", () => {
    render(<ToolCallRow call={call({ status: "running", target: "sleep 9" })} active={false} />);
    expect(screen.getByText("已中断")).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("shows failure, duration and edit line counts", () => {
    const { rerender } = render(<ToolCallRow call={call({ status: "error", target: "pnpm test", output: "boom" })} active />);
    expect(screen.getByText("失败")).toBeInTheDocument();
    rerender(<ToolCallRow call={call({ name: "Edit", target: "src/a.ts", plus: 3, minus: 1, startedAt: 0, endedAt: 1500 })} active />);
    expect(screen.getByText("+3")).toBeInTheDocument();
    expect(screen.getByText("1.5s")).toBeInTheDocument();
    expect(screen.getByText("a.ts")).toBeInTheDocument();
  });
});

it("names the skill being used, in the row and in the collapsed summary", () => {
  const skill = (target: string) => call({ name: "Skill", target });
  const { container, rerender } = render(<ToolCallRow call={skill("botyard:debugging")} active />);
  expect(container).toHaveTextContent("使用 Skill：系统化排错");
  rerender(<ToolCallRow call={skill("personal:my-notes")} active />);
  expect(container).toHaveTextContent("使用 Skill：personal:my-notes");
  expect(summarizeToolCalls([skill("botyard:debugging"), skill("botyard:frontend-design"), call({})])).toBe("使用 Skill：系统化排错、前端界面设计 · 运行 1 条命令");
});

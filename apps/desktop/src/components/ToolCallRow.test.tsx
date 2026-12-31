import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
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

it("shows legacy web addresses even when a fetch failed", () => {
  const url = "https://example.org/reports/q1?year=2026";
  render(<ToolCallRow active={false} call={call({name:"WebFetch",target:JSON.stringify({url,prompt:"internal"}),status:"error",output:"certificate mismatch"})}/>);
  expect(screen.getByText("example.org")).toBeVisible();
  fireEvent.click(screen.getByText("/reports/q1?year=2026"));
  expect(screen.getByRole("link")).toHaveAttribute("href",url);
  expect(screen.getByText("certificate mismatch")).toBeVisible();
  expect(screen.queryByText(/internal/)).toBeNull();
});

it("distinguishes searches from visits and hides URL credentials", () => {
  const search = call({name:"WebSearch",target:'{"query":"国债收益率"}'});
  const fetch = call({name:"WebFetch",target:"https://user:private@example.org/path?token=private"});
  expect(summarizeToolCalls([search,fetch])).toBe("搜索网页 1 次 · 访问 1 个网页");
  const {rerender,container} = render(<ToolCallRow active call={search}/>);
  expect(screen.getByText("国债收益率")).toBeVisible();
  rerender(<ToolCallRow active call={fetch}/>);
  fireEvent.click(screen.getByText("example.org"));
  expect(container.innerHTML).not.toContain("private");
  expect(screen.queryByRole("link")).toBeNull();
});

it("keeps a newly recorded URL expandable before a result arrives", async () => {
  const {toolInputLabel} = await import("../utils/transcript");
  const url = "https://example.org/quote?id=100";
  const target = toolInputLabel("WebFetch", {url, prompt:"hidden"});
  expect(target).toBe(url);
  render(<ToolCallRow active call={call({name:"WebFetch",target,status:"running"})}/>);
  fireEvent.click(screen.getByText("example.org"));
  expect(screen.getByRole("link")).toHaveAttribute("href",url);
});

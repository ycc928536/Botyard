import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ApprovalPromptCard } from "./ApprovalPromptCard";

function baseProps() {
  return { message: "需要审批", onAllow: vi.fn(), onDeny: vi.fn() };
}

it("shows the full Bash command with no truncation", () => {
  const command = Array.from({ length: 20 }, (_, i) => `echo line-${i}`).join("\n");
  render(<ApprovalPromptCard {...baseProps()} toolName="Bash" input={{ command }} />);
  const body = screen.getByLabelText("操作详情");
  expect(body.textContent).toContain("echo line-0");
  expect(body.textContent).toContain("echo line-19");
  expect(body.textContent).not.toContain("…");
});

it("shows the path and labelled old/new content for an Edit", () => {
  render(<ApprovalPromptCard {...baseProps()} toolName="Edit" input={{
    file_path: "/repo/src/a.ts", old_string: "const a = 1;", new_string: "const a = 2;"
  }} />);
  expect(screen.getByText("/repo/src/a.ts")).toBeInTheDocument();
  expect(screen.getByText("原内容")).toBeInTheDocument();
  expect(screen.getByText("新内容")).toBeInTheDocument();
  expect(screen.getByText("const a = 1;")).toBeInTheDocument();
  expect(screen.getByText("const a = 2;")).toBeInTheDocument();
});

it("shows every pair for a MultiEdit", () => {
  render(<ApprovalPromptCard {...baseProps()} toolName="MultiEdit" input={{
    file_path: "/repo/src/b.ts",
    edits: [
      { old_string: "a", new_string: "aa" },
      { old_string: "b", new_string: "bb" }
    ]
  }} />);
  expect(screen.getAllByText("原内容")).toHaveLength(2);
  expect(screen.getByText("a")).toBeInTheDocument();
  expect(screen.getByText("aa")).toBeInTheDocument();
  expect(screen.getByText("b")).toBeInTheDocument();
  expect(screen.getByText("bb")).toBeInTheDocument();
});

it("shows the path and full content for a Write", () => {
  render(<ApprovalPromptCard {...baseProps()} toolName="Write" input={{
    file_path: "/repo/src/c.ts", content: "export const c = 3;"
  }} />);
  expect(screen.getByText("/repo/src/c.ts")).toBeInTheDocument();
  expect(screen.getByText("export const c = 3;")).toBeInTheDocument();
});

it("shows formatted JSON for other tools", () => {
  render(<ApprovalPromptCard {...baseProps()} toolName="mcp__server__tool" input={{ foo: "bar", nested: { n: 1 } }} />);
  const body = screen.getByLabelText("操作详情");
  expect(body.textContent).toContain('"foo"');
  expect(body.textContent).toContain('"bar"');
});

it("lists every non-command Bash field under 其他参数, never silently dropping an input field", () => {
  render(<ApprovalPromptCard {...baseProps()} toolName="Bash" input={{
    command: "pnpm test", dangerouslyDisableSandbox: true, run_in_background: true, timeout: 5000
  }} />);
  expect(screen.getByText("pnpm test")).toBeInTheDocument();
  expect(screen.getByText("其他参数")).toBeInTheDocument();
  expect(screen.getByText(/dangerouslyDisableSandbox/)).toBeInTheDocument();
  expect(screen.getByText(/run_in_background/)).toBeInTheDocument();
  expect(screen.getByText(/timeout/)).toBeInTheDocument();
  expect(screen.getByText(/5000/)).toBeInTheDocument();
});

it("shows a Chinese flag instead of the raw key when Edit sets replace_all", () => {
  render(<ApprovalPromptCard {...baseProps()} toolName="Edit" input={{
    file_path: "/repo/src/a.ts", old_string: "a", new_string: "b", replace_all: true
  }} />);
  expect(screen.getByText("替换全部匹配")).toBeInTheDocument();
  expect(screen.queryByText(/replace_all/)).not.toBeInTheDocument();
});

it("does not show the replace-all flag when it is false or absent", () => {
  render(<ApprovalPromptCard {...baseProps()} toolName="Edit" input={{
    file_path: "/repo/src/a.ts", old_string: "a", new_string: "b", replace_all: false
  }} />);
  expect(screen.queryByText("替换全部匹配")).not.toBeInTheDocument();
});

it("lists extra top-level fields for Edit and Write under 其他参数", () => {
  render(<ApprovalPromptCard {...baseProps()} toolName="Write" input={{
    file_path: "/repo/src/c.ts", content: "x", extra_flag: "y"
  }} />);
  expect(screen.getByText("其他参数")).toBeInTheDocument();
  expect(screen.getByText(/extra_flag/)).toBeInTheDocument();
});

it("marks the scrollable operation-detail region for assistive tech", () => {
  render(<ApprovalPromptCard {...baseProps()} toolName="Bash" input={{ command: "pnpm test" }} />);
  expect(screen.getByRole("region", { name: "操作详情" })).toBeInTheDocument();
});

it("shows the three detail fields only when present", () => {
  const { rerender } = render(<ApprovalPromptCard {...baseProps()} />);
  expect(screen.queryByText("说明")).not.toBeInTheDocument();
  expect(screen.queryByText("原因")).not.toBeInTheDocument();
  expect(screen.queryByText("涉及路径")).not.toBeInTheDocument();

  rerender(<ApprovalPromptCard {...baseProps()} details={{ description: "d", decisionReason: "r", blockedPath: "/p" }} />);
  expect(screen.getByText("说明")).toBeInTheDocument();
  expect(screen.getByText("d")).toBeInTheDocument();
  expect(screen.getByText("原因")).toBeInTheDocument();
  expect(screen.getByText("r")).toBeInTheDocument();
  expect(screen.getByText("涉及路径")).toBeInTheDocument();
  expect(screen.getByText("/p")).toBeInTheDocument();
});

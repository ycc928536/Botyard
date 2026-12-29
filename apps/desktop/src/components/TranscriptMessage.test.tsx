import { readFileSync } from "node:fs";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TranscriptMessage } from "./TranscriptMessage";

const transcriptCss = readFileSync("src/components/transcript.css", "utf8");

afterEach(() => { vi.unstubAllGlobals(); });

describe("code highlighting", () => {
  it("highlights a closed, registered-language code block", () => {
    const { container } = render(<TranscriptMessage index={0} message={{ id: "c1", text: "```ts\nconst a = 1;\n```" }} />);
    expect(container.querySelector(".hljs-keyword")).toBeInTheDocument();
  });

  it("shows plain text, unhighlighted, for a code fence that has not closed yet (still streaming)", () => {
    const { container } = render(<TranscriptMessage index={0} message={{ id: "c2", text: "```ts\nconst a = 1;" }} />);
    expect(container.querySelector(".hljs-keyword")).toBeNull();
    expect(container.querySelector(".markdown-code-body")).toHaveTextContent("const a = 1;");
  });

  it("falls back to plain text for an unregistered language", () => {
    const { container } = render(<TranscriptMessage index={0} message={{ id: "c3", text: "```cobol\nDISPLAY 'x'.\n```" }} />);
    expect(container.querySelector(".hljs-keyword")).toBeNull();
    expect(container.querySelector(".markdown-code-body")).toHaveTextContent("DISPLAY 'x'.");
  });
});

describe("context references (attachments)", () => {
  const path = "/Users/dev/Downloads/build_docker.sh";

  it("shows a file icon and name, keeps the full path only in the title, not as visible text", async () => {
    const { container } = render(<TranscriptMessage index={0} message={{ id: "u1", tone: "user", text: "看看", contextReferences: [path] }} />);
    expect(screen.getByText("build_docker.sh")).toBeInTheDocument();
    expect(screen.queryByText(path)).not.toBeInTheDocument();
    const ref = container.querySelector(".context-reference");
    expect(ref).toHaveAttribute("title", path);
    expect(ref?.querySelector("svg")).toBeInTheDocument();
  });

  it("shows copy feedback after clicking a context reference", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    render(<TranscriptMessage index={0} message={{ id: "u2", tone: "user", text: "看看", contextReferences: [path] }} />);
    fireEvent.click(screen.getByText("build_docker.sh"));
    expect(writeText).toHaveBeenCalledWith(path);
    expect(await screen.findByText("已复制路径")).toBeInTheDocument();
  });
});

it("folds a group-chat bubble into its own bubble color, and a wide message into the page color", () => {
  const gradientRule = transcriptCss.match(/\.conversation\.group-chat \.foldable\.folded::after\s*\{[^}]*\}/)?.[0] ?? "";
  expect(gradientRule).toMatch(/var\(--fold-bg,\s*var\(--surface-bg\)\)/);
  expect(transcriptCss).toMatch(/--fold-bg:\s*var\(--surface-muted\)/);
});

it("left-aligns the 查看原始信息 toggle even though the error line is a display:grid container", () => {
  const rule = transcriptCss.match(/\.agent-line\.error \.error-raw-toggle\s*\{[^}]*\}/)?.[0] ?? "";
  expect(rule).toMatch(/justify-self:\s*start/);
  expect(rule).toMatch(/text-align:\s*left/);
});

it("labels bot replies and copies the original Markdown without author metadata", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const message = { id: "a", author: "架构规划师", text: "## 结论\n\n**保留**现有配置" };
  render(<TranscriptMessage index={0} message={message} />);
  expect(screen.getByText(message.author)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "复制回复" }));
  expect(await screen.findByText("已复制")).toBeVisible();
  expect(writeText).toHaveBeenCalledWith(message.text);
});

it("provides manual copy feedback when clipboard access is unavailable", async () => {
  vi.stubGlobal("navigator", { clipboard: undefined });
  render(<TranscriptMessage index={2} message={{ id: "a", text: "结果" }} />);
  fireEvent.click(screen.getByRole("button", { name: "复制回复" }));
  expect(await screen.findByText("请手动复制")).toBeVisible();
});

it("keeps notices free of assistant labels and reply actions", () => {
  const message = { id: "s", author: "助手", text: "正在连接", tone: "subtle" as const };
  render(<TranscriptMessage index={1} message={message} />);
  expect(screen.queryByText(message.author)).toBeNull();
  expect(screen.queryByRole("button", { name: "复制回复" })).toBeNull();
});

describe("collapsible member replies", () => {
  const long = { id: "m", author: "开发工程师", text: "很长的回复。".repeat(120) };

  it("folds long group replies and expands them on demand", async () => {
    const user = userEvent.setup();
    render(<TranscriptMessage index={3} message={long} collapsible />);
    const toggle = screen.getByRole("button", { name: /展开全文/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await user.click(toggle);
    expect(screen.getByRole("button", { name: "收起" })).toHaveAttribute("aria-expanded", "true");
  });

  it("keeps the latest reply open, and short or non-group replies untouched", () => {
    const { unmount } = render(<TranscriptMessage index={3} message={long} collapsible latest />);
    expect(screen.getByRole("button", { name: "收起" })).toBeInTheDocument();
    unmount();
    render(<TranscriptMessage index={3} message={{ ...long, text: "短" }} collapsible />);
    expect(screen.queryByRole("button", { name: /展开全文|收起/ })).not.toBeInTheDocument();
    render(<TranscriptMessage index={4} message={long} />);
    expect(screen.queryByRole("button", { name: /展开全文/ })).not.toBeInTheDocument();
  });
});

it("copies just the original user text and sends the full message to the draft editor", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const message = { id: "u", tone: "user" as const, text: "检查项目", contextReferences: ["src/a.ts"] };
  const onEdit = vi.fn();
  render(<TranscriptMessage message={message} index={1} onEdit={onEdit} />);
  fireEvent.click(screen.getByRole("button", { name: "复制消息" }));
  expect(await screen.findByText("已复制")).toBeVisible();
  expect(writeText).toHaveBeenCalledWith(message.text);
  fireEvent.click(screen.getByRole("button", { name: "编辑消息" }));
  expect(onEdit).toHaveBeenCalledWith(message);
});

it("uses the bot's emoji avatar in group chat and marks wide content full width", () => {
  const base = { id: "m1", text: "已完成检查", tone: "normal" as const, author: "代码审查员", botId: "reviewer" };
  const { rerender, container } = render(
    <TranscriptMessage index={1} message={base} collapsible emoji="🔍" />
  );
  expect(screen.getByText("🔍")).toBeInTheDocument();
  expect(container.querySelector("[data-wide]")).toBeNull();

  // A reply containing a code block opts out of the bubble layout.
  rerender(<TranscriptMessage index={1} collapsible emoji="🔍"
    message={{ ...base, text: "看这里：\n\n```ts\nconst a = 1;\n```" }} />);
  expect(container.querySelector("[data-wide]")).not.toBeNull();
});

it("falls back to the name initial when the bot has no emoji", () => {
  render(<TranscriptMessage index={1} collapsible
    message={{ id: "m2", text: "回复", tone: "normal", author: "架构师", botId: "gone" }} />);
  expect(screen.getByText("架")).toBeInTheDocument();
});

it("applies per-column alignment to both header and body cells of a Markdown table", () => {
  const text = "|A|B|C|\n|:---|:---:|---:|\n|1|2|3|";
  const { container } = render(<TranscriptMessage index={0} message={{ id: "tbl1", text }} />);
  const ths = container.querySelectorAll("th");
  const tds = container.querySelectorAll("td");
  expect(ths[0]).toHaveAttribute("data-align", "left");
  expect(ths[1]).toHaveAttribute("data-align", "center");
  expect(ths[2]).toHaveAttribute("data-align", "right");
  expect(tds[0]).toHaveAttribute("data-align", "left");
  expect(tds[1]).toHaveAttribute("data-align", "center");
  expect(tds[2]).toHaveAttribute("data-align", "right");
});

describe("markdown images", () => {
  it("renders a Markdown image as an icon link with no <img> and an accessible name naming the image and its alt text", () => {
    const { container } = render(<TranscriptMessage index={0} message={{ id: "img1", text: "![截图](https://a.com/x.png)" }} />);
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByRole("link", { name: /图片/ })).toHaveAccessibleName(/截图/);
    expect(container.textContent).not.toContain("!");
  });

  it("falls back to the file name when the alt text is empty", () => {
    render(<TranscriptMessage index={0} message={{ id: "img2", text: "![](https://a.com/screenshot.png)" }} />);
    expect(screen.getByRole("link")).toHaveAccessibleName(/screenshot\.png/);
  });

  it("shows only plain text for an unsafe image address", () => {
    const { container } = render(<TranscriptMessage index={0} message={{ id: "img3", text: "![x](javascript:alert(1))" }} />);
    expect(screen.queryByRole("link")).toBeNull();
    expect(container.textContent).toContain("x");
  });
});

describe("error messages", () => {
  it("shows a Chinese title and advice by default, with the raw text collapsed", () => {
    render(<TranscriptMessage index={0} message={{ id: "e", text: "HTTP 401 · 模型服务拒绝请求", tone: "error" }} />);
    expect(screen.getByText("模型认证失败")).toBeInTheDocument();
    expect(screen.queryByText("HTTP 401 · 模型服务拒绝请求")).not.toBeInTheDocument();
  });

  it("reveals the raw error text with a copy button on demand, keeping the retry button", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const onRetry = vi.fn();
    const raw = "sidecar unavailable\nmore detail";
    render(<TranscriptMessage index={0} message={{ id: "e", text: raw, tone: "error" }} onRetry={onRetry} />);

    await user.click(screen.getByRole("button", { name: "查看原始信息" }));
    expect(screen.getByText(raw, { collapseWhitespace: false })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "复制" }));
    expect(writeText).toHaveBeenCalledWith(raw);
    expect(screen.getByRole("button", { name: "重试" })).toBeInTheDocument();
  });

  it("offers a secondary switch-model recovery button on failed turns", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    const onSwitchModelRetry = vi.fn();
    render(
      <TranscriptMessage
        index={0}
        message={{ id: "e2", text: "HTTP 503", tone: "error" }}
        onRetry={onRetry}
        onSwitchModelRetry={onSwitchModelRetry}
        switchModelLabel="换模型继续"
      />
    );
    await user.click(screen.getByRole("button", { name: "换模型继续" }));
    expect(onSwitchModelRetry).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "重试" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });
});

it("displays assistant profile and effort metadata beside the author heading", () => {
  render(
    <TranscriptMessage
      index={1}
      message={{ id: "a-meta", author: "Claude Opus", text: "已完成", meta: { effort: "high", profile: "sssaicode" } }}
    />
  );
  expect(screen.getByText("Claude Opus")).toBeVisible();
  expect(screen.getByText("· high")).toBeVisible();
  expect(screen.getByText("sssaicode")).toBeVisible();
});

it("exposes a direct fork button on assistant replies", () => {
  const onFork = vi.fn();
  render(<TranscriptMessage index={4} message={{ id: "a-fork", text: "方案 A" }} onFork={onFork} />);
  fireEvent.click(screen.getByRole("button", { name: "从这里分支" }));
  expect(onFork).toHaveBeenCalledWith(4);
});

it("previews closed html and svg code blocks inline and explains non-git repository errors", () => {
  const { container, rerender } = render(
    <TranscriptMessage index={0} message={{ id: "h1", text: "```html\n<h1>Hello</h1>\n```" }} />
  );
  fireEvent.click(screen.getByRole("button", { name: "预览" }));
  const iframe = container.querySelector("iframe.snippet-preview-iframe");
  expect(iframe).not.toBeNull();
  expect(iframe).toHaveAttribute("sandbox", "allow-scripts");

  rerender(<TranscriptMessage index={1} message={{ id: "s1", text: "```svg\n<svg></svg>\n```" }} />);
  fireEvent.click(screen.getByRole("button", { name: "预览" }));
  expect(container.querySelector("img.snippet-preview-svg")).not.toBeNull();

  rerender(<TranscriptMessage index={2} message={{ id: "ng1", tone: "error", text: "fatal: not a git repository (or any of the parent directories): .git" }} />);
  expect(screen.getByText("当前目录不是 Git 仓库")).toBeVisible();
});

describe("approval records", () => {
  const record = (decision: "pending" | "allowed" | "denied" | "expired") => ({
    id: "a1", text: "pnpm test", tone: "subtle" as const,
    approval: { id: "appr-1", toolName: "Bash", summary: "pnpm test", decision }
  });

  it("shows a settled approval as a quiet record with its decision", () => {
    render(<TranscriptMessage index={0} message={record("allowed")} />);
    expect(screen.getByText("已允许 · Bash · pnpm test")).toBeInTheDocument();
  });

  it("labels a denied approval", () => {
    render(<TranscriptMessage index={0} message={record("denied")} />);
    expect(screen.getByText("已拒绝 · Bash · pnpm test")).toBeInTheDocument();
  });

  it("labels an unprocessed (expired) approval", () => {
    render(<TranscriptMessage index={0} message={record("expired")} />);
    expect(screen.getByText("未处理 · Bash · pnpm test")).toBeInTheDocument();
  });

  it("labels a still-pending approval", () => {
    render(<TranscriptMessage index={0} message={record("pending")} />);
    expect(screen.getByText("等待确认 · Bash · pnpm test")).toBeInTheDocument();
  });

  it("renders an older subtle message without an approval field unchanged", () => {
    render(<TranscriptMessage index={0} message={{ id: "old", text: "Bash 需要审批", tone: "subtle" }} />);
    expect(screen.getByText("Bash 需要审批")).toBeInTheDocument();
  });

  it("keeps the alert styling only while an approval is still pending", () => {
    render(<TranscriptMessage index={0} message={record("pending")} />);
    expect(screen.getByText("等待确认 · Bash · pnpm test").closest(".approval-notice")).toHaveAttribute("data-decision", "pending");
  });

  it.each(["allowed", "denied", "expired"] as const)("marks a settled %s approval so it no longer gets the alert styling", (decision) => {
    render(<TranscriptMessage index={0} message={record(decision)} />);
    const notice = screen.getByText(new RegExp(`· Bash · pnpm test$`)).closest(".approval-notice");
    expect(notice).toHaveAttribute("data-decision", decision);
  });
});

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DiffCard, DiffSummary } from "./DiffCard";

const files = [
  { path: "src/a.ts", plus: 2, minus: 1, status: "unstaged" as const },
  { path: "src/b.ts", plus: 5, minus: 0, status: "untracked" as const }
];

const patch = {
  sections: [
    {
      title: "未暂存变更",
      patch: "@@ -1,2 +1,3 @@\n const x = 1;\n-const y = 2;\n+const y = 3;\n+const z = 4;"
    }
  ]
};

describe("DiffCard", () => {
  it("keeps the docked file and code in focus while retaining review and navigation", async () => {
    const user = userEvent.setup();
    const onReview = vi.fn();
    const onSelectFile = vi.fn();
    const onClosePatch = vi.fn();
    const { container } = render(
      <DiffCard docked branch="feature/keyboard" approval="pending" changedFiles={files} expanded={false}
        selectedPatchPath="src/a.ts" selectedPatch={patch} onReview={onReview} onSelectFile={onSelectFile}
        onRevert={vi.fn()} onClosePatch={onClosePatch} onToggleExpanded={vi.fn()} />
    );

    const file = screen.getByRole("button", { name: "返回变更列表，当前文件 src/a.ts" });
    expect(file).not.toHaveAttribute("aria-pressed");
    expect(file).toHaveAttribute("title", expect.stringContaining("返回变更列表"));
    expect(file).toHaveTextContent("a.ts");
    expect(screen.getByText("feature/keyboard")).toBeVisible();
    expect(screen.getByText("TS")).toBeVisible();
    expect(container.querySelectorAll(".diff-line-add")).toHaveLength(2);
    expect(container.querySelector(".diff-line-add .diff-text")).toHaveTextContent("const y = 3;");
    expect(container.querySelector(".diff-line-add .hljs-keyword")).toHaveTextContent("const");
    expect(screen.queryByText("b.ts")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "下一个文件" }));
    expect(onSelectFile).toHaveBeenCalledWith(files[1]);
    const review = screen.getByRole("button", { name: "标记已审阅" });
    expect(review).toHaveAccessibleDescription(/全部 2 个文件.*不会批准工具执行/);
    expect(screen.getByRole("button", { name: "撤销" })).toHaveAccessibleDescription(/全部 2 个文件.*丢弃/);
    await user.click(review);
    expect(onReview).toHaveBeenCalledOnce();
    await user.click(file);
    expect(onClosePatch).toHaveBeenCalledOnce();
  });

  it("shows a single review result and distinguishes the turn checkpoint from the file list", () => {
    const props = { approval: "approved" as const, changedFiles: files, expanded: false, checkpoint: true,
      onSelectFile: vi.fn(), onReview: vi.fn(), onRevert: vi.fn(), onToggleExpanded: vi.fn() };
    const { rerender } = render(<DiffCard {...props} />);
    expect(screen.getByRole("button", { name: "已审阅" })).toBeDisabled();
    expect(screen.getByText("已审阅")).toBeVisible();
    expect(screen.queryByText("已标记为审核通过")).toBeNull();
    expect(screen.getByRole("button", { name: "回退本轮" })).toHaveAccessibleDescription(/本轮.*全部变更/);
    rerender(<DiffCard {...props} docked />);
    const reviewed = screen.getByRole("button", { name: "已审阅" });
    expect(reviewed).toBeDisabled();
    expect(reviewed).toHaveAccessibleDescription(/全部 2 个文件/);
    rerender(<DiffCard {...props} approval="reverted" />);
    expect(screen.getByText("已撤销这组变更")).toBeVisible();
  });

  it("lets a docked review reopen any file from the list and safely displays unparsed patches", async () => {
    const user = userEvent.setup();
    const props = { docked: true, approval: "pending" as const, changedFiles: files, expanded: false,
      onSelectFile: vi.fn(), onReview: vi.fn(), onRevert: vi.fn(), onToggleExpanded: vi.fn() };
    const { rerender } = render(<DiffCard {...props} />);
    await user.click(screen.getByRole("button", { name: "查看 src/b.ts 的 patch" }));
    expect(props.onSelectFile).toHaveBeenCalledWith(files[1]);
    const raw = { sections: [{ title: "变更", patch: "Binary files a/b.ts and b/b.ts differ" }] };
    rerender(<DiffCard {...props} selectedPatchPath="src/b.ts" selectedPatch={raw} />);
    expect(screen.getByText(raw.sections[0].patch)).toBeVisible();
    expect(screen.queryByText("+5")).not.toBeInTheDocument();
  });

  it("presents a compact transcript file summary when the side pane owns review controls", async () => {
    const user = userEvent.setup();
    const onSelectFile = vi.fn();
    render(<DiffSummary files={files} selectedPath="src/b.ts" onSelectFile={onSelectFile} />);
    expect(screen.getByText("a.ts")).toBeVisible();
    expect(screen.getByText("b.ts").closest("button")).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByTitle("src/a.ts"));
    expect(onSelectFile).toHaveBeenCalledWith(files[0]);
    expect(screen.queryByRole("button", { name: "标记已审阅" })).toBeNull();
  });

  it("only adds directories for ambiguous names and keeps them stable when expanding", async () => {
    const user = userEvent.setup();
    const changes = ["apps/web/index.ts", "src/hooks/chat.ts", "packages/app.ts", "apps/mobile/index.ts"]
      .map(path => ({ path, plus: 1, minus: 0 }));
    render(<DiffSummary files={changes} onSelectFile={vi.fn()} />);
    expect(screen.getByTitle(changes[0].path)).toHaveTextContent("web/index.ts");
    expect(screen.getByText("web/index.ts")).toBeVisible();
    const more = screen.getByRole("button", { name: "再显示 1 个文件", expanded: false });
    await user.click(more);
    expect(more).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("mobile/index.ts")).toBeVisible();
    expect(screen.getByText("chat.ts")).toBeVisible();
    expect(screen.getByText("app.ts")).toBeVisible();
  });

  it("distinguishes same-name files and keeps the side pane selection in the collapsed summary", () => {
    const changes = ["web/index.ts", "src/a.ts", "src/b.ts", "lib/index.ts"].map(path => ({ path, plus: 1, minus: 0 }));
    render(<DiffSummary files={changes} selectedPath="lib/index.ts" onSelectFile={vi.fn()} />);
    expect(screen.getByText("web/index.ts")).toBeVisible();
    expect(screen.getByText("lib/index.ts").closest("button")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "再显示 1 个文件" })).toBeVisible();
  });

  it("renders color-coded diff lines, supports file navigation, close, refresh, and per-file revert", async () => {
    const user = userEvent.setup();
    const onSelectFile = vi.fn();
    const onClosePatch = vi.fn();
    const onRevertFile = vi.fn();
    const onRefresh = vi.fn();

    const { container } = render(
      <DiffCard
        approval="pending"
        changedFiles={files}
        expanded={false}
        selectedPatchPath="src/a.ts"
        selectedPatch={patch}
        onReview={vi.fn()}
        onSelectFile={onSelectFile}
        onClosePatch={onClosePatch}
        onRevert={vi.fn()}
        onRevertFile={onRevertFile}
        onRefresh={onRefresh}
        onToggleExpanded={vi.fn()}
      />
    );

    expect(container.querySelectorAll(".diff-line-add")).toHaveLength(2);
    expect(container.querySelectorAll(".diff-line-del")).toHaveLength(1);
    expect(container.querySelectorAll(".diff-line-hunk")).toHaveLength(1);
    expect(screen.getByText("1/2")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "下一个文件" }));
    expect(onSelectFile).toHaveBeenCalledWith(files[1]);

    await user.click(screen.getByRole("button", { name: "关闭 patch 预览" }));
    expect(onClosePatch).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "撤销 src/b.ts" }));
    expect(onRevertFile).toHaveBeenCalledWith(files[1]);

    await user.click(screen.getByRole("button", { name: "刷新改动" }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("disables per-file revert when revertDisabled is true and explains why", () => {
    render(
      <DiffCard
        approval="pending"
        changedFiles={files}
        expanded={false}
        revertDisabled
        onReview={vi.fn()}
        onSelectFile={vi.fn()}
        onRevert={vi.fn()}
        onRevertFile={vi.fn()}
        onToggleExpanded={vi.fn()}
      />
    );

    const fileRevert = screen.getByRole("button", { name: "撤销 src/a.ts" });
    expect(fileRevert).toBeDisabled();
    expect(fileRevert).toHaveAttribute("title", expect.stringContaining("独立任务工作树"));
  });

  it("keeps marking as reviewed a quiet button, not the primary action", () => {
    render(<DiffCard approval="pending" changedFiles={files} expanded={false} onToggleExpanded={vi.fn()} onReview={vi.fn()}
      onSelectFile={vi.fn()} onClosePatch={vi.fn()} onRevert={vi.fn()} />);
    expect(screen.getAllByRole("button", { name: "标记已审阅" }).at(-1)).not.toHaveClass("review");
  });
});

it("says whether the list is this turn's or the whole task's, and hides meaningless counts", () => {
  const props = { approval: "pending" as const, expanded: false, onReview: vi.fn(), onSelectFile: vi.fn(), onRevert: vi.fn(), onToggleExpanded: vi.fn() };
  const untracked = [{ path: "new.ts", plus: 0, minus: 0, status: "untracked" as const }];
  const { rerender, container } = render(<DiffCard {...props} changedFiles={files} />);
  expect(screen.getByText("本轮改动 2 个文件")).toBeInTheDocument();
  expect(screen.getByTitle("相对上次提交，可能包含本轮之前的改动")).toHaveTextContent("+7 -1");
  expect(container.querySelectorAll(".file-row-meta small")).toHaveLength(1);
  rerender(<DiffCard {...props} changedFiles={untracked} />);
  expect(container.querySelector(".diff-card")).not.toHaveTextContent("+0");
  rerender(<DiffCard {...props} changedFiles={files} cumulative revertDisabled />);
  expect(screen.getByText("本任务共改动 2 个文件")).toBeInTheDocument();
  expect(screen.queryByTitle("相对上次提交，可能包含本轮之前的改动")).not.toBeInTheDocument();
});

it("toggles between unified and split diff views and submits git commit & worktree merge actions", async () => {
  const user = userEvent.setup();
  const onCommit = vi.fn().mockResolvedValue(undefined);
  const onMergeWorktree = vi.fn().mockResolvedValue(undefined);
  const { container } = render(
    <DiffCard
      cumulative
      approval="pending"
      changedFiles={files}
      expanded={false}
      selectedPatchPath="src/a.ts"
      selectedPatch={patch}
      onReview={vi.fn()}
      onSelectFile={vi.fn()}
      onRevert={vi.fn()}
      onToggleExpanded={vi.fn()}
      onCommit={onCommit}
      onMergeWorktree={onMergeWorktree}
    />
  );

  await user.click(screen.getByRole("button", { name: "并排" }));
  expect(container.querySelector(".diff-split")).not.toBeNull();

  await user.click(screen.getByRole("button", { name: "提交更改" }));
  const input = screen.getByLabelText("提交说明");
  await user.clear(input);
  await user.type(input, "feat: add split diff");
  await user.click(screen.getByRole("button", { name: "确认提交" }));
  expect(onCommit).toHaveBeenCalledWith("feat: add split diff");

  await user.click(screen.getByRole("button", { name: "合并到主分支并清理" }));
  expect(onMergeWorktree).toHaveBeenCalledWith(true);
});

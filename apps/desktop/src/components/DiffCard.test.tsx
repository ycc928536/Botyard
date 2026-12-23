import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DiffCard } from "./DiffCard";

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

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

    await user.click(screen.getByRole("button", { name: "刷新变更列表" }));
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
});

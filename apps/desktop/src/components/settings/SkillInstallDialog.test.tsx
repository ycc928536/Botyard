import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SkillInstallDialog } from "./SkillInstallDialog";

const commit = "c82f95bc9d46711013adb11f692bcd915f559ce0";
const blob = `https://github.com/anthropics/skills/blob/${commit}/skills/pdf/`;
const skill = { id: "pdf", description: "English", files: [
  { path: "LICENSE.txt", size: 1024, script: false },
  { path: "SKILL.md", size: 2048, script: false },
  { path: "scripts/fill #1.py", size: 512, script: true }
] };
const markdown = "<img src=x> <script>alert(1)</script> [链接](https://example.com)";

beforeEach(() => { HTMLDialogElement.prototype.showModal = function () { this.open = true; }; });
afterEach(() => vi.useRealTimers());

type Payload = { operation: string } & Record<string, unknown>;
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function sidecar(answers: Record<string, (payload: Payload) => unknown> = {}) {
  const control = vi.fn(async (_run: string, _action: string, payload: Payload) => {
    const answer = answers[payload.operation];
    if (answer) return await answer(payload) as never;
    if (payload.operation === "review") return { skillMd: markdown, license: "Apache 2.0" } as never;
    return null as never;
  });
  const sent = (operation: string) => control.mock.calls.map(call => call[2]).filter(payload => payload.operation === operation);
  return { control, sent, client: { submit: vi.fn(), control } as never };
}
function setup(answers: Parameters<typeof sidecar>[0] = {}, props: Partial<Parameters<typeof SkillInstallDialog>[0]> = {}) {
  const host = sidecar(answers);
  const onClose = vi.fn();
  const onInstalled = vi.fn();
  const element = (more = {}) => <SkillInstallDialog client={host.client} skill={skill} commit={commit} cwd="/repo" occupied={{}}
    onClose={onClose} onInstalled={onInstalled} {...props} {...more} />;
  const view = render(element());
  return { ...host, onClose, onInstalled, view, element };
}
const button = (name: string) => screen.getByRole("button", { name });
const press = async (name: string) => { await act(async () => { fireEvent.click(button(name)); }); };
const escape = async () => { await act(async () => { fireEvent.keyDown(document.body, { key: "Escape" }); }); };
const reviewed = () => screen.findByText("Apache 2.0");

it("shows the files at once, and allows installing only after license and SKILL.md are read", async () => {
  const review = deferred<unknown>();
  const { sent } = setup({ review: () => review.promise });
  expect(sent("review")).toEqual([{ operation: "review", id: "pdf", commit }]);
  expect(screen.getByText("文件 · 3 个，3.5 KB")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "scripts/fill #1.py" })).toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("正在读取许可和 SKILL.md…");
  expect(button("安装")).toBeDisabled();
  expect(button("取消")).toHaveFocus();
  await act(async () => review.resolve({ skillMd: "x", license: "Apache 2.0" }));
  expect(button("安装")).toBeEnabled();
});

it("keeps install unavailable when reading fails, and retries", async () => {
  let attempts = 0;
  setup({ review: () => { if (!attempts++) throw new Error("GitHub 请求失败 500"); return { skillMd: "x", license: "MIT" }; } });
  expect(await screen.findByRole("alert")).toHaveTextContent("GitHub 请求失败 500");
  expect(button("安装")).toBeDisabled();
  await press("重试");
  expect(screen.getByText("MIT")).toBeInTheDocument();
  expect(button("安装")).toBeEnabled();
});

it("shows source, place, license and every file with scripts first", async () => {
  setup();
  await reviewed();
  expect(screen.getByText(/anthropics\/skills · c82f95b$/)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "在 GitHub 查看" })).toHaveAttribute("href", `https://github.com/anthropics/skills/tree/${commit}/skills/pdf`);
  expect(screen.getByText("~/.claude/skills/pdf")).toBeInTheDocument();
  expect(screen.getByText("Claude Code 也会使用装在这里的技能")).toBeInTheDocument();
  expect(screen.getByText("技能可能让机器人运行这些脚本，脚本会以你的权限执行。")).toBeInTheDocument();
  expect(screen.getByText("⚠ 脚本 1 个")).toBeInTheDocument();
  expect(screen.getByText("其他 2 个")).toBeInTheDocument();
  expect([...document.querySelectorAll(".skill-files a")].map(link => link.getAttribute("href"))).toEqual([
    blob + "scripts/fill%20%231.py", blob + "LICENSE.txt", blob + "SKILL.md"
  ]);
  fireEvent.click(screen.getByRole("radio", { name: "当前项目" }));
  expect(screen.getByText("/repo/.claude/skills/pdf")).toBeInTheDocument();
});

it.each([["other", "见许可文件"], ["none", "未附许可"]])("shows the license %s honestly", async (license, text) => {
  setup({ review: () => ({ skillMd: "x", license }) });
  expect(await screen.findByText(text)).toBeInTheDocument();
});

it("says there are no scripts without calling the skill safe", async () => {
  setup({}, { skill: { ...skill, files: skill.files.slice(0, 2) } });
  await reviewed();
  expect(screen.getByText("不含脚本")).toBeInTheDocument();
  expect(screen.queryByText(/安全|脚本会以你的权限/)).not.toBeInTheDocument();
});

it("shows SKILL.md as plain text", async () => {
  setup();
  await reviewed();
  await press("查看内容");
  expect(screen.getByText(markdown)).toBeInTheDocument();
  const dialog = screen.getByRole("dialog");
  expect(dialog.querySelector("img, script")).toBeNull();
  expect(screen.queryByRole("link", { name: "链接" })).not.toBeInTheDocument();
});

it.each<[string, Partial<Parameters<typeof SkillInstallDialog>[0]>, string, string]>([
  ["the user place is taken", { occupied: { user: "conflict" } }, "当前项目", "个人（同名冲突）"],
  ["the project place is taken", { occupied: { project: "installed" } }, "个人", "当前项目（已安装）"],
  ["there is no project", { cwd: undefined }, "个人", "当前项目（没有关联项目）"]
])("picks a free place when %s", async (_, props, chosen, blocked) => {
  setup({}, props);
  await reviewed();
  expect(screen.getByRole("radio", { name: chosen })).toBeChecked();
  expect(screen.getByRole("radio", { name: blocked })).toBeDisabled();
});

it("installs the commit and project it was opened with, once confirmed, and reports progress", async () => {
  const done = deferred<unknown>();
  const { sent, onInstalled, view, element } = setup({
    install: () => done.promise,
    progress: () => ({ done: 5, total: 12 })
  });
  await reviewed();
  fireEvent.click(screen.getByRole("radio", { name: "当前项目" }));
  view.rerender(element({ cwd: "/elsewhere", commit: "b".repeat(40) }));
  expect(sent("install")).toEqual([]);
  vi.useFakeTimers();
  await press("安装");
  const [request] = sent("install");
  expect(request).toEqual({ operation: "install", jobId: expect.stringMatching(/^[0-9a-f-]{36}$/), id: "pdf", commit, place: { scope: "project", cwd: "/repo" } });
  expect(button("安装")).toBeDisabled();
  expect(button("取消")).toHaveFocus();
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  expect(sent("progress")).toEqual([{ operation: "progress", jobId: request!.jobId }]);
  expect(screen.getByText("正在下载 5 / 12")).toBeInTheDocument();
  await act(async () => done.resolve({ path: "/repo/.claude/skills/pdf/SKILL.md" }));
  expect(onInstalled).toHaveBeenCalledWith("pdf");
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
  expect(sent("progress")).toHaveLength(1);
});

it.each([["取消", () => press("取消")], ["Escape", escape]])("cancels a running install with %s and closes without an error", async (_, cancel) => {
  const done = deferred<unknown>();
  const { sent, onClose } = setup({ install: () => done.promise, cancel: () => { done.reject(new Error("已取消安装")); return true; } });
  await reviewed();
  await press("安装");
  await cancel();
  expect(sent("cancel")).toEqual([{ operation: "cancel", jobId: sent("install")[0]!.jobId }]);
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("closes with Escape before installing, sending nothing", async () => {
  const { sent, onClose } = setup();
  await reviewed();
  await escape();
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(sent("cancel")).toEqual([]);
});

it("stops asking for progress once it is gone", async () => {
  const { sent, view } = setup({ install: () => new Promise(() => {}) });
  await reviewed();
  vi.useFakeTimers();
  await press("安装");
  view.unmount();
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
  expect(sent("progress")).toEqual([]);
});

it("stays open with the reason when installing fails, and can try again", async () => {
  let attempts = 0;
  const { sent, onInstalled, onClose } = setup({ install: () => { if (!attempts++) throw new Error("已存在同名目录，请先检查本地技能"); return {}; } });
  await reviewed();
  await press("安装");
  expect(screen.getByRole("alert")).toHaveTextContent("已存在同名目录");
  expect(onClose).not.toHaveBeenCalled();
  await press("安装");
  expect(sent("install")).toHaveLength(2);
  expect(onInstalled).toHaveBeenCalledWith("pdf");
});

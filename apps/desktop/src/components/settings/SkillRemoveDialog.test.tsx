import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { SkillRemoveDialog } from "./SkillRemoveDialog";

beforeEach(() => { HTMLDialogElement.prototype.showModal = function () { this.open = true; }; });

const place = { scope: "project" as const, cwd: "/repo" };
type Payload = { operation: string };
function setup(check: () => unknown, remove: () => unknown = () => ({})) {
  const control = vi.fn(async (_run: string, _action: string, payload: Payload) =>
    await (payload.operation === "check_removal" ? check() : remove()) as never);
  const onClose = vi.fn();
  const onRemoved = vi.fn();
  render(<SkillRemoveDialog client={{ submit: vi.fn(), control } as never} id="pdf" place={place} onClose={onClose} onRemoved={onRemoved} />);
  return { control, onClose, onRemoved };
}
const button = (name: string) => screen.getByRole("button", { name });
const press = async (name: string) => { await act(async () => { fireEvent.click(button(name)); }); };

it("waits for the check before it can remove", async () => {
  let finish!: (value: unknown) => void;
  const { control } = setup(() => new Promise(resolve => { finish = resolve; }));
  expect(button("卸载")).toBeDisabled();
  expect(button("取消")).toHaveFocus();
  expect(control).toHaveBeenCalledWith(expect.any(String), "skill_market", { operation: "check_removal", id: "pdf", place });
  await act(async () => finish({ changed: [] }));
  expect(screen.getByText("没有改动过，会直接删除")).toBeInTheDocument();
  expect(button("卸载")).toBeEnabled();
});

it("lists changed files and says they move to a backup", async () => {
  const { control, onRemoved } = setup(() => ({ changed: ["a.txt", "scripts/run.py"] }), () => ({ backup: "/backups/pdf-1" }));
  await screen.findByText("scripts/run.py");
  expect(screen.getByText("你改过的内容会移到备份目录")).toBeInTheDocument();
  await press("卸载");
  expect(control).toHaveBeenLastCalledWith(expect.any(String), "skill_market", { operation: "remove", id: "pdf", place });
  expect(onRemoved).toHaveBeenCalledWith("pdf", "/backups/pdf-1");
});

it("shows why it cannot remove", async () => {
  setup(() => { throw new Error("只能卸载从市场安装的技能"); });
  expect(await screen.findByRole("alert")).toHaveTextContent("只能卸载从市场安装的技能");
  expect(button("卸载")).toBeDisabled();
});

it("closes with Escape", async () => {
  const { onClose, onRemoved } = setup(() => ({ changed: [] }));
  await screen.findByText("没有改动过，会直接删除");
  await act(async () => { fireEvent.keyDown(document.body, { key: "Escape" }); });
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(onRemoved).not.toHaveBeenCalled();
});

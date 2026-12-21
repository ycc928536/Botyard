import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { TeamDialog } from "./TeamDialog";

const bots = ["one", "two"].map(id => ({ id, name: id, instructions: "test", memory: "" }));
const team = { name: "已有团队", coordinatorId: "one", memberIds: ["one", "two"],
  mode: "free" as const, allowTemporary: false, goal: "", memory: "private" };

async function open(name: string) {
  const dialog = document.querySelector("dialog")!;
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; };
  await userEvent.setup().click(screen.getByRole("button", { name }));
}

it("creates an independent group without copying the current team's memory", async () => {
  const onSave = vi.fn();
  render(<TeamDialog createOnly bots={bots} team={team} disabled={false} onSave={onSave} />);
  await open("新建群聊");
  expect(screen.getByText(/无需先打开项目/)).toBeVisible();
  await userEvent.setup().click(screen.getByRole("button", { name: "创建群聊" }));
  expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ memory: "" }));
});

it("keeps the management trigger and hides unavailable leave actions", async () => {
  render(<TeamDialog bots={bots} team={team} disabled={false} onSave={vi.fn()} />);
  await open("群聊");
  expect(screen.getByDisplayValue("已有团队")).toBeVisible();
  expect(screen.queryByRole("button", { name: "退出群聊" })).toBeNull();
});

it("reveals nested review options and closes cleanly from the header close button", async () => {
  const user = userEvent.setup();
  render(<TeamDialog createOnly bots={bots} disabled={false} onSave={vi.fn()} />);
  await open("新建群聊");
  expect(screen.queryByLabelText(/审查退回时由原成员修改/)).toBeNull();
  await user.click(screen.getByLabelText(/成员交叉审查/));
  expect(screen.getByLabelText(/审查退回时由原成员修改/)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "关闭" }));
  expect(document.querySelector("dialog")!.open).toBe(false);
});

it("requires isolation and review to enable executable checks",async()=>{
  const user=userEvent.setup();
  const onSave=vi.fn();
  render(<TeamDialog createOnly bots={bots} disabled={false} onSave={onSave}/>);
  await open("新建群聊");
  await user.click(screen.getByLabelText(/成员交叉审查/));
  expect(screen.queryByLabelText(/合并前编译与测试/)).toBeNull();
  await user.click(screen.getByLabelText(/每项任务独立 Git/));
  await user.click(screen.getByLabelText(/独立审查最终 Git Diff/));
  await user.click(screen.getByLabelText(/合并前编译与测试/));
  await user.click(screen.getByRole("button",{name:"创建群聊"}));
  expect(onSave).toHaveBeenCalledWith(expect.objectContaining({verify:true,inspectDiff:true}));
});

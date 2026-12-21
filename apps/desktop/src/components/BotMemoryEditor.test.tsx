import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { addFact, MEMORY_HEADER } from "@app/protocol";
import { beforeEach, describe, expect, it } from "vitest";
import { BotMemoryEditor } from "./BotMemoryEditor";

beforeEach(() => {
  const memory = ["用 pnpm", "偏好中文"].reduce((md, fact) => addFact(md, fact, "2026-12-18").md, MEMORY_HEADER);
  localStorage.setItem("codebench.bots.v1", JSON.stringify([{ id: "qa", name: "测试员", instructions: "x", memory }]));
});

describe("BotMemoryEditor", () => {
  it("lists facts with their source and date", async () => {
    render(<BotMemoryEditor botId="qa" />);
    expect(await screen.findByText("偏好中文")).toBeInTheDocument();
    expect(screen.getAllByText("用户 · 2026-12-18")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "撤销上一步" })).toBeDisabled();
  });

  it("deletes a line and undoes the deletion", async () => {
    const user = userEvent.setup();
    render(<BotMemoryEditor botId="qa" />);
    await user.click(await screen.findByRole("button", { name: "删除：用 pnpm" }));
    await waitFor(() => expect(screen.queryByText("用 pnpm")).not.toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "撤销上一步" }));
    expect(await screen.findByText("用 pnpm")).toBeInTheDocument();
  });

  it("pins a line to the top", async () => {
    const user = userEvent.setup();
    render(<BotMemoryEditor botId="qa" />);
    await user.click(await screen.findByRole("button", { name: "置顶：用 pnpm" }));
    await waitFor(() => expect(screen.getAllByRole("listitem")[0]).toHaveTextContent("用 pnpm"));
  });

  it("shows an empty state", async () => {
    localStorage.setItem("codebench.bots.v1", JSON.stringify([{ id: "qa", name: "测试员", instructions: "x", memory: "" }]));
    render(<BotMemoryEditor botId="qa" />);
    expect(await screen.findByText(/还没有记忆/)).toBeInTheDocument();
  });
});

it("requires selection and confirmation, then restores the whole batch",async()=>{
  const user=userEvent.setup();
  const memory="- 2022-01-01 旧版本\n- 2022-01-02 旧版本\n- 2022-01-03 旧版本\n";
  localStorage.setItem("codebench.bots.v1",JSON.stringify([{id:"qa",name:"测试员",instructions:"x",memory}]));
  render(<BotMemoryEditor botId="qa"/>);
  await user.click(await screen.findByText("重复项 2"));
  expect(screen.getByText("清理所选（0）")).toBeDisabled();
  await user.click(screen.getByText("全选当前列表"));
  await user.click(screen.getByText("清理所选（2）"));
  expect(screen.getAllByRole("listitem")).toHaveLength(2);
  await user.click(screen.getByText("确认清理 2 条"));
  await screen.findByText("全部 1");
  await user.click(screen.getByText("撤销上一步"));
  expect(await screen.findByText("全部 3")).toBeVisible();
});

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { BotItem } from "@app/protocol";
import { describe, expect, it, vi } from "vitest";
import { BotItemsTab } from "./BotItemsTab";

const item = (patch: Partial<BotItem>): BotItem => ({
  id: "i", title: "标题", doneMeans: "", status: "active", createdAt: "t", updatedAt: "t", ...patch
});

describe("BotItemsTab", () => {
  it("groups items and sends a candidate reply with one click", async () => {
    const onReply = vi.fn();
    render(<BotItemsTab disabled={false} onReply={onReply} items={[
      item({ id: "1", title: "发给谁", status: "needs_you", ask: "周报发给谁？", options: ["团队", "老板"] }),
      item({ id: "2", title: "整理数据", doneMeans: "导出表格" }),
      item({ id: "3", title: "旧事项", status: "done" })
    ]} />);
    expect(screen.getByRole("region", { name: "需要你" })).toHaveTextContent("周报发给谁？");
    expect(screen.getByRole("region", { name: "进行中" })).toHaveTextContent("完成标准：导出表格");
    expect(screen.getByRole("region", { name: "已完成" })).toHaveTextContent("旧事项");
    await userEvent.click(screen.getByRole("button", { name: "老板" }));
    expect(onReply).toHaveBeenCalledWith(expect.objectContaining({ id: "1" }), "老板");
  });

  it("sends a typed reply and blocks replies while busy", async () => {
    const onReply = vi.fn();
    const items = [item({ status: "needs_you", ask: "继续吗？" })];
    const { rerender } = render(<BotItemsTab disabled={false} onReply={onReply} items={items} />);
    await userEvent.type(screen.getByLabelText("回复：标题"), "继续");
    await userEvent.click(screen.getByRole("button", { name: "发送" }));
    expect(onReply).toHaveBeenCalledWith(expect.anything(), "继续");
    rerender(<BotItemsTab disabled onReply={onReply} items={items} />);
    expect(screen.getByRole("button", { name: "发送" })).toBeDisabled();
  });
});

it("expands recent results as plain text and reveals older items", async () => {
  const items=Array.from({length:11},(_,i)=>item({id:String(i),title:"任务"+i,status:"done",
    result:"<b>结果</b>",updatedAt:new Date(i*1000).toISOString()}));
  render(<BotItemsTab items={items} disabled={false} onReply={vi.fn()}/>);
  expect(screen.queryByText("任务0")).toBeNull();
  await userEvent.click(screen.getByText("任务10"));
  expect(screen.getAllByText("结果：<b>结果</b>")[0]).toBeVisible();
  await userEvent.click(screen.getByText("显示全部"));
  expect(screen.getByText("任务0")).toBeVisible();
});

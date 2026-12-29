import { expect, it, vi } from "vitest";
import { peerReader, peerLimit } from "./peerChannel";

it("relays complete lines mid-stream once, ignoring examples and subagent output", () => {
  const send = vi.fn();
  const read = peerReader(send);
  read({ type: "text_delta", text: "[[协作:子任务]]\n", parentToolUseId: "tool" });
  read({ type: "text_delta", text: "示例 [[协作:跳过]]\n~~~\n[[协作:代码]]\n~~~\n[[协" });
  expect(send).not.toHaveBeenCalled();
  read({ type: "text_delta", text: "作：接口已改]]\n" });
  expect(send).toHaveBeenCalledWith("接口已改");
  read({ type: "result", subtype: "success", result: "[[协作：接口已改]]" });
  expect(send).toHaveBeenCalledTimes(1);
});

it("limits message size and the number of messages", () => {
  const send = vi.fn();
  const read = peerReader(send);
  read({ type: "result", subtype: "success", result: "[[协作:" + "a".repeat(501) + "]]" });
  expect(send).not.toHaveBeenCalled();
  for (let i = 0; i < 10; i++) read({ type: "text_delta", text: "[[协作:" + i + "]]\n" });
  expect(send).toHaveBeenCalledTimes(peerLimit);
});

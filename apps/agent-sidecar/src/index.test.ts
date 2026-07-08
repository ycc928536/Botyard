import { describe, expect, it } from "vitest";

import { createApprovalDecisionQueue } from "./index.js";

describe("approval decision queue", () => {
  it("resolves decisions that arrive after a waiter is registered", async () => {
    const queue = createApprovalDecisionQueue();
    const decisionPromise = queue.waitForDecision("approval-1");

    queue.push({ type: "approval_decision", approvalId: "approval-1", behavior: "allow" });

    await expect(decisionPromise).resolves.toEqual({
      type: "approval_decision",
      approvalId: "approval-1",
      behavior: "allow",
    });
  });

  it("buffers decisions that arrive before a waiter is registered", async () => {
    const queue = createApprovalDecisionQueue();

    queue.push({ type: "approval_decision", approvalId: "approval-2", behavior: "deny" });

    await expect(queue.waitForDecision("approval-2")).resolves.toEqual({
      type: "approval_decision",
      approvalId: "approval-2",
      behavior: "deny",
    });
  });
});

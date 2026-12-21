import { describe, expect, it, vi } from "vitest";
import { createTaskQueue } from "./taskQueue";

describe("task queue", () => {
  it("runs queued tasks one at a time", async () => {
    let releaseFirst: () => void = () => undefined;
    const firstFinished = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const run = vi.fn(async (id: string) => {
      if (id === "first") await firstFinished;
    });
    const queue = createTaskQueue(run);

    const first = queue.enqueue("first");
    const second = queue.enqueue("second");

    expect(run).toHaveBeenCalledWith("first");
    expect(run).not.toHaveBeenCalledWith("second");
    releaseFirst();
    await Promise.all([first, second]);

    expect(run).toHaveBeenNthCalledWith(2, "second");
  });

  it("removes a queued task before it starts", async () => {
    let releaseFirst: () => void = () => undefined;
    const firstFinished = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const run = vi.fn(async (id: string) => {
      if (id === "first") await firstFinished;
    });
    const queue = createTaskQueue(run);

    const first = queue.enqueue("first");
    const skipped = queue.enqueue("skipped");
    expect(queue.cancel("skipped")).toBe(true);
    releaseFirst();
    await Promise.all([first, skipped]);

    expect(run).not.toHaveBeenCalledWith("skipped");
  });
});

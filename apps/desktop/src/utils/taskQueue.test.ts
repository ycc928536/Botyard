import { describe, expect, it, vi } from "vitest";
import { createTaskQueue, taskQueueKey } from "./taskQueue";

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

  it("runs two threads in the same folder concurrently while serializing each thread", async () => {
    let releaseA1: () => void = () => undefined;
    let releaseB1: () => void = () => undefined;
    const a1Done = new Promise<void>((resolve) => { releaseA1 = resolve; });
    const b1Done = new Promise<void>((resolve) => { releaseB1 = resolve; });
    const run = vi.fn(async (id: string) => {
      if (id === "a:1") await a1Done;
      if (id === "b:1") await b1Done;
    });
    const queue = createTaskQueue(run, (id) => {
      const task = { threadId: id.split(":")[0]!, cwd: "/repo/hds" };
      return taskQueueKey(task, id);
    });

    const a1 = queue.enqueue("a:1");
    const a2 = queue.enqueue("a:2");
    const b1 = queue.enqueue("b:1");

    expect(run).toHaveBeenCalledWith("a:1");
    expect(run).toHaveBeenCalledWith("b:1");
    expect(run).not.toHaveBeenCalledWith("a:2");

    releaseB1();
    await b1;
    expect(run).not.toHaveBeenCalledWith("a:2");

    releaseA1();
    await Promise.all([a1, a2]);
    expect(run).toHaveBeenCalledWith("a:2");
  });
});

import { describe, expect, it, vi } from "vitest";
import { createCloseHandler, createWorkspacePersistence } from "./workspacePersistence";

describe("workspace persistence", () => {
  it("flushes during continuous updates instead of waiting for the stream to settle", () => {
    vi.useFakeTimers();
    const persist = vi.fn();
    const scheduler = createWorkspacePersistence(persist, 600);

    scheduler.schedule("first");
    vi.advanceTimersByTime(200);
    scheduler.schedule("second");
    vi.advanceTimersByTime(200);
    scheduler.schedule("third");
    vi.advanceTimersByTime(200);

    expect(persist).toHaveBeenCalledWith("third");
    scheduler.dispose();
    vi.useRealTimers();
  });
});

it("waits for the current write and latest snapshot before closing once", async () => {
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  const persist = vi.fn(async (_state: string) => blocked);
  const scheduler = createWorkspacePersistence(persist, 600);
  scheduler.schedule("first");
  const saving = scheduler.flush();
  scheduler.schedule("second");
  scheduler.schedule("latest");
  const destroy = vi.fn(async () => {});
  const close = createCloseHandler(scheduler.flush, destroy);
  const event = { preventDefault: vi.fn() };
  const closing = close(event);
  await close(event);
  expect(event.preventDefault).toHaveBeenCalledTimes(2);
  expect(persist).toHaveBeenCalledTimes(1);
  expect(destroy).not.toHaveBeenCalled();
  release();
  await Promise.all([saving, closing]);
  expect(persist.mock.calls).toEqual([["first"], ["latest"]]);
  expect(destroy).toHaveBeenCalledTimes(1);
});

it("retains a failed snapshot for retry and saves on disposal", async () => {
  const persist = vi.fn().mockRejectedValueOnce(new Error("disk full")).mockResolvedValue(undefined);
  const scheduler = createWorkspacePersistence(persist, 600);
  scheduler.schedule("pending");
  await expect(scheduler.flush()).rejects.toThrow("disk full");
  await scheduler.dispose();
  expect(persist.mock.calls).toEqual([["pending"], ["pending"]]);
});

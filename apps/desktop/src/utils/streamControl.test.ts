import { describe, expect, it } from "vitest";
import { createStreamControl } from "./streamControl";

describe("stream control", () => {
  it("keeps cancellation and first-delta state isolated per thread", () => {
    const control = createStreamControl();

    control.start("thread-a");
    control.start("thread-b");
    control.cancel("thread-b");

    expect(control.isCancelled("thread-a")).toBe(false);
    expect(control.isCancelled("thread-b")).toBe(true);
    expect(control.markFirstDelta("thread-a")).toBe(true);
    expect(control.markFirstDelta("thread-a")).toBe(false);
  });
});

import { describe, expect, it } from "vitest";

import { createAsyncInput } from "./asyncInput.js";

async function collect<T>(input: AsyncIterable<T>): Promise<T[]> {
  const values: T[] = [];
  for await (const value of input) {
    values.push(value);
  }
  return values;
}

describe("createAsyncInput", () => {
  it("yields pushed values in order and closes cleanly", async () => {
    const input = createAsyncInput<string>();
    input.push("first");
    input.push("second");
    input.close();

    await expect(collect(input)).resolves.toEqual(["first", "second"]);
  });

  it("delivers a pushed value to an already waiting consumer", async () => {
    const input = createAsyncInput<string>();
    const iterator = input[Symbol.asyncIterator]();
    const next = iterator.next();

    input.push("later");
    input.close();

    await expect(next).resolves.toEqual({ value: "later", done: false });
    await expect(iterator.next()).resolves.toEqual({ value: undefined, done: true });
  });

  it("preserves undefined when it is a valid queued value", async () => {
    const input = createAsyncInput<string | undefined>();
    input.push(undefined);
    input.close();

    await expect(collect(input)).resolves.toEqual([undefined]);
  });
});

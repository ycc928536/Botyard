export type AsyncInput<T> = AsyncIterable<T> & {
  push(value: T): void;
  close(): void;
};

export function createAsyncInput<T>(): AsyncInput<T> {
  const items: T[] = [];
  const waiters: Array<(result: IteratorResult<T>) => void> = [];
  let closed = false;

  const next = (): Promise<IteratorResult<T>> => {
    if (items.length > 0) {
      const value = items.shift() as T;
      return Promise.resolve({ value, done: false });
    }
    if (closed) {
      return Promise.resolve({ value: undefined as never, done: true });
    }
    return new Promise((resolve) => waiters.push(resolve));
  };

  return {
    push(value: T) {
      if (closed) {
        throw new Error("Cannot push to closed async input");
      }
      const waiter = waiters.shift();
      if (waiter) {
        waiter({ value, done: false });
      } else {
        items.push(value);
      }
    },
    close() {
      if (closed) return;
      closed = true;
      for (const waiter of waiters.splice(0)) {
        waiter({ value: undefined as never, done: true });
      }
    },
    [Symbol.asyncIterator]() {
      return { next };
    },
  };
}

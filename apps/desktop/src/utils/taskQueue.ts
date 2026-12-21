type QueuedTask<T> = {
  item: T;
  resolve: () => void;
};

export function createTaskQueue<T>(run: (item: T) => Promise<void>) {
  const pending: QueuedTask<T>[] = [];
  let active = false;

  async function processNext(): Promise<void> {
    if (active) return;
    const task = pending.shift();
    if (!task) return;

    active = true;
    try {
      await run(task.item);
    } finally {
      task.resolve();
      active = false;
      void processNext();
    }
  }

  return {
    enqueue(item: T): Promise<void> {
      return new Promise((resolve) => {
        pending.push({ item, resolve });
        void processNext();
      });
    },
    cancel(item: T): boolean {
      const index = pending.findIndex((task) => task.item === item);
      if (index < 0) return false;
      const [task] = pending.splice(index, 1);
      task.resolve();
      return true;
    }
  };
}

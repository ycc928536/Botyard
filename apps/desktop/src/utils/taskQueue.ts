// Turns share session state within a thread. A project directory can host many sessions.
export function taskQueueKey(task: { threadId: string } | undefined, id: string) {
  return task ? `thread:${task.threadId}` : `missing:${id}`;
}

type QueuedTask<T> = {
  item: T;
  resolve: () => void;
};

type Lane<T> = {
  pending: QueuedTask<T>[];
  active: boolean;
};

export function createTaskQueue<T>(run: (item: T) => Promise<void>, keyFor: (item: T) => string = () => "") {
  const lanes = new Map<string, Lane<T>>();

  function getLane(key: string): Lane<T> {
    let lane = lanes.get(key);
    if (!lane) {
      lane = { pending: [], active: false };
      lanes.set(key, lane);
    }
    return lane;
  }

  async function processNext(key: string): Promise<void> {
    const lane = lanes.get(key);
    if (!lane || lane.active) return;
    const task = lane.pending.shift();
    if (!task) {
      lanes.delete(key);
      return;
    }

    lane.active = true;
    try {
      await run(task.item);
    } finally {
      task.resolve();
      lane.active = false;
      if (lane.pending.length) {
        void processNext(key);
      } else {
        lanes.delete(key);
      }
    }
  }

  return {
    enqueue(item: T): Promise<void> {
      const key = keyFor(item);
      const lane = getLane(key);
      return new Promise((resolve) => {
        lane.pending.push({ item, resolve });
        void processNext(key);
      });
    },
    cancel(item: T): boolean {
      for (const [key, lane] of lanes) {
        const index = lane.pending.findIndex((task) => task.item === item);
        if (index < 0) continue;
        const [task] = lane.pending.splice(index, 1);
        task.resolve();
        if (!lane.active && !lane.pending.length) lanes.delete(key);
        return true;
      }
      return false;
    }
  };
}

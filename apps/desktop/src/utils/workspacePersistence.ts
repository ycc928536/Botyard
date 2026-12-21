type Persist<T> = (state: T) => void | Promise<void>;

export function createWorkspacePersistence<T>(persist: Persist<T>, intervalMs: number) {
  let pending: { state: T } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let writing: Promise<void> | undefined;

  async function drain() {
    while (pending) {
      const snapshot = pending;
      pending = undefined;
      try {
        await persist(snapshot.state);
      } catch (error) {
        pending ??= snapshot;
        throw error;
      }
    }
  }

  async function flush(): Promise<void> {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    while (writing || pending) {
      writing ??= drain().finally(() => { writing = undefined; });
      await writing;
    }
  }

  return {
    flush,
    schedule(state: T) {
      pending = { state };
      if (!writing && timer === undefined) {
        timer = setTimeout(() => {
          void flush().catch(error => console.error("保存工作区失败", error));
        }, intervalMs);
      }
    },
    dispose() {
      return flush();
    }
  };
}

export function createCloseHandler(flush: () => Promise<void>, destroy: () => Promise<void>) {
  let closing = false;
  return async (event: { preventDefault(): void }) => {
    event.preventDefault();
    if (closing) return;
    closing = true;
    try {
      await flush();
      await destroy();
    } catch (error) {
      closing = false;
      console.error("关闭窗口失败", error);
      window.alert("无法保存工作区或关闭窗口，请重试。");
    }
  };
}

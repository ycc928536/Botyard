export function createStreamControl() {
  const cancelledThreads = new Set<string>();
  const threadsWithFirstDelta = new Set<string>();

  return {
    start(threadId: string) {
      cancelledThreads.delete(threadId);
      threadsWithFirstDelta.delete(threadId);
    },
    cancel(threadId: string) {
      cancelledThreads.add(threadId);
    },
    isCancelled(threadId: string) {
      return cancelledThreads.has(threadId);
    },
    markFirstDelta(threadId: string) {
      if (threadsWithFirstDelta.has(threadId)) return false;
      threadsWithFirstDelta.add(threadId);
      return true;
    }
  };
}

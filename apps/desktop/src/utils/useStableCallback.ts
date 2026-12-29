import { useCallback, useLayoutEffect, useRef } from "react";

/** A callback that never changes identity but always runs the latest version, so memoized children can skip renders. */
export function useStableCallback<Args extends unknown[], Result>(callback: (...args: Args) => Result): (...args: Args) => Result {
  const latest = useRef(callback);
  useLayoutEffect(() => { latest.current = callback; });
  return useCallback((...args: Args) => latest.current(...args), []);
}

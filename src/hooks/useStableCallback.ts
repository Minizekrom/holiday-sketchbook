import { useCallback, useRef } from 'react';

/** A callback whose identity never changes, so memoised cards skip pointless redraws. */
export function useStableCallback<Args extends unknown[], Result>(
  callback: (...args: Args) => Result
): (...args: Args) => Result {
  const latest = useRef(callback);
  latest.current = callback;
  return useCallback((...args: Args) => latest.current(...args), []);
}

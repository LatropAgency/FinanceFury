import { useEffect, useState } from "react";

type UseDelayedLoadingOptions = {
  delayMs?: number;
  /** When false, show loading immediately (e.g. first paint with no cached data). */
  hasData?: boolean;
};

/**
 * Avoids loading flicker on fast requests by delaying the visible loading state.
 */
export const useDelayedLoading = (
  isLoading: boolean,
  options?: UseDelayedLoadingOptions,
): boolean => {
  const delayMs = options?.delayMs ?? 300;
  const hasData = options?.hasData ?? true;
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!isLoading) {
      setVisible(false);
      return;
    }

    if (hasData) {
      setVisible(false);
      return;
    }

    const timer = window.setTimeout(() => setVisible(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [delayMs, hasData, isLoading]);

  return visible;
};
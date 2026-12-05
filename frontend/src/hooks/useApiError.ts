import { useCallback, useEffect, useRef, useState } from "react";

import { logClientError, sanitizeErrorMessage } from "../utils/errorLogger";

type UseApiErrorOptions = {
  maxAutoRetries?: number;
  retryDelayMs?: number;
};

type UseApiErrorResult<T> = {
  data: T | null;
  error: string | null;
  isLoading: boolean;
  execute: () => Promise<void>;
  retry: () => void;
  reset: () => void;
};

/**
 * Lightweight wrapper for one-off async calls with sanitized errors and bounded auto-retry.
 */
export const useApiError = <T>(
  task: () => Promise<T>,
  options?: UseApiErrorOptions,
): UseApiErrorResult<T> => {
  const maxAutoRetries = options?.maxAutoRetries ?? 1;
  const retryDelayMs = options?.retryDelayMs ?? 3000;
  const retriesRef = useRef(0);
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const execute = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const result = await task();
      setData(result);
      retriesRef.current = 0;
    } catch (caught) {
      const message = sanitizeErrorMessage(caught instanceof Error ? caught.message : String(caught));
      setError(message);
      logClientError(caught, { action: "useApiError" });

      if (retriesRef.current < maxAutoRetries) {
        retriesRef.current += 1;
        window.setTimeout(() => {
          void execute();
        }, retryDelayMs * retriesRef.current);
      }
    } finally {
      setIsLoading(false);
    }
  }, [maxAutoRetries, retryDelayMs, task]);

  const retry = useCallback(() => {
    retriesRef.current = 0;
    void execute();
  }, [execute]);

  const reset = useCallback(() => {
    retriesRef.current = 0;
    setData(null);
    setError(null);
    setIsLoading(false);
  }, []);

  useEffect(() => () => {
    retriesRef.current = maxAutoRetries;
  }, [maxAutoRetries]);

  return { data, error, isLoading, execute, retry, reset };
};
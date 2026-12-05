import { useCallback, useEffect, useMemo, useState } from "react";

type UseChartZoomResult = {
  startIndex: number;
  endIndex: number;
  isZoomed: boolean;
  zoomIn: () => void;
  zoomOut: () => void;
  reset: () => void;
};

const MIN_WINDOW = 5;

export const useChartZoom = (length: number): UseChartZoomResult => {
  const [startIndex, setStartIndex] = useState(0);
  const [endIndex, setEndIndex] = useState(Math.max(0, length - 1));

  useEffect(() => {
    setStartIndex(0);
    setEndIndex(Math.max(0, length - 1));
  }, [length]);

  const isZoomed = startIndex > 0 || endIndex < Math.max(0, length - 1);

  const windowSize = useMemo(() => Math.max(1, endIndex - startIndex + 1), [endIndex, startIndex]);

  const zoomIn = useCallback(() => {
    if (length <= MIN_WINDOW) {
      return;
    }
    const shrink = Math.max(1, Math.floor(windowSize * 0.2));
  const nextSize = Math.max(MIN_WINDOW, windowSize - shrink * 2);
    const center = startIndex + Math.floor(windowSize / 2);
    const nextStart = Math.max(0, center - Math.floor(nextSize / 2));
    const nextEnd = Math.min(length - 1, nextStart + nextSize - 1);
    setStartIndex(nextStart);
    setEndIndex(nextEnd);
  }, [length, startIndex, windowSize]);

  const zoomOut = useCallback(() => {
    const grow = Math.max(1, Math.floor(windowSize * 0.25));
    const nextStart = Math.max(0, startIndex - grow);
    const nextEnd = Math.min(length - 1, endIndex + grow);
    setStartIndex(nextStart);
    setEndIndex(nextEnd);
  }, [endIndex, length, startIndex, windowSize]);

  const reset = useCallback(() => {
    setStartIndex(0);
    setEndIndex(Math.max(0, length - 1));
  }, [length]);

  return { startIndex, endIndex, isZoomed, zoomIn, zoomOut, reset };
};

export const sliceSeriesWindow = <T,>(items: Array<T>, startIndex: number, endIndex: number): Array<T> => {
  if (!items.length) {
    return items;
  }
  return items.slice(startIndex, endIndex + 1);
};
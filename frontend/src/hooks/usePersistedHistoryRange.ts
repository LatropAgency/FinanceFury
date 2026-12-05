import { useEffect, useMemo, useState } from "react";

import { HistoryRangePreset, resolvePresetRange } from "../utils/dateRange";
import { validateDateRange } from "../utils/dateValidation";

export const usePersistedHistoryRange = (asOf: string) => {
  const [rangePreset, setRangePreset] = useState<HistoryRangePreset>("all");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [appliedFrom, setAppliedFrom] = useState<string | undefined>(() =>
    resolvePresetRange("all", asOf).from,
  );
  const [appliedTo, setAppliedTo] = useState<string | undefined>(() =>
    resolvePresetRange("all", asOf).to,
  );

  useEffect(() => {
    if (rangePreset === "custom") {
      return;
    }
    const range = resolvePresetRange(rangePreset, asOf);
    setAppliedFrom(range.from);
    setAppliedTo(range.to);
  }, [asOf, rangePreset]);

  const handlePresetChange = (preset: HistoryRangePreset) => {
    setRangePreset(preset);
    if (preset === "custom") {
      setCustomFrom(appliedFrom ?? "");
      setCustomTo(appliedTo ?? asOf);
    }
  };

  const customRangeValidation = useMemo(
    () => validateDateRange(customFrom, customTo),
    [customFrom, customTo],
  );

  const handleApplyCustomRange = () => {
    if (!customRangeValidation.valid) {
      return;
    }
    setAppliedFrom(customFrom || undefined);
    setAppliedTo(customTo || undefined);
  };

  return {
    rangePreset,
    customFrom,
    customTo,
    appliedFrom,
    appliedTo,
    setCustomFrom,
    setCustomTo,
    handlePresetChange,
    handleApplyCustomRange,
    customRangeValidation,
  };
};

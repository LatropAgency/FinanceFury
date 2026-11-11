import { useEffect, useMemo } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useParams } from "react-router-dom";

import { AppDispatch, RootState } from "../store";
import { setSelectedBrokerId } from "../store/uiSlice";

/** Prefer route broker id; keep Redux selection in sync. */
export const useBrokerId = (): string | null => {
  const dispatch = useDispatch<AppDispatch>();
  const { brokerId: routeBrokerId } = useParams<{ brokerId?: string }>();
  const selectedBrokerId = useSelector((state: RootState) => state.ui.selectedBrokerId);
  const accounts = useSelector((state: RootState) => state.accounts.items);
  const brokers = useMemo(
    () => accounts.filter((account) => account.kind === "broker" && !account.is_group),
    [accounts],
  );

  useEffect(() => {
    if (!routeBrokerId || routeBrokerId === selectedBrokerId) {
      return;
    }
    if (!brokers.some((broker) => broker.id === routeBrokerId)) {
      return;
    }
    dispatch(setSelectedBrokerId(routeBrokerId));
  }, [brokers, dispatch, routeBrokerId, selectedBrokerId]);

  return routeBrokerId ?? selectedBrokerId;
};

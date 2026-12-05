import { LinearProgress } from "@mui/material";

import { useDelayedLoading } from "../hooks/useDelayedLoading";

type HeaderLoadingBarProps = {
  active: boolean;
};

export const HeaderLoadingBar = ({ active }: HeaderLoadingBarProps) => {
  const visible = useDelayedLoading(active, { delayMs: 150, hasData: true });

  if (!visible) {
    return null;
  }

  return (
    <LinearProgress
      sx={{
        position: "fixed",
        top: 0,
        left: 0,
        right: 0,
        zIndex: (theme) => theme.zIndex.tooltip + 2,
        height: 3,
      }}
      data-test-id="header-loading-bar"
      aria-label="Loading data"
    />
  );
};
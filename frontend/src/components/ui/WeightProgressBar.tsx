import { Box } from "@mui/material";

type WeightProgressBarProps = {
  weight: number | null;
  masked?: boolean;
};

export const WeightProgressBar = ({ weight }: WeightProgressBarProps) => {
  if (weight === null || weight === undefined) return <Box sx={{ width: 48 }} />;

  const pct = Math.min(Math.max(Number(weight) * 100, 0), 100);

  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: 1, minWidth: 80 }}>
      <Box
        sx={{
          flex: 1,
          height: 4,
          borderRadius: 2,
          bgcolor: "rgba(255, 255, 255, 0.06)",
          overflow: "hidden",
        }}
      >
        <Box
          sx={{
            width: `${pct}%`,
            height: "100%",
            borderRadius: 2,
            bgcolor: pct > 5 ? "#818CF8" : "rgba(255, 255, 255, 0.15)",
            transition: "width 300ms ease-out",
          }}
        />
      </Box>
    </Box>
  );
};

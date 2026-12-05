import { Box, Skeleton, Stack } from "@mui/material";
import { memo } from "react";

type SkeletonCardVariant = "chart" | "table" | "kpi";

type SkeletonCardProps = {
  variant?: SkeletonCardVariant;
  height?: number;
  "data-test-id"?: string;
};

const ChartSkeleton = ({ height }: { height: number }) => (
  <Stack spacing={1.5} sx={{ width: "100%" }}>
    <Skeleton variant="text" width="40%" height={28} />
    <Skeleton variant="rounded" width="100%" height={height} />
  </Stack>
);

const TableSkeleton = ({ height }: { height: number }) => (
  <Stack spacing={1} sx={{ width: "100%" }}>
    <Skeleton variant="text" width="30%" height={28} />
    <Skeleton variant="rounded" width="100%" height={40} />
    {Array.from({ length: Math.min(6, Math.floor(height / 48)) }).map((_, index) => (
      <Skeleton key={index} variant="rounded" width="100%" height={36} />
    ))}
  </Stack>
);

const KpiSkeleton = () => (
  <Box
    sx={{
      border: "1px solid",
      borderColor: "divider",
      borderRadius: 1,
      p: 2,
      height: "100%",
      minHeight: 88,
    }}
  >
    <Skeleton variant="text" width="55%" height={20} />
    <Skeleton variant="text" width="70%" height={32} sx={{ mt: 1 }} />
  </Box>
);

export const SkeletonCard = memo(
  ({ variant = "chart", height = 280, "data-test-id": testId = "skeleton-card" }: SkeletonCardProps) => {
    return (
      <Box
        role="status"
        aria-busy
        aria-label="Loading content"
        data-test-id={testId}
        data-skeleton-variant={variant}
      >
        {variant === "chart" ? <ChartSkeleton height={height} /> : null}
        {variant === "table" ? <TableSkeleton height={height} /> : null}
        {variant === "kpi" ? <KpiSkeleton /> : null}
      </Box>
    );
  },
);

SkeletonCard.displayName = "SkeletonCard";
import { Typography } from "@mui/material";

type SectionHeadingProps = {
  children?: React.ReactNode;
  gutterBottom?: boolean;
};

export const SectionHeading = ({ children, gutterBottom }: SectionHeadingProps) => (
  <Typography
    variant="h6"
    gutterBottom={gutterBottom}
    sx={{
      fontWeight: 600,
      fontSize: "0.9375rem",
      color: "var(--text-primary)",
      pb: 1.25,
      mb: 1.25,
      borderBottom: "1px solid",
      borderColor: "divider",
    }}
  >
    {children}
  </Typography>
);

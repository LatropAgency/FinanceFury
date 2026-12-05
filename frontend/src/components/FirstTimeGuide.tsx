import { Alert, Button, Stack, Typography } from "@mui/material";
import { useNavigate } from "react-router-dom";

type FirstTimeGuideProps = {
  show: boolean;
};

export const FirstTimeGuide = ({ show }: FirstTimeGuideProps) => {
  const navigate = useNavigate();

  if (!show) {
    return null;
  }

  return (
    <Alert
      severity="info"
      data-test-id="first-time-guide"
      action={
        <Button color="inherit" size="small" onClick={() => navigate("/capital/accounts")}>
          Start
        </Button>
      }
    >
      <Stack spacing={0.5}>
        <Typography variant="subtitle2">Welcome! Here is how to get started:</Typography>
        <Typography variant="body2">
          1. Add a broker or manual account → 2. Import operations or add balances → 3. Review your dashboard.
        </Typography>
      </Stack>
    </Alert>
  );
};
import { Alert, Link, Stack, Typography } from "@mui/material";
import { Link as RouterLink } from "react-router-dom";

export const EmptyBrokersPage = () => (
  <Stack spacing={2} data-test-id="page-empty-brokers">
    <Typography variant="h4">Brokers</Typography>
    <Alert severity="info">
      No broker accounts yet.{" "}
      <Link component={RouterLink} to="/capital/accounts" underline="hover">
        Create one on Capital
      </Link>
      .
    </Alert>
  </Stack>
);

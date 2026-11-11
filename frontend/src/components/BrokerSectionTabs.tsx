import { Box, Tab, Tabs } from "@mui/material";
import { NavLink } from "react-router-dom";

import { useBrokerId } from "../hooks/useBrokerId";

const BROKER_TABS = [
  { segment: "portfolio", label: "Portfolio", testId: "page-tab-portfolio" },
  { segment: "income", label: "Income", testId: "page-tab-income" },
  { segment: "operations", label: "Operations", testId: "page-tab-operations" },
] as const;

export type BrokerSegment = (typeof BROKER_TABS)[number]["segment"];

type BrokerSectionTabsProps = {
  segment: BrokerSegment;
};

export const BrokerSectionTabs = ({ segment }: BrokerSectionTabsProps) => {
  const brokerId = useBrokerId();

  if (!brokerId) {
    return null;
  }

  return (
    <Box sx={{ mb: 1 }} data-test-id="broker-section-tabs">
      <Tabs
        value={segment}
        variant="scrollable"
        scrollButtons="auto"
        allowScrollButtonsMobile
        sx={{ minHeight: 40, mx: -1 }}
      >
        {BROKER_TABS.map((tab) => (
          <Tab
            key={tab.segment}
            label={tab.label}
            value={tab.segment}
            component={NavLink}
            to={`/brokers/${brokerId}/${tab.segment}`}
            data-test-id={tab.testId}
            sx={{ minHeight: 40, py: 0.5 }}
          />
        ))}
      </Tabs>
    </Box>
  );
};

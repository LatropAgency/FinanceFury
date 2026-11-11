import { Box, Tab, Tabs } from "@mui/material";
import { NavLink } from "react-router-dom";

const CAPITAL_TABS = [
  { segment: "components", label: "Components", testId: "page-tab-components" },
  { segment: "accounts", label: "Accounts", testId: "page-tab-accounts" },
  { segment: "balances", label: "Balances", testId: "page-tab-balances" },
] as const;

export type CapitalSection = (typeof CAPITAL_TABS)[number]["segment"];

export const isCapitalSection = (value: string | undefined): value is CapitalSection =>
  CAPITAL_TABS.some((tab) => tab.segment === value);

const SECTION_TITLES: Record<CapitalSection, string> = {
  components: "Components",
  accounts: "Accounts",
  balances: "Balance snapshots",
};

export const capitalSectionTitle = (section: CapitalSection): string => SECTION_TITLES[section];

type CapitalSectionTabsProps = {
  section: CapitalSection;
};

export const CapitalSectionTabs = ({ section }: CapitalSectionTabsProps) => (
  <Box sx={{ mb: 1 }} data-test-id="capital-section-tabs">
    <Tabs
      value={section}
      variant="scrollable"
      scrollButtons="auto"
      allowScrollButtonsMobile
      sx={{ minHeight: 40, mx: -1 }}
    >
      {CAPITAL_TABS.map((tab) => (
        <Tab
          key={tab.segment}
          label={tab.label}
          value={tab.segment}
          component={NavLink}
          to={`/capital/${tab.segment}`}
          data-test-id={tab.testId}
          sx={{ minHeight: 40, py: 0.5 }}
        />
      ))}
    </Tabs>
  </Box>
);

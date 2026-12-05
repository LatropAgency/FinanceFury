import { Box } from "@mui/material";

import { SECTION_SPACING_PX, type SectionSpacingSize } from "../theme/layoutTokens";

type SectionSpacingProps = {
  size?: SectionSpacingSize;
};

export const SectionSpacing = ({ size = "md" }: SectionSpacingProps) => {
  return <Box sx={{ height: SECTION_SPACING_PX[size] }} aria-hidden data-test-id="section-spacing" />;
};
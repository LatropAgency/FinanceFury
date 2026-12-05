/** Shared vertical rhythm for dashboard-style pages (MUI spacing units). */
export const PAGE_STACK_SPACING = 3;

/** Standard chart/table paper padding across pages. */
export const CHART_PAPER_PADDING = { xs: 1.5, sm: 2 } as const;

export const PAGE_MAIN_PADDING = { xs: 1.5, sm: 2, md: 3 } as const;

export const SECTION_SPACING_PX = {
  sm: 8,
  md: 16,
  lg: 24,
} as const;

export type SectionSpacingSize = keyof typeof SECTION_SPACING_PX;
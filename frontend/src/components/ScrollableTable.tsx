import { useEffect, useRef, useState } from "react";
import { Box, Table, TableContainer, TableProps } from "@mui/material";

type ScrollableTableProps = TableProps & {
  minWidth?: number;
  "data-test-id"?: string;
};

/** Right-edge fade width (px) and sub-pixel rounding tolerance for scroll math. */
const FADE_WIDTH_PX = 24;
const SCROLL_EPSILON_PX = 1;

/** Keeps wide tables inside their panel with horizontal scroll on small screens,
 * plus a right-side edge-fade cue when there is still content to the right (F6/C4). */
export const ScrollableTable = ({ children, minWidth = 720, size = "small", sx, "data-test-id": testId, ...tableProps }: ScrollableTableProps) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [showRightFade, setShowRightFade] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;

    // Show the fade only while content remains to the right of the viewport.
    // Covers "no overflow" (remaining === 0), "scrolled to end" (~0) and async data loads.
    const updateFadeVisibility = () => {
      const remainingRight = el.scrollWidth - el.clientWidth - el.scrollLeft;
      setShowRightFade(remainingRight > SCROLL_EPSILON_PX);
    };

    // Re-measure on scroll, container resizes (viewport/breakpoint changes) and
    // content-size changes (rows arriving after the async fetch). The inner table
    // is observed because its width can change without the scrolling container resizing.
    const handleScroll = () => updateFadeVisibility();
    el.addEventListener("scroll", handleScroll, { passive: true });

    let resizeObserver: ResizeObserver | undefined;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(handleScroll);
      resizeObserver.observe(el);
      const tableRoot = el.firstElementChild;
      if (tableRoot) resizeObserver.observe(tableRoot);
    }

    updateFadeVisibility();

    return () => {
      el.removeEventListener("scroll", handleScroll);
      resizeObserver?.disconnect();
    };
  }, []);

  return (
    <Box sx={{ position: "relative" }}>
      <TableContainer ref={containerRef} sx={{ width: "100%", maxWidth: "100%", overflowX: "auto", WebkitOverflowScrolling: "touch" }}>
        <Table size={size} data-test-id={testId} {...tableProps} sx={{ minWidth, whiteSpace: "nowrap", "& th, & td": { px: { xs: 1, sm: 1.25 } }, ...sx }}>
          {children}
        </Table>
      </TableContainer>
      {showRightFade ? (
        <Box
          aria-hidden="true"
          data-test-id="table-scroll-fade-right"
          sx={{ position: "absolute", right: 0, top: 0, bottom: 0, width: FADE_WIDTH_PX, pointerEvents: "none", background: `linear-gradient(90deg, transparent, var(--bg-elevated))` }}
        />
      ) : null}
    </Box>
  );
};
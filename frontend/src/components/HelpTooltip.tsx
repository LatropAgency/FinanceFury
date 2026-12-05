import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import { Box, Tooltip, Typography } from "@mui/material";

type HelpTooltipPlacement = "top" | "bottom" | "left" | "right";

type HelpTooltipProps = {
  text: string;
  details?: string;
  placement?: HelpTooltipPlacement;
  "data-test-id"?: string;
};

export const HelpTooltip = ({
  text,
  details,
  placement = "top",
  "data-test-id": testId = "help-tooltip",
}: HelpTooltipProps) => {
  return (
    <Tooltip
      placement={placement}
      arrow
      enterTouchDelay={0}
      title={
        <Box sx={{ maxWidth: 280 }}>
          <Typography variant="body2">{text}</Typography>
          {details ? (
            <Typography variant="caption" sx={{ display: "block", mt: 0.5, opacity: 0.9 }}>
              {details}
            </Typography>
          ) : null}
        </Box>
      }
    >
      <InfoOutlinedIcon
        sx={{ fontSize: 16, color: "text.secondary", cursor: "help", ml: 0.5, verticalAlign: "middle" }}
        aria-label={text}
        data-test-id={testId}
        tabIndex={0}
      />
    </Tooltip>
  );
};
import { Dialog, DialogProps, useMediaQuery } from "@mui/material";
import { useTheme } from "@mui/material/styles";

/** Full-screen dialogs on phones so forms and long content stay usable. */
export const ResponsiveDialog = ({ fullScreen, ...props }: DialogProps) => {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("sm"));

  return <Dialog fullScreen={fullScreen ?? isMobile} {...props} />;
};

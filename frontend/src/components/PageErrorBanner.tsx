import { ErrorBanner } from "./ErrorBanner";
import { sanitizeErrorMessage } from "../utils/errorLogger";

type PageErrorBannerProps = {
  error: string | null;
  context: string;
  onRetry: () => void;
  onDismiss: () => void;
  "data-test-id"?: string;
};

export const PageErrorBanner = ({
  error,
  context,
  onRetry,
  onDismiss,
  "data-test-id": testId,
}: PageErrorBannerProps) => {
  if (!error) {
    return null;
  }

  return (
    <ErrorBanner
      message={`${context}: ${sanitizeErrorMessage(error)}`}
      onRetry={onRetry}
      onDismiss={onDismiss}
      data-test-id={testId ?? "page-error-banner"}
    />
  );
};
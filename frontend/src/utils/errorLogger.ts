type ErrorContext = {
  page?: string;
  action?: string;
};

const URL_PATTERN = /https?:\/\/\S+/gi;

export const sanitizeErrorMessage = (message: string | null | undefined): string => {
  if (!message?.trim()) {
    return "Something went wrong. Please try again.";
  }

  return message
    .replace(URL_PATTERN, "[service]")
    .replace(/\bBearer\s+\S+/gi, "[token]")
    .trim()
    .slice(0, 240);
};

export const logClientError = (error: unknown, context?: ErrorContext): void => {
  const payload = {
    timestamp: new Date().toISOString(),
    page: context?.page,
    action: context?.action,
    message: error instanceof Error ? sanitizeErrorMessage(error.message) : sanitizeErrorMessage(String(error)),
  };

  if (import.meta.env.DEV) {
    // eslint-disable-next-line no-console
    console.error("[client-error]", payload, error);
    return;
  }

  // eslint-disable-next-line no-console
  console.error("[client-error]", payload);
};
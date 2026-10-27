import * as Sentry from "@sentry/node";
import { APP_COMMIT } from "./version";

// Error reporting is opt-in: with no SENTRY_DSN nothing is initialised and nothing leaves the server.
let enabled = false;

export function initMonitoring(): void {
  const dsn = process.env.SENTRY_DSN;
  if (!dsn) {
    console.log("[monitoring] SENTRY_DSN not set - server errors are logged only");
    return;
  }
  Sentry.init({
    dsn,
    environment: process.env.NODE_ENV ?? "development",
    release: APP_COMMIT,
    tracesSampleRate: 0,
  });
  enabled = true;
  console.log("[monitoring] Sentry error reporting enabled");
}

export function captureServerError(err: unknown, context?: { route?: string; method?: string; userId?: string }): void {
  if (!enabled) return;
  Sentry.withScope((scope) => {
    if (context?.route) scope.setTag("route", context.route);
    if (context?.method) scope.setTag("method", context.method);
    if (context?.userId) scope.setUser({ id: context.userId });
    Sentry.captureException(err);
  });
}

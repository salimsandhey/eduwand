import * as Sentry from "@sentry/react-native";
import Constants from "expo-constants";

// Crash and error reporting is opt-in: with no EXPO_PUBLIC_SENTRY_DSN nothing is started and nothing is sent.
let enabled = false;

export function initErrorReporting(): void {
  const dsn = process.env.EXPO_PUBLIC_SENTRY_DSN;
  if (!dsn || enabled) return;
  try {
    Sentry.init({
      dsn,
      release: Constants.expoConfig?.version,
      environment: __DEV__ ? "development" : "production",
      tracesSampleRate: 0,
      // Reporting must never be the reason the app misbehaves, and must not carry personal data.
      sendDefaultPii: false,
    });
    enabled = true;
  } catch (err) {
    console.warn("[errorReporting] could not start", err);
  }
}

// Where a screen caught an error itself (an error boundary, a failed parse), say which screen it was.
export function reportError(error: unknown, context?: Record<string, string>): void {
  console.error("[error]", context?.where ?? "", error);
  if (!enabled) return;
  try {
    Sentry.withScope((scope) => {
      for (const [key, value] of Object.entries(context ?? {})) scope.setTag(key, value);
      Sentry.captureException(error);
    });
  } catch {
    // Never let reporting itself throw.
  }
}

export function setReportingUser(id: string | null): void {
  if (!enabled) return;
  try {
    Sentry.setUser(id ? { id } : null);
  } catch {
    // ignore
  }
}

export type ToastKind = "success" | "error" | "info";

// How long a toast stays: long enough to read, and errors (which people need to act on) stay longest.
// A toast with a button gets extra time so there is a chance to press it.
export function toastDurationMs(kind: ToastKind, hasAction: boolean, override?: number): number {
  if (override !== undefined) return override;
  const base = kind === "error" ? 5500 : kind === "info" ? 3200 : 2600;
  return hasAction ? base + 2500 : base;
}

// Reading time scales with length: a long message needs longer than the default.
export function withReadingTime(durationMs: number, message: string): number {
  const extra = Math.max(0, message.length - 60) * 35;
  return Math.min(durationMs + extra, 9000);
}

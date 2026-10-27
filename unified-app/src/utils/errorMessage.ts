// Turns whatever a failed action threw into one short sentence a person can act on.
// Pure (no React Native imports) so it can be unit tested.

const NETWORK_ERROR = /network request failed|failed to fetch|network error|timed out|timeout|load failed|econn|enotfound/i;
// Messages that say nothing - a generic fallback written for the action is more useful.
const GENERIC_MESSAGE = /^(request failed|something went wrong|internal server error|unauthorized|bad request|not found|error)\.?$/i;
const MAX_LENGTH = 160;

export const NETWORK_MESSAGE = "Can't reach the server. Check your connection and try again.";

export function isNetworkError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  // React Native's fetch rejects with a TypeError ("Network request failed") when there is no connection.
  return err instanceof TypeError || NETWORK_ERROR.test(err.message);
}

// The server's own message when it is short and specific ("Not enough credits to grade this submission"),
// a connection hint when the request never got an answer, and `fallback` for anything else.
export function describeError(err: unknown, fallback: string): string {
  if (isNetworkError(err)) return NETWORK_MESSAGE;
  if (err instanceof Error) {
    const message = err.message.trim();
    if (message && message.length <= MAX_LENGTH && !GENERIC_MESSAGE.test(message) && !/^<|^\{/.test(message)) return message;
  }
  return fallback;
}

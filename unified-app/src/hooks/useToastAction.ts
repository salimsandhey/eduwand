import { useCallback } from "react";
import { useToast } from "../context/ToastContext";
import { describeError } from "../utils/errorMessage";

interface ActionMessages {
  // Shown when the action succeeds. Leave out when the screen already makes the result obvious.
  success?: string;
  // Shown when it fails, unless the server gave a more specific message (see describeError).
  error: string;
  // Extra handling on failure (resetting a spinner, say). Runs before the toast.
  onError?: (err: unknown) => void;
}

// Runs a one-tap action and tells the person whether it worked:
//
//   const run = useToastAction();
//   await run(() => api.releaseGrades(token, id), { success: "Grades released", error: "Couldn't release grades" });
//
// Resolves true on success, false on failure - it never throws.
export function useToastAction() {
  const toast = useToast();
  return useCallback(
    async (action: () => Promise<unknown>, messages: ActionMessages): Promise<boolean> => {
      try {
        await action();
        if (messages.success) toast.success(messages.success);
        return true;
      } catch (err) {
        messages.onError?.(err);
        toast.error(describeError(err, messages.error));
        return false;
      }
    },
    [toast]
  );
}

import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo } from "react-native";
import * as Haptics from "expo-haptics";
import { toastDurationMs, withReadingTime, type ToastKind } from "../utils/toastRules";

export interface ToastAction {
  label: string;
  onPress: () => void;
}

export interface ToastOptions {
  action?: ToastAction;
  durationMs?: number;
}

export interface ActiveToast {
  id: number;
  kind: ToastKind;
  message: string;
  action?: ToastAction;
  durationMs: number;
}

export interface ToastApi {
  success: (message: string, options?: ToastOptions) => void;
  error: (message: string, options?: ToastOptions) => void;
  info: (message: string, options?: ToastOptions) => void;
  dismiss: () => void;
}

// Two contexts so that showing a toast re-renders only the toast itself: the api object never changes,
// so screens that call useToast() are not re-rendered every time one appears.
const ToastApiContext = createContext<ToastApi | null>(null);
const ToastStateContext = createContext<{ toast: ActiveToast | null; dismiss: () => void }>({ toast: null, dismiss: () => {} });

function feedback(kind: ToastKind) {
  if (kind === "info") return;
  Haptics.notificationAsync(kind === "success" ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Error).catch(() => {});
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ActiveToast | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nextId = useRef(1);

  const dismiss = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setToast(null);
  }, []);

  const show = useCallback(
    (kind: ToastKind, message: string, options?: ToastOptions) => {
      const text = message.trim();
      if (!text) return;
      if (timer.current) clearTimeout(timer.current);
      const durationMs = withReadingTime(toastDurationMs(kind, !!options?.action, options?.durationMs), text);
      setToast({ id: nextId.current++, kind, message: text, action: options?.action, durationMs });
      feedback(kind);
      // Read aloud for screen-reader users, who won't see a banner appear.
      AccessibilityInfo.announceForAccessibility(text);
      timer.current = setTimeout(() => setToast(null), durationMs);
    },
    []
  );

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const api = useMemo<ToastApi>(
    () => ({
      success: (message, options) => show("success", message, options),
      error: (message, options) => show("error", message, options),
      info: (message, options) => show("info", message, options),
      dismiss,
    }),
    [show, dismiss]
  );

  const state = useMemo(() => ({ toast, dismiss }), [toast, dismiss]);

  return (
    <ToastApiContext.Provider value={api}>
      <ToastStateContext.Provider value={state}>{children}</ToastStateContext.Provider>
    </ToastApiContext.Provider>
  );
}

export function useToast(): ToastApi {
  const api = useContext(ToastApiContext);
  if (!api) throw new Error("useToast must be used inside <ToastProvider>");
  return api;
}

export function useActiveToast() {
  return useContext(ToastStateContext);
}

import { useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { api } from "../api/client";

// No @react-native-community/netinfo (would need a native rebuild) - instead
// pings the existing public /health route periodically and whenever the app
// returns to the foreground. Good enough for "can we reach EduWand's
// servers", which is what actually matters for the banner.
//
// One shared check for the whole app, however many components ask: the banner,
// the toast position and the "back online" toast all read the same answer.
const PING_INTERVAL_MS = 20000;

let offline = false;
const listeners = new Set<() => void>();
let interval: ReturnType<typeof setInterval> | null = null;
let appStateSub: { remove: () => void } | null = null;

async function ping() {
  const reachable = await api.checkHealth();
  if (offline === !reachable) return;
  offline = !reachable;
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    ping();
    interval = setInterval(ping, PING_INTERVAL_MS);
    appStateSub = AppState.addEventListener("change", (state) => {
      if (state === "active") ping();
    });
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      if (interval) clearInterval(interval);
      interval = null;
      appStateSub?.remove();
      appStateSub = null;
    }
  };
}

export function useOfflineStatus(): boolean {
  return useSyncExternalStore(subscribe, () => offline, () => false);
}

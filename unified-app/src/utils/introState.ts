import * as SecureStore from "expo-secure-store";

// The full intro (long logo splash, the sleepy cat waking up) is a first-launch moment. After that it's
// just a delay on every open, so it only plays until the app has been opened once on this phone.
const KEY = "eduwand.introSeen";

let seen = false;
let catHasWoken = false;

export async function loadIntroSeen(): Promise<boolean> {
  try {
    seen = (await SecureStore.getItemAsync(KEY)) === "1";
  } catch {
    // Unreadable storage: treat as a first launch rather than blocking the app.
    seen = false;
  }
  return seen;
}

export const isIntroSeen = () => seen;

export function markIntroSeen(): void {
  if (seen) return;
  seen = true;
  SecureStore.setItemAsync(KEY, "1").catch(() => {});
}

// The cat wakes once per app session; any later appearance of the login screen starts it awake.
export const hasCatWoken = () => catHasWoken || seen;
export const markCatWoken = () => {
  catHasWoken = true;
};

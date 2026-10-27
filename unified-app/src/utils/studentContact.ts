import { Linking, Platform } from "react-native";

import { distinctPhones, phoneDigits, whatsappNumber } from "./phoneNumbers";

export function smsUrl(numbers: string[], body?: string): string {
  const list = distinctPhones(numbers).join(",");
  const text = body ? encodeURIComponent(body) : "";
  // iOS and Android disagree on how a message to several people is written.
  if (Platform.OS === "ios") return `sms:/open?addresses=${list}${text ? `&body=${text}` : ""}`;
  return `sms:${list}${text ? `?body=${text}` : ""}`;
}

export async function openLink(url: string): Promise<boolean> {
  try {
    await Linking.openURL(url);
    return true;
  } catch {
    return false;
  }
}

export const callGuardian = (phone: string) => openLink(`tel:${phoneDigits(phone)}`);
export const whatsappGuardian = (phone: string) => openLink(`https://wa.me/${whatsappNumber(phone)}`);

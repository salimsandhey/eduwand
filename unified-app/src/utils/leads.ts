import { Linking } from "react-native";
import type { CallOutcome, InterestLevel } from "../api/client";

/*
 * Shared wording and small helpers for the admissions (growth engine) screens,
 * so Today, Leads, the lead page and the log-a-call sheet all say the same thing.
 */

export const CALL_OUTCOMES: { key: CallOutcome; label: string; icon: string }[] = [
  { key: "no_answer", label: "No answer", icon: "call-outline" },
  { key: "call_back", label: "Call back", icon: "time-outline" },
  { key: "interested", label: "Interested", icon: "thumbs-up-outline" },
  { key: "visit_booked", label: "Visit booked", icon: "calendar-outline" },
  { key: "not_joining", label: "Not joining", icon: "close-circle-outline" },
];

export const OUTCOME_LABEL: Record<CallOutcome, string> = {
  no_answer: "No answer",
  call_back: "Call back",
  interested: "Interested",
  visit_booked: "Visit booked",
  not_joining: "Not joining",
};

export const LOST_REASONS = [
  "Fees too high",
  "Too far / transport",
  "Chose another school",
  "No seat in the class",
  "Not interested now",
  "Could not reach",
];

export const INTEREST_LEVELS: { key: InterestLevel; label: string; icon: "flame" | "sunny" | "snow"; color: string }[] = [
  { key: "hot", label: "Hot", icon: "flame", color: "#E5484D" },
  { key: "warm", label: "Warm", icon: "sunny", color: "#D9890B" },
  { key: "cold", label: "Cold", icon: "snow", color: "#3B82F6" },
];

export const SOURCE_OPTIONS = [
  { key: "walk_in", label: "Walk-in" },
  { key: "phone", label: "Call" },
  { key: "website", label: "Website" },
  { key: "referral", label: "Referral" },
  { key: "event", label: "Event" },
  { key: "social", label: "Ad / Social" },
] as const;

export const SOURCE_LABEL: Record<string, string> = Object.fromEntries(SOURCE_OPTIONS.map((s) => [s.key, s.label]));

/** Start and end of the phone's current day, as ISO strings for the API. */
export function todayBounds(now = new Date()): { dayStart: string; dayEnd: string } {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { dayStart: start.toISOString(), dayEnd: end.toISOString() };
}

/** "YYYY-MM-DD" for a day offset from today (local time). */
export function isoDay(offsetDays = 0, from = new Date()): string {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + offsetDays);
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

/** Local date ("YYYY-MM-DD") + optional time ("HH:mm") -> ISO timestamp. */
export function toIsoDateTime(date: string, time = "10:00"): string {
  const [y, m, d] = date.split("-").map(Number);
  const [h, min] = time.split(":").map(Number);
  return new Date(y, (m || 1) - 1, d || 1, h || 0, min || 0).toISOString();
}

function startOfDay(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** "Today", "Tomorrow", "Yesterday", "3 days late", or "Fri, 27 Dec". */
export function friendlyDay(value: string | null | undefined): string {
  if (!value) return "No date";
  const date = new Date(value);
  const diff = Math.round((startOfDay(date) - startOfDay(new Date())) / (24 * 60 * 60 * 1000));
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  if (diff < -1) return `${-diff} days late`;
  return date.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
}

export function friendlyTime(value: string): string {
  return new Date(value).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
}

/** "2 days ago", "Today", "Never". */
export function timeAgo(value: string | null | undefined): string {
  if (!value) return "Never";
  const days = Math.round((startOfDay(new Date()) - startOfDay(new Date(value))) / (24 * 60 * 60 * 1000));
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  return `${days} days ago`;
}

export function isLate(value: string | null | undefined): boolean {
  return !!value && startOfDay(new Date(value)) < startOfDay(new Date());
}

function digitsOnly(phone: string) {
  return phone.replace(/\D/g, "");
}

export function callPhone(phone: string) {
  Linking.openURL(`tel:${digitsOnly(phone)}`).catch(() => undefined);
}

/** Opens WhatsApp chat with the parent (Indian numbers get the 91 prefix). */
export async function openWhatsApp(phone: string, message?: string): Promise<boolean> {
  let digits = digitsOnly(phone);
  if (digits.length === 10) digits = `91${digits}`;
  const text = message ? `&text=${encodeURIComponent(message)}` : "";
  try {
    await Linking.openURL(`whatsapp://send?phone=${digits}${text}`);
    return true;
  } catch {
    try {
      await Linking.openURL(`https://wa.me/${digits}${message ? `?text=${encodeURIComponent(message)}` : ""}`);
      return true;
    } catch {
      return false;
    }
  }
}

/** What the lead needs next, in plain words, by stage. */
export function nextStepLabel(lead: { status: string; visitAt: string | null; visitedAt: string | null; nextFollowUpAt: string | null }): string {
  switch (lead.status) {
    case "visit_scheduled":
      if (lead.visitAt && !lead.visitedAt) return `Visit ${friendlyDay(lead.visitAt).toLowerCase() === "today" ? "today" : friendlyDay(lead.visitAt)} · ${friendlyTime(lead.visitAt)}`;
      if (lead.visitedAt) return `Visited · call ${friendlyDay(lead.nextFollowUpAt)}`;
      return "Book the visit again";
    case "application":
      return `Applied · call ${friendlyDay(lead.nextFollowUpAt)}`;
    case "admitted":
      return `Seat offered · call ${friendlyDay(lead.nextFollowUpAt)}`;
    case "enrolled":
      return "Joined";
    case "lost":
      return "Not joining";
    default:
      return `Call ${friendlyDay(lead.nextFollowUpAt)}`;
  }
}

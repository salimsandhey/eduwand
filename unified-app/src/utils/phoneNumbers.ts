export function phoneDigits(raw: string): string {
  return raw.replace(/[^\d]/g, "");
}

// WhatsApp wants the country code; a bare 10-digit number is taken to be Indian.
export function whatsappNumber(raw: string): string {
  const digits = phoneDigits(raw);
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith("0")) return `91${digits.slice(1)}`;
  return digits;
}

// The distinct, plausible numbers in a list (for one message to several guardians).
export function distinctPhones(numbers: string[]): string[] {
  return Array.from(new Set(numbers.map(phoneDigits).filter((n) => n.length >= 7)));
}

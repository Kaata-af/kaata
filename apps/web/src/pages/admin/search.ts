// One way to compare what somebody types with a name, a shop or a number.
export function normalizeSearch(value: string) {
  return value
    .toLowerCase()
    .replace(/[٠-٩۰-۹]/g, (d) => String(d.charCodeAt(0) % 16))
    .replace(/[كي]/g, (c) => (c === "ك" ? "ک" : "ی"))
    .trim();
}

// The number without its country code or leading zero, so 0700…, 93700… and
// +93 700… all find the same person.
export function phoneDigits(value: string) {
  return normalizeSearch(value)
    .replace(/\D/g, "")
    .replace(/^(?:0093|93|0)(?=\d{9}$)/, "");
}

export type Searchable = { text: string; digits: string };
export function searchable(texts: (string | undefined)[], ...numbers: (string | undefined)[]) {
  return {
    text: normalizeSearch(texts.filter(Boolean).join(" ")),
    digits: numbers.map((number) => phoneDigits(number ?? "")).join(" "),
  };
}

// Every word has to be there, in any order. A number also matches a phone.
export function searchFor(query: string) {
  const text = normalizeSearch(query);
  if (!text) return () => true;
  const words = text.split(/\s+/);
  const digits = /^[+\d .()-]+$/.test(text) ? phoneDigits(text) : "";
  // The start of a number, as somebody types it: "0700 1" or "+93 70".
  const start = digits.replace(/^(?:0093|93|0)/, "");
  return (row: Searchable) =>
    (!!digits && row.digits.includes(digits)) ||
    (!!start && row.digits.split(" ").some((number) => number.startsWith(start))) ||
    words.every((word) => row.text.includes(word));
}

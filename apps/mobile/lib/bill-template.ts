// Shared with the web workspace. Keep this file independent of native modules.
type Language = "en" | "fa" | "ps";
export type BillLanguage = "auto" | "ask" | Language;
export const BILL_MESSAGE_MAX = 1000;

const defaults: Record<Language, string> = {
  en: "Salaam {name}.\n\n{balances}\n\nLet me know if you have any questions.",
  fa: "سلام {name}.\n\n{balances}\n\nاگر سوالی داشتید، خوش می‌شوم کمک کنم.",
  ps: "سلام {name}.\n\n{balances}\n\nکه کومه پوښتنه لرئ، راته ووایاست.",
};

/** Unmodified defaults stay unset so settled customers keep their thank-you message. */
export function defaultBillTemplate(lang: Language): string {
  return defaults[lang];
}

export function renderBillTemplate(
  template: string,
  values: { name: string; kaata: string; balances: string },
): string {
  // One pass: a name can itself contain a token or JS replacement characters.
  const text = template
    .trim()
    .replace(/\{(name|kaata|balances)\}/g, (_, key: keyof typeof values) => values[key]);
  // A plain-text greeting must never silently remove a customer's balances.
  return template.includes("{balances}")
    ? text
    : [text, values.balances].filter(Boolean).join("\n\n");
}

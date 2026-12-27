import type { Lang } from "./language";
import { describeHawala, readableDetails } from "./mobile-domain";
import type { WebEntry } from "./web-ledger";

export type { HawalaDetails } from "./mobile-domain";
export { describeHawala };

// The caller checks current journal access. Never infer either name or the
// settlement method from the signed reference or the direction of a correction.
export function hawalaDescription(entry: WebEntry, lang: Lang): string | null {
  const detail = entry.hawala_description;
  if (!entry.hawala_id || entry.is_deleted || !detail || !readableDetails(detail)) return null;
  return describeHawala(lang, detail);
}

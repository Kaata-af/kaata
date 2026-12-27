import type { EntryType } from "./types";

export type TallyVersion = {
  type: EntryType;
  amountAfn: number;
  currency: string | null;
  note: string | null;
  occurredAtMs: number;
};

export type RecurringTallyConflict = {
  status: "superseded";
  reason: "recurring_conflict";
  entryId: string;
  attempted: TallyVersion;
  accepted: TallyVersion;
};

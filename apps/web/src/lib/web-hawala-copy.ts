import {
  mergeHawalaHeads,
  type HawalaNumbering,
  type HawalaRecord,
  type HawalaSettings,
} from "./mobile-domain";
import type { WebSession } from "./web-auth";
import { hawalaSettingsKey, inWebStore, journalKey, stored } from "./web-store";

// The hawala journal and this person's settings for it, kept in the browser so
// that hawalas can be read and recorded without internet.

export type JournalCopy = {
  rows: HawalaRecord[];
  /** The last revision that was downloaded. Nothing before it is missing. */
  after: number;
  numbering?: HawalaNumbering;
  managesNumbers: boolean;
};
type StoredJournal = JournalCopy & { key: string };
type StoredSettings = { key: string; settings: HawalaSettings };

export function readJournalCopy(
  session: WebSession,
  vaultID: string,
): Promise<JournalCopy | undefined> {
  return inWebStore(session, "copies", "readonly", (store) =>
    stored<StoredJournal | undefined>(store("copies").get(journalKey(vaultID))),
  ).catch(() => undefined);
}

/** `journal` has every row up to its cursor. Another tab may know newer ones. */
export async function keepJournalCopy(session: WebSession, vaultID: string, journal: JournalCopy) {
  await inWebStore(session, "copies", "readwrite", async (store) => {
    const key = journalKey(vaultID);
    const kept = await stored<StoredJournal | undefined>(store("copies").get(key));
    if (kept && kept.after > journal.after) return;
    const rows = kept ? mergeHawalaHeads(kept.rows, journal.rows) : journal.rows;
    const numbering = journal.numbering ?? kept?.numbering;
    store("copies").put({ ...journal, key, rows, numbering } satisfies StoredJournal);
  });
}

/** One answer says nothing about the revisions before it, so the cursor stays. */
export async function addToJournalCopy(session: WebSession, vaultID: string, row: HawalaRecord) {
  await inWebStore(session, "copies", "readwrite", async (store) => {
    const kept = await stored<StoredJournal | undefined>(store("copies").get(journalKey(vaultID)));
    if (kept) store("copies").put({ ...kept, rows: mergeHawalaHeads(kept.rows, [row]) });
  });
}

export async function readHawalaSettingsCopy(
  session: WebSession,
  vaultID: string,
): Promise<HawalaSettings | undefined> {
  const copy = await inWebStore(session, "copies", "readonly", (store) =>
    stored<StoredSettings | undefined>(store("copies").get(hawalaSettingsKey(vaultID))),
  ).catch(() => undefined);
  return copy?.settings;
}

export async function keepHawalaSettingsCopy(
  session: WebSession,
  vaultID: string,
  settings: HawalaSettings,
) {
  await inWebStore(session, "copies", "readwrite", (store) => {
    store("copies").put({ key: hawalaSettingsKey(vaultID), settings } satisfies StoredSettings);
  });
}

/** This person may no longer read the cash book of this kaata. */
export async function forgetJournalCopy(session: WebSession, vaultID: string) {
  await inWebStore(session, "copies", "readwrite", (store) => {
    for (const key of [journalKey(vaultID), hawalaSettingsKey(vaultID)])
      store("copies").delete(key);
  }).catch(() => {});
}

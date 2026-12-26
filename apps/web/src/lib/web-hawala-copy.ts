import type { HawalaSettings } from "./mobile-domain";
import type { WebSession } from "./web-auth";
import { hawalaSettingsKey, inWebStore, stored } from "./web-store";

// This person's settings for hawalas, kept in the browser so that one can be
// recorded without internet. The journal itself is one of the web-feeds.

type StoredSettings = { key: string; settings: HawalaSettings };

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

import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from "react";
import { rotateSessionJWT, syncPendingAccountNameFromSelf } from "./auth";
import { getAppMeta, setAppMeta } from "./db";
import type { CheckInResponse } from "./types";

type Update = CheckInResponse["update"];
type Announcement = CheckInResponse["announcement"];

type AppMetaState = {
  update: Update;
  announcement: Announcement;
  currentVersion: string;
  forceUpdate: boolean;
  applyCheckIn: (resp: CheckInResponse) => Promise<void>;
  refresh: () => Promise<void>;
};

const Ctx = createContext<AppMetaState | null>(null);

// The last offer survives a store upgrade and can be read before the first
// online check-in. Compare the dotted version numbers, including 3.10 vs 3.9.
function newerRelease(available: string, installed: string): boolean {
  const dotted = /^\d+(?:\.\d+)*$/;
  if (!dotted.test(available) || !dotted.test(installed)) return false;
  const next = available.split(".").map(Number);
  const current = installed.split(".").map(Number);
  if (!next.every(Number.isSafeInteger) || !current.every(Number.isSafeInteger)) return false;
  for (let i = 0; i < Math.max(next.length, current.length); i++) {
    const difference = (next[i] ?? 0) - (current[i] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  return false;
}

export function AppMetaProvider(props: { currentVersion: string; children: ReactNode }) {
  const { currentVersion } = props;
  const [update, setUpdate] = useState<Update>(null);
  const [announcement, setAnnouncement] = useState<Announcement>(null);
  const [forceUpdate, setForceUpdate] = useState(false);

  const refresh = useCallback(async () => {
    const latestVersion = await getAppMeta("latest_known_version");
    if (
      latestVersion &&
      newerRelease(latestVersion, currentVersion) &&
      latestVersion !== (await getAppMeta("dismissed_update_version"))
    ) {
      setUpdate({
        version: latestVersion,
        apk_url: (await getAppMeta("latest_known_apk_url")) || null,
        play_store_url: (await getAppMeta("latest_known_play_store_url")) || null,
        release_notes: (await getAppMeta("latest_known_release_notes")) || null,
      });
    } else {
      setUpdate(null);
    }

    const annId = await getAppMeta("latest_announcement_id");
    const annTitle = await getAppMeta("latest_announcement_title");
    const annBody = await getAppMeta("latest_announcement_body");
    const annCtaLabel = await getAppMeta("latest_announcement_cta_label");
    const annCtaUrl = await getAppMeta("latest_announcement_cta_url");
    const dismissedAnn = await getAppMeta("dismissed_announcement_id");

    // -2 was the text alternative on releases that suppressed a guest
    // image. An upgrade can open offline with that notice still cached.
    // Ninja installs have no account to recover, even after a restore.
    if (
      annId &&
      annId !== "-2" &&
      annTitle &&
      annBody &&
      annId !== dismissedAnn &&
      (annId !== "-1" || (await getAppMeta("account_id")))
    ) {
      setAnnouncement({
        id: Number(annId),
        title: annTitle,
        body: annBody,
        cta_label: annCtaLabel || null,
        cta_url: annCtaUrl || null,
      });
    } else {
      setAnnouncement(null);
    }
  }, [currentVersion]);

  const applyCheckIn = useCallback(
    async (resp: CheckInResponse) => {
      if (resp.update && newerRelease(resp.update.version, currentVersion)) {
        // Replace optional fields too. A release with no notes must never show
        // the previous release's text.
        await setAppMeta("latest_known_apk_url", resp.update.apk_url ?? "");
        await setAppMeta("latest_known_play_store_url", resp.update.play_store_url ?? "");
        await setAppMeta("latest_known_release_notes", resp.update.release_notes ?? "");
        await setAppMeta("latest_known_version", resp.update.version);
      } else if (await getAppMeta("latest_known_version")) {
        // A successful check-in can withdraw an offer as well.
        await setAppMeta("latest_known_version", "");
      }
      const notice = resp.announcement;
      if (notice?.id && notice.id !== -2) {
        // Publish the ID last. A button belongs only to this message.
        await setAppMeta("latest_announcement_id", "");
        await setAppMeta("latest_announcement_cta_label", notice.cta_label ?? "");
        await setAppMeta("latest_announcement_cta_url", notice.cta_url ?? "");
        await setAppMeta("latest_announcement_title", notice.title);
        await setAppMeta("latest_announcement_body", notice.body);
        await setAppMeta("latest_announcement_id", String(notice.id));
      } else if (await getAppMeta("latest_announcement_id")) {
        await setAppMeta("latest_announcement_id", "");
        await setAppMeta("latest_announcement_cta_label", "");
        await setAppMeta("latest_announcement_cta_url", "");
      }
      // Soft-migration: persist (or clear) the override so the next check-in
      // talks to the new backend. Omitted/null = leave the current setting
      // alone; "" = clear back to env default; any other string = use it.
      if (resp.migrate_to_backend_url != null) {
        const previous = await getAppMeta("backend_url_override");
        if ((previous ?? "") !== resp.migrate_to_backend_url) {
          const { invalidateSponsorBackend } = await import("./sponsor-placement");
          await setAppMeta("backend_url_override", resp.migrate_to_backend_url);
          invalidateSponsorBackend();
        }
      }
      // #43 P2 background-mesh kill-switch. Persist to app_meta (JS reads it) AND
      // mirror to native SharedPrefs (KaataBgMeshGate) so the killed-app
      // background entry can read it with a plain Service Context — the JS DB
      // isn't natively readable and appContext is dead post-kill. Omitted/null =
      // leave as-is (the live fleet defaults OFF until the backend flips it).
      if (resp.bg_mesh_enabled != null) {
        await setAppMeta("bg_mesh_enabled", resp.bg_mesh_enabled ? "1" : "0");
        try {
          const bt = await import("../modules/kaata-bt-classic");
          await bt.setBgMeshEnabled(resp.bg_mesh_enabled);
        } catch (err) {
          // native mirror is best-effort; the JS app_meta copy still governs the
          // JS-side re-check, and the next check-in retries the mirror.
          if (__DEV__) console.warn("[app-meta] setBgMeshEnabled mirror failed", err);
        }
        // Register/unregister the Phase 1 periodic catch-up to match the flag.
        try {
          const { reconcileBgCatchup } = await import("./mesh/bg-task");
          await reconcileBgCatchup();
        } catch (err) {
          if (__DEV__) console.warn("[app-meta] reconcileBgCatchup failed", err);
        }
      }
      // #43 P2 cutover flag: when the native MeshEngine is enabled (per-cohort
      // from the backend), mirror it to native AND inject the device seed so the
      // post-kill engine can sign PoP. Default absent/OFF => legacy headless path,
      // no seed injected — fully dark until the backend flips it.
      if (resp.native_engine_enabled != null) {
        await setAppMeta("native_engine_enabled", resp.native_engine_enabled ? "1" : "0");
        try {
          const bt = await import("../modules/kaata-bt-classic");
          await bt.setNativeEngineEnabled(resp.native_engine_enabled);
          if (resp.native_engine_enabled) {
            const { ensureDeviceKey, getDeviceSeedB64 } = await import("./mesh/device-key");
            await ensureDeviceKey();
            const seed = await getDeviceSeedB64();
            if (seed) await bt.setMeshDeviceSeed(seed);
          }
        } catch (err) {
          if (__DEV__) console.warn("[app-meta] native engine mirror failed", err);
        }
      }
      // SELF-HEAL. The backend does not send native_engine_enabled, so the mirror
      // above never runs in practice — the flags are set ONLY when the user
      // toggles Nearby sync on (app/index.tsx applyFullSync). That single write
      // can be lost to a transient native failure or a SharedPrefs miss, after
      // which the resident native engine silently reads the flag as false and
      // never syncs. The LOCAL app_meta flags are the source of truth, so
      // re-assert them to native SharedPrefs + re-inject the device seed on EVERY
      // check-in/launch. Idempotent + best-effort.
      try {
        const [localBg, localNative] = await Promise.all([
          getAppMeta("bg_mesh_enabled"),
          getAppMeta("native_engine_enabled"),
        ]);
        if (localBg === "1" || localNative === "1") {
          const bt = await import("../modules/kaata-bt-classic");
          if (localBg === "1") await bt.setBgMeshEnabled(true);
          if (localNative === "1") {
            await bt.setNativeEngineEnabled(true);
            const { ensureDeviceKey, getDeviceSeedB64 } = await import("./mesh/device-key");
            await ensureDeviceKey();
            const seed = await getDeviceSeedB64();
            if (seed) await bt.setMeshDeviceSeed(seed);
          }
        }
      } catch (err) {
        if (__DEV__) console.warn("[app-meta] native flag self-heal failed", err);
      }
      // Rolling JWT refresh: backend opts to mint a fresh token whenever the
      // incoming one is past auth.RefreshIfOlderThan. Silent persist to
      // SecureStore; no UI surface. Skipped silently when absent / blank.
      if (resp.session_jwt_refresh && resp.session_jwt_refresh.length > 0) {
        try {
          await rotateSessionJWT(resp.session_jwt_refresh);
        } catch (err) {
          // SecureStore can fail on extremely-low-storage devices; the next
          // check-in will just hand us another refresh and we try again.
          console.warn("[app-meta] rotateSessionJWT failed", err);
        }
      }
      // Heartbeat for "different account on this phone?" (docs/kaata-accounts.md
      // §7): a sign-in names app_meta account_id as the binding to protect only
      // while it was active within 30 days. Keyed on the account id, which
      // every provider writes; account_google_sub is empty for an email
      // session, so keying on it let an email-only phone's binding lapse and
      // a different account take its ledger without the question. Sign-out
      // keeps account_id, so the heartbeat (and the question) outlive it, as
      // before. No binding: the value stays absent and nothing is asked.
      const boundAccount = await getAppMeta("account_id");
      if (boundAccount) {
        await setAppMeta("account_last_seen_at", String(Date.now()));
      }
      await setAppMeta("last_checkin_at", String(Date.now()));

      // An email account starts without a name, and shared tallies show the
      // account's name: retry sending the phone's own one while that is still
      // owed (a no-op otherwise). Fire and forget; it never throws.
      void syncPendingAccountNameFromSelf();

      // A device-key rotation (lib/mesh/device-key.ts — the restored-phone
      // heal) leaves this flag set until the backend has the NEW pubkey.
      // registerDeviceKey UPSERTs by install_id and clears the flag itself on
      // a 2xx; signed out it returns without touching anything and the next
      // sign-in's own registration call takes care of it.
      try {
        if ((await getAppMeta("device_key_reregister_pending")) === "1") {
          const { registerDeviceKey } = await import("./mesh/device-key");
          await registerDeviceKey();
        }
      } catch (err) {
        console.warn("[app-meta] post-rotation device key re-registration failed", err);
      }

      // Mesh (M4): pin the server WITNESS pubkey announcement and merge new
      // revocations. Both fields are optional. Dynamic imports keep the
      // module cost off cold-boot paths that don't need mesh. Order: pin
      // pubkeys FIRST (so a revocation arriving in the same response is
      // applied under the current pin), then revocations. Failures are
      // logged and don't propagate — mesh is best-effort relative to
      // check-in. (VMC renewals are retired — the chain carries trust.)
      if (resp.mesh_server_pubkeys?.primary) {
        try {
          const { persistPinnedServerPubkeys } = await import("./trust/proof");
          await persistPinnedServerPubkeys(
            resp.mesh_server_pubkeys.primary,
            resp.mesh_server_pubkeys.rotation ?? null,
          );
        } catch (err) {
          console.warn("[app-meta] persistPinnedServerPubkeys failed", err);
        }
      }
      if (resp.revocations && resp.revocations.length > 0) {
        try {
          const { applyServerRevocations } = await import("./trust/revocation");
          await applyServerRevocations(resp.revocations);
        } catch (err) {
          console.warn("[app-meta] applyServerRevocations failed", err);
        }
      }

      setForceUpdate(resp.force_update);
      await refresh();
    },
    [currentVersion, refresh],
  );

  useEffect(() => {
    refresh();
  }, [refresh]);

  return (
    <Ctx.Provider
      value={{
        update,
        announcement,
        forceUpdate,
        currentVersion,
        applyCheckIn,
        refresh,
      }}
    >
      {props.children}
    </Ctx.Provider>
  );
}

export function useAppMeta(): AppMetaState {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useAppMeta must be inside AppMetaProvider");
  return ctx;
}

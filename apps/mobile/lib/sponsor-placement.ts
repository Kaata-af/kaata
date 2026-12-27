import { useFocusEffect } from "expo-router";
import { useCallback, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { getBackendUrl } from "./api";
import {
  applyForUnchangedLocalSession,
  captureCurrentSession,
  sessionMatchesInstall,
  type SessionSnapshot,
} from "./auth";
import { getActiveVaultIdSyncMaybe, getInstallIdSync, getSessionAccountIdSync } from "./db-tx";
import type { LocaleCode } from "./i18n";
import { flushSponsorEvents } from "./sponsor-analytics";
import { cachedSponsorArtwork, stageSponsorArtwork } from "./sponsor-artwork-cache";

type Slide = {
  image_url: string;
  video_url?: string;
  destination_url: string;
  aspect_ratio: number;
  tracking_id?: string;
  hide_ad_indicator?: boolean;
};

// The carousel always has a decoded still. Only a visible ad needs its GIF.
export type SponsorSlide = Slide & { animation?: { backend: string; path: string } };
type RemoteSlide = Slide & { poster_url?: string };

type SponsorPlacement<T = SponsorSlide> = {
  button: { enabled: boolean; label: string };
  banner: { enabled: boolean; rotation_seconds: number; slides: T[] };
};

type PlacementSettings = SponsorPlacement<RemoteSlide>;
type HomeContext = { installId: string; accountId: string | null; vaultId: string | null };

const IMAGE_PATH = /^\/v1\/sponsor-images\/[a-f0-9]{64}$/;
const VIDEO_PATH = /^\/v1\/sponsor-videos\/[a-f0-9]{64}\.mp4$/;
const ORIGINAL_ASPECT_RATIO = 320 / 50;
const REFRESH_MS = 60_000;
const TIMEOUT_MS = 5_000;
const ARTWORK_TIMEOUT_MS = 25_000;

function isWebDestination(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 2048 &&
    /^https?:\/\/[^/?#@\\\s]+(?:[/?#]|$)/i.test(value)
  );
}

function parsePlacement(data: unknown): PlacementSettings {
  const placement = data as Partial<PlacementSettings> | null;
  if (
    typeof placement?.button?.enabled !== "boolean" ||
    typeof placement.button.label !== "string" ||
    typeof placement.banner?.enabled !== "boolean" ||
    !Array.isArray(placement.banner.slides)
  ) {
    throw new Error("sponsor_placement_invalid");
  }
  const slides = placement.banner.enabled
    ? placement.banner.slides.slice(0, 8).flatMap((slide) => {
        if (
          typeof slide?.image_url !== "string" ||
          !IMAGE_PATH.test(slide.image_url) ||
          (slide.video_url != null &&
            (typeof slide.video_url !== "string" || !VIDEO_PATH.test(slide.video_url))) ||
          (slide.poster_url != null &&
            (typeof slide.poster_url !== "string" ||
              !IMAGE_PATH.test(slide.poster_url) ||
              slide.poster_url === slide.image_url)) ||
          !isWebDestination(slide.destination_url)
        )
          return [];
        const ratio = slide.aspect_ratio;
        return [
          {
            image_url: slide.image_url,
            ...(slide.video_url ? { video_url: slide.video_url } : {}),
            ...(slide.poster_url ? { poster_url: slide.poster_url } : {}),
            destination_url: slide.destination_url,
            ...(typeof slide.tracking_id === "string" && /^[a-f0-9]{64}$/.test(slide.tracking_id)
              ? { tracking_id: slide.tracking_id }
              : {}),
            // Older responses and malformed values must keep the disclosure.
            ...(slide.hide_ad_indicator === true ? { hide_ad_indicator: true } : {}),
            aspect_ratio:
              Number.isFinite(ratio) && ratio >= 2 && ratio <= 2048 ? ratio : ORIGINAL_ASPECT_RATIO,
          },
        ];
      })
    : [];
  const seconds = placement.banner.rotation_seconds;
  return {
    button: { enabled: placement.button.enabled, label: placement.button.label.trim() },
    banner: {
      enabled: placement.banner.enabled,
      slides,
      rotation_seconds: Number.isInteger(seconds) && seconds >= 3 && seconds <= 30 ? seconds : 6,
    },
  };
}

const resolvedBackend = async () => (await getBackendUrl()).replace(/\/+$/, "");
const artworkPaths = (placement: PlacementSettings, keepAnimations = false) =>
  placement.banner.slides.flatMap(({ image_url, poster_url }) =>
    poster_url && keepAnimations ? [poster_url, image_url] : [poster_url ?? image_url],
  );

function displayPlacement(backend: string, settings: PlacementSettings): SponsorPlacement {
  return {
    button: settings.button,
    banner: {
      enabled: settings.banner.enabled,
      rotation_seconds: settings.banner.rotation_seconds,
      slides: settings.banner.slides.flatMap(({ poster_url, image_url, video_url, ...slide }) => {
        const local = cachedSponsorArtwork(backend, poster_url ?? image_url);
        if (!local) return [];
        return [
          {
            ...slide,
            image_url: local,
            // Keep clips out of artwork staging. Only the player requests video bytes.
            ...(video_url ? { video_url: backend + video_url } : {}),
            ...(poster_url ? { animation: { backend, path: image_url } } : {}),
          },
        ];
      }),
    },
  };
}

function checkScope(context: HomeContext) {
  if (
    context.accountId !== getSessionAccountIdSync() ||
    context.installId !== getInstallIdSync() ||
    context.vaultId !== getActiveVaultIdSyncMaybe()
  )
    throw new Error("sponsor_scope_changed");
}

async function requestPlacement(
  backend: string,
  locale: LocaleCode,
  context: HomeContext,
  session: SessionSnapshot,
  signal: AbortSignal,
) {
  checkScope(context);
  const headers = { Accept: "application/json", "Cache-Control": "no-store" };
  if (session.jwt !== null) {
    if (!context.accountId || session.accountId !== context.accountId)
      throw new Error("sponsor_account_changed");
    if (!sessionMatchesInstall(session, context.installId))
      throw new Error("sponsor_session_invalid");
    const response = await fetch(`${backend}/v1/account/sponsor-placement?locale=${locale}`, {
      headers: { ...headers, Authorization: "Bearer " + session.jwt },
      cache: "no-store",
      signal,
    });
    if (response.status !== 401 || signal.aborted) return response;
    // A stale token can outlive its server session. Only an explicit
    // rejection permits one public placement request. Keep the ledger
    // session untouched and never forward its credentials to that route.
    await applyForUnchangedLocalSession(session, async () => checkScope(context));
    if (signal.aborted) return response;
    checkScope(context);
  }
  // Without a session the phone asks as a guest, also when it still belongs to
  // an account. The server knows that account and keeps Gold phones ad-free.
  return fetch(`${backend}/v1/guest/sponsor-placement`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ locale, install_id: context.installId }),
    cache: "no-store",
    signal,
  });
}

/** Keep the current decision in memory for this screen and scope. Revalidate
 * on foreground and on the refresh interval, and discard on any failure.
 * A membership change invalidates an earlier response, just like switching books. */
export function useSponsorPlacement(
  locale: LocaleCode,
  context: HomeContext | null,
  membershipActive: boolean,
) {
  const scope = useMemo(
    () => ({ locale, context, membershipActive }),
    [locale, context, membershipActive],
  );
  const [view, setView] = useState<{
    scope: typeof scope;
    placement: SponsorPlacement;
    validated: boolean;
  } | null>(null);
  const seenBanners = useRef(new Set<string>());
  const media = useRef<Partial<Record<LocaleCode, string[]>>>({});

  useFocusEffect(
    useCallback(() => {
      const { context, locale } = scope;
      if (!context) return;
      let request: AbortController | null = null;
      let timeout: ReturnType<typeof setTimeout>;
      const cancelRequest = () => {
        clearTimeout(timeout);
        request?.abort();
        request = null;
      };
      const clear = () => {
        cancelRequest();
        setView(null);
      };
      const refresh = async () => {
        if (request || AppState.currentState !== "active") return;
        flushSponsorEvents();
        const controller = new AbortController();
        request = controller;
        timeout = setTimeout(clear, TIMEOUT_MS);
        try {
          const backend = await resolvedBackend();
          const session = await captureCurrentSession();
          if (request !== controller) return;
          const response = await requestPlacement(
            backend,
            locale,
            context,
            session,
            controller.signal,
          );
          if (!response.ok) throw new Error("sponsor_placement_unavailable");
          const settings = parsePlacement(await response.json());
          if (request !== controller) return;

          const publish = () =>
            applyForUnchangedLocalSession(session, async () => {
              if (request !== controller) return;
              checkScope(context);
              const placement = displayPlacement(backend, settings);
              // Don't promote a cached slide ahead of the server's first choice.
              const missing = placement.banner.slides.length !== settings.banner.slides.length;
              if (missing) placement.banner.slides = [];
              if (!placement.button.enabled && !placement.banner.slides.length) {
                setView(null);
              } else {
                setView((previous) =>
                  previous?.scope === scope &&
                  JSON.stringify(previous.placement) === JSON.stringify(placement)
                    ? previous.validated
                      ? previous
                      : { ...previous, validated: true }
                    : { scope, placement, validated: true },
                );
              }
              return missing;
            });

          // Revoke previous slides immediately, even when replacements are slow.
          // Only paths from this decision may be displayed or downloaded.
          const missing = await publish();
          if (request !== controller) return;
          media.current[locale] = artworkPaths(settings, true);
          if (!missing) return;
          clearTimeout(timeout);
          timeout = setTimeout(clear, ARTWORK_TIMEOUT_MS);
          await stageSponsorArtwork(
            backend,
            artworkPaths(settings),
            Object.values(media.current).flat(),
            controller.signal,
          );
          if (request === controller) await publish();
        } catch {
          // Never reuse a prior audience decision after an error or timeout.
          if (request === controller) clear();
        } finally {
          if (request === controller) {
            clearTimeout(timeout);
            request = null;
          }
        }
      };
      const endVisit = (discardPlacement: boolean) => {
        // The app isn't visible in the background. Preserve the already
        // approved artwork and carousel while the same scope revalidates on
        // resume; never carry a decision across route or scope changes.
        if (discardPlacement) clear();
        else {
          cancelRequest();
          // The old artwork is a visual placeholder only. New impressions,
          // playback and clicks must await the fresh decision on resume.
          setView((previous) =>
            previous?.scope === scope && previous.validated
              ? { ...previous, validated: false }
              : previous,
          );
        }
        seenBanners.current = new Set();
        flushSponsorEvents();
      };
      void refresh();
      const timer = setInterval(() => void refresh(), REFRESH_MS);
      const subscription = AppState.addEventListener("change", (state) => {
        if (state === "active") void refresh();
        else endVisit(false);
      });
      return () => {
        subscription.remove();
        clearInterval(timer);
        endVisit(true);
      };
    }, [scope]),
  );
  const current = view?.scope === scope ? view : null;
  return { placement: current?.placement ?? null, validated: !!current?.validated, seenBanners };
}

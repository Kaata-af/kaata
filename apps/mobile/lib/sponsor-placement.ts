import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { getBackendUrl } from "./api";
import { getAppMeta, setAppMeta } from "./db";
import type { LocaleCode } from "./i18n";
import { flushSponsorEvents } from "./sponsor-analytics";
import { cachedSponsorArtwork, stageSponsorArtwork } from "./sponsor-artwork-cache";
import {
  getHomeTallyActivity,
  type HomeTallyActivity,
  type StoreReviewContext,
} from "./store-review";

type Slide = {
  image_url: string;
  video_url?: string;
  destination_url: string;
  aspect_ratio: number;
  tracking_id?: string;
};

// The carousel always has a decoded still. Only a visible ad needs its GIF.
export type SponsorSlide = Slide & { animation?: { backend: string; path: string } };
type RemoteSlide = Slide & { poster_url?: string };

type SponsorPlacement<T = SponsorSlide> = {
  button: { enabled: boolean; label: string };
  banner: { enabled: boolean; rotation_seconds: number; slides: T[] };
};

type Eligibility = { min_days: number; min_tallies: number; min_active_days: number };
type PlacementSettings = SponsorPlacement<RemoteSlide> & {
  banner: { eligibility: Eligibility | null };
};
type PlacementSnapshot = { etag: string | null; settings: PlacementSettings };
type PlacementSwitches = { button: boolean; banner: boolean; eligibility: Eligibility | null };
type Locales<T> = Partial<Record<LocaleCode, T>>;
type PlacementCache = {
  backend: string;
  switches: PlacementSwitches;
  locales: Locales<PlacementSnapshot>;
};
type PlacementView = { switches: PlacementSwitches | null; locales: Locales<SponsorPlacement> };

const IMAGE_PATH = /^\/v1\/sponsor-images\/[a-f0-9]{64}$/;
const VIDEO_PATH = /^\/v1\/sponsor-videos\/[a-f0-9]{64}\.mp4$/;
const ORIGINAL_ASPECT_RATIO = 320 / 50;
const CACHE_KEY = "sponsor_placement_cache_v2";
const LOCALES = ["en", "fa", "ps"] as const satisfies readonly LocaleCode[];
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

function parseEligibility(value: unknown): Eligibility | null {
  const rules = value as Eligibility | null;
  const within = (n: number, max: number) => Number.isInteger(n) && n >= 1 && n <= max;
  if (
    !rules ||
    !within(rules.min_days, 365) ||
    !within(rules.min_tallies, 10_000) ||
    !within(rules.min_active_days, 365)
  )
    return null;
  return rules;
}

function canShowBanner(switches: PlacementSwitches, activity: HomeTallyActivity | null) {
  const rules = switches.eligibility;
  return (
    switches.banner &&
    !!rules &&
    !!activity &&
    activity.elapsedDays >= rules.min_days &&
    activity.tallyCount >= rules.min_tallies &&
    activity.activeDays >= rules.min_active_days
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
      eligibility: parseEligibility(placement.banner.eligibility),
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

function readCache(backend: string, raw: string): PlacementCache | null {
  const saved = JSON.parse(raw) as Partial<PlacementCache> | null;
  if (
    saved?.backend !== backend ||
    typeof saved.switches?.button !== "boolean" ||
    typeof saved.switches.banner !== "boolean"
  )
    return null;

  const locales: Locales<PlacementSnapshot> = {};
  for (const locale of LOCALES) {
    const entry = saved.locales?.[locale];
    if (!entry) continue;
    try {
      const settings = parsePlacement(entry.settings);
      // Older readers could save the latest ETag but discard the IDs. Fetch
      // the full response once on upgrade without evicting offline artwork.
      const complete = settings.banner.slides.every((slide) => slide.tracking_id);
      locales[locale] = {
        settings,
        etag: complete && typeof entry.etag === "string" ? entry.etag : null,
      };
    } catch {
      // A bad entry for one locale does not discard the other saved artwork.
    }
  }
  const switches = { ...saved.switches, eligibility: parseEligibility(saved.switches.eligibility) };
  return { backend, switches, locales };
}

function same<T>(left: T, right: T) {
  return JSON.stringify(left) === JSON.stringify(right);
}

/** Refresh independently of check-in, without sending any account or device data. */
export function useSponsorPlacement(locale: LocaleCode, context: StoreReviewContext | null) {
  const [ready, setReady] = useState(false);
  const [view, setView] = useState<PlacementView>({ switches: null, locales: {} });
  const [visit, setVisit] = useState<{
    context: StoreReviewContext;
    activity: HomeTallyActivity | null;
  } | null>(null);
  const cache = useRef<PlacementCache | null>(null);
  // Search and selection temporarily unmount the carousel within one visit.
  const seenBanners = useRef(new Set<string>());
  const persistQueue = useRef(Promise.resolve());

  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        const [backend, raw] = await Promise.all([resolvedBackend(), getAppMeta(CACHE_KEY)]);
        if (!current || !raw) return;
        const saved = readCache(backend, raw);
        if (!saved) return;
        cache.current = saved;
        const locales: Locales<SponsorPlacement> = {};
        for (const language of LOCALES) {
          const entry = saved.locales[language];
          if (entry) locales[language] = displayPlacement(backend, entry.settings);
        }
        setView({ switches: saved.switches, locales });
      } catch {
        // A missing or corrupt cache must not block Home.
      } finally {
        if (current) setReady(true);
      }
    })();
    return () => {
      current = false;
    };
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (!context || !ready) return;
      let generation = 0;
      let activity: HomeTallyActivity | null = null;
      let request: AbortController | null = null;

      const cancel = () => {
        request?.abort();
        request = null;
      };
      const publish = (backend: string, next: PlacementSnapshot, switches: PlacementSwitches) => {
        const previous = cache.current;
        const saved = { backend, switches, locales: { ...previous?.locales, [locale]: next } };
        cache.current = saved;
        const visible = displayPlacement(backend, next.settings);
        setView((prior) => {
          const entry = prior.locales[locale];
          const button =
            entry && same(entry.button, visible.button) ? entry.button : visible.button;
          const banner =
            entry && same(entry.banner, visible.banner) ? entry.banner : visible.banner;
          const nextSwitches = same(prior.switches, switches) ? prior.switches : switches;
          const locales =
            button === entry?.button && banner === entry.banner
              ? prior.locales
              : { ...prior.locales, [locale]: { button, banner } };
          return locales === prior.locales && nextSwitches === prior.switches
            ? prior
            : { locales, switches: nextSwitches };
        });
        if (!same(previous, saved)) {
          persistQueue.current = persistQueue.current
            .then(() => setAppMeta(CACHE_KEY, JSON.stringify(saved)))
            .catch(() => {});
        }
      };
      const refresh = async () => {
        if (request || (AppState.currentState && AppState.currentState !== "active")) return;
        flushSponsorEvents();
        const controller = new AbortController();
        request = controller;
        const expire = () => {
          if (request === controller) cancel();
        };
        let timeout = setTimeout(expire, TIMEOUT_MS);
        try {
          const backend = await resolvedBackend();
          if (request !== controller) return;
          if (cache.current && cache.current.backend !== backend) {
            cache.current = null;
            setView({ switches: null, locales: {} });
          }
          const previous = cache.current?.locales[locale];
          const response = await fetch(
            `${backend}/v1/sponsor-placement?locale=${locale}&eligibility=1&motion=1&video=1`,
            {
              headers: {
                Accept: "application/json",
                ...(previous?.etag ? { "If-None-Match": previous.etag } : {}),
              },
              cache: "no-store",
              signal: controller.signal,
            },
          );
          let next: PlacementSnapshot;
          if (response.status === 304 && previous) next = previous;
          else {
            if (!response.ok) return;
            const settings = parsePlacement(await response.json());
            next = { etag: response.headers.get("ETag"), settings };
          }
          if (request !== controller) return;

          const switches = {
            button: next.settings.button.enabled,
            banner: next.settings.banner.enabled,
            eligibility: next.settings.banner.eligibility,
          };
          // Keep the rules and ETag while waiting. A later qualified visit
          // can fetch the artwork even when the settings return a 304.
          const paths = canShowBanner(switches, activity) ? artworkPaths(next.settings) : [];
          const retained = Object.values(cache.current?.locales ?? {}).flatMap(({ settings }) =>
            artworkPaths(settings, true),
          );
          const needsArtwork = paths.some(
            (path) => !retained.includes(path) || !cachedSponsorArtwork(backend, path),
          );
          if (!needsArtwork) {
            if (!same(previous, next) || !same(cache.current?.switches, switches)) {
              publish(backend, next, switches);
            }
            return;
          }

          if (
            !same(previous?.settings.button, next.settings.button) ||
            !same(cache.current?.switches, switches)
          ) {
            // Switches and button text apply without waiting for replacement art.
            publish(
              backend,
              {
                etag: null,
                settings: {
                  button: next.settings.button,
                  banner: previous?.settings.banner ?? { ...next.settings.banner, slides: [] },
                },
              },
              switches,
            );
          }
          clearTimeout(timeout);
          timeout = setTimeout(expire, ARTWORK_TIMEOUT_MS);
          await stageSponsorArtwork(backend, paths, retained, controller.signal);
          if (request === controller) publish(backend, next, switches);
        } catch {
          // Keep the last complete artwork and retry on the next refresh.
          if (request === controller) cancel();
        } finally {
          clearTimeout(timeout);
          if (request === controller) request = null;
        }
      };

      // Freeze activity for this Home visit. A timer refresh can hide a
      // placement but can't count time spent idling here as a new visit.
      const enterHome = async () => {
        const current = ++generation;
        cancel();
        const sample = await getHomeTallyActivity(context).catch(() => null);
        if (generation !== current) return;
        activity = sample;
        setVisit({ context, activity });
        void refresh();
      };
      void enterHome();
      const timer = setInterval(() => void refresh(), REFRESH_MS);
      const leaveHome = () => {
        generation++;
        cancel();
        seenBanners.current = new Set();
        flushSponsorEvents();
      };
      const subscription = AppState.addEventListener("change", (state) => {
        if (state === "active") void enterHome();
        else leaveHome();
      });
      return () => {
        subscription.remove();
        clearInterval(timer);
        leaveHome();
      };
    }, [context, locale, ready]),
  );
  const active = view.locales[locale];
  const switches = view.switches;
  const showBanner =
    !!switches && canShowBanner(switches, visit?.context === context ? visit.activity : null);
  const placement = useMemo(() => {
    if (!active || !switches) return null;
    const button =
      active.button.enabled === switches.button
        ? active.button
        : { ...active.button, enabled: switches.button };
    const banner =
      showBanner || !active.banner.enabled
        ? active.banner
        : { ...active.banner, enabled: false, slides: [] };
    return button === active.button && banner === active.banner ? active : { button, banner };
  }, [active, switches, showBanner]);
  return { ready, placement: context ? placement : null, seenBanners };
}

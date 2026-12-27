import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { getBackendUrl } from "./api";
import {
  applyForUnchangedLocalSession,
  captureCurrentSession,
  getSessionBindingVersion,
  onSessionBindingChanged,
  sessionMatchesInstall,
  type SessionSnapshot,
} from "./auth";
import { getAppMeta, setAppMeta } from "./db";
import {
  getActiveVaultIdSyncMaybe,
  getInstallIdSync,
  getSessionAccountIdSync,
  onAccountIdentityChanged,
} from "./db-tx";
import type { LocaleCode } from "./i18n";
import { savedGoldUntil } from "./pro";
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
const TIMEOUT_MS = 8_000;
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

/** What this phone can paint right now: the server's slides up to the first
 * one whose picture is still missing. A saved slide never jumps ahead of the
 * server's order. */
function displayPlacement(backend: string, settings: PlacementSettings) {
  const slides: SponsorSlide[] = [];
  for (const { poster_url, image_url, video_url, ...slide } of settings.banner.slides) {
    const local = cachedSponsorArtwork(backend, poster_url ?? image_url);
    if (!local) break;
    slides.push({
      ...slide,
      image_url: local,
      // Keep clips out of artwork staging. Only the player requests video bytes.
      ...(video_url ? { video_url: backend + video_url } : {}),
      ...(poster_url ? { animation: { backend, path: image_url } } : {}),
    });
  }
  const placement: SponsorPlacement = {
    button: settings.button,
    banner: {
      enabled: settings.banner.enabled,
      rotation_seconds: settings.banner.rotation_seconds,
      slides,
    },
  };
  return { placement, complete: slides.length === settings.banner.slides.length };
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Hand out the objects already on screen for everything that didn't change,
 * so a carousel never restarts over an identical answer. */
function steady(previous: SponsorPlacement | null, next: SponsorPlacement): SponsorPlacement {
  if (!previous) return next;
  if (sameJson(previous, next)) return previous;
  if (sameJson(previous.banner.slides, next.banner.slides))
    return { ...next, banner: { ...next.banner, slides: previous.banner.slides } };
  const spare = [...previous.banner.slides];
  const slides = next.banner.slides.map((slide) => {
    const at = spare.findIndex((old) => sameJson(old, slide));
    return at < 0 ? slide : spare.splice(at, 1)[0];
  });
  return { ...next, banner: { ...next.banner, slides } };
}

// The last answers of the server, kept on this phone so Home opens with its ad
// in place. Each belongs to one phone, account, kaata, language and server.
// Only server paths are saved: the app's own folders move with an update.
// This app_meta key is excluded from personal backups and cleared on a local wipe.
const KEY = "sponsor_placement_v1";
const MAX_REMEMBERED = 4;
const MAX_UNCONFIRMED_MS = 3 * 24 * 60 * 60 * 1000;
// Polling confirms every minute. Write that down once an hour.
const RECONFIRM_MS = 60 * 60 * 1000;
const STARTUP_READ_MS = 1_000;

type Remembered = HomeContext & {
  guest: boolean;
  bound: string | null;
  locale: LocaleCode;
  backend: string;
  confirmedAt: number;
  settings: PlacementSettings;
};

let remembered: Remembered[] = [];
let backendInUse: string | null = null;
let audience: { guest: boolean; bound: string | null; binding: number } | null = null;
let scopeVersion = 0;
const scopeListeners = new Set<() => void>();
function invalidateScope() {
  scopeVersion++;
  audience = null;
  forget();
  for (const listener of scopeListeners) listener();
}
export function invalidateSponsorBackend() {
  backendInUse = null;
  invalidateScope();
}
const audienceOf = (session: SessionSnapshot) => ({
  guest: !session.jwt, bound: session.accountId, binding: session.bindingVersion,
});
let saved: string | undefined;
let writes = Promise.resolve();
let listening = false;

// A clock that was turned back must not keep an ad forever.
const isFresh = ({ confirmedAt }: Remembered) =>
  Date.now() >= confirmedAt && Date.now() - confirmedAt < MAX_UNCONFIRMED_MS;

const findRemembered = (locale: LocaleCode, context: HomeContext) =>
  remembered.find(
    (item) =>
      audience?.binding === getSessionBindingVersion() &&
      item.guest === audience.guest && item.bound === audience.bound &&
      item.backend === backendInUse &&
      item.locale === locale &&
      item.installId === context.installId &&
      item.accountId === context.accountId &&
      item.vaultId === context.vaultId,
  );

function save() {
  writes = writes
    .then(async () => {
      const raw = remembered.length ? JSON.stringify(remembered) : "";
      if (raw === saved) return;
      await setAppMeta(KEY, raw);
      saved = raw;
    })
    // Storage trouble never interrupts Home. The next answer tries again.
    .catch(() => {});
}

function remember(
  backend: string,
  locale: LocaleCode,
  context: HomeContext,
  settings: PlacementSettings,
) {
  if (!audience) return;
  const known = findRemembered(locale, context);
  const age = known ? Date.now() - known.confirmedAt : 0;
  const keep =
    known?.backend === backend &&
    age >= 0 &&
    age < RECONFIRM_MS &&
    sameJson(known.settings, settings);
  remembered = [
    keep ? known : { ...context, guest: audience.guest, bound: audience.bound, locale, backend, confirmedAt: Date.now(), settings },
    ...remembered.filter((item) => item !== known),
  ].slice(0, MAX_REMEMBERED);
  save();
}

/** Drop every remembered answer: Gold, a sign-in or sign-out, or the server
 * saying there is nothing to show. */
function forget() {
  remembered = [];
  save();
}

const parseRemembered = (raw: string | null): Remembered[] => {
  try {
    const items: unknown = JSON.parse(raw || "[]");
    if (!Array.isArray(items)) return [];
    return items.slice(0, MAX_REMEMBERED).flatMap((item) => {
      try {
        return typeof item?.confirmedAt === "number"
          ? [{ ...item, settings: parsePlacement(item.settings) }]
          : [];
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
};

// Keep reads separate from publishing so a late keychain answer cannot
// restore an ad after the first live request or a change of session.
async function readRemembered() {
  const raw = await getAppMeta(KEY);
  if (!raw) return null;
  const install = getInstallIdSync();
  const account = getSessionAccountIdSync();
  const [backend, session] = await Promise.all([resolvedBackend(), captureCurrentSession()]);
  if (session.bindingVersion !== getSessionBindingVersion() ||
      (session.jwt && (session.accountId !== account || !sessionMatchesInstall(session, install)))) return null;
  const target = audienceOf(session);
  const mine = parseRemembered(raw).filter(
    (item) =>
      item.guest === target.guest && item.bound === target.bound &&
      item.installId === install &&
      item.accountId === account &&
      item.backend === backend &&
      isFresh(item),
  );
  if (mine.length && session.accountId) {
    const until = await savedGoldUntil(session.accountId);
    if (until === null) return null;
    if (until > Date.now()) mine.length = 0;
  }
  return { raw, account, backend, target, mine };
}

/** Read the remembered ads before Home first paints. Runs in the startup, after
 * the phone knows its account. Never fails and never holds the start for long. */
export async function primeSponsorPlacement(): Promise<void> {
  if (!listening) {
    listening = true;
    onAccountIdentityChanged(invalidateScope);
    onSessionBindingChanged(invalidateScope);
  }
  remembered = [];
  const initial = scopeVersion;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      readRemembered(),
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), STARTUP_READ_MS); }),
    ]);
    if (!result || initial !== scopeVersion || result.account !== getSessionAccountIdSync() ||
        result.target.binding !== getSessionBindingVersion()) return;
    saved = result.raw;
    backendInUse = result.backend;
    audience = result.target;
    remembered = result.mine;
    save();
  } catch {
    // A live request can still confirm a placement.
  } finally {
    clearTimeout(timer);
  }
}

function recall(locale: LocaleCode, context: HomeContext): SponsorPlacement | null {
  const known = findRemembered(locale, context);
  if (!known || known.backend !== backendInUse || !isFresh(known)) return null;
  const { placement } = displayPlacement(known.backend, known.settings);
  return hasContent(placement) ? placement : null;
}

const hasContent = ({ button, banner }: SponsorPlacement<unknown>) =>
  button.enabled || banner.slides.length > 0;

const inScope = (context: HomeContext) =>
  context.accountId === getSessionAccountIdSync() &&
  context.installId === getInstallIdSync() &&
  context.vaultId === getActiveVaultIdSyncMaybe();

function checkScope(context: HomeContext) {
  if (!inScope(context)) throw new Error("sponsor_scope_changed");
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

/** "confirmed": the server stands behind what is on screen. "changed": it
 * answered with something else. "failed": no answer. */
export type SponsorConfirmation = "confirmed" | "changed" | "failed";

/** The ads for one phone, account, kaata and language. The remembered answer
 * is there in the first frame and stays through blur, errors and offline
 * starts. The server is asked on focus, on foreground and on the interval, and
 * only what differs changes. `validated` turns true once it answered in this
 * visit: before that nothing may be counted, opened or played.
 * Gold hides everything at once and forgets it. */
export function useSponsorPlacement(
  locale: LocaleCode,
  context: HomeContext | null,
  membershipActive: boolean,
) {
  const [generation, reset] = useState(0);
  const binding = getSessionBindingVersion();
  useEffect(() => {
    const invalidate = () => reset(n => n + 1);
    scopeListeners.add(invalidate);
    return () => { scopeListeners.delete(invalidate); };
  }, []);
  const scope = useMemo(
    () => ({ locale, context: membershipActive ? null : context }),
    [locale, context, membershipActive, generation, binding],
  );
  const shown = useRef<SponsorPlacement | null>(null);
  const recalled = useMemo(() => {
    const placement = scope.context && recall(scope.locale, scope.context);
    return placement && steady(shown.current, placement);
  }, [scope]);
  const [view, setView] = useState<{
    scope: typeof scope;
    placement: SponsorPlacement | null;
    validated: boolean;
  } | null>(null);
  const candidate = view?.scope === scope ? view : { placement: recalled, validated: false };
  const known = scope.context && findRemembered(locale, scope.context);
  const current = known && isFresh(known) && scope.context && inScope(scope.context)
    ? candidate : { placement: null, validated: false };
  const expires = known && current.placement ? known.confirmedAt + MAX_UNCONFIRMED_MS : null;
  useEffect(() => {
    if (!expires) return;
    const timer = setTimeout(() => {
      if (Date.now() >= expires) reset(n => n + 1);
    }, Math.max(0, expires - Date.now()));
    return () => clearTimeout(timer);
  }, [expires]);
  shown.current = current.placement;
  const seenBanners = useRef(new Set<string>());
  const ask = useRef(async (): Promise<SponsorConfirmation> => "failed");

  useEffect(() => {
    if (!membershipActive) return;
    forget();
    // Clicks from before Gold still belong in the advertiser's numbers.
    flushSponsorEvents();
  }, [membershipActive]);

  useFocusEffect(
    useCallback(() => {
      const { context, locale } = scope;
      if (!context) return;
      const version = scopeVersion;
      let request: AbortController | null = null;
      let timeout: ReturnType<typeof setTimeout>;
      let waiting: ((result: SponsorConfirmation) => void)[] = [];
      // Set while replaced ads stay on screen until the new pictures are here.
      let replacing: PlacementSettings["button"] | null = null;
      const tell = (result: SponsorConfirmation) => {
        const taps = waiting;
        waiting = [];
        taps.forEach((resolve) => resolve(result));
      };
      const show = (placement: SponsorPlacement | null, validated: boolean) => {
        const next = placement && hasContent(placement) ? steady(shown.current, placement) : null;
        shown.current = next;
        setView((previous) =>
          previous?.scope === scope &&
          previous.placement === next &&
          previous.validated === validated
            ? previous
            : { scope, placement: next, validated },
        );
      };
      const dropReplaced = () => {
        if (!replacing || !shown.current) return;
        const { banner } = shown.current;
        show({ button: replacing, banner: { ...banner, slides: [] } }, true);
        replacing = null;
      };
      const cancelRequest = (result: SponsorConfirmation) => {
        clearTimeout(timeout);
        request?.abort();
        request = null;
        tell(result);
      };
      // No answer is not a "no": what is on screen stays, for three days.
      const fail = () => {
        cancelRequest("failed");
        const known = findRemembered(locale, context);
        if (!inScope(context) || !known || !isFresh(known)) show(null, false);
        else dropReplaced();
      };
      const refresh = async () => {
        if (request || AppState.currentState !== "active") return;
        flushSponsorEvents();
        const controller = new AbortController();
        request = controller;
        timeout = setTimeout(fail, TIMEOUT_MS);
        try {
          const backend = await resolvedBackend();
          const session = await captureCurrentSession();
          if (request !== controller) return;
          if (version !== scopeVersion || binding !== getSessionBindingVersion() || session.bindingVersion !== binding)
            throw new Error("sponsor_session_changed");
          const target = audienceOf(session);
          if (backend !== backendInUse || !sameJson(target, audience)) {
            show(null, false);
            seenBanners.current = new Set();
            if (remembered.length) forget();
            backendInUse = backend;
            audience = target;
          }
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

          const artwork = () => remembered.flatMap((item) => artworkPaths(item.settings, true));
          // The pictures on screen survive until their replacements arrived.
          const onScreen = artwork();
          const publish = (staged: boolean) =>
            applyForUnchangedLocalSession(session, async () => {
              if (request !== controller) return true;
              checkScope(context);
              if (version !== scopeVersion || backend !== backendInUse || !sameJson(target, audience) ||
                  binding !== getSessionBindingVersion()) throw new Error("sponsor_scope_changed");
              if (!hasContent(settings)) {
                forget();
                replacing = null;
                show(null, true);
                tell("changed");
                return true;
              }
              remember(backend, locale, context, settings);
              const { placement, complete } = displayPlacement(backend, settings);
              const before = shown.current?.banner;
              if (
                !staged &&
                !complete &&
                !placement.banner.slides.length &&
                before?.slides.length
              ) {
                // Change from ad to ad, not from ad to a gap to an ad.
                replacing = settings.button;
                show({ button: settings.button, banner: before }, false);
                tell("changed");
                return false;
              }
              replacing = null;
              show(placement, true);
              tell("confirmed");
              return complete;
            });

          const complete = await publish(false);
          if (request !== controller || complete) return;
          clearTimeout(timeout);
          timeout = setTimeout(fail, ARTWORK_TIMEOUT_MS);
          await stageSponsorArtwork(
            backend,
            artworkPaths(settings),
            [...onScreen, ...artwork()],
            controller.signal,
          );
          if (request === controller) await publish(true);
        } catch {
          if (request === controller) fail();
        } finally {
          if (request === controller) {
            clearTimeout(timeout);
            request = null;
          }
        }
      };
      const endVisit = () => {
        cancelRequest("changed");
        dropReplaced();
        // The artwork stays as it is. New impressions, playback and clicks
        // must await a fresh decision.
        setView((previous) =>
          previous?.scope === scope && previous.validated
            ? { ...previous, validated: false }
            : previous,
        );
        seenBanners.current = new Set();
        flushSponsorEvents();
      };
      ask.current = () =>
        new Promise((resolve) => {
          waiting.push(resolve);
          void refresh();
          if (!request) tell("failed");
        });
      void refresh();
      const timer = setInterval(() => void refresh(), REFRESH_MS);
      const subscription = AppState.addEventListener("change", (state) => {
        if (state === "active") {
          const known = findRemembered(locale, context);
          if (!known || !isFresh(known)) show(null, false);
          void refresh();
        }
        else endVisit();
      });
      return () => {
        subscription.remove();
        clearInterval(timer);
        ask.current = async () => "failed";
        endVisit();
      };
    }, [scope, binding]),
  );
  /** Ask the server now, for a tap that came before its answer. */
  const confirm = useCallback(() => ask.current(), []);
  return {
    placement: current.placement,
    // Dimensions are available before the local artwork is ready.
    knownSlides: current === candidate && known ? known.settings.banner.slides : undefined,
    validated: current.validated,
    cut: membershipActive || !scope.context || (known ? !isFresh(known) : !candidate.validated),
    seenBanners,
    confirm,
  };
}

import { useMutation } from "@tanstack/react-query";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from "react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { BACKEND_URL } from "../../env";
import type { Lang } from "../../lib/language";
import {
  uploadSponsorImage,
  uploadSponsorVideo,
  useAdminToken,
  validSponsorUrl,
  type ArchivedBanner,
  type SponsorAppAudience,
  type SponsorArtwork,
  type SponsorPlacement,
  type SponsorSlide,
} from "./api";
import { MAX_BANNERS, changeCarousel, hasBanners } from "./sponsor-carousel";
import {
  MAX_CLIP_BYTES,
  MAX_CLIP_SECONDS,
  MAX_VIDEO_BYTES,
  MAX_VIDEO_SECONDS,
  prepareSponsorClip,
  videoToBannerGif,
} from "./sponsor-video";
import { buildSponsorWhatsAppLink, parseSponsorWhatsAppLink } from "./sponsor-whatsapp";
import { Card, fmtDateTime } from "./ui";

const appAudiences = {
  all: "Older and updated apps",
  legacy: "Older apps only",
  modern: "Updated apps only",
} as const;
const appAudienceLabel = (ad: SponsorSlide) =>
  appAudiences[ad.selected_only ? "modern" : (ad.app_audience ?? "all")];

type Props = {
  placement: SponsorPlacement;
  language: Lang;
  languageName: string;
  busy: boolean;
  locked: boolean;
  error?: string;
  reset: () => void;
  onChange: (next: SponsorPlacement, message: string, onSaved?: () => void) => void;
  onToggle: () => void;
};

type Editor = { base: SponsorPlacement } & (
  | { kind: "form"; index?: number }
  | { kind: "swap"; archived: ArchivedBanner }
);

export function SponsorBanners({
  placement,
  language,
  languageName,
  busy,
  locked,
  error,
  reset,
  onChange,
  onToggle,
}: Props) {
  const [editor, setEditor] = useState<Editor | null>(null);
  const [problem, setProblem] = useState("");
  const { slides } = placement.locales[language];
  const archived = placement.archived?.filter((ad) => ad.locale === language);
  const available = hasBanners(placement);
  const enabled = placement.banner.enabled;
  const supportsAppAudience = placement.supports_app_audience === true;
  const olderAppsPaused = (ad: SponsorSlide) =>
    ad.app_audience === "legacy" && placement.legacy_enabled === false;
  const isLive = (ad: SponsorSlide) => enabled && !olderAppsPaused(ad);
  const full = slides.length >= MAX_BANNERS;
  const stale = editor && editor.base.updated_at !== placement.updated_at;
  const message = stale
    ? "The carousel changed while this window was open. Close it and try again."
    : error || problem;

  function open(next: Editor | null) {
    reset();
    setProblem("");
    setEditor(next);
  }

  function apply(change: Parameters<typeof changeCarousel>[2], notice: string) {
    if (locked || stale) return;
    const result = changeCarousel(editor?.base ?? placement, language, change);
    if ("error" in result) {
      setProblem(result.error);
      return;
    }
    setProblem("");
    onChange(result, notice, () => setEditor(null));
  }

  return (
    <>
      <Card
        title={languageName + " carousel"}
        sub={`${slides.length} of ${MAX_BANNERS} banners · ${placement.banner.rotation_seconds} seconds per slide`}
        action={
          <Button disabled={locked} onClick={() => open({ kind: "form", base: placement })}>
            <span aria-hidden="true" className="text-lg font-normal">
              +
            </span>{" "}
            New banner
          </Button>
        }
      >
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-brand-ivory px-3 py-2">
          <div className="flex items-center gap-2 text-xs font-medium text-brand-sub">
            <span
              className={
                enabled
                  ? "size-2 shrink-0 rounded-full bg-collect-strong"
                  : "size-2 shrink-0 rounded-full bg-neutral-400"
              }
            />
            {enabled ? "Banners enabled for all languages" : "Banners off for all languages"}
          </div>
          <Button variant="outline" size="sm" disabled={locked || !available} onClick={onToggle}>
            {enabled ? "Hide banners" : "Show banners"}
          </Button>
        </div>

        {slides.length === 0 ? (
          <p className="rounded-lg border border-dashed border-brand-border p-6 text-center text-sm text-brand-sub">
            No banners in the {languageName} carousel. Create a banner or restore one from the
            archive.
          </p>
        ) : (
          <ol aria-label={languageName + " carousel"} className="grid min-w-0 gap-4 md:grid-cols-2">
            {slides.map((ad, index) => (
              <li
                key={index}
                className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-brand-border"
              >
                <div className="flex items-center justify-between gap-2 px-3 py-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium">Banner {index + 1}</span>
                    <span
                      className={
                        "rounded-full px-2 py-0.5 text-xs font-medium " +
                        (isLive(ad)
                          ? "bg-collect-bg text-collect-text"
                          : "bg-brand-faint text-brand-sub")
                      }
                    >
                      {isLive(ad) ? "Live" : "Paused"}
                    </span>
                    {ad.selected_only && <AudienceBadge />}
                    {ad.hide_ad_indicator && <IndicatorHiddenBadge />}
                    {supportsAppAudience && <AppAudienceBadge ad={ad} />}
                  </div>
                  {slides.length > 1 && (
                    <div className="flex gap-1">
                      {([-1, 1] as const).map((offset) => (
                        <Button
                          key={offset}
                          size="sm"
                          variant="ghost"
                          className="size-8 p-0"
                          aria-label={`Move banner ${index + 1} ${offset < 0 ? "earlier" : "later"}`}
                          title={offset < 0 ? "Move earlier" : "Move later"}
                          disabled={locked || !slides[index + offset]}
                          onClick={() =>
                            apply({ type: "move", index, offset }, "Carousel order updated.")
                          }
                        >
                          <svg
                            aria-hidden="true"
                            viewBox="0 0 20 20"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.7"
                            className={offset === 1 ? "rotate-180" : ""}
                          >
                            <path
                              d="M10 17V3M4 9l6-6 6 6"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                        </Button>
                      ))}
                    </div>
                  )}
                </div>
                <Preview ad={ad} alt={languageName + " banner " + (index + 1)} />
                <div className="mt-auto flex flex-wrap items-center justify-between gap-2 px-3 pb-3">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={locked}
                    onClick={() => open({ kind: "form", base: placement, index })}
                  >
                    Edit banner
                  </Button>
                  {archived && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={locked}
                      onClick={() =>
                        apply({ type: "archive", index }, "Banner archived. Analytics saved.")
                      }
                    >
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.7"
                        strokeLinejoin="round"
                      >
                        <rect x="3" y="4" width="18" height="4" rx="1" />
                        <path d="M5 8v12h14V8M9 12h6" />
                      </svg>
                      Archive
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ol>
        )}
        {full && (
          <p className="mt-3 text-sm text-brand-sub">
            This carousel is full. Swap or replace a banner to keep all eight spots.
          </p>
        )}
        {problem && !editor && (
          <p role="alert" className="mt-2 text-sm text-red-700">
            {problem}
          </p>
        )}
      </Card>

      {archived && (
        <Card
          title={`Archived banners (${archived.length})`}
          sub={`Hidden from the ${languageName} carousel. Restore to the end or swap with a current banner.`}
        >
          {!archived.length ? (
            <p className="text-sm text-brand-muted">No archived banners in {languageName} yet.</p>
          ) : (
            <ul
              aria-label={languageName + " archive"}
              className="grid min-w-0 gap-4 md:grid-cols-2"
            >
              {archived.map((ad) => (
                <li
                  key={ad.tracking_id}
                  className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-brand-border"
                >
                  <div className="flex min-h-11 flex-wrap items-center justify-between gap-1 px-3 py-2 text-xs text-brand-sub">
                    <span className="rounded-full bg-brand-faint px-2 py-0.5 font-medium">
                      Archived
                    </span>
                    {ad.selected_only && <AudienceBadge />}
                    {ad.hide_ad_indicator && <IndicatorHiddenBadge />}
                    {supportsAppAudience && <AppAudienceBadge ad={ad} />}
                    {ad.stopped_at && <span>Last live {fmtDateTime(ad.stopped_at)}</span>}
                  </div>
                  <Preview ad={ad} alt={languageName + " archived banner"} />
                  <div className="mt-auto flex flex-wrap gap-2 px-3 pb-3">
                    {!full && (
                      <Button
                        size="sm"
                        disabled={locked}
                        onClick={() =>
                          apply(
                            { type: "put", slide: ad },
                            olderAppsPaused(ad)
                              ? "Banner restored. Ads are off on older versions."
                              : available && !enabled
                                ? "Restored to the paused carousel."
                                : "Banner restored to the carousel.",
                          )
                        }
                      >
                        {available || olderAppsPaused(ad) ? "Restore" : "Restore & show"}
                      </Button>
                    )}
                    {slides.length > 0 && (
                      <Button
                        size="sm"
                        variant={full ? "default" : "outline"}
                        disabled={locked}
                        onClick={() => open({ kind: "swap", base: placement, archived: ad })}
                      >
                        Swap
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {editor && (
        <BannerDialog
          title={
            editor.kind === "swap"
              ? "Which banner should this replace?"
              : editor.index === undefined
                ? "New " + languageName + " banner"
                : "Edit " + languageName + " banner"
          }
          busy={busy}
          onClose={() => open(null)}
        >
          {editor.kind === "swap" ? (
            <>
              <p className="mb-3 text-sm text-brand-sub">
                Your selection moves to the archive. The restored banner takes its place.
              </p>
              <div className="space-y-3">
                {editor.base.locales[language].slides.map((ad, index) => (
                  <button
                    type="button"
                    key={index}
                    disabled={locked || !!stale}
                    className="block w-full rounded-lg border border-brand-border p-3 text-left text-sm font-medium hover:bg-brand-ivory focus-visible:ring-2 focus-visible:ring-neutral-700 disabled:opacity-50"
                    onClick={() =>
                      apply(
                        { type: "put", index, slide: editor.archived },
                        "Banners swapped. The previous banner is archived.",
                      )
                    }
                  >
                    <Artwork artwork={ad} alt="" still />
                    <span className="mt-2 block">
                      Replace banner {index + 1}
                      {ad.video_url && " · Video"}
                      {ad.selected_only && " · Selected accounts only"}
                      {supportsAppAudience && ` · ${appAudienceLabel(ad)}`}
                    </span>
                    <span className="block truncate text-xs font-normal text-brand-sub">
                      {destinationLabel(ad)}
                    </span>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <BannerForm
              placement={editor.base}
              slides={editor.base.locales[language].slides}
              editIndex={editor.index}
              busy={locked || !!stale}
              onCancel={() => open(null)}
              onSave={(slide, index) =>
                apply(
                  { type: "put", slide, index },
                  index === undefined ? "Banner added to the carousel." : "Banner saved.",
                )
              }
            />
          )}
          {message && (
            <p role="alert" className="mt-3 text-sm text-red-700">
              {message}
            </p>
          )}
        </BannerDialog>
      )}
    </>
  );
}

function AudienceBadge() {
  return (
    <span className="rounded-full bg-brand-ink px-2 py-0.5 text-xs font-medium text-white">
      Selected accounts only
    </span>
  );
}

function AppAudienceBadge({ ad }: { ad: SponsorSlide }) {
  return (
    <span className="rounded-full bg-brand-faint px-2 py-0.5 text-xs font-medium text-brand-sub">
      {appAudienceLabel(ad)}
    </span>
  );
}

function IndicatorHiddenBadge() {
  return (
    <span className="rounded-full bg-brand-faint px-2 py-0.5 text-xs font-medium text-brand-sub">
      Ad indicator hidden
    </span>
  );
}

function Artwork({
  artwork,
  alt,
  still,
  preview,
}: {
  artwork: SponsorArtwork;
  alt: string;
  still?: boolean;
  preview?: boolean;
}) {
  // The library can hold many animations. Play only on request, except for
  // the newly uploaded preview when reduced motion is off.
  const [playing, setPlaying] = useState(
    () =>
      !!preview &&
      typeof window !== "undefined" &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const [failed, setFailed] = useState(false);
  const animated = !!artwork.poster_url && !still;
  const play = animated && playing && !failed;
  return (
    <>
      <img
        src={BACKEND_URL + (play ? artwork.image_url : (artwork.poster_url ?? artwork.image_url))}
        alt={alt}
        loading="lazy"
        style={{ aspectRatio: artwork.aspect_ratio ?? 6.4 }}
        className="block max-h-44 w-full bg-brand-ivory object-contain"
        onError={play ? () => setFailed(true) : undefined}
      />
      {animated && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-1 px-3 text-xs text-brand-sub">
          <span>Silent loop</span>
          {failed ? (
            <span role="alert" className="text-red-700">
              Animation unavailable
            </span>
          ) : (
            <Button variant="outline" type="button" size="sm" onClick={() => setPlaying(!playing)}>
              <svg viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
                <path d={play ? "M4 3h8v10H4z" : "M4 2v12l10-6z"} />
              </svg>
              {play ? "Show still" : "Play preview"}
            </Button>
          )}
        </div>
      )}
    </>
  );
}

function destinationLabel(ad: SponsorSlide) {
  const chat = parseSponsorWhatsAppLink(ad.destination_url);
  return chat ? "WhatsApp · " + chat.phone + " · " + chat.message : ad.destination_url;
}

// Mount only the requested clip, even if an archive has dozens of videos.
function ClipPreview({ video, url }: { video: string; url: string }) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const player = useRef<HTMLVideoElement>(null);
  const destination = validSponsorUrl(url) ? new URL(url) : null;
  useEffect(() => {
    const current = player.current;
    if (!open || !current) return;
    // Keep the native play button available if the browser blocks sound.
    void current.play().catch(() => {});
    return () => current.pause();
  }, [open]);
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          setFailed(false);
          setOpen(true);
        }}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
          <path d="M4 2v12l10-6z" />
        </svg>
        Preview full video
      </Button>
      {open && (
        <BannerDialog title="Video ad preview" busy={false} onClose={() => setOpen(false)}>
          <video
            ref={player}
            className="max-h-[56dvh] w-full rounded-lg bg-black"
            src={BACKEND_URL + video}
            playsInline
            controls
            onError={() => setFailed(true)}
          />
          {failed && (
            <p role="alert" className="mt-2 text-sm text-red-700">
              Couldn’t play the video. Check the file and your connection.
            </p>
          )}
          {destination ? (
            <Button className="mt-4 w-full" asChild>
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setOpen(false)}
              >
                {destination.hostname === "wa.me" ? "Chat on WhatsApp" : "Visit website"}
              </a>
            </Button>
          ) : (
            <p className="mt-3 text-sm text-brand-sub">
              Set a destination to preview the player button.
            </p>
          )}
        </BannerDialog>
      )}
    </>
  );
}

function Preview({ ad, alt }: { ad: SponsorSlide; alt: string }) {
  const label = destinationLabel(ad);
  return (
    <>
      <Artwork key={ad.image_url} artwork={ad} alt={alt} />
      <div className="min-w-0 space-y-2 px-3 py-3">
        {ad.video_url && (
          <ClipPreview key={ad.video_url} video={ad.video_url} url={ad.destination_url} />
        )}
        {validSponsorUrl(ad.destination_url) ? (
          <a
            href={ad.destination_url}
            target="_blank"
            rel="noopener noreferrer"
            title={label}
            className="block truncate text-xs text-brand-sub underline underline-offset-2 hover:text-brand-ink"
          >
            {label}
          </a>
        ) : (
          <span className="text-xs text-red-700">Invalid destination</span>
        )}
      </div>
    </>
  );
}

function BannerDialog({
  title,
  busy,
  onClose,
  children,
}: {
  title: string;
  busy: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={heading}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!busy) onClose();
      }}
      className="max-h-[88dvh] w-[calc(100%_-_2rem)] max-w-[520px] overflow-auto rounded-xl border border-brand-border bg-white p-4 shadow-xl backdrop:bg-black/30 sm:p-6"
    >
      <div className="mb-4 flex items-center justify-between gap-2">
        <h2 id={heading} className="text-lg font-semibold tracking-tight">
          {title}
        </h2>
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onClose}>
          Close
        </Button>
      </div>
      {children}
    </dialog>
  );
}

const fieldClass = "block min-w-0 space-y-1.5 text-sm font-medium text-brand-ink";
export function BannerForm({
  placement,
  slides,
  editIndex,
  busy,
  onSave,
  onCancel,
}: {
  placement: SponsorPlacement;
  slides: SponsorSlide[];
  editIndex?: number;
  busy: boolean;
  onSave: (slide: SponsorSlide, index?: number) => void;
  onCancel: () => void;
}) {
  const token = useAdminToken();
  const original = editIndex === undefined ? undefined : slides[editIndex];
  const chat = original && parseSponsorWhatsAppLink(original.destination_url);
  const [artwork, setArtwork] = useState<SponsorArtwork | undefined>(original);
  const [playVideo, setPlayVideo] = useState(!!original?.video_url);
  const [clip, setClip] = useState(original?.video_url);
  const [useFrame, setUseFrame] = useState(!original);
  const [index, setIndex] = useState(editIndex);
  const [appAudience, setAppAudience] = useState<SponsorAppAudience>(
    original?.app_audience ?? "all",
  );
  const appAudienceHelp = useId();
  const [selectedOnly, setSelectedOnly] = useState(!!original?.selected_only);
  const [showAdIndicator, setShowAdIndicator] = useState(!original?.hide_ad_indicator);
  const [slide, setSlide] = useState({
    destinationType: chat ? "whatsapp" : "website",
    website: chat ? "" : (original?.destination_url ?? ""),
    phone: chat?.phone ?? "",
    message: chat?.message ?? "",
  });
  const [error, setError] = useState("");
  const [progress, setProgress] = useState("");
  const activeUpload = useRef<AbortController | null>(null);
  useEffect(() => () => activeUpload.current?.abort(), []);
  const upload = useMutation({
    mutationFn: async ({ file, kind }: { file: File; kind: "image" | "loop" | "clip" }) => {
      activeUpload.current = new AbortController();
      const { signal } = activeUpload.current;
      try {
        if (kind === "clip") {
          setProgress("Checking video…");
          const cover = await prepareSponsorClip(file, signal, !artwork || useFrame);
          if (cover) setProgress("Preparing cover…");
          const next = cover ? await uploadSponsorImage(token, cover) : artwork;
          signal.throwIfAborted();
          setProgress("Uploading video… 0%");
          const video = await uploadSponsorVideo(token, file, signal, (percent) =>
            setProgress(percent === 100 ? "Processing video…" : `Uploading video… ${percent}%`),
          );
          return { artwork: next, video };
        }
        const image =
          kind === "loop"
            ? await videoToBannerGif(file, signal, (percent) =>
                setProgress(`Preparing animation… ${percent}%`),
              )
            : file;
        signal.throwIfAborted();
        setProgress("Uploading banner…");
        const next = await uploadSponsorImage(token, image);
        return { artwork: next };
      } finally {
        activeUpload.current = null;
      }
    },
    onSuccess: (next) => {
      setArtwork(next.artwork);
      if (next.video) setClip(next.video);
      else setUseFrame(false);
    },
    onSettled: () => setProgress(""),
  });
  const locked = busy || upload.isPending;
  const full = slides.length >= MAX_BANNERS;
  const first = !hasBanners(placement);

  function selectImage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file || locked) return;
    upload.reset();
    const video = file.type
      ? /^video\/(mp4|webm)$/i.test(file.type)
      : /\.(mp4|webm)$/i.test(file.name);
    const gif = file.type ? file.type === "image/gif" : /\.gif$/i.test(file.name);
    const photo = file.type
      ? /^image\/(jpeg|png)$/.test(file.type)
      : /\.(jpe?g|png)$/i.test(file.name);
    if (!photo && !gif && !video) {
      setError("Choose a PNG, JPEG, GIF, MP4 or WebM file.");
      return;
    }
    const limit = video ? MAX_VIDEO_BYTES : gif ? 2_097_152 : 1_048_576;
    if (!file.size || file.size > limit) {
      setError(`Choose a non-empty file up to ${limit / 1_048_576} MB.`);
      return;
    }
    setError("");
    upload.mutate({ file, kind: video ? "loop" : "image" });
  }

  function selectClip(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file || locked) return;
    setError("");
    upload.mutate({ file, kind: "clip" });
  }

  function editDestination(patch: Partial<typeof slide>) {
    setError("");
    setSlide((current) => ({ ...current, ...patch }));
  }

  const destination =
    slide.destinationType === "whatsapp"
      ? buildSponsorWhatsAppLink(slide.phone, slide.message)
      : validSponsorUrl(slide.website.trim())
        ? { url: slide.website.trim() }
        : { error: "Enter a valid HTTP or HTTPS website." };
  const ready =
    !locked &&
    !!artwork &&
    (!playVideo || !!clip) &&
    (!full || index !== undefined) &&
    !(appAudience === "legacy" && selectedOnly);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || !artwork) return;
    if ("error" in destination) {
      setError(destination.error);
      return;
    }
    setError("");
    onSave(
      {
        image_url: artwork.image_url,
        aspect_ratio: artwork.aspect_ratio,
        destination_url: destination.url,
        video_url: playVideo ? clip : undefined,
        selected_only: selectedOnly,
        hide_ad_indicator: !showAdIndicator,
        app_audience: appAudience === "all" ? undefined : appAudience,
      },
      index,
    );
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <fieldset disabled={locked} className="min-w-0 space-y-4">
        {!original && slides.length > 0 && (
          <label className={fieldClass}>
            <span>Position in carousel</span>
            <select
              className="block h-9 w-full rounded-md border border-input bg-white px-3 text-sm font-normal"
              value={index ?? ""}
              onChange={(event) => {
                const position = event.currentTarget.value;
                const nextIndex = position === "" ? undefined : Number(position);
                setIndex(nextIndex);
                if (nextIndex === undefined) return;
                const replaced = slides[nextIndex];
                const audience = replaced.app_audience ?? "all";
                setAppAudience(audience);
                if (audience === "legacy") setSelectedOnly(false);
                else if (replaced.selected_only) setSelectedOnly(true);
              }}
            >
              <option value="" disabled={full}>
                {full ? "Choose a banner to replace" : "Add to end"}
              </option>
              {slides.map((_, i) => (
                <option key={i} value={i}>
                  Replace banner {i + 1}
                </option>
              ))}
            </select>
          </label>
        )}
        {index !== undefined && (
          <div className="space-y-2 text-xs text-brand-sub">
            {!original && (
              <Artwork key={slides[index].image_url} artwork={slides[index]} alt="Current banner" />
            )}
            <p>
              Changing the artwork, video or link archives the previous banner. Assignments stay
              with the original banner.
            </p>
          </div>
        )}
        {placement.supports_app_audience === true && (
          <label className={fieldClass}>
            <span>App versions</span>
            <select
              name="app_audience"
              aria-describedby={appAudienceHelp}
              className="block h-9 w-full rounded-md border border-input bg-white px-3 text-sm font-normal"
              value={appAudience}
              onChange={({ currentTarget }) => {
                const audience = currentTarget.value;
                if (
                  audience === "all" ||
                  audience === "modern" ||
                  (audience === "legacy" && !selectedOnly)
                )
                  setAppAudience(audience);
              }}
            >
              <option value="all">{appAudiences.all}</option>
              <option value="legacy" disabled={selectedOnly}>
                {appAudiences.legacy}
              </option>
              <option value="modern">{appAudiences.modern}</option>
            </select>
            <span
              id={appAudienceHelp}
              className="block text-xs font-normal leading-5 text-brand-sub"
            >
              {selectedOnly
                ? "Selected accounts can see their banners on updated apps only."
                : appAudience === "modern"
                  ? "This banner stays hidden on older apps."
                  : placement.legacy_enabled === false
                    ? "Ads are off on older apps. Use the Older app versions switch to allow them."
                    : "Older apps can show general banners while ads are allowed for those versions."}
            </span>
          </label>
        )}
        <label className="flex cursor-pointer gap-3 rounded-lg border border-brand-border p-3">
          <input
            type="checkbox"
            name="selected_only"
            className="mt-0.5 size-4 shrink-0 accent-black"
            checked={selectedOnly}
            disabled={appAudience === "legacy"}
            onChange={(event) => setSelectedOnly(event.currentTarget.checked)}
          />
          <span className="text-sm font-medium text-brand-ink">
            Selected accounts only
            <span className="mt-1 block text-xs font-normal leading-5 text-brand-sub">
              {appAudience === "legacy"
                ? "Account targeting is unavailable on older apps."
                : selectedOnly
                  ? "Only accounts assigned this banner can see it. To assign it, open an account in Users and choose Manage ads."
                  : "This banner joins the default rotation for eligible users, including signed-out users."}
            </span>
          </span>
        </label>
        <label className="flex cursor-pointer gap-3 rounded-lg border border-brand-border p-3">
          <input
            type="checkbox"
            name="show_ad_indicator"
            className="mt-0.5 size-4 shrink-0 accent-black"
            checked={showAdIndicator}
            onChange={(event) => setShowAdIndicator(event.currentTarget.checked)}
          />
          <span className="text-sm font-medium text-brand-ink">
            Show ad indicator
            <span className="mt-1 block text-xs font-normal leading-5 text-brand-sub">
              Turn off only for Kaata's own promotions. Keep it on for third-party ads.
            </span>
          </span>
        </label>
        <div className="space-y-2">
          <span className="text-sm font-medium">When someone taps the banner</span>
          <div
            role="group"
            aria-label="Banner action"
            className="grid grid-cols-2 gap-1 rounded-lg bg-brand-ivory p-1"
          >
            {[false, true].map((video) => (
              <Button
                key={String(video)}
                type="button"
                variant={video === playVideo ? "default" : "ghost"}
                aria-pressed={video === playVideo}
                onClick={() => {
                  upload.reset();
                  setError("");
                  setPlayVideo(video);
                }}
              >
                {video ? "Play full video" : "Open link"}
              </Button>
            ))}
          </div>
          {playVideo && (
            <p className="text-xs leading-relaxed text-brand-sub">
              Home stays silent. Tapping plays the video with sound inside Kaata, with a button to
              open your link.
            </p>
          )}
        </div>
        {playVideo && (
          <div className="space-y-2 rounded-lg border border-brand-border p-3">
            {clip && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <ClipPreview
                  key={clip}
                  video={clip}
                  url={"url" in destination ? destination.url : ""}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    upload.reset();
                    setClip(undefined);
                    setPlayVideo(false);
                  }}
                >
                  Remove video
                </Button>
              </div>
            )}
            <label className={fieldClass}>
              <span>{clip ? "Replace video" : "Upload full video"}</span>
              <Input type="file" accept="video/mp4,.mp4" onChange={selectClip} />
            </label>
            <p className="text-xs leading-relaxed text-brand-sub">
              MP4 with H.264 video and optional AAC audio. Up to {MAX_CLIP_SECONDS / 60} minutes and{" "}
              {MAX_CLIP_BYTES / 1_048_576} MB. Any orientation.
            </p>
            {artwork ? (
              <label className="flex items-start gap-2 text-xs text-brand-sub">
                <input
                  type="checkbox"
                  className="accent-black"
                  checked={useFrame}
                  onChange={(event) => setUseFrame(event.currentTarget.checked)}
                />
                Use a frame from the next video upload to replace the cover
              </label>
            ) : (
              <p className="text-xs text-brand-sub">
                We’ll make a cover from your video. You can change it below.
              </p>
            )}
          </div>
        )}
        {upload.isPending && (
          <p role="status" className="text-sm text-brand-sub">
            {progress}
          </p>
        )}
        {upload.error && (
          <p role="alert" className="text-sm text-red-700">
            {upload.error.message} {artwork && "The previous media is unchanged."}
          </p>
        )}
        {artwork && (
          <Artwork key={artwork.image_url} artwork={artwork} alt="Banner preview" preview />
        )}
        <label className={fieldClass}>
          <span>
            {playVideo
              ? artwork
                ? "Change Home cover"
                : "Custom Home cover (optional)"
              : artwork
                ? "Change image or silent loop"
                : "Upload image, GIF or silent loop"}
          </span>
          <Input
            type="file"
            accept="image/png,image/jpeg,image/gif,video/mp4,video/webm,.png,.jpg,.jpeg,.gif,.mp4,.webm"
            onChange={selectImage}
          />
        </label>
        <details className="space-y-1 text-xs leading-relaxed text-brand-sub">
          <summary className="cursor-pointer font-medium">
            Cover formats and silent loop limits
          </summary>
          <p>Images and GIFs must be at least twice as wide as they are tall.</p>
          <p>
            <strong>PNG or JPEG</strong> up to 1 MB and 2048 × 1024 pixels.
          </p>
          <p>
            <strong>GIF</strong> up to 2 MB, 1024 × 512 pixels and 120 frames, with 12 million
            pixels total across all frames.
          </p>
          <p>
            <strong>Horizontal MP4 or WebM</strong> up to {MAX_VIDEO_SECONDS} seconds and{" "}
            {MAX_VIDEO_BYTES / 1_048_576} MB. Your browser converts it to a silent loop before
            uploading.
          </p>
          <p>
            {slides.length + (index === undefined ? 1 : 0) > 1 &&
              `The carousel switches every ${placement.banner.rotation_seconds} seconds. `}
            People using reduced motion see the first frame.
          </p>
        </details>
        <label className={fieldClass}>
          <span>{playVideo ? "Video player button" : "Opens on tap"}</span>
          <select
            className="block h-9 w-full rounded-md border border-input bg-white px-3 text-sm font-normal"
            value={slide.destinationType}
            onChange={(event) =>
              editDestination({
                destinationType: event.currentTarget.value === "whatsapp" ? "whatsapp" : "website",
              })
            }
          >
            <option value="website">Website</option>
            <option value="whatsapp">WhatsApp chat</option>
          </select>
        </label>
        {slide.destinationType === "whatsapp" ? (
          <>
            <label className={fieldClass}>
              <span>WhatsApp number</span>
              <Input
                type="tel"
                placeholder="+93 …"
                dir="ltr"
                required
                value={slide.phone}
                onChange={(event) => editDestination({ phone: event.currentTarget.value })}
              />
              <span className="block text-xs font-normal text-brand-muted">
                Include the country code.
              </span>
            </label>
            <label className={fieldClass}>
              <span>Prewritten message</span>
              <textarea
                className="block w-full min-w-0 rounded-md border border-input bg-white px-3 py-2 text-sm font-normal"
                dir="auto"
                rows={3}
                required
                value={slide.message}
                onChange={(event) => editDestination({ message: event.currentTarget.value })}
              />
              <span className="block text-xs font-normal text-brand-muted">
                The message is ready to send when the chat opens.
              </span>
            </label>
          </>
        ) : (
          <label className={fieldClass}>
            <span>Website URL</span>
            <Input
              type="url"
              placeholder="https://"
              dir="ltr"
              required
              value={slide.website}
              onChange={(event) => editDestination({ website: event.currentTarget.value })}
            />
          </label>
        )}
      </fieldset>
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      {!first && !placement.banner.enabled && (
        <p className="text-sm text-brand-sub">Banners will stay paused for all languages.</p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={!ready}>
          {first
            ? "Publish banner"
            : original
              ? "Save changes"
              : index !== undefined
                ? "Replace banner"
                : "Add to carousel"}
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

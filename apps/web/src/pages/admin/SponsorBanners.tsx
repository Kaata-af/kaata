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
  useAdminToken,
  validSponsorUrl,
  type ArchivedBanner,
  type SponsorArtwork,
  type SponsorPlacement,
  type SponsorSlide,
} from "./api";
import { MAX_BANNERS, changeCarousel, hasBanners } from "./sponsor-carousel";
import { MAX_VIDEO_BYTES, MAX_VIDEO_SECONDS, videoToBannerGif } from "./sponsor-video";
import { buildSponsorWhatsAppLink, parseSponsorWhatsAppLink } from "./sponsor-whatsapp";
import { Card, fmtDateTime } from "./ui";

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
                        (enabled
                          ? "bg-collect-bg text-collect-text"
                          : "bg-brand-faint text-brand-sub")
                      }
                    >
                      {enabled ? "Live" : "Paused"}
                    </span>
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
                            available && !enabled
                              ? "Restored to the paused carousel."
                              : "Banner restored to the carousel.",
                          )
                        }
                      >
                        {available ? "Restore" : "Restore & show"}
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
                    <span className="mt-2 block">Replace banner {index + 1}</span>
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

function Preview({ ad, alt }: { ad: SponsorSlide; alt: string }) {
  const label = destinationLabel(ad);
  return (
    <>
      <Artwork key={ad.image_url} artwork={ad} alt={alt} />
      <div className="min-w-0 px-3 py-3">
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
function BannerForm({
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
  const [index, setIndex] = useState(editIndex);
  const [slide, setSlide] = useState({
    destinationType: chat ? "whatsapp" : "website",
    website: chat ? "" : (original?.destination_url ?? ""),
    phone: chat?.phone ?? "",
    message: chat?.message ?? "",
  });
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const converting = useRef<AbortController | null>(null);
  useEffect(() => () => converting.current?.abort(), []);
  const upload = useMutation({
    mutationFn: async ({ file, video }: { file: File; video: boolean }) => {
      if (!video) return uploadSponsorImage(token, file);
      const controller = new AbortController();
      converting.current = controller;
      try {
        const gif = await videoToBannerGif(file, controller.signal, setProgress);
        controller.signal.throwIfAborted();
        setProgress(null);
        return uploadSponsorImage(token, gif);
      } finally {
        converting.current = null;
      }
    },
    onSuccess: (next) => setArtwork(next),
    onSettled: () => setProgress(null),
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
    upload.mutate({ file, video });
  }

  function editDestination(patch: Partial<typeof slide>) {
    setError("");
    setSlide((current) => ({ ...current, ...patch }));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked || !artwork) return;
    let destination_url = slide.website.trim();
    if (slide.destinationType === "whatsapp") {
      const link = buildSponsorWhatsAppLink(slide.phone, slide.message);
      if ("error" in link) {
        setError(link.error);
        return;
      }
      destination_url = link.url;
    } else if (!validSponsorUrl(destination_url)) {
      setError("Enter a valid HTTP or HTTPS website.");
      return;
    }
    setError("");
    onSave(
      { image_url: artwork.image_url, aspect_ratio: artwork.aspect_ratio, destination_url },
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
              onChange={(event) =>
                setIndex(
                  event.currentTarget.value === "" ? undefined : Number(event.currentTarget.value),
                )
              }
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
            <p>Changing the artwork or link saves the previous banner in the archive.</p>
          </div>
        )}
        {artwork && (
          <Artwork key={artwork.image_url} artwork={artwork} alt="Banner preview" preview />
        )}
        <label className={fieldClass}>
          <span>{artwork ? "Change image or video" : "Upload image, GIF or video"}</span>
          <Input
            type="file"
            accept="image/png,image/jpeg,image/gif,video/mp4,video/webm,.png,.jpg,.jpeg,.gif,.mp4,.webm"
            onChange={selectImage}
          />
        </label>
        <div className="space-y-1 text-xs leading-relaxed text-brand-sub">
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
        </div>
        {upload.isPending && (
          <p role="status" className="text-sm text-brand-sub">
            {progress === null ? "Uploading banner…" : `Preparing animation… ${progress}%`}
          </p>
        )}
        <label className={fieldClass}>
          <span>Opens on tap</span>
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
      {(error || upload.error) && (
        <p role="alert" className="text-sm text-red-700">
          {error || upload.error?.message}
        </p>
      )}
      {!first && !placement.banner.enabled && (
        <p className="text-sm text-brand-sub">Banners will stay paused for all languages.</p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={locked || !artwork || (full && index === undefined)}>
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

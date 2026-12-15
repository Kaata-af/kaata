import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { BACKEND_URL } from "../../env";
import type { Lang } from "../../lib/language";
import {
  ConflictError,
  saveSponsorPlacement,
  sponsorAnalyticsKey,
  sponsorPlacementKey,
  uploadSponsorImage,
  useAdminToken,
  useSponsorPlacement,
  validSponsorUrl,
  type SponsorArtwork,
  type SponsorEligibility,
  type SponsorPlacement as Placement,
  type SponsorSlide,
} from "./api";
import { buildSponsorWhatsAppLink, parseSponsorWhatsAppLink } from "./sponsor-whatsapp";
import { Card, ErrorCard, SkeletonCard } from "./ui";

const MAX_SLIDES = 8;
const LANGUAGES = { en: "English", fa: "Dari", ps: "Pashto" } satisfies Record<Lang, string>;
const languageCodes = Object.keys(LANGUAGES) as Lang[];
const fieldClass = "block min-w-0 space-y-1.5 text-sm font-medium text-brand-ink";
const requirements = [
  { name: "min_days", label: "Full days since onboarding", max: 365 },
  { name: "min_tallies", label: "Tallies saved", max: 10_000 },
  { name: "min_active_days", label: "Separate days with saves", max: 365 },
] as const;

type Editor = { kind: "button" | "banner" | "rotation" | "eligibility"; placement: Placement };

export function SponsorPlacement() {
  const token = useAdminToken();
  const client = useQueryClient();
  const query = useSponsorPlacement();
  const [language, setLanguage] = useState<Lang>("en");
  const [editor, setEditor] = useState<Editor | null>(null);
  const [notice, setNotice] = useState("");
  const save = useMutation({
    mutationFn: (placement: Placement) => saveSponsorPlacement(token, placement),
    onSuccess: (placement) => {
      client.setQueryData(sponsorPlacementKey(token), placement);
      void client.invalidateQueries({ queryKey: sponsorAnalyticsKey(token) });
      setNotice("Placement settings saved.");
      setEditor(null);
    },
    onSettled: () => client.invalidateQueries({ queryKey: sponsorPlacementKey(token) }),
  });
  const placement = query.data;

  if (!placement?.locales) {
    return query.isError || placement ? (
      <ErrorCard
        message={
          query.error?.message ?? "Language settings are unavailable. Refresh and try again."
        }
        onRetry={() => void query.refetch()}
      />
    ) : (
      <SkeletonCard lines={3} />
    );
  }

  const { button, banner, locales } = placement;
  const eligibility =
    editor?.kind === "eligibility" ? editor.placement.banner.eligibility : banner.eligibility;
  const localized = locales[language];
  const languageName = LANGUAGES[language];
  const hasSlides = Object.values(locales).some((settings) => settings.slides.length > 0);
  const busy = save.isPending;
  const locked = busy || Boolean(editor) || query.isError;

  function edit(kind: Editor["kind"]) {
    if (!placement) return;
    save.reset();
    setNotice("");
    setEditor({ kind, placement });
  }

  function cancel() {
    save.reset();
    setEditor(null);
  }

  function publish(next: Placement) {
    setNotice("");
    save.mutate(next);
  }

  return (
    <>
      {notice ? (
        <p role="status" className="text-sm font-medium text-emerald-700">
          {notice}
        </p>
      ) : null}
      {query.isError ? (
        <ErrorCard
          message={`Couldn’t refresh the home placements. ${query.error.message}`}
          onRetry={() => void query.refetch()}
        />
      ) : null}
      {save.error ? (
        <p role="alert" className="text-sm text-red-700">
          {save.error instanceof ConflictError && editor
            ? "These settings changed while you were editing. Close the editor and reopen it to use the latest settings."
            : save.error.message}
        </p>
      ) : null}
      <Card
        title="All languages"
        sub="Visibility and rotation apply across English, Dari, and Pashto."
      >
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={locked}
            onClick={() =>
              publish({ ...placement, button: { ...button, enabled: !button.enabled } })
            }
          >
            {button.enabled ? "Hide promotion button" : "Show promotion button"}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={locked || (!banner.enabled && !hasSlides)}
            onClick={() =>
              publish({ ...placement, banner: { ...banner, enabled: !banner.enabled } })
            }
          >
            {banner.enabled ? "Hide banner" : "Show banner"}
          </Button>
        </div>
        {!banner.enabled && !hasSlides ? (
          <p className="mt-2 text-sm text-brand-muted">
            Add a slide in any language to turn on the banner.
          </p>
        ) : null}
        {editor?.kind === "rotation" ? (
          <RotationEditor
            seconds={editor.placement.banner.rotation_seconds}
            busy={busy}
            onCancel={cancel}
            onSave={(rotation_seconds) =>
              publish({
                ...editor.placement,
                banner: { ...editor.placement.banner, rotation_seconds },
              })
            }
          />
        ) : (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-brand-muted">
            <span>Rotate every {banner.rotation_seconds} seconds</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={locked}
              onClick={() => edit("rotation")}
            >
              Change timing
            </Button>
          </div>
        )}
      </Card>
      {eligibility ? (
        <Card
          title="When users see banner ads"
          sub="The banner can appear on the next Home visit after a user meets all three minimums on their phone. Older app versions won’t receive new banners."
          action={
            editor?.kind !== "eligibility" && (
              <Button
                type="button"
                variant="outline"
                disabled={locked}
                onClick={() => edit("eligibility")}
              >
                Edit requirements
              </Button>
            )
          }
        >
          {editor?.kind === "eligibility" ? (
            <EligibilityEditor
              eligibility={eligibility}
              busy={busy}
              onCancel={cancel}
              onSave={(next) =>
                publish({
                  ...editor.placement,
                  banner: { ...editor.placement.banner, eligibility: next },
                })
              }
            />
          ) : (
            <dl className="grid gap-3 sm:grid-cols-3">
              {requirements.map(({ name, label }) => (
                <div key={name} className="flex items-center justify-between gap-2 sm:block">
                  <dt className="text-sm text-brand-muted">{label}</dt>
                  <dd className="text-xl font-semibold tabular-nums text-brand-ink sm:mt-1">
                    {eligibility[name]}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </Card>
      ) : null}
      <div role="group" aria-label="App language" className="flex flex-wrap gap-2">
        {languageCodes.map((code) => (
          <Button
            key={code}
            type="button"
            variant={language === code ? "default" : "outline"}
            aria-pressed={language === code}
            disabled={Boolean(editor) || busy}
            onClick={() => {
              setLanguage(code);
              save.reset();
              setNotice("");
            }}
          >
            {LANGUAGES[code]}
          </Button>
        ))}
      </div>
      <Card
        title="Promotion button"
        sub={`Set the label for ${languageName}. The button opens the promotion proposal form.`}
      >
        {editor?.kind === "button" ? (
          <ButtonEditor
            label={editor.placement.locales[language].button_label}
            language={language}
            busy={busy}
            onCancel={cancel}
            onSave={(button_label) =>
              publish({
                ...editor.placement,
                locales: {
                  ...editor.placement.locales,
                  [language]: { ...editor.placement.locales[language], button_label },
                },
              })
            }
          />
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p
              dir="auto"
              lang={localized.button_label ? language : undefined}
              className="min-w-0 text-sm text-brand-ink [overflow-wrap:anywhere]"
            >
              {localized.button_label || "Default app label"}
            </p>
            <Button
              type="button"
              variant="outline"
              disabled={locked}
              onClick={() => edit("button")}
            >
              Edit label
            </Button>
          </div>
        )}
      </Card>
      <Card
        title="Home ad banner"
        sub={`Images and links for ${languageName}. Artwork fills the width of the customer list and keeps its proportions.`}
      >
        {editor?.kind === "banner" ? (
          <BannerEditor
            artwork={editor.placement.locales[language].slides}
            hidesBanner={
              editor.placement.banner.enabled &&
              languageCodes.every(
                (code) => code === language || editor.placement.locales[code].slides.length === 0,
              )
            }
            busy={busy}
            onCancel={cancel}
            onSave={(slides) => {
              const nextLocales = {
                ...editor.placement.locales,
                [language]: { ...editor.placement.locales[language], slides },
              };
              publish({
                ...editor.placement,
                banner: {
                  ...editor.placement.banner,
                  enabled:
                    editor.placement.banner.enabled &&
                    Object.values(nextLocales).some((settings) => settings.slides.length > 0),
                },
                locales: nextLocales,
              });
            }}
          />
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm font-medium text-brand-ink">
                {localized.slides.length === 0
                  ? `No banner for ${languageName}`
                  : `${localized.slides.length} ${localized.slides.length === 1 ? "image" : "images"}`}
              </p>
              <Button
                type="button"
                variant="outline"
                disabled={locked}
                onClick={() => edit("banner")}
              >
                Edit carousel
              </Button>
            </div>
            {localized.slides[0] ? (
              <div className="w-full max-w-lg overflow-hidden rounded-lg border border-brand-border">
                <BannerPreview artwork={localized.slides[0]} position={1} />
              </div>
            ) : null}
          </div>
        )}
      </Card>
    </>
  );
}

function EligibilityEditor({
  eligibility,
  busy,
  onCancel,
  onSave,
}: {
  eligibility: SponsorEligibility;
  busy: boolean;
  onCancel: () => void;
  onSave: (values: SponsorEligibility) => void;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    onSave({
      min_days: Number(data.get("min_days")),
      min_tallies: Number(data.get("min_tallies")),
      min_active_days: Number(data.get("min_active_days")),
    });
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid items-end gap-3 sm:grid-cols-3">
        {requirements.map(({ name, label, max }) => (
          <label key={name} className={fieldClass}>
            <span>{label}</span>
            <Input
              name={name}
              type="number"
              min={1}
              max={max}
              step={1}
              defaultValue={eligibility[name]}
              required
              disabled={busy}
              autoFocus={name === "min_days"}
            />
          </label>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>
          Save requirements
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function RotationEditor({
  seconds,
  busy,
  onCancel,
  onSave,
}: {
  seconds: number;
  busy: boolean;
  onCancel: () => void;
  onSave: (seconds: number) => void;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    onSave(Number(new FormData(event.currentTarget).get("rotation_seconds")));
  }

  return (
    <form onSubmit={submit} className="mt-4 flex flex-wrap items-end gap-2">
      <label className={`${fieldClass} max-w-40`}>
        <span>Seconds per slide</span>
        <Input
          name="rotation_seconds"
          type="number"
          min={3}
          max={30}
          step={1}
          defaultValue={seconds}
          required
          disabled={busy}
          autoFocus
        />
      </label>
      <Button type="submit" disabled={busy}>
        Save timing
      </Button>
      <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
        Cancel
      </Button>
    </form>
  );
}

function ButtonEditor({
  label,
  language,
  busy,
  onCancel,
  onSave,
}: {
  label: string;
  language: Lang;
  busy: boolean;
  onCancel: () => void;
  onSave: (label: string) => void;
}) {
  const [error, setError] = useState("");

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const label = String(new FormData(event.currentTarget).get("label") ?? "").trim();
    if (Array.from(label).length > 32) {
      setError("The label can have up to 32 characters.");
      return;
    }
    setError("");
    onSave(label);
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <label className={`${fieldClass} max-w-sm`}>
        <span>Button label</span>
        <Input
          name="label"
          defaultValue={label}
          dir="auto"
          lang={language}
          disabled={busy}
          autoFocus
        />
        <span className="block text-xs font-normal text-brand-muted">
          Leave blank to use Kaata’s default {LANGUAGES[language]} label.
        </span>
      </label>
      {error ? (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>
          Save label
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

type SlideDraft = SponsorArtwork & {
  key: number;
  destinationType: "website" | "whatsapp";
  website: string;
  phone: string;
  message: string;
};

function slideDraft(artwork: SponsorArtwork, key: number, link = ""): SlideDraft {
  const chat = parseSponsorWhatsAppLink(link);
  return {
    image_url: artwork.image_url,
    aspect_ratio: artwork.aspect_ratio,
    key,
    destinationType: chat ? "whatsapp" : "website",
    website: chat ? "" : link,
    phone: chat?.phone ?? "",
    message: chat?.message ?? "",
  };
}

function BannerEditor({
  artwork,
  hidesBanner,
  busy,
  onCancel,
  onSave,
}: {
  artwork: SponsorSlide[];
  hidesBanner: boolean;
  busy: boolean;
  onCancel: () => void;
  onSave: (slides: SponsorSlide[]) => void;
}) {
  const token = useAdminToken();
  const [slides, setSlides] = useState(() =>
    artwork.map((slide, key) => slideDraft(slide, key, slide.destination_url)),
  );
  const [error, setError] = useState("");
  const nextKey = useRef(slides.length);
  const upload = useMutation({
    mutationFn: (file: File) => uploadSponsorImage(token, file),
    onSuccess: (artwork) => {
      const key = nextKey.current++;
      setSlides((current) => [...current, slideDraft(artwork, key)]);
    },
  });
  const locked = busy || upload.isPending;

  function selectImage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file || locked || slides.length >= MAX_SLIDES) return;
    upload.reset();
    if (
      (file.type && file.type !== "image/png" && file.type !== "image/jpeg") ||
      file.size > 1_048_576
    ) {
      setError("Choose a PNG or JPEG image no larger than 1 MB.");
      return;
    }
    setError("");
    upload.mutate(file);
  }

  function moveSlide(position: number, direction: -1 | 1) {
    setSlides((current) => {
      const next = [...current];
      const target = position + direction;
      [next[position], next[target]] = [next[target], next[position]];
      return next;
    });
  }

  function editDestination(
    key: number,
    patch: Partial<Pick<SlideDraft, "destinationType" | "website" | "phone" | "message">>,
  ) {
    setError("");
    setSlides((current) =>
      current.map((slide) => (slide.key === key ? { ...slide, ...patch } : slide)),
    );
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked) return;
    const cleaned: SponsorSlide[] = [];
    for (const [index, slide] of slides.entries()) {
      let destination_url = slide.website.trim();
      if (slide.destinationType === "whatsapp") {
        const link = buildSponsorWhatsAppLink(slide.phone, slide.message);
        if ("error" in link) {
          setError(`Slide ${index + 1}. ${link.error}`);
          return;
        }
        destination_url = link.url;
      } else if (!validSponsorUrl(destination_url)) {
        setError(`Slide ${index + 1}. Enter a valid HTTP or HTTPS website.`);
        return;
      }
      cleaned.push({
        image_url: slide.image_url,
        aspect_ratio: slide.aspect_ratio,
        destination_url,
      });
    }
    setError("");
    onSave(cleaned);
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <fieldset disabled={locked} className="space-y-4">
        {slides.length > 0 ? (
          <ol className="space-y-3">
            {slides.map((slide, position) => (
              <li
                key={slide.key}
                className="w-full max-w-lg overflow-hidden rounded-lg border border-brand-border"
              >
                <BannerPreview artwork={slide} position={position + 1} />
                <div className="min-w-0 space-y-2 border-t border-brand-border p-3">
                  <p className="text-sm font-medium text-brand-ink">Slide {position + 1}</p>
                  <label className={fieldClass}>
                    <span>Opens on tap</span>
                    <select
                      className="block h-9 w-full rounded-md border border-input bg-white px-3 text-sm font-normal"
                      value={slide.destinationType}
                      onChange={(event) =>
                        editDestination(slide.key, {
                          destinationType:
                            event.currentTarget.value === "whatsapp" ? "whatsapp" : "website",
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
                          onChange={(event) =>
                            editDestination(slide.key, { phone: event.currentTarget.value })
                          }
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
                          onChange={(event) =>
                            editDestination(slide.key, { message: event.currentTarget.value })
                          }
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
                        onChange={(event) =>
                          editDestination(slide.key, { website: event.currentTarget.value })
                        }
                      />
                    </label>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={position === 0}
                      aria-label={`Move slide ${position + 1} earlier`}
                      onClick={() => moveSlide(position, -1)}
                    >
                      Move earlier
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={position === slides.length - 1}
                      aria-label={`Move slide ${position + 1} later`}
                      onClick={() => moveSlide(position, 1)}
                    >
                      Move later
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      aria-label={`Remove slide ${position + 1}`}
                      onClick={() =>
                        setSlides((current) => current.filter((item) => item.key !== slide.key))
                      }
                    >
                      Remove
                    </Button>
                  </div>
                </div>
              </li>
            ))}
          </ol>
        ) : null}
        <label className={`${fieldClass} max-w-sm`}>
          <span>Upload image</span>
          <Input
            type="file"
            accept="image/png,image/jpeg,.png,.jpg,.jpeg"
            disabled={slides.length >= MAX_SLIDES}
            onChange={selectImage}
          />
          <span className="block text-xs font-normal text-brand-muted">
            PNG or JPEG up to 1 MB. Use artwork at least twice as wide as it is tall, up to 2048 ×
            1024 pixels.
          </span>
          {slides.length >= MAX_SLIDES ? (
            <span className="block text-xs font-normal text-brand-muted">
              The carousel holds up to {MAX_SLIDES} images.
            </span>
          ) : null}
        </label>
      </fieldset>
      {upload.isPending ? (
        <p role="status" className="text-sm text-brand-muted">
          Uploading image…
        </p>
      ) : null}
      {error || upload.error ? (
        <p role="alert" className="text-sm text-red-700">
          {error || upload.error?.message}
        </p>
      ) : null}
      {slides.length === 0 ? (
        <p className="text-sm text-brand-muted">
          {hidesBanner
            ? "Saving will hide the banner in all languages because no slides will remain."
            : "Users who choose this language won’t see a banner."}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={locked}>
          Save carousel
        </Button>
        <Button type="button" variant="outline" disabled={locked} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function BannerPreview({ artwork, position }: { artwork: SponsorArtwork; position: number }) {
  return (
    <img
      src={`${BACKEND_URL}${artwork.image_url}`}
      alt={`Banner image for slide ${position}`}
      className="block h-auto w-full object-contain"
      style={{ aspectRatio: artwork.aspect_ratio ?? 6.4 }}
    />
  );
}

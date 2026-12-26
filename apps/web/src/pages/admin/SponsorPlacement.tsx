import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import type { Lang } from "../../lib/language";
import {
  ConflictError,
  saveSponsorPlacement,
  sponsorAnalyticsKey,
  sponsorPlacementKey,
  useAdminToken,
  useSponsorPlacement,
  type SponsorEligibility,
  type SponsorPlacement as Placement,
} from "./api";
import { SponsorBanners } from "./SponsorBanners";
import "./sponsor-design.css";
import { makesBannerPublic } from "./sponsor-carousel";
import { Card, ErrorCard, SkeletonCard } from "./ui";

const LANGUAGES = { en: "English", fa: "Dari", ps: "Pashto" } satisfies Record<Lang, string>;
const languageCodes = Object.keys(LANGUAGES) as Lang[];
const fieldClass = "block min-w-0 space-y-1.5 text-sm font-medium text-brand-ink";
const requirements = [
  { name: "min_days", label: "Full days since first check-in", max: 365 },
  { name: "min_tallies", label: "Tallies created", max: 10_000 },
  { name: "min_active_days", label: "Active days in the last 365", max: 365 },
] as const;

type Editor = { kind: "button" | "rotation" | "eligibility"; placement: Placement };

export function SponsorPlacement() {
  const token = useAdminToken();
  const client = useQueryClient();
  const query = useSponsorPlacement();
  const [language, setLanguage] = useState<Lang>("en");
  const [editor, setEditor] = useState<Editor | null>(null);
  const [notice, setNotice] = useState("");
  const [undo, setUndo] = useState<Placement | null>(null);
  const save = useMutation({
    mutationFn: ({ next }: { next: Placement; message: string; previous?: Placement }) =>
      saveSponsorPlacement(token, next),
    onSuccess: async (saved, { message, previous }) => {
      // The PUT response already includes the updated archive. Prevent a
      // refresh started before this save from replacing it with older data.
      await client.cancelQueries({ queryKey: sponsorPlacementKey(token) });
      client.setQueryData(sponsorPlacementKey(token), saved);
      void client.invalidateQueries({ queryKey: sponsorAnalyticsKey(token) });
      setNotice(message);
      // Undo can only apply to this exact save, even if another admin edits next.
      setUndo(previous ? { ...previous, updated_at: saved.updated_at } : null);
      setEditor(null);
    },
    onError: () => client.invalidateQueries({ queryKey: sponsorPlacementKey(token) }),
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
  const requirementsEnabled = banner.requirements_enabled;
  const eligibility =
    editor?.kind === "eligibility" ? editor.placement.banner.eligibility : banner.eligibility;
  const localized = locales[language];
  const languageName = LANGUAGES[language];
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

  function publish(
    next: Placement,
    message = "Placement settings saved.",
    previous?: Placement,
    onSuccess?: () => void,
  ) {
    if (
      placement &&
      makesBannerPublic(placement, next) &&
      !window.confirm(
        "Make this banner available to everyone who qualifies? People outside your selected accounts could see it, including signed-out users.",
      )
    )
      return;
    setNotice("");
    save.mutate({ next, message, previous }, { onSuccess });
  }

  const error =
    save.error instanceof ConflictError
      ? "Someone changed these settings. Close any open editor and retry with the latest version."
      : save.error?.message;

  return (
    <>
      <div role="group" aria-label="App language" className="ka-segments self-start">
        {languageCodes.map((code) => (
          <button
            key={code}
            type="button"
            aria-pressed={language === code}
            disabled={Boolean(editor) || busy}
            onClick={() => {
              setLanguage(code);
              save.reset();
              setNotice("");
            }}
          >
            {LANGUAGES[code]} <small>{locales[code].slides.length}</small>
          </button>
        ))}
      </div>
      {notice && (
        <div role="status" className="ka-notice ka-promotion-flash" data-tone="plain">
          <span className="min-w-0 flex-1">{notice}</span>
          {undo?.updated_at === placement.updated_at && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={locked}
              onClick={() => publish(undo, "Last banner change undone.")}
            >
              Undo
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Dismiss confirmation"
            className="size-8 shrink-0"
            onClick={() => setNotice("")}
          >
            <svg aria-hidden="true" viewBox="0 0 16 16" stroke="currentColor" strokeWidth="1.5">
              <path d="M3 3l10 10M13 3 3 13" />
            </svg>
          </Button>
        </div>
      )}
      {query.isError ? (
        <ErrorCard
          message={`Couldn’t refresh the home placements. ${query.error.message}`}
          onRetry={() => void query.refetch()}
        />
      ) : null}
      {error && (
        <p role="alert" className="ka-notice" data-tone="problem">
          {error}
        </p>
      )}
      <SponsorBanners
        placement={placement}
        language={language}
        languageName={languageName}
        locked={locked}
        busy={busy}
        error={error}
        reset={() => {
          save.reset();
          setNotice("");
        }}
        onChange={(next, message, onSaved) => publish(next, message, placement, onSaved)}
        onToggle={() =>
          publish(
            { ...placement, banner: { ...banner, enabled: !banner.enabled } },
            banner.enabled
              ? "Banners paused in all languages."
              : "Banners enabled for all languages.",
          )
        }
      />
      <h2 className="mt-2 text-base font-semibold text-brand-ink">Placement settings</h2>
      <Card title="Carousel timing" sub="The same interval applies to all three languages.">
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
          sub={
            requirementsEnabled === false
              ? "Activity minimums are off. Turn requirements back on to apply the saved values."
              : `On updated apps, Kaata checks all three minimums for each app installation. ${
                  requirementsEnabled !== undefined ? "Set a minimum to 0 to remove that requirement. " : ""
                }Gold accounts stay ad-free on updated apps.`
          }
          action={
            editor?.kind !== "eligibility" && (
              <div className="flex flex-wrap gap-2">
                {requirementsEnabled !== undefined && (
                  <Button
                    type="button"
                    role="switch"
                    aria-label="Banner requirements"
                    aria-checked={requirementsEnabled}
                    variant={requirementsEnabled ? "default" : "outline"}
                    disabled={locked}
                    onClick={() =>
                      publish(
                        { ...placement, banner: { ...banner, requirements_enabled: !requirementsEnabled } },
                        requirementsEnabled ? "Banner requirements turned off." : "Banner requirements turned on.",
                      )
                    }
                  >
                    Requirements {requirementsEnabled ? "on" : "off"}
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  disabled={locked}
                  onClick={() => edit("eligibility")}
                >
                  Edit requirements
                </Button>
              </div>
            )
          }
        >
          {editor?.kind === "eligibility" ? (
            <EligibilityEditor
              eligibility={eligibility}
              allowZero={requirementsEnabled !== undefined}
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
                    {eligibility[name] === 0 ? "No minimum" : eligibility[name]}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </Card>
      ) : null}
      <Card
        title="Promotion button"
        sub={`The button opens the proposal form. Visibility applies to all languages and the label applies to ${languageName}.`}
        action={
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
        }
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
      {typeof placement.legacy_enabled === "boolean" && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[15px] font-semibold text-brand-ink">Older app versions</h2>
              <span className="rounded-full bg-brand-faint px-2 py-0.5 text-xs font-medium text-brand-sub">
                {placement.legacy_enabled ? "General ads allowed" : "Ads off"}
              </span>
            </div>
            <Button
              type="button"
              className="h-auto min-h-9 whitespace-normal"
              variant="outline"
              disabled={locked}
              onClick={() =>
                publish(
                  { ...placement, legacy_enabled: !placement.legacy_enabled },
                  placement.legacy_enabled
                    ? "Ads will stop on older versions when they next refresh."
                    : "General ads are allowed on older versions.",
                )
              }
            >
              {placement.legacy_enabled
                ? "Stop ads on older versions"
                : "Allow general ads on older versions"}
            </Button>
          </div>
          <details className="ka-promotion-details mt-2">
            <summary>Who can see these ads?</summary>
            <p className="mt-2 max-w-3xl text-xs leading-5 text-brand-sub">
              Older apps request ads anonymously. When enabled, they follow the global banner and
              promotion button settings. Even Gold accounts and people marked No ads may see general
              ads. Individual banner choices don’t apply. Banners for selected accounts stay hidden.
            </p>
            <p className="mt-2 max-w-3xl text-xs leading-5 text-brand-sub">
              Some older app versions still apply a minimum of 1 when requirements are turned off
              or set to 0.
            </p>
            {placement.supports_app_audience === true && (
              <p className="mt-2 max-w-3xl text-xs leading-5 text-brand-sub">
                Set each banner’s app versions in its editor. When allowed, older apps can see
                banners set to Older apps only or Older and updated apps.
              </p>
            )}
          </details>
        </Card>
      )}
    </>
  );
}

function EligibilityEditor({
  eligibility,
  allowZero,
  busy,
  onCancel,
  onSave,
}: {
  eligibility: SponsorEligibility;
  allowZero: boolean;
  busy: boolean;
  onCancel: () => void;
  onSave: (values: SponsorEligibility) => void;
}) {
  const [draft, setDraft] = useState({
    min_days: String(eligibility.min_days),
    min_tallies: String(eligibility.min_tallies),
    min_active_days: String(eligibility.min_active_days),
  });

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
              min={allowZero ? 0 : 1}
              max={max}
              step={1}
              value={draft[name]}
              onChange={(event) => setDraft({ ...draft, [name]: event.target.value })}
              required
              disabled={busy}
              autoFocus={name === "min_days"}
            />
          </label>
        ))}
      </div>
      <p className="text-sm text-brand-muted">
        An active day is a UTC day when the app reports a tally, customer or share.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>
          Save requirements
        </Button>
        {allowZero && (
          <Button
            type="button"
            variant="outline"
            disabled={busy || requirements.every(({ name }) => draft[name] === "0")}
            onClick={() => setDraft({ min_days: "0", min_tallies: "0", min_active_days: "0" })}
          >
            Clear minimums
          </Button>
        )}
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

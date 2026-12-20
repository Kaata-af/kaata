import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Button } from "../../components/ui/button";
import { BACKEND_URL } from "../../env";
import {
  accountAdsKey,
  ConflictError,
  getAccountAds,
  saveAccountAds,
  sponsorPlacementKey,
  useAdminToken,
  useSponsorPlacement,
  type AccountAds,
  type SponsorPlacement,
} from "./api";
import { ErrorCard } from "./ui";

const MODES = [
  ["default", "Use defaults", "Show the usual banners and promotion button when eligible."],
  ["off", "No ads", "Hide all banners and the promotion button."],
  ["selected", "Selected banners", "Show only the banners you choose. Keep the default button."],
] as const;

export function AdminAccountAds({
  accountID,
  accountName,
}: {
  accountID: string;
  accountName: string;
}) {
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  return (
    <section
      aria-label="Home ads"
      className="min-w-0 space-y-4 rounded-xl border border-brand-border bg-white p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h4 className="text-sm font-semibold text-brand-ink">Home ads</h4>
          <p className="mt-1 text-xs leading-5 text-brand-muted">
            Applies to <bdi className="[overflow-wrap:anywhere]">{accountName}</bdi> while signed in
            on updated apps. Older versions may still show general ads, including on Gold accounts.
          </p>
        </div>
        {!open && (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setSaved(false);
              setOpen(true);
            }}
          >
            Manage ads
          </Button>
        )}
      </div>
      {saved && (
        <p role="status" className="text-xs text-brand-sub">
          Ad settings saved.
        </p>
      )}
      {open && (
        <AccountAdsEditor
          accountID={accountID}
          onClose={(changed) => {
            setSaved(changed);
            setOpen(false);
          }}
        />
      )}
    </section>
  );
}

// A single creative may occur more than once in older carousels. Target the
// saved ID once, regardless of reordering. Account settings only apply on updated apps.
function bannerChoices(placement?: SponsorPlacement) {
  const seen = new Set<string>();
  return (["en", "fa", "ps"] as const).flatMap((locale) => {
    const language = { en: "English", fa: "Dari", ps: "Pashto" }[locale];
    return (placement?.locales?.[locale]?.slides ?? []).flatMap((slide, i) => {
      const id = slide.tracking_id;
      if (slide.app_audience === "legacy" || !id || !/^[0-9a-f]{64}$/.test(id) || seen.has(id))
        return [];
      seen.add(id);
      return [{ id, slide, label: `${language} banner ${i + 1}` }];
    });
  });
}

export function AccountAdsEditor({
  accountID,
  onClose,
}: {
  accountID: string;
  onClose: (changed: boolean) => void;
}) {
  const token = useAdminToken();
  const client = useQueryClient();
  const group = useId();
  const key = accountAdsKey(token, accountID);
  const busy = useIsMutating({ mutationKey: key }) > 0;
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => getAccountAds(token, accountID, signal),
    enabled: !!token,
    staleTime: 0,
  });
  const [draft, setDraft] = useState<AccountAds | null>(null);
  const account = query.data;
  const current = draft ?? account;
  const selected = current?.mode === "selected";
  const placement = useSponsorPlacement(selected);
  const choices = bannerChoices(placement.data);
  const ids = current?.tracking_ids ?? [];
  const active = ids.filter((id) => choices.some((item) => item.id === id));
  const save = useMutation({
    mutationKey: key,
    mutationFn: (next: AccountAds) => saveAccountAds(token, accountID, next),
    retry: false,
    onSuccess: async (next) => {
      await client.cancelQueries({ queryKey: key });
      client.setQueryData(key, next);
      onClose(true);
    },
    onError: () => {
      void client.invalidateQueries({ queryKey: key });
      if (selected) void client.invalidateQueries({ queryKey: sponsorPlacementKey(token) });
    },
  });
  const stale =
    save.error instanceof ConflictError || (!!draft && draft.updated_at !== account?.updated_at);
  const canSave =
    account &&
    current &&
    !busy &&
    !query.isError &&
    !stale &&
    (!selected || (!placement.isError && !!active.length)) &&
    (current.mode !== account.mode ||
      (selected &&
        (active.length !== account.tracking_ids.length ||
          active.some((id) => !account.tracking_ids.includes(id)))));

  return (
    <div className="space-y-3 text-xs leading-5 text-brand-sub">
      {query.isPending && <p role="status">Loading ad settings…</p>}
      {query.isError && (
        <ErrorCard message={query.error.message} onRetry={() => void query.refetch()} />
      )}
      {account?.pro && (
        <p className="rounded-lg bg-brand-ivory p-3 font-medium">
          Gold is active. Updated apps hide all ads until this account returns to the free plan.
        </p>
      )}
      {current && (
        <fieldset disabled={busy || stale || query.isError} className="min-w-0 space-y-3">
          <legend className="sr-only">Ad settings for this account</legend>
          <div className="grid gap-2 md:grid-cols-3">
            {MODES.map(([mode, label, description]) => (
              <label
                key={mode}
                className="flex cursor-pointer items-start gap-2 rounded-lg border border-brand-border p-3 hover:bg-brand-ivory has-[:checked]:border-brand-ink"
              >
                <input
                  type="radio"
                  name={group}
                  value={mode}
                  className="mt-1 size-4 shrink-0 accent-black"
                  checked={current.mode === mode}
                  onChange={() => setDraft({ ...current, mode })}
                />
                <span>
                  <span className="block font-semibold text-brand-ink">{label}</span>
                  {description}
                </span>
              </label>
            ))}
          </div>
          {selected && (
            <>
              <p>
                Choose at least one banner. Languages without a selection show no banners. Global
                pauses and minimum usage requirements still apply. To limit who else sees a banner,
                enable <strong>Selected accounts only</strong> in Sponsorships.
              </p>
              {placement.isPending ? (
                <p role="status">Loading banners…</p>
              ) : placement.isError ? (
                <ErrorCard
                  message={placement.error.message}
                  onRetry={() => void placement.refetch()}
                />
              ) : (
                <>
                  {!placement.data.banner.enabled && <p>Banners are currently paused.</p>}
                  {!choices.length && (
                    <p>
                      Add or restore a banner for updated apps in Sponsorships to make a selection.
                    </p>
                  )}
                  {active.length < ids.length && (
                    <p role="status">
                      Some selections are no longer in a carousel or are limited to older app
                      versions. They will be removed on save.
                    </p>
                  )}
                  <div className="grid min-w-0 gap-2 md:grid-cols-2">
                    {choices.map(({ id, slide, label }) => (
                      <label
                        key={id}
                        className="flex min-w-0 cursor-pointer items-start gap-2 rounded-lg border border-brand-border p-3 hover:bg-brand-ivory has-[:checked]:border-brand-ink"
                      >
                        <input
                          className="mt-1 size-4 shrink-0 accent-black"
                          type="checkbox"
                          checked={ids.includes(id)}
                          onChange={(e) =>
                            setDraft({
                              ...current,
                              tracking_ids: e.currentTarget.checked
                                ? [...ids, id]
                                : ids.filter((item) => item !== id),
                            })
                          }
                        />
                        <span className="min-w-0 flex-1">
                          <span className="font-medium text-brand-ink">
                            {label}
                            {slide.video_url && " · Video"}
                            {slide.selected_only && " · Selected accounts only"}
                          </span>
                          <img
                            alt=""
                            loading="lazy"
                            src={BACKEND_URL + (slide.poster_url ?? slide.image_url)}
                            className="my-1 block max-h-20 w-full rounded bg-brand-ivory object-contain"
                          />
                          <span className="block truncate" title={slide.destination_url}>
                            {slide.destination_url}
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                </>
              )}
            </>
          )}
        </fieldset>
      )}
      {(stale || save.error) && (
        <p role="alert">
          {stale
            ? "Ad settings changed elsewhere. Close and reopen the editor to review the latest settings."
            : save.error?.message}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          disabled={!canSave}
          onClick={() => {
            if (canSave && !client.isMutating({ mutationKey: key }))
              save.mutate({ ...current, tracking_ids: active });
          }}
        >
          {busy ? "Saving…" : "Save ad settings"}
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={() => onClose(false)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

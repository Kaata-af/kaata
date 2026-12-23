import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import {
  ConflictError,
  getGoldSalesContact,
  goldSalesContactKey,
  goldSalesPhone,
  saveGoldSalesContact,
  useAdminToken,
  type GoldSalesContact,
} from "./api";
import { ArrowLeft } from "lucide-react";
import { Card, ErrorCard, Skeleton, PageHeader } from "./ui";

export function GoldSales() {
  const token = useAdminToken();
  const client = useQueryClient();
  const key = goldSalesContactKey(token);
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => getGoldSalesContact(token, signal),
  });
  const [draft, setDraft] = useState<GoldSalesContact | null>(null);
  const save = useMutation({
    mutationFn: (settings: GoldSalesContact) => saveGoldSalesContact(token, settings),
    retry: false,
    onSuccess: async (settings) => {
      await client.cancelQueries({ queryKey: key });
      client.setQueryData(key, settings);
      setDraft(null);
    },
    onError: () => client.invalidateQueries({ queryKey: key }),
  });

  const current = draft ?? query.data;
  const phone = current?.whatsapp_e164.trim() ?? "";
  const message = current?.message.trim() ?? "";
  const phoneValid = goldSalesPhone.test(phone);
  const messageValid = Array.from(message).length <= 500;
  const changed = phone !== query.data?.whatsapp_e164 || message !== query.data?.message;
  const stale =
    save.error instanceof ConflictError || (!!draft && draft.revision !== query.data?.revision);
  const canSave =
    changed && phoneValid && messageValid && !stale && !save.isPending && !query.isError;

  return (
    <div className="max-w-2xl">
      <a className="ka-admin-back" href="#billing">
        <ArrowLeft size={15} /> Gold &amp; billing
      </a>
      <PageHeader
        title="Sales contact"
        description="Choose where customers send WhatsApp requests for Gold invoices."
      />
      <Card>
        {query.isPending && <Skeleton className="h-44" />}
        {query.isError && (
          <ErrorCard message={query.error.message} onRetry={() => void query.refetch()} />
        )}
        {current && (
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (canSave) save.mutate({ ...current, whatsapp_e164: phone, message });
            }}
          >
            <fieldset
              disabled={save.isPending || stale || query.isError}
              className="min-w-0 space-y-4"
            >
              <div>
                <label htmlFor="gold-sales-phone" className="mb-1.5 block text-sm font-medium">
                  WhatsApp sales number
                </label>
                <Input
                  id="gold-sales-phone"
                  type="tel"
                  dir="ltr"
                  required
                  aria-describedby="gold-sales-phone-hint"
                  aria-invalid={!!draft && !phoneValid}
                  value={current.whatsapp_e164}
                  onChange={(event) => setDraft({ ...current, whatsapp_e164: event.target.value })}
                />
                <p id="gold-sales-phone-hint" className="mt-1.5 text-xs text-brand-muted">
                  Use + followed by the country code and number, with no spaces.
                </p>
              </div>
              <div>
                <label htmlFor="gold-sales-message" className="mb-1.5 block text-sm font-medium">
                  Prewritten message for older apps
                </label>
                <textarea
                  id="gold-sales-message"
                  dir="auto"
                  rows={4}
                  className="w-full min-w-0 rounded-md border border-brand-border bg-white px-3 py-2 text-sm text-brand-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                  aria-describedby="gold-sales-message-hint"
                  aria-invalid={!messageValid}
                  value={current.message}
                  onChange={(event) => setDraft({ ...current, message: event.target.value })}
                />
                <p id="gold-sales-message-hint" className="mt-1.5 text-xs text-brand-muted">
                  Only older apps without plan-specific requests use this message. Leave it blank
                  for their local language default. Newer apps include the selected plan, price and
                  purchase or renewal request automatically. Limit 500 characters.
                </p>
              </div>
            </fieldset>
            {stale ? (
              <div className="space-y-2">
                <p role="alert" className="text-sm text-red-700">
                  Gold sales settings changed in another tab or session.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  disabled={query.isFetching}
                  onClick={() => {
                    void query.refetch().then((result) => {
                      if (result.isSuccess) {
                        setDraft(null);
                        save.reset();
                      }
                    });
                  }}
                >
                  Reload current settings
                </Button>
              </div>
            ) : save.isError ? (
              <p role="alert" className="text-sm text-red-700">
                {save.error.message}
              </p>
            ) : save.isSuccess && !draft ? (
              <p role="status" className="text-sm text-brand-sub">
                Gold sales settings saved.
              </p>
            ) : null}
            <Button type="submit" disabled={!canSave}>
              {save.isPending ? "Saving…" : "Save sales settings"}
            </Button>
          </form>
        )}
      </Card>
    </div>
  );
}

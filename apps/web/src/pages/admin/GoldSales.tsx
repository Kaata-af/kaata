import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import {
  ConflictError,
  getGoldSalesContact,
  goldSalesContactKey,
  goldSalesPhone,
  goldSalesTelegramUsername,
  saveGoldSalesContact,
  useAdminToken,
  type GoldSalesContact,
} from "./api";
import { ArrowLeft } from "lucide-react";
import { Card, ErrorCard, Skeleton, PageHeader } from "./ui";

const messages = [
  { field: "message", label: "Gold sales message" },
  { field: "monthly_message", label: "Monthly invoice message" },
  { field: "yearly_message", label: "Yearly invoice message" },
  { field: "help_message", label: "Gold support message" },
] as const;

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
  const destination = current?.destination ?? "website";
  const phone = current?.whatsapp_e164.trim() ?? "";
  const telegram = current?.telegram_username.trim().replace(/^@/, "") ?? "";
  const message = current?.message.trim() ?? "";
  const monthlyMessage = current?.monthly_message.trim() ?? "";
  const yearlyMessage = current?.yearly_message.trim() ?? "";
  const help = current?.help_message.trim() ?? "";
  const phoneValid = goldSalesPhone.test(phone);
  const telegramValid =
    (!telegram && destination !== "telegram") || goldSalesTelegramUsername.test(telegram);
  const messageValid = [message, monthlyMessage, yearlyMessage, help].every(
    (value) => Array.from(value).length <= 500,
  );
  const changed =
    destination !== query.data?.destination ||
    phone !== query.data?.whatsapp_e164 ||
    telegram !== query.data?.telegram_username ||
    message !== query.data?.message ||
    monthlyMessage !== query.data?.monthly_message ||
    yearlyMessage !== query.data?.yearly_message ||
    help !== query.data?.help_message;
  const stale =
    save.error instanceof ConflictError || (!!draft && draft.revision !== query.data?.revision);
  const canSave =
    changed &&
    phoneValid &&
    telegramValid &&
    messageValid &&
    !stale &&
    !save.isPending &&
    !query.isError;

  return (
    <div className="max-w-2xl">
      <a className="ka-admin-back" href="/billing">
        <ArrowLeft size={15} /> Gold &amp; billing
      </a>
      <PageHeader
        title="Sales contact"
        description="Choose where Gold upgrade buttons open and what customers see in their chat drafts."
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
              if (canSave)
                save.mutate({
                  ...current,
                  whatsapp_e164: phone,
                  telegram_username: telegram,
                  message,
                  monthly_message: monthlyMessage,
                  yearly_message: yearlyMessage,
                  help_message: help,
                });
            }}
          >
            <fieldset
              disabled={save.isPending || stale || query.isError}
              className="min-w-0 space-y-4"
            >
              <div>
                <label
                  htmlFor="gold-sales-destination"
                  className="mb-1.5 block text-sm font-medium"
                >
                  Gold upgrade destination
                </label>
                <select
                  id="gold-sales-destination"
                  className="ka-input w-full"
                  aria-describedby="gold-sales-destination-hint"
                  value={destination}
                  onChange={(event) => {
                    const value = event.target.value;
                    if (value === "website" || value === "whatsapp" || value === "telegram")
                      setDraft({ ...current, destination: value });
                  }}
                >
                  <option value="website">Website subscription page</option>
                  <option value="whatsapp">WhatsApp</option>
                  <option value="telegram">Telegram</option>
                </select>
                <p id="gold-sales-destination-hint" className="mt-1.5 text-xs text-brand-muted">
                  Website opens Kaata checkout. Chat links open a draft for the customer to review
                  and send. Selecting Telegram also uses it for Gold sales and support chats.
                </p>
              </div>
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
                <label htmlFor="gold-sales-telegram" className="mb-1.5 block text-sm font-medium">
                  Telegram username
                </label>
                <Input
                  id="gold-sales-telegram"
                  dir="ltr"
                  required={destination === "telegram"}
                  spellCheck={false}
                  autoCapitalize="none"
                  aria-describedby="gold-sales-telegram-hint"
                  aria-invalid={!!draft && !telegramValid}
                  value={current.telegram_username}
                  onChange={(event) =>
                    setDraft({ ...current, telegram_username: event.target.value })
                  }
                />
                <p id="gold-sales-telegram-hint" className="mt-1.5 text-xs text-brand-muted">
                  Enter the public username with or without @. It’s required when Telegram is the
                  destination.
                </p>
              </div>
              {messages.map(({ field, label }) => (
                <div key={field}>
                  <label
                    htmlFor={`gold-sales-${field}`}
                    className="mb-1.5 block text-sm font-medium"
                  >
                    {label}
                  </label>
                  <textarea
                    id={`gold-sales-${field}`}
                    dir="auto"
                    rows={4}
                    className="w-full min-w-0 rounded-md border border-brand-border bg-white px-3 py-2 text-sm text-brand-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                    aria-describedby="gold-sales-message-hint"
                    aria-invalid={Array.from(current[field].trim()).length > 500}
                    value={current[field]}
                    onChange={(event) => setDraft({ ...current, [field]: event.target.value })}
                  />
                </div>
              ))}
              <p id="gold-sales-message-hint" className="text-xs text-brand-muted">
                Blank invoice messages use the Gold sales message. Blank sales and support messages
                use the default in the customer’s language. Each message can be up to 500
                characters.
              </p>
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

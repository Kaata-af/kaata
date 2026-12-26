import { useEffect, useState } from "react";
import { useI18n } from "../../lib/i18n";
import type { WebSession } from "../../lib/web-auth";
import { reviewBillMedia, type BillMediaReview } from "../../lib/web-bill";
import type { WebLedger } from "../../lib/web-ledger";

const copy = {
  en: {
    checking: "Checking for photos and voice notes…",
    include: "Include attachments",
    photos: "Photos",
    voice: "Voice notes",
    warning:
      "Anyone with this link can open these files permanently, even if you delete the originals.",
    failed: "Couldn’t check the attachments.",
    retry: "Try again",
    skip: "Continue without attachments",
    excluded: "This link will leave out all attachments.",
    sendFailed: "Couldn’t create a link with the attachments. Check your connection and try again.",
  },
  fa: {
    checking: "عکس‌ها و پیام‌های صوتی بررسی می‌شوند…",
    include: "پیوست‌ها را در بیل بگنجانید",
    photos: "عکس",
    voice: "پیام صوتی",
    warning:
      "هر کسی که لینک را داشته باشد همیشه می‌تواند این فایل‌ها را باز کند، حتی اگر اصل آن‌ها را حذف کنید.",
    failed: "بررسی پیوست‌ها ممکن نشد.",
    retry: "کوشش دوباره",
    skip: "ادامه بدون پیوست‌ها",
    excluded: "این لینک بدون پیوست ساخته می‌شود.",
    sendFailed:
      "ساخت لینک همراه با پیوست‌ها ممکن نشد. اتصال انترنت را بررسی کنید و دوباره کوشش کنید.",
  },
  ps: {
    checking: "انځورونه او غږیز پیغامونه کتل کېږي…",
    include: "ضمیمې په بل کې شاملې کړئ",
    photos: "انځورونه",
    voice: "غږیز پیغامونه",
    warning: "هر څوک چې دا لینک لري دا فایلونه تل پرانیستلی شي، که څه هم اصلي فایلونه ړنګ کړئ.",
    failed: "ضمیمې ونه کتل شوې.",
    retry: "بیا هڅه وکړئ",
    skip: "له ضمیمو پرته دوام ورکړئ",
    excluded: "دا لینک به له ضمیمو پرته جوړ شي.",
    sendFailed: "له ضمیمو سره لینک جوړ نشو. انټرنېټ وګورئ او بیا هڅه وکړئ.",
  },
};

/** Only active while a permanent-link review is open. Never persist this choice. */
export function useBillMediaChoice(
  session: WebSession | undefined,
  ledger: WebLedger | undefined,
  personID: string,
  enabled: boolean,
) {
  const { lang } = useI18n();
  const c = copy[lang];
  const [result, setResult] = useState<BillMediaReview | "failed" | null>(null);
  const [include, setInclude] = useState(true);
  const [retry, setRetry] = useState(0);
  const active = enabled && !!ledger && !!session;

  useEffect(() => {
    setInclude(true);
    setResult(null);
    if (!active) return;
    const controller = new AbortController();
    void reviewBillMedia(session, ledger, personID, controller.signal).then(
      (review) => {
        if (!controller.signal.aborted) setResult(review);
      },
      () => {
        if (!controller.signal.aborted) setResult("failed");
      },
    );
    return () => controller.abort();
  }, [session, ledger, personID, active, retry]);

  const media = active && include && result && result !== "failed" ? result : undefined;
  return {
    media,
    blocked: active && include && !media,
    sendFailed: c.sendFailed,
    control: active ? (
      <BillMediaChoice
        result={result}
        include={include}
        onChange={setInclude}
        onRetry={() => {
          setResult(null);
          setInclude(true);
          setRetry((value) => value + 1);
        }}
      />
    ) : null,
  };
}

export function BillMediaChoice({
  result,
  include,
  onChange,
  onRetry,
}: {
  result: BillMediaReview | "failed" | null;
  include: boolean;
  onChange: (value: boolean) => void;
  onRetry: () => void;
}) {
  const { lang } = useI18n();
  const c = copy[lang];
  if (!result)
    return (
      <p role="status" className="workspace-dialog-description">
        {c.checking}
      </p>
    );
  if (result === "failed") {
    return (
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <p role="alert" className="w-full">
          {include ? c.failed : c.excluded}
        </p>
        <button type="button" className="workspace-inline-link" onClick={onRetry}>
          {c.retry}
        </button>
        {include && (
          <button type="button" className="workspace-inline-link" onClick={() => onChange(false)}>
            {c.skip}
          </button>
        )}
      </div>
    );
  }
  if (!result.files.length) return null;
  const images = result.files.filter((file) => file.kind === "image").length;
  const voice = result.files.length - images;
  const count = new Intl.NumberFormat(lang);
  return (
    <div className="rounded-xl bg-[var(--neutral-50)] px-3 py-2">
      <label className="workspace-group-check">
        <input
          type="checkbox"
          checked={include}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span>
          <b className="block font-semibold">{c.include}</b>
          {[
            images && c.photos + " " + count.format(images),
            voice && c.voice + " " + count.format(voice),
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </label>
      <p className="text-xs leading-relaxed text-[color:var(--neutral-600)]">
        {include ? c.warning : c.excluded}
      </p>
    </div>
  );
}

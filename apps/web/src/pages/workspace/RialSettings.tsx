import { ArrowDown, ArrowUp } from "lucide-react";
import { Button } from "./WorkspaceUI";
import { useEffect, useState } from "react";
import { useI18n } from "../../lib/i18n";
import type { WebLedger } from "../../lib/web-ledger";
import { hasUnsent, pendingSwitch, reviewRial, saveRial, unusedPhones, type RialPreview } from "../../lib/web-rial";
import { otherUnit } from "../../../../mobile/lib/rial-toman";
import "./RialSettings.css";

const words = {
  fa: {
    title: "ریال و تومان", rule: "هر 10 ریال برابر با 1 تومان است و ما همه مبلغ‌ها را یک‌جا تبدیل می‌کنیم.",
    collect: "طلب شما", pay: "بدهی شما", IRR: "ریال", IRT: "تومان",
    convert: "تبدیل به تومان", back: "برگشت به ریال", confirm: "تأیید", cancel: "لغو", retry: "بررسی دوباره",
    phone: "تلفون", update: "کاتا را به‌روز کنید.", sync: "کاتا را با اینترنت باز کنید.",
    iphone: "هنوز در آیفون نمی‌شود این تغییر را انجام داد.",
    unused: "تلفون‌هایی را که دیگر استفاده نمی‌شوند یا از حساب بیرون شده‌اند، در نظر نمی‌گیریم.",
    offline: "به اینترنت وصل شوید.", failed: "هنوز معلوم نیست که تغییر ثبت شده یا نه.",
    checkFailed: "بررسی نشد. دوباره کوشش کنید.", more: "مورد دیگر",
    shared: "حساب مشترک این مشتری مانع تبدیل کاتا می‌شود.",
    fraction: "این مبلغ به بیشتر از دو رقم اعشار نیاز دارد. مبلغ را بررسی کنید.",
    opposite: "در یک واحد طلب و در دیگری بدهی دارید. حساب این مشتری را بررسی کنید.",
    exchange: "دو طرف این تبدیل هم‌واحد می‌شوند.", policy: "حد اعتبار یا هشدارهای این مشتری را بررسی کنید.",
    collision: "دو سابقه با هم تداخل دارند. شمارش پول نقد یا حد اعتبار را بررسی کنید.",
    stock: "قیمت و تعداد کالا را بررسی کنید.", link: "ثبت مرتبط را بررسی کنید.",
    bill: "جمع سطرهای بل با مبلغ بل برابر نیست.", range: "مبلغ از حد مجاز بیشتر است.",
    settled: "این تغییر روی دورهٔ تصفیه‌شده اثر دارد.", proof: "جمع مبلغ‌ها برابر نشد.",
    owner: "فقط صاحب کاتا می‌تواند این تغییر را ثبت کند.", empty: "مبلغی برای تبدیل نیست.",
    pending: "ابتدا ثبت‌های فرستاده‌نشده را بررسی و همگام کنید.",
  },
  en: {
    title: "Rial and Toman", rule: "10 Rial = 1 Toman, and all amounts change at once.",
    collect: "To collect", pay: "To pay", IRR: "Rial", IRT: "Toman",
    convert: "Change to Toman", back: "Change back to Rial", confirm: "Confirm", cancel: "Cancel", retry: "Check again",
    phone: "Phone", update: "Update Kaata.", sync: "Open Kaata with internet.",
    iphone: "This change isn’t available on iPhones yet.",
    unused: "Unused and signed-out phones don’t count.",
    offline: "Connect to the internet.", failed: "We can’t tell yet if the change went through.",
    checkFailed: "Couldn't check. Try again.", more: "more",
    shared: "This customer's shared account prevents conversion.",
    fraction: "This amount needs more than two decimal places. Check the record.",
    opposite: "There is a balance on each side. Review this customer.",
    exchange: "Both sides of this exchange would have the same unit.", policy: "Review credit limits or alerts.",
    collision: "Check for conflicting cash counts or credit limits.", stock: "Check stock and prices.",
    link: "Check the linked record.", bill: "The lines do not add up to the bill total.",
    range: "This amount exceeds the limit.", settled: "This would change a settled period.",
    proof: "The totals do not match.", owner: "Only the owner can confirm.", empty: "There is nothing to convert.",
    pending: "Review and sync unsent work first.",
  },
  // Pashto needs a native speaker's review, especially settlement and alert wording.
  ps: {
    title: "ریال او تومان", rule: "10 ریاله له 1 تومان سره برابر دي او ټولې پیسې په یو ځل بدلېږي.",
    collect: "اخیستل", pay: "ورکول", IRR: "ریال", IRT: "تومان",
    convert: "په تومان بدل کړئ", back: "بېرته په ریال بدل کړئ", confirm: "تایید", cancel: "لغوه", retry: "بیا وګورئ",
    phone: "موبایل", update: "کاټه تازه کړئ.", sync: "کاټه له انټرنېټ سره پرانیزئ.",
    iphone: "دا بدلون لا په آیفون کې نه شي کېدای.",
    unused: "هغه موبایلونه نه حسابوو چې نه کارېږي یا له حسابه وتلي دي.",
    offline: "له انټرنېټ سره وصل شئ.", failed: "لا معلومه نه ده چې بدلون ثبت شوی که نه.",
    checkFailed: "کتنه ونه شوه. بیا هڅه وکړئ.", more: "نور",
    shared: "دا پېرودونکی ګډ حساب لري. ټوله کاټه نشي بدلېدای.", fraction: "دا اندازه له دوو ډېرو اعشاري ځایونو ته اړتیا لري.",
    opposite: "د دې پېرودونکي حساب دواړو خواوو ته بیلانس لري.", exchange: "دواړه خواوې یو واحد کېږي.",
    policy: "د پور حد او خبرتیاوې وګورئ.", collision: "د نغدو پیسو شمېر یا د پور حد وګورئ.", stock: "بیه او شمېر وګورئ.",
    link: "اړوند ثبت وګورئ.", bill: "د بل ټول مبلغ سم نه دی.", range: "مبلغ له حده اوړي.", settled: "تصفیه شوې دوره بدلېږي.",
    proof: "مبلغونه برابر نه دي.", owner: "یوازې د کاټه خاوند یې تاییدولای شي.", empty: "د بدلولو لپاره مبلغ نشته.",
    pending: "لومړی نالېږل شوي ثبتونه ولېږئ.",
  },
};

function money(raw: string, code: string) {
  const places = code === "IRR" ? 2 : 3;
  const digits = raw.padStart(places + 1, "0");
  const fraction = digits.slice(-places).replace(/0+$/, "");
  const whole = BigInt(digits.slice(0, -places)).toLocaleString("en-US");
  return whole + (fraction ? "." + fraction : "");
}

const blockerLimit = 20;

export function RialPreviewDetails({ lang, preview, blocks, vault }: {
  lang: keyof typeof words; preview: RialPreview; blocks: RialPreview["blocks"]; vault: string;
}) {
  const c = words[lang];
  const source = preview.change.from;
  const target = otherUnit(source) as "IRR" | "IRT";
  const issues = blocks.filter(b => b.reason !== "phone");
  return <>
    {(["collect", "pay"] as const).map(key => {
      const amount = (code: typeof source) => <bdi dir="ltr"><strong>{money(preview.before[key] ?? "0", code)}</strong> <small>{c[code]}</small></bdi>;
      return <div key={key} className={"rial-total " + key}>
        <span>{key === "collect" ? <ArrowDown aria-hidden /> : <ArrowUp aria-hidden />}{c[key]}</span>
        <div dir="ltr">{amount(source)} = {amount(target)}</div>
      </div>;
    })}
    {unusedPhones(preview) && <p>{c.unused}</p>}
    {!!blocks.length && <ul role="alert">
      {preview.phones?.map(({name, model, status}, i) =>
        (status === "update" || status === "sync" || status === "iphone") &&
        <li key={i}>{name && <><bdi>{name}</bdi>{lang === "en" ? "’s " : "، "}</>}
          <bdi>{model || c.phone}</bdi>: {c[status]}</li>)}
      {issues.slice(0, blockerLimit).map(({id, reason}, i) => {
        const name = preview.names?.[id] ?? preview.names?.[id.split("/").slice(0,3).join("/")];
        return <li key={id + i}>{id && id !== vault && <><bdi>{name || id}</bdi>: </>}
          {c[reason as keyof typeof c] ?? c.proof}</li>;
      })}
      {issues.length > blockerLimit && <li>{(issues.length - blockerLimit).toLocaleString("en-US")} {c.more}</li>}
    </ul>}
  </>;
}

export function RialSettings({ ledger, online, refresh }: {
  ledger: WebLedger; online: boolean; refresh: () => Promise<void>;
}) {
  const { lang } = useI18n();
  const c = words[lang];
  const [from, setFrom] = useState<"IRR" | "IRT" | null>(null);
  const [review, setReview] = useState<RialPreview | "loading" | "failed" | "retry">("loading");
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!from || busy) return;
    const abort = new AbortController();
    setReview("loading");
    try {
      if (pendingSwitch(ledger)) { setReview("retry"); return; }
      void reviewRial(ledger, from, abort.signal).then(value => {
        if (!abort.signal.aborted) setReview(value);
      }).catch(() => { if (!abort.signal.aborted) setReview("failed"); });
    } catch { setReview("failed"); }
    return () => abort.abort();
  }, [ledger.vault_id, ledger.rial_version, from, reload]);

  if (ledger.role !== "owner") return null;
  const preview = from && typeof review === "object" ? review : null;
  const blocks = preview ? [...preview.blocks] : [];
  if (preview && hasUnsent(ledger)) blocks.push({ id: "", reason: "pending" });
  const back = !!ledger.rial_version && !ledger.enabled_currencies.includes("IRR");
  const both = !!ledger.rial_version && !back && ledger.enabled_currencies.includes("IRT");
  async function confirm() {
    if (busy) return;
    if (review !== "retry" && (!preview || blocks.length)) { setReload(x => x + 1); return; }
    setBusy(true);
    try {
      await saveRial(ledger, preview);
      await refresh();
      setReview("loading");
      setFrom(null);
    } catch {
      try { setReview(pendingSwitch(ledger) ? "retry" : "failed"); } catch { setReview("failed"); }
    } finally { setBusy(false); }
  }
  const waiting = busy || (from && review === "loading");
  return <section className="settings-card rial-settings">
    <div className="settings-card-body">
      <h2>{c.title}</h2>
      {!from ? <p>{c.rule}</p> : preview ?
        <RialPreviewDetails lang={lang} preview={preview} blocks={blocks} vault={ledger.vault_id} /> :
        review !== "loading" && <p role="alert">{review === "retry" ? c.failed : c.checkFailed}</p>}
      {!online && <p role="status">{c.offline}</p>}
    </div>
    <div className="settings-card-footer" dir="ltr">
      {from ? <Button type="button" disabled={busy} onClick={() => { setFrom(null); setReview("loading"); }}>{c.cancel}</Button> :
        both && <Button type="button" disabled={!online} onClick={() => setFrom("IRT")}>{c.back}</Button>}
      <Button type="button" variant="brand" disabled={!online || !!waiting}
        onClick={() => from ? void confirm() : setFrom(back ? "IRT" : "IRR")}>
        {waiting && <span className="workspace-spinner" />}
        {!from ? back ? c.back : c.convert : blocks.length || review === "failed" || review === "retry" ? c.retry : c.confirm}
      </Button>
    </div>
  </section>;
}

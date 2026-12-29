import { useEffect, useState } from "react";
import { useI18n } from "../../lib/i18n";
import type { WebLedger } from "../../lib/web-ledger";
import { hasUnsent, pendingSwitch, reviewRial, saveRial, type RialPreview } from "../../lib/web-rial";
import { otherUnit } from "../../../../mobile/lib/rial-toman";
import "./RialSettings.css";

const words = {
  fa: {
    title: "ریال و تومان", rule: "هر 10 ریال برابر با 1 تومان است. نرخ بازار دخیل نیست.",
    open: "دیدن تغییرات", close: "بستن", entries: "ثبت", customers: "مشتری", records: "مورد دیگر",
    collect: "طلب شما", pay: "بدهی شما", IRR: "ریال", IRT: "تومان",
    convert: "تبدیل همه به تومان", back: "تبدیل همه به ریال", undo: "برگرداندن تغییر",
    undoHint: "تا پیش از ثبت مبلغ تازه یا تغییر تنظیمات، می‌توانید این تغییر را برگردانید.",
    backHint: "همهٔ مبلغ‌های تومان، از جمله ثبت‌های تازه، به ریال تبدیل می‌شوند.",
    saved: "واحد پول تغییر کرد.", wait: "در حال بررسی…", retry: "بررسی دوباره",
    failed: "نتیجه روشن نیست. دوباره بررسی کنید.", blocked: "پیش از تبدیل این موارد را بررسی کنید.",
    phone: "کاتا را در تلفون‌ها به‌روز یا همگام کنید.",
    warning: "بعد از تبدیل، این کاتا تا نسخهٔ تازهٔ برنامه فقط در وب باز می‌شود.",
    syncFirst: "پیش از تبدیل، کاتا را با اینترنت در همهٔ تلفون‌ها باز کنید تا همهٔ ثبت‌ها فرستاده شوند.",
    signed_out: "از حساب خارج شده", before_switch: "تلفون هنوز واحد قبلی را دارد.",
    update: "کاتا را به نسخهٔ {version} یا تازه‌تر به‌روز کنید.", sync: "همگام‌سازی کنید و دوباره بررسی کنید.",
    ready: "آماده", unused: "بیش از 90 روز استفاده نشده", unknown: "نامعلوم", last: "آخرین همگام‌سازی",
    retired: "تأیید می‌کنم که دیگر از تلفون‌های غیرفعال یا خارج‌شده از حساب استفاده نمی‌شود.",
    closed: "تبدیل برای تلفون‌ها هنوز فعال نیست.",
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
    title: "Rial and Toman", rule: "10 Rial always equals 1 Toman. Market rates do not apply.",
    open: "Preview changes", close: "Close", entries: "entries", customers: "customers", records: "other records",
    collect: "To collect", pay: "To pay", IRR: "Rial", IRT: "Toman", convert: "Convert all to Toman",
    back: "Convert all to Rial", undo: "Undo conversion", undoHint: "Undo is available until the next financial or settings change.",
    backHint: "All Toman amounts will change to Rial, including new entries.",
    saved: "Currency changed.", wait: "Checking…", retry: "Check again", failed: "The result is uncertain. Check again.",
    blocked: "Review these items before converting.", phone: "Update or sync the listed phones.",
    warning: "After conversion, this kaata will open only on the web until the next app version.",
    syncFirst: "Before converting, open Kaata on every phone with internet and let all work sync.",
    signed_out: "Signed out", before_switch: "Still using the previous currency.",
    update: "Update Kaata to {version} or newer.", sync: "Sync and check again.", ready: "Ready",
    unused: "No activity for 90 days", unknown: "Unknown", last: "Last sync",
    retired: "I confirm that the inactive or signed-out phones are no longer used.",
    closed: "Conversion for phones is not available yet.",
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
    title: "ریال او تومان", rule: "10 ریاله تل له 1 تومان سره برابر دي. د بازار نرخ نه کارېږي.",
    open: "بدلونونه وګورئ", close: "تړل", entries: "ثبتونه", customers: "پېرودونکي", records: "نور توکي",
    collect: "اخیستل", pay: "ورکول", IRR: "ریال", IRT: "تومان", convert: "ټول په تومان بدل کړئ",
    back: "ټول په ریال بدل کړئ", undo: "بدلون بېرته واخلئ", undoHint: "تر بل مالي ثبت یا د امستنو تر بدلون پورې دا بدلون بېرته اخیستلای شئ.",
    backHint: "ټول تومان، د نویو ثبتونو په ګډون، په ریال بدلېږي.",
    saved: "د پیسو واحد بدل شو.", wait: "کتل کېږي…", retry: "بیا وګورئ", failed: "پایله روښانه نه ده. بیا وګورئ.",
    warning: "له بدلولو وروسته دا کاټه د اپ تر نوې نسخې پورې یوازې په وېب کې خلاصېږي.",
    syncFirst: "تر بدلولو مخکې په ټولو موبایلونو کې کاټه له انټرنېټ سره پرانیزئ او ټول ثبتونه ولېږئ.",
    signed_out: "له حسابه وتلی", before_switch: "موبایل لا پخوانی واحد کاروي.",
    update: "کاټه {version} یا نوې نسخې ته تازه کړئ.", sync: "ثبتونه ولېږئ او بیا یې وګورئ.",
    ready: "چمتو", unused: "له 90 ورځو راهیسې نه دی کارول شوی", unknown: "ناڅرګند", last: "وروستۍ همغږي",
    retired: "تاییدوم چې غیر فعال یا له حسابه وتلي موبایلونه نور نه کارول کېږي.",
    closed: "په موبایلونو کې بدلون لا فعال نه دی.",
    checkFailed: "کتنه ونه شوه. بیا هڅه وکړئ.", more: "نور",
    blocked: "دا توکي وګورئ.", phone: "په موبایلونو کې کاټه تازه یا همغږې کړئ.",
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

export function RialPreviewDetails({ lang, preview, blocks, vault, undo }: {
  lang: keyof typeof words;
  preview: RialPreview;
  blocks: RialPreview["blocks"];
  vault: string;
  undo: boolean;
}) {
  const c = words[lang];
  if (preview.phones_closed) return <p role="status">{c.closed}</p>;
  const source = preview.change.from;
  const target = otherUnit(source) as "IRR" | "IRT";
  return <>
    <p>{preview.entries.toLocaleString("en-US")} {c.entries} · {preview.customers.toLocaleString("en-US")} {c.customers}
      {!!preview.records && <> · {preview.records.toLocaleString("en-US")} {c.records}</>}</p>
    {(["collect", "pay"] as const).map(key => {
      const value = preview.before[key] ?? "0";
      return <div key={key} className={"rial-total " + key}>
        <span>{c[key]}</span>
        <strong dir="ltr"><bdi dir="ltr">{money(value, source)} {c[source]}</bdi> = <bdi dir="ltr">{money(value, target)} {c[target]}</bdi></strong>
      </div>;
    })}
    {preview.phones_enabled ? <p>{c.syncFirst}</p> : !undo && <p>{c.warning}</p>}
    {preview.phones_enabled && !!preview.phones?.length && <ul>{preview.phones.map((phone,i) => (
      <li key={i}>
        <bdi>{phone.name || c.unknown}</bdi> · <bdi>{phone.model || c.unknown}</bdi> · <bdi dir="ltr">{phone.version || c.unknown}</bdi>
        <br />{c.last} · <bdi dir="ltr">{phone.last_sync ? new Date(phone.last_sync).toLocaleString("en-GB", {dateStyle:"short",timeStyle:"short"}) : c.unknown}</bdi>
        <br />{c[phone.status].replace("{version}",preview.minimum_phone || c.unknown)}
      </li>
    ))}</ul>}
    {blocks.length > 0 ? <div role="alert">
      <p>{c.blocked}</p>
      <ul>{blocks.slice(0, blockerLimit).map(({id, reason}, i) => {
        const name = preview.names?.[id] ?? preview.names?.[id.split("/").slice(0,3).join("/")];
        return <li key={i}>{id && id !== vault && <><bdi>{name || id}</bdi>{" · "}</>}
          {c[reason as keyof typeof c] ?? c.proof}</li>;
      })}</ul>
      {blocks.length > blockerLimit && <p>{(blocks.length - blockerLimit).toLocaleString("en-US")} {c.more}</p>}
    </div> : <>
      <p>{source === "IRT" && !undo ? c.backHint : c.undoHint}</p>
    </>}
  </>;
}

export function RialSettings({ ledger, online, refresh }: {
  ledger: WebLedger; online: boolean; refresh: () => Promise<void>;
}) {
  const { lang } = useI18n();
  const c = words[lang];
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<RialPreview | null>(null);
  const [undo, setUndo] = useState(false);
  const [reload, setReload] = useState(0);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(false);
  const [saved, setSaved] = useState(false);
  const [unused, setUnused] = useState(false);
  const needsAck = preview?.phones_enabled && preview.phones?.some(p => p.status === "unused" || p.status === "signed_out");
  const [busy, setBusy] = useState(false);
  const from = ledger.rial_version && !ledger.enabled_currencies.includes("IRR") ? "IRT" : "IRR";
  useEffect(() => {
    if (!open) return;
    const abort = new AbortController();
    setPreview(null);
    setUnused(false);
    setError(false);
    try {
      if (pendingSwitch(ledger)) { setRetry(true); setError(true); return; }
      setRetry(false);
      void reviewRial(ledger, from, undo, abort.signal).then(value => {
        if (!abort.signal.aborted) setPreview(value);
      }).catch(() => { if (!abort.signal.aborted) setError(true); });
    } catch { setError(true); }
    return () => abort.abort();
  }, [ledger.vault_id, ledger.rial_version, from, open, undo, reload]);

  async function confirm() {
    if (busy) return;
    setBusy(true);
    try {
      await saveRial(ledger, preview, unused);
      setSaved(true);
      setRetry(false);
      setUndo(false);
      setPreview(null);
      await refresh();
      setReload(x => x + 1);
    } catch {
      setError(true);
      setPreview(null);
      try { setRetry(!!pendingSwitch(ledger)); } catch { setRetry(false); }
    } finally { setBusy(false); }
  }
  const blocks = preview ? [...preview.blocks] : [];
  if (open && hasUnsent(ledger)) blocks.push({ id: "", reason: "pending" });
  return (
    <section className="settings-card rial-settings">
      <div className="settings-card-body">
        <h2>{c.title}</h2>
        <p>{c.rule}</p>
        {saved && <p role="status">{c.saved}</p>}
        {open && (error ? <p role="alert">{retry ? c.failed : c.checkFailed}</p> : !preview ? <p role="status">{c.wait}</p> :
          <RialPreviewDetails lang={lang} preview={preview} blocks={blocks} vault={ledger.vault_id} undo={undo} />)}
        {open && needsAck && !blocks.length && <label>
          <input type="checkbox" checked={unused} disabled={busy} onChange={e => setUnused(e.target.checked)} /> {c.retired}
        </label>}
      </div>
      <div className="settings-card-footer">
        {open && !error && preview && <button className="workspace-button" type="button" disabled={busy || !online}
          onClick={() => setReload(x => x + 1)}>{c.retry}</button>}
        <button className="workspace-button" type="button" disabled={busy || (!online && !open)}
          onClick={() => {setOpen(!open);setUndo(false);setSaved(false);}}>{open ? c.close : c.open}</button>
        {open && error && <button className="workspace-button" type="button" disabled={!online || busy}
          onClick={() => retry ? void confirm() : (setUndo(false),setReload(x=>x+1))}>{c.retry}</button>}
        {open && preview?.can_undo && !preview.phones_closed && !undo && ledger.role === "owner" &&
          <button type="button" className="workspace-button" disabled={busy} onClick={() => setUndo(true)}>{c.undo}</button>}
        {open && preview && !preview.phones_closed && !blocks.length && ledger.role === "owner" &&
          <button type="button" className="workspace-button primary" disabled={busy || !online || (!!needsAck && !unused)} onClick={() => void confirm()}>
            {busy ? c.wait : undo ? c.undo : preview.change.from === "IRR" ? c.convert : c.back}
          </button>}
      </div>
    </section>
  );
}

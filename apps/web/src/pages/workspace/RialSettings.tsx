import { ArrowDown, ArrowUp } from "lucide-react";
import { Button } from "./WorkspaceUI";
import { useEffect, useState } from "react";
import { useI18n } from "../../lib/i18n";
import type { WebLedger } from "../../lib/web-ledger";
import { hasUnsent, pendingSwitch, reviewRial, saveRial } from "../../lib/web-rial";
import { rialWords as words, rialMoney as money, unusedPhones, type RialPreview } from "../../../../mobile/lib/rial-switch";
import { otherUnit } from "../../../../mobile/lib/rial-toman";
import "./RialSettings.css";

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

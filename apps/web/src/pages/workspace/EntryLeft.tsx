import { useI18n, type Lang } from "../../lib/i18n";
import { money } from "./model";

const copies: Record<Lang, { theyOwe: string; youOwe: string; settled: string }> = {
  en: { theyOwe: "They owe {amount}", youOwe: "You owe {amount}", settled: "Settled" },
  fa: { theyOwe: "باقی طلب {amount}", youOwe: "باقی بدهی {amount}", settled: "تصفیه" },
  ps: { theyOwe: "پاتې طلب {amount}", youOwe: "پاتې پور {amount}", settled: "تصفیه" },
};

/** What was left on the account after this entry, in cents. */
export function EntryLeft({ minor }: { minor: number | undefined }) {
  const { lang } = useI18n();
  const c = copies[lang];
  if (minor === undefined) return null;
  const [before, after] = (minor > 0 ? c.theyOwe : c.youOwe).split("{amount}");
  return (
    <span className="entry-history-left">
      {minor === 0 ? (
        c.settled
      ) : (
        <>
          {before}
          <bdi dir="ltr">{money(BigInt(minor))}</bdi>
          {after}
        </>
      )}
    </span>
  );
}

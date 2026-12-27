import { useFocusEffect } from "expo-router";
import { useCallback } from "react";
import { AppState, Text } from "react-native";
import { colors } from "../lib/colors";
import { getCurrencyLabel, useCurrency } from "../lib/currency";
import { bidiIsolate, useIsRTL } from "../lib/direction";
import { formatAmount, formatRelative } from "../lib/format";
import { faDigits } from "../lib/jalali";
import { fromMinorUnits } from "../lib/money";
import { applyForUnchangedLocalSession, captureCurrentSession } from "../lib/auth";
import {
  type CreditRefusal,
  fetchCreditRefusals,
  refreshCreditPolicies,
  relationshipForCredit,
} from "../lib/credit-limits";
import {
  creditScope,
  NO_DETAIL,
  readCreditDetail,
  type CreditDetail,
} from "../lib/customer-credit";
import { getActiveVaultIdSyncMaybe } from "../lib/db-tx";
import { fonts } from "../lib/fonts";
import { t } from "../lib/i18n";
import { useLastAnswer } from "../lib/last-answer";
import { onLedgerApplied } from "../lib/ledger-events";
import { onTabApplied } from "../lib/tabs/events";
import { onCreditPoliciesChanged } from "../lib/credit-policy-events";
import type { CreditStatus } from "../lib/credit-policy";

export type { CreditStatus } from "../lib/credit-policy";
const STATUS_LABEL = {
  near: "credit.statusNear",
  reached: "credit.statusReached",
  over: "credit.statusOver",
} as const;
const NO_REFUSALS: CreditRefusal[] = [];

export function useCreditStatus(
  personId: string,
  vaultId: string | null,
  currency?: string,
): CreditStatus {
  const selected = useCurrency();
  return useCreditDetail(personId, vaultId, currency ?? selected).status;
}

/** The status plus the cap in force and the exposure against it (minor
 *  units), so every role, clerks included, can see how much credit is left. */
function useCreditDetail(personId: string, vaultId: string | null, currency: string): CreditDetail {
  // The last answer stays while it is read again, so the line never leaves the card
  // and comes back.
  const [detail, setDetail] = useLastAnswer(
    "credit",
    creditScope(personId, vaultId, currency),
    NO_DETAIL,
  );
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      let generation = 0;
      async function load(refresh = false) {
        const request = ++generation;
        if (!vaultId || getActiveVaultIdSyncMaybe() !== vaultId) return;
        const session = await captureCurrentSession();
        if (refresh) await refreshCreditPolicies(vaultId, session).catch(() => undefined);
        // An amount that can't be worked out now is left out, never shown as it was.
        const next = await readCreditDetail(personId, vaultId, currency).catch(() => NO_DETAIL);
        await applyForUnchangedLocalSession(session, async () => {
          if (alive && request === generation && getActiveVaultIdSyncMaybe() === vaultId)
            setDetail(next);
        }).catch(() => undefined);
      }
      // Paint from this phone's cached policy first, then refresh it: the
      // label used to vanish on every visit until the network answered
      // (up to 10 s, audit #24).
      void load(false)
        .then(() => load(true))
        .catch(() => undefined);
      const ledger = onLedgerApplied((eventVaultId) => {
        if (eventVaultId === vaultId) void load().catch(() => undefined);
      });
      const tabs = onTabApplied((e) => {
        if (e.vaultId === vaultId) void load().catch(() => undefined);
      });
      const policies = onCreditPoliciesChanged((changedVault) => {
        if (changedVault === vaultId) void load().catch(() => undefined);
      });
      const app = AppState.addEventListener("change", (s) => {
        if (s === "active") void load(true).catch(() => undefined);
      });
      return () => {
        alive = false;
        generation++;
        ledger();
        tabs();
        policies();
        app.remove();
      };
    }, [personId, vaultId, currency, setDetail]),
  );
  return detail;
}
function CreditStatusText({ status }: { status: CreditStatus }) {
  return status === "none" ? null : (
    <Text
      style={{
        fontFamily: fonts.sansRegular,
        fontSize: 12,
        color: status === "over" ? colors.danger : colors.reviewPending,
      }}
    >
      {t(STATUS_LABEL[status])}
    </Text>
  );
}
/** Owner/manager only (the server answers no one else): what the limit
 *  stopped for this customer in the last 30 days, newest first. */
function useCustomerRefusals(
  personId: string,
  vaultId: string | null,
  currency: string,
): CreditRefusal[] {
  const [rows, setRows] = useLastAnswer(
    "refusals",
    creditScope(personId, vaultId, currency),
    NO_REFUSALS,
  );
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      void (async () => {
        if (!vaultId || getActiveVaultIdSyncMaybe() !== vaultId) return;
        const session = await captureCurrentSession();
        const all = await fetchCreditRefusals(vaultId, session, currency);
        if (all.length === 0) {
          if (alive) setRows(NO_REFUSALS);
          return;
        }
        const rel = await relationshipForCredit(personId, vaultId);
        await applyForUnchangedLocalSession(session, async () => {
          if (alive && getActiveVaultIdSyncMaybe() === vaultId)
            setRows(
              all.filter(
                (r) => r.relationship_id === rel && (!r.currency || r.currency === currency),
              ),
            );
        });
      })().catch(() => undefined);
      return () => {
        alive = false;
      };
    }, [personId, vaultId, currency, setRows]),
  );
  return rows;
}
function CreditRefusalsText({
  personId,
  vaultId,
  currency,
}: {
  personId: string;
  vaultId: string | null;
  currency: string;
}) {
  const rows = useCustomerRefusals(personId, vaultId, currency);
  const isRTL = useIsRTL();
  if (rows.length === 0) return null;
  const latest = rows[0];
  const amount = `${formatAmount(fromMinorUnits(latest.amount_minor))} ${getCurrencyLabel(latest.currency ?? currency)}`;
  const params = {
    name: latest.actor_name.trim() || t("credit.refusalSomeone"),
    what: `${t(latest.type === "debt" ? "person.action.iGave" : "person.action.iReceived")} ${bidiIsolate(amount)}`,
    when: formatRelative(latest.refused_at_ms),
    count: isRTL ? faDigits(String(rows.length)) : rows.length,
  };
  return (
    <Text
      style={{
        fontFamily: fonts.sansRegular,
        fontSize: 12,
        color: colors.textSubtle,
        writingDirection: "auto",
      }}
    >
      {t(rows.length === 1 ? "credit.refusalOne" : "credit.refusalMany", params)}
    </Text>
  );
}
function PersonCreditStatus({
  personId,
  vaultId,
  currency,
}: {
  personId: string;
  vaultId: string | null;
  currency?: string;
}) {
  const selected = useCurrency();
  const code = currency ?? selected;
  const { status, cap, exposure } = useCreditDetail(personId, vaultId, code);
  if (cap == null)
    return (
      <>
        <CreditStatusText status={status} />
        <CreditRefusalsText personId={personId} vaultId={vaultId} currency={code} />
      </>
    );
  const symbol = getCurrencyLabel(code);
  const money = (minor: number) => `${formatAmount(fromMinorUnits(minor))} ${symbol}`;
  return (
    <>
      <CreditStatusText status={status} />
      <Text
        style={{
          fontFamily: fonts.sansRegular,
          fontSize: 12,
          color: colors.textSubtle,
          writingDirection: "auto",
        }}
      >
        {t(exposure > cap ? "credit.limitOver" : "credit.limitLeft", {
          limit: bidiIsolate(money(cap)),
          left: bidiIsolate(money(Math.max(0, cap - exposure))),
          over: bidiIsolate(money(Math.max(0, exposure - cap))),
        })}
      </Text>
      <CreditRefusalsText personId={personId} vaultId={vaultId} currency={code} />
    </>
  );
}
export function CreditStatusBadge(
  props: { status: CreditStatus } | { personId: string; vaultId: string | null; currency?: string },
) {
  return "status" in props ? (
    <CreditStatusText status={props.status} />
  ) : (
    <PersonCreditStatus {...props} />
  );
}

import { Ionicons } from "@expo/vector-icons";
import { SharedAccountBadge } from "./SharedAccountBadge";
import { CreditStatusBadge, type CreditStatus } from "./CreditStatusBadge";
import { memo, useRef } from "react";
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { colors } from "../lib/colors";
import { getCurrentCurrencyCode, getCurrencyLabel } from "../lib/currency";
import { ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { customerNumberLabel, customerReference } from "../lib/customer-reference";
import { fonts } from "../lib/fonts";
import { formatAmount, formatRelative } from "../lib/format";
import { t } from "../lib/i18n";
import { icon } from "../lib/tokens";
import type { PersonWithBalance } from "../lib/types";
import { MetalMark } from "./MetalMark";
import { SelectionMark } from "./SelectionMark";
import { PublicPersonAvatar } from "./PublicPersonAvatar";
import { personCurrencyRows } from "../lib/multi-currency-view";
import { personSharedAccountStatus } from "../lib/tabs/link-status";
import { isSettledCustomer } from "../lib/settled-customers";

// Stacked-card list row. Designed to live inside a rounded container with
// borderWidth:1 and divider Views between rows.
//
// Direction comes from the containing tab on home. Mixed search results use a
// signed amount so balances from both directions stay clear in the same list.
//
// Memoized, and the callbacks take the person so parents can pass STABLE
// handlers — home can show hundreds of customers, and without the memo a
// toast push (which re-renders the whole screen twice via the toast context)
// re-rendered hundreds of rows on low-end devices.
export function PendingPersonRow({ name }: { name: string }) {
  const rtl = useIsRTL();
  return (
    <View style={[styles.row, rowDir(rtl)]}>
      <View style={styles.left}>
        <Text numberOfLines={1} style={[styles.name, textDir(rtl)]}>
          {name}
        </Text>
        <Text style={styles.sub}> </Text>
      </View>
    </View>
  );
}

export const PersonRow = memo(function PersonRow(props: {
  amountsKnown?: boolean;
  person: PersonWithBalance;
  onPress: (person: PersonWithBalance) => void;
  onLongPress?: (person: PersonWithBalance) => void;
  creditStatus?: CreditStatus;
  sharedStatus?: ReturnType<typeof personSharedAccountStatus>;
  inviteHint?: string;
  isFriend?: boolean;
  gold?: boolean;
  onKaata?: boolean;
  showReference?: boolean;
  codes?: ReadonlySet<string>;
  pinned?: boolean;
  showDirection?: boolean;
  selecting?: boolean;
  selected?: boolean;
  disabled?: boolean;
  /** The time of the last tally in words. The list knows when it was read. */
  when?: string;
}) {
  const isRTL = useIsRTL();
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale > 1.3;
  const { person } = props;
  const settled = isSettledCustomer(person);
  const balances = personCurrencyRows(person).filter(
    (row) => row.balance !== 0 || row.tab_unsynced === 1,
  );
  const sharedStatus = props.sharedStatus ?? personSharedAccountStatus(person);
  const activePress = useRef<{ personId: string } | null>(null);
  // Deliberately settled (user drew the line, balance zero, nothing since) —
  // NOT the same as a balance that merely sums to zero. Settled rows get a
  // check mark instead of "0 ؋"; zero-but-unsettled rows keep the muted 0.
  // Namesakes and search results need an identifier even with no entries.
  // The number of the paper book stands in front of everything else in this line, so
  // it is also seen where the line is cut. It is enough to know a customer by.
  const number = customerNumberLabel(person.customer_number);
  const detail = props.showReference && (person.phone || !number)
    ? customerReference(person, props.codes)
    : !person.last_entry_at
      ? t("person.row.noEntries")
      : (props.when ?? formatRelative(person.last_entry_at));
  // Mutual tab (docs/mutual-tab-design.md §4.4): tallies the OTHER party
  // added that this side has not reviewed lead the subtitle. On the sub line,
  // never in the amount column — that column is baseline-aligned between the
  // figure and its currency and switches to the settled tick; a pill stacked
  // there would break both. Pending changes never contribute to the confirmed
  // amount. Both sides can see that an acknowledgement is still outstanding.
  // A shared account found on this phone but not downloaded yet has no known
  // balance: say so rather than show a false 0.
  const unsynced = person.tab_unsynced === 1;
  const activitySubtitle = unsynced
    ? props.showReference
      ? `${detail} · ${t("tab.row.notDownloaded")}`
      : t("tab.row.notDownloaded")
    : person.tab_id && person.tab_pending > 0
      ? `${t("tab.row.pending", { count: person.tab_pending })} · ${detail}`
      : (person.tab_pending_count ?? 0) > 0
        ? `${t("tab.row.awaiting", { count: person.tab_pending_count ?? 0 })} · ${detail}`
        : detail;
  const inviteHint =
    props.inviteHint ??
    (sharedStatus === "waiting" || sharedStatus === "declined" || sharedStatus === "expired"
      ? t(`tab.chip.${sharedStatus}`)
      : undefined);
  const subtitle = inviteHint ? `${inviteHint} · ${activitySubtitle}` : activitySubtitle;

  return (
    <Pressable
      onPressIn={() => {
        activePress.current = { personId: person.id };
      }}
      onPressOut={() => {
        const press = activePress.current;
        // Pressability can call onPress immediately after onPressOut. Keep
        // that release bound to its original customer until this turn ends.
        queueMicrotask(() => {
          if (activePress.current === press) activePress.current = null;
        });
      }}
      onPress={() => {
        if (activePress.current && activePress.current.personId !== person.id) return;
        props.onPress(person);
      }}
      // Pressability checks the CURRENT handler on release. Entering selection
      // removes the parent's start handler, so keep one installed while selecting
      // or that same hold becomes an onPress and immediately deselects the row.
      onLongPress={
        props.onLongPress || props.selecting
          ? () => {
              if (activePress.current && activePress.current.personId !== person.id) return;
              if (props.selecting) props.onPress(person);
              else props.onLongPress?.(person);
            }
          : undefined
      }
      delayLongPress={350}
      disabled={props.disabled}
      accessibilityRole={props.selecting ? "checkbox" : "button"}
      accessibilityState={
        props.selecting ? { checked: !!props.selected, disabled: !!props.disabled } : undefined
      }
      accessibilityValue={
        props.pinned || props.gold
          ? {
              text: [
                props.pinned ? t("home.customerPinned") : null,
                props.gold ? t("peopleProfile.gold") : null,
              ]
                .filter(Boolean)
                .join(", "),
            }
          : undefined
      }
      // Expose the same customer menu to assistive technology as a long press.
      accessibilityActions={
        props.onLongPress ? [{ name: "longpress", label: t("home.customerActions") }] : undefined
      }
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === "longpress") props.onLongPress?.(person);
      }}
      style={({ pressed }) => [
        styles.row,
        rowDir(isRTL),
        largeText && styles.largeTextRow,
        props.selected && { backgroundColor: colors.bgSubtle },
        pressed && { backgroundColor: colors.bgMuted },
      ]}
    >
      {props.selecting ? (
        <View style={isRTL ? styles.selectionRTL : styles.selectionLTR}>
          <SelectionMark selected={!!props.selected} />
        </View>
      ) : null}
      <View
        style={[
          styles.left,
          // Mirror the spacing side that pushes the amount away when row
          // direction flips. In LTR, marginRight gives name-block space
          // before the amount on the right. In RTL, the amount is on the
          // left, so we need that gap on the marginLeft.
          isRTL ? styles.leftRTL : styles.leftLTR,
        ]}
      >
        <View style={[styles.nameRow, rowDir(isRTL)]}>
          {props.gold ? (
            <PublicPersonAvatar person={{ name: person.name, is_gold: true }} size={20} />
          ) : null}
          <Text
            style={[styles.name, styles.nameText, textDir(isRTL)]}
            numberOfLines={largeText ? undefined : 1}
          >
            {person.name}
          </Text>
          {sharedStatus === "joined" ? (
            <SharedAccountBadge name={person.name} fontSize={styles.name.fontSize} />
          ) : null}
          {props.pinned ? (
            <Ionicons
              name="pin"
              size={15}
              color={colors.textSubtle}
              accessible={false}
              accessibilityElementsHidden
              importantForAccessibility="no"
            />
          ) : null}
        </View>
        <Text
          style={[styles.sub, textDir(isRTL)]}
          numberOfLines={largeText ? undefined : props.showReference ? 2 : 1}
        >
          {props.amountsKnown === false
            ? number || " "
            : [
                number,
                props.isFriend
                  ? t("peopleSearch.friend")
                  : props.onKaata
                    ? t("peopleSearch.onKaata")
                    : "",
                subtitle,
              ]
                .filter(Boolean)
                .join(" · ")}
        </Text>
      </View>
      <View
        style={[
          { alignItems: isRTL ? "flex-start" : "flex-end" },
          largeText && styles.largeTextBalances,
        ]}
      >
        {props.amountsKnown === false ? (
          <View accessible={false} importantForAccessibility="no-hide-descendants">
            {Array.from({ length: Math.max(1,balances.length) }, (_, index) => (
              <View key={index} style={[styles.right, balances.length > 0 && { marginTop: 3 }]}>
                <Text style={styles.amount}> </Text>
              </View>
            ))}
          </View>
        ) : settled ? (
          <Ionicons
            name="checkmark"
            size={icon.row}
            color={colors.textSubtle}
            accessibilityLabel={t("person.balance.settled")}
          />
        ) : balances.length === 0 ? (
          <Text
            style={[
              styles.amount,
              { color: colors.textMuted },
              largeText && styles.largeTextAmount,
            ]}
            numberOfLines={largeText ? undefined : 1}
          >
            {formatAmount(0)}
          </Text>
        ) : (
          balances.map((row) => {
            const code = row.currency ?? getCurrentCurrencyCode();
            const unknown = row.tab_unsynced === 1 || !Number.isFinite(row.balance);
            const value = unknown ? "…" : formatAmount(Math.abs(row.balance));
            const tone = unknown
              ? colors.textMuted
              : row.balance > 0
                ? colors.collectStrong
                : row.balance < 0
                  ? colors.payStrong
                  : colors.textMuted;
            return (
              <View
                key={code}
                style={[
                  styles.right,
                  { direction: "ltr", marginTop: 3 },
                  largeText && styles.largeTextAmountRow,
                ]}
              >
                <Text
                  style={[styles.amount, { color: tone }, largeText && styles.largeTextAmount]}
                  numberOfLines={largeText ? undefined : 1}
                  accessibilityLabel={
                    unknown
                      ? t("tab.notDownloaded")
                      : `${row.balance === 0 ? "" : t(row.balance > 0 ? "home.tab.collect" : "home.tab.pay") + ", "}${value} ${getCurrencyLabel(code)}`
                  }
                >
                  {unknown
                    ? "…"
                    : (props.showDirection && row.balance !== 0
                        ? row.balance > 0
                          ? "+"
                          : "−"
                        : "") + value}
                </Text>
                {/* On a small phone a long amount needs the room for the name. */}
                {value.length < 9 ? <MetalMark code={code} /> : null}
                <Text style={styles.afn}>{ltrIsolate(getCurrencyLabel(code))}</Text>
              </View>
            );
          })
        )}
        <CreditStatusBadge status={props.amountsKnown === false ? "none" : props.creditStatus ?? "none"} />
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 12,
    backgroundColor: colors.bgDefault,
  },
  left: { flex: 1, minWidth: 0 },
  largeTextRow: { flexWrap: "wrap", alignItems: "flex-start", rowGap: 8 },
  largeTextBalances: { width: "100%" },
  largeTextAmountRow: { maxWidth: "100%", flexWrap: "wrap" },
  largeTextAmount: { flexShrink: 1, maxWidth: "100%" },
  selectionLTR: { marginRight: 12 },
  selectionRTL: { marginLeft: 12 },
  leftLTR: { marginRight: 12 },
  leftRTL: { marginLeft: 12 },
  // A long name shrinks first so both the shared badge and pin stay visible.
  nameRow: { flexDirection: "row", alignItems: "center", gap: 5 },
  nameText: { flexShrink: 1, minWidth: 0 },
  name: {
    fontSize: 15,
    fontFamily: fonts.sansSemi,
    color: colors.textEmphasis,
  },
  sub: {
    fontSize: 12,
    fontFamily: fonts.sansRegular,
    color: colors.textSubtle,
    marginTop: 2,
  },
  right: { flexDirection: "row", alignItems: "baseline", gap: 4 },
  amount: {
    fontSize: 15,
    fontFamily: fonts.monoSemi,
    color: colors.textEmphasis,
    writingDirection: "ltr",
  },
  afn: {
    fontSize: 11,
    fontFamily: fonts.sansMedium,
    color: colors.textMuted,
  },
});

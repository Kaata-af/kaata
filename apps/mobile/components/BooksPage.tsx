import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type ScrollViewInstance,
} from "react-native";
import { BillBookSection } from "../app/bill-book";
import { TransactionSection } from "../app/transactions";
import { billBookCopy } from "../lib/bill-book-copy";
import { cashCopy } from "../lib/cash-copy";
import { hawalaCopy } from "../lib/hawala-copy";
import { hasHawalas } from "../lib/hawalas";
import { colors } from "../lib/colors";
import { usePrimary } from "../lib/primary-theme";
import { useIsRTL } from "../lib/direction";
import { getLocale } from "../lib/i18n";
import { space, TOUCH_MIN, typography } from "../lib/tokens";
import { transactionCopy } from "../lib/transaction-copy";
import { useTransactions } from "../lib/transactions";
import { CashBookPage } from "./CashBookPage";
import { HawalaPage } from "./HawalaPage";
import type { DockScroll } from "./HomeTabBar";
import { useSheetMotionPreference } from "./SheetBackdrop";

const books = ["cash", "bills", "transactions", "hawala"] as const;
type Book = (typeof books)[number];

// Kaatas seen with a hawala, so the tabs don't move on the next visit.
const withHawalas = new Set<string>();

type TabProps = {
  header: ReactNode;
  bottomClearance: number;
  dockScroll?: DockScroll;
};

/** The same journal and transaction access as Daybook, without its pager. */
export function HawalaTab({ header, ...props }: TabProps) {
  const book = useTransactions();
  return (
    <View style={s.page}>
      {header}
      <HawalaPage book={book} standalone {...props} />
    </View>
  );
}

// One set of permissions and ledger rows for all views. The wallet
// remounts with the account and Kaata so drafts never follow a book switch.
// The hawala journal is for sarrafs: they give it a tab of its own in the
// profile. Here it only shows in a kaata that already has hawalas.
export function BooksPage({
  header,
  bottomClearance,
  dockScroll,
  hawalaPinned = false,
}: TabProps & { hawalaPinned?: boolean }) {
  const book = useTransactions();
  const primary = usePrimary();
  const reduced = useSheetMotionPreference();
  const rtl = useIsRTL();
  const locale = getLocale();
  const { vaultId, rows } = book;
  const [found, setFound] = useState(() => !!vaultId && withHawalas.has(vaultId));
  useEffect(() => {
    if (!vaultId || hawalaPinned || found) return;
    let live = true;
    void hasHawalas(vaultId)
      .then((has) => {
        if (has) withHawalas.add(vaultId);
        if (has && live) setFound(true);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [vaultId, rows, hawalaPinned, found]);
  const hawala = found && !hawalaPinned;
  const pages = useMemo<readonly Book[]>(() => {
    const visible = hawala ? books : books.filter((key) => key !== "hawala");
    return rtl ? [...visible].reverse() : visible;
  }, [hawala, rtl]);
  const labels = {
    cash: cashCopy[locale].title,
    bills: billBookCopy[locale].title,
    transactions: transactionCopy[locale].title,
    hawala: hawalaCopy[locale].title,
  };
  const pager = useRef<ScrollViewInstance | null>(null);
  const { width: windowWidth } = useWindowDimensions();
  const [measured, setMeasured] = useState(0);
  const width = measured || windowWidth;
  const [initialOffset] = useState(() => ({ x: pages.indexOf("cash") * width, y: 0 }));
  const dragging = useRef(false);
  const [active, setActive] = useState<Book>("cash");
  const [editing, setEditing] = useState(false);
  const [visited, setVisited] = useState<readonly Book[]>(["cash"]);
  const visit = (next: Book) => setVisited((old) => (old.includes(next) ? old : [...old, next]));
  const activeRef = useRef<Book>("cash");
  const select = (next: Book) => {
    activeRef.current = next;
    visit(next);
    setActive(next);
  };
  const choose = (next: Book) => {
    if (editing) return;
    dragging.current = false;
    Keyboard.dismiss();
    const from = pages.indexOf(activeRef.current),
      to = pages.indexOf(next);
    if (!reduced) for (let i = Math.min(from, to) + 1; i < Math.max(from, to); i++) visit(pages[i]);
    select(next);
    pager.current?.scrollTo({ x: pages.indexOf(next) * width, animated: !reduced });
  };
  useEffect(() => {
    dragging.current = false;
    pager.current?.scrollTo({ x: pages.indexOf(activeRef.current) * width, animated: false });
  }, [pages, width]);
  const settle = (x: number, finished = true) => {
    // A late native scroll event must not undo a tab tap or a resize.
    if (!dragging.current || editing || !Number.isFinite(x) || width <= 0) return;
    const next = pages[Math.round(x / width)];
    if (next) {
      if (finished) dragging.current = false;
      select(next);
    }
  };
  return (
    <View style={s.page}>
      {header}
      <View style={s.tabs} accessibilityRole="tablist">
        {pages.map((key) => {
          const selected = key === active;
          return (
            <Pressable
              key={key}
              testID={"books-tab-" + key}
              accessibilityRole="tab"
              accessibilityState={{ selected, disabled: editing }}
              disabled={editing}
              accessibilityLabel={labels[key]}
              onPress={() => choose(key)}
              style={({ pressed }) => [
                s.tab,
                key === "transactions" && s.wide,
                selected && { borderBottomColor: primary.color },
                pressed && s.pressed,
              ]}
            >
              <Text
                numberOfLines={2}
                adjustsFontSizeToFit
                style={[s.label, selected && s.selected]}
              >
                {labels[key]}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <ScrollView
        ref={pager}
        horizontal
        pagingEnabled
        contentOffset={initialOffset}
        testID="books-pager"
        scrollEnabled={!editing}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsHorizontalScrollIndicator={false}
        directionalLockEnabled
        bounces={false}
        overScrollMode="never"
        style={s.pager}
        contentContainerStyle={s.pages}
        onLayout={({ nativeEvent: { layout } }) => {
          if (layout.width > 0) setMeasured(layout.width);
        }}
        onScrollBeginDrag={() => {
          dragging.current = true;
          Keyboard.dismiss();
          const index = pages.indexOf(activeRef.current);
          for (const next of [pages[index - 1], pages[index + 1]]) if (next) visit(next);
        }}
        onScrollEndDrag={({ nativeEvent: e }) => {
          // Android may report the starting edge even on a fast flick.
          // Its final momentum event can still choose the destination.
          if (e.targetContentOffset) settle(e.targetContentOffset.x);
          else {
            const x = e.contentOffset.x;
            if (Math.abs(x - Math.round(x / width) * width) < 1) settle(x, false);
          }
        }}
        onMomentumScrollEnd={({ nativeEvent: e }) => settle(e.contentOffset.x)}
      >
        {pages.map((key) => {
          const hidden = key !== active;
          const props = {
            book,
            bottomClearance,
            dockScroll: hidden ? undefined : dockScroll,
            onEditorChange: hidden ? undefined : setEditing,
          };
          return (
            <View
              key={key}
              style={{ width }}
              pointerEvents={hidden ? "none" : "auto"}
              accessibilityElementsHidden={hidden}
              importantForAccessibility={hidden ? "no-hide-descendants" : "auto"}
            >
              {visited.includes(key) &&
                (key === "cash" ? (
                  <CashBookPage {...props} />
                ) : key === "bills" ? (
                  <BillBookSection {...props} />
                ) : key === "hawala" ? (
                  <HawalaPage {...props} />
                ) : (
                  <TransactionSection {...props} embedded />
                ))}
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}
const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  tabs: {
    direction: "ltr",
    flexDirection: "row",
    marginHorizontal: space.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderDefault,
  },
  tab: {
    flex: 1,
    minHeight: TOUCH_MIN,
    paddingVertical: space.sm,
    alignItems: "center",
    justifyContent: "center",
    borderBottomWidth: 2,
    borderBottomColor: "transparent",
  },
  wide: { flex: 1.7 },
  label: { ...typography.bodySm, color: colors.textSubtle, textAlign: "center" },
  selected: { ...typography.labelBold, color: colors.textEmphasis },
  pressed: { opacity: 0.6 },
  pager: { flex: 1, direction: "ltr" },
  pages: { direction: "ltr", alignItems: "stretch" },
});

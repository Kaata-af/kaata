// What buying and correcting share: the sheet, the product it is about, the day.
import type { ReactNode } from "react";
import { Keyboard, Platform, StyleSheet, Text, View } from "react-native";
import { useCalendar } from "../../lib/calendar";
import { formatDate } from "../../lib/format";
import { t } from "../../lib/i18n";
import type { Product } from "../../lib/inventory-model";
import { space } from "../../lib/tokens";
import { transactionDay, transactionTime } from "../../lib/transaction-date";
import { CalendarDayPicker } from "../CalendarDayPicker";
import { EntrySaveBar } from "../EntrySaveBar";
import { SheetKeyboardAvoidingView, SheetScrollView, type SheetMode } from "../PageSheet";
import { ProtectedModal } from "../ProtectedModal";
import { ScreenHeader } from "../SettingsScreen";
import { useSheetMotionPreference } from "../SheetBackdrop";
import { SheetSurface } from "../SheetSurface";
import { Pill } from "./BillView";
import { p, StockLeft, useLocaleText, type PictureOf } from "./parts";

/** No saveAction for the number pad: it says "Done", so nothing is saved from there. */
export function StockForm({
  title,
  product,
  pictureOf,
  sheet,
  busy,
  onBack,
  foot,
  dialog,
  children,
}: {
  title: string;
  product: Product;
  pictureOf: PictureOf;
  sheet: SheetMode;
  busy: boolean;
  onBack: () => void;
  /** What saving does, and the button for it. */
  foot: ReactNode;
  dialog: ReactNode;
  children: ReactNode;
}) {
  const { rtl, row, dir } = useLocaleText();
  const reduced = useSheetMotionPreference();
  return (
    <ProtectedModal
      sheet={sheet}
      visible
      animationType={reduced ? "none" : "slide"}
      onRequestClose={onBack}
    >
      <SheetSurface fullScreen style={p.page}>
        <ScreenHeader title={title} isRTL={rtl} onBack={onBack} backDisabled={busy} />
        <SheetKeyboardAvoidingView
          style={p.grow}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          <SheetScrollView
            style={p.grow}
            contentContainerStyle={s.content}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
          >
            <View style={[s.head, row]}>
              {pictureOf(product)}
              <View style={p.grow}>
                <Text style={[p.title, dir]}>{product.name}</Text>
                <StockLeft product={product} quiet />
              </View>
            </View>
            {children}
          </SheetScrollView>
          <EntrySaveBar>{foot}</EntrySaveBar>
        </SheetKeyboardAvoidingView>
        {dialog}
      </SheetSurface>
    </ProtectedModal>
  );
}

/** Today, unless somebody says otherwise. `children` stand beside it. Half a typed date
 *  keeps the calendar open: without its keyboard the field says what is wrong. */
export function DayPills({
  day,
  open,
  onOpen,
  onDay,
  typing,
  onTyping,
  children,
}: {
  day: string;
  open: boolean;
  onOpen: (open: boolean) => void;
  onDay: (day: string) => void;
  typing: boolean;
  onTyping: (typing: boolean) => void;
  children?: ReactNode;
}) {
  const { rtl, row } = useLocaleText();
  const calendar = useCalendar();
  const today = day === transactionDay(Date.now());
  return (
    <View style={s.day}>
      <View style={[p.chips, row]}>
        <Pill
          testID="stock-date"
          icon="calendar-outline"
          label={today ? t("person.date.today") : formatDate(transactionTime(day))}
          chosen={!today}
          expanded={open}
          onPress={() => {
            Keyboard.dismiss();
            if (!typing) onOpen(!open);
          }}
        />
        {children}
      </View>
      {open && (
        <CalendarDayPicker
          value={transactionTime(day)}
          calendar={calendar}
          isRTL={rtl}
          minimum={new Date(1900, 0, 1).getTime()}
          onChange={(value) => {
            onDay(transactionDay(value));
            onOpen(false);
          }}
          onTyping={onTyping}
        />
      )}
    </View>
  );
}

const s = StyleSheet.create({
  content: { padding: space.lg, gap: space.lg },
  head: { alignItems: "center", gap: space.md },
  day: { gap: space.sm },
});

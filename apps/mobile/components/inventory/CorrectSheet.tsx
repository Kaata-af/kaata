import { useRef, useState } from "react";
import { Keyboard, StyleSheet, Text, View, type TextInputInstance } from "react-native";
import { t } from "../../lib/i18n";
import { inventoryCopy } from "../../lib/inventory-copy";
import type { Product } from "../../lib/inventory-model";
import { convertMilli } from "../../lib/inventory-units";
import {
  activeSizes,
  correctionBasis,
  countsNow,
  prepareCorrection,
  stepQuantity,
  type CorrectWay,
} from "../../lib/stock-correct";
import { balanceText, commaText, say, signedText, stockText } from "../../lib/stock-text";
import { space } from "../../lib/tokens";
import { transactionDay } from "../../lib/transaction-date";
import { Button } from "../Button";
import { FormField } from "../FormField";
import type { Inventory } from "../InventoryControls";
import { queuePendingToast } from "../Toast";
import { useDraftDismissal } from "../useDraftDismissal";
import { Chip, p, Segments, Stepper, useLocaleText, type PictureOf } from "./parts";
import { DayPills, StockForm } from "./StockForm";

const ways: readonly CorrectWay[] = ["count", "less", "more"];
const reasons = {
  less: ["broken", "spoiled", "lost", "ownUse"],
  more: ["found", "cameBack", "forgotten"],
} as const;
/** The server keeps no longer one. */
const REASON_LIMIT = 250;

/** Most often somebody has counted and Kaata says something else, so that comes first. */
export function CorrectSheet({
  product: live,
  inventory,
  pictureOf,
  close,
}: {
  product: Product;
  inventory: Inventory;
  pictureOf: PictureOf;
  close: () => void;
}) {
  const { c, rtl, row, dir, locale } = useLocaleText();
  const copy = inventoryCopy[locale];
  const [today] = useState(() => transactionDay(Date.now()));
  const [way, setWay] = useState<CorrectWay>("count");
  // Until somebody writes, the count follows what Kaata has.
  const [counts, setCounts] = useState<Record<string, string>>();
  const [sizeId, setSizeId] = useState(() => activeSizes(live).at(-1)?.id);
  const [quantity, setQuantity] = useState("1");
  const [reason, setReason] = useState("");
  const [own, setOwn] = useState(false);
  const [day, setDay] = useState(today);
  const [dayOpen, setDayOpen] = useState(false);
  const [typing, setTyping] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const field = useRef<TextInputInstance>(null);
  /** Two fast taps come before the button has turned itself off. */
  const writing = useRef(false);

  // The stock changes before this sheet is gone. What it says rests until then.
  const resting = useRef(live);
  if (!saving) resting.current = live;
  const product = resting.current;
  const basis = correctionBasis(product);
  const [begun, setBegun] = useState(basis);
  // Another phone added, changed or retired a size while this is open. What was written
  // counted in the old ones, so it starts again.
  if (basis.sizes !== begun.sizes) {
    setBegun(basis);
    setCounts(undefined);
    setSizeId(activeSizes(product).at(-1)?.id);
    // One of another size is not what somebody was about to save.
    setQuantity(way === "count" ? "1" : "");
    setError(c.sizesChanged);
  }

  const sizes = activeSizes(product);
  const now = counts ?? countsNow(product);
  const chosen = sizes.some((size) => size.id === sizeId) ? sizeId : sizes.at(-1)?.id;
  const { after, change } = prepareCorrection(product, {
    way,
    counts: now,
    sizeId: chosen,
    quantity,
  });
  const dirty = !!counts || quantity !== "1" || !!reason.trim() || day !== today;
  const { sheet, dismiss, dialog } = useDraftDismissal(dirty, saving, close);
  const count = (id: string, value: string) => {
    setError("");
    if (!counts) setBegun(basis);
    setCounts({ ...now, [id]: value });
  };

  const save = async () => {
    if (writing.current || !inventory.canManage || live.archived) return;
    Keyboard.dismiss();
    if (typing) return setError(t("person.date.typeFinish"));
    if (!change) {
      const typed = way === "count" ? Object.values(now) : [quantity];
      return setError(
        commaText(locale, ...typed) ??
          (way !== "count" && !Number(quantity)
            ? say(locale, "writeQuantity", { name: product.name })
            : copy.invalidQty),
      );
    }
    // Something was sold or bought while somebody counted. The difference is another one
    // now, so it is shown before it is saved.
    if (way === "count" && begun.on_hand_milli !== product.on_hand_milli) {
      setBegun(basis);
      return setError(
        say(locale, "stockChanged", {
          count: balanceText(locale, product, product.on_hand_milli),
        }),
      );
    }
    const note = way === "count" ? c.recount : reason.trim();
    if (!note) return setError(own ? copy.needReason : c.chooseReason);
    if (Array.from(note).length > REASON_LIMIT) return setError(copy.needReason);
    writing.current = true;
    setSaving(true);
    setError("");
    try {
      await inventory.adjust({ product_id: product.id, ...change, note, date: day });
      queuePendingToast(c.corrected, "success");
      close();
    } catch {
      writing.current = false;
      setSaving(false);
      setError(copy.saveFailed);
    }
  };

  const same = way === "count" && after !== null && !change;
  const difference = change && convertMilli(change.delta_milli, change.size_factor ?? 1);
  return (
    <StockForm
      title={c.correct}
      product={product}
      pictureOf={pictureOf}
      sheet={sheet}
      busy={saving}
      onBack={dismiss}
      dialog={dialog}
      foot={
        <>
          {!!error && (
            <Text accessibilityLiveRegion="polite" style={[p.attention, dir]}>
              {error}
            </Text>
          )}
          {same ? (
            <Text style={[p.hint, dir]}>{c.sameCount}</Text>
          ) : (
            after !== null && (
              <View style={s.sums}>
                {way === "count" && !!difference && (
                  <View style={[s.sum, row]}>
                    <Text style={[p.title, dir]}>{c.difference}</Text>
                    <Text style={[p.title, s.end, { writingDirection: rtl ? "rtl" : "ltr" }]}>
                      {signedText(locale, difference > 0, stockText(locale, product, difference))}
                    </Text>
                  </View>
                )}
                <View style={[s.sum, row]}>
                  <Text style={[p.body, dir]}>{c.afterSaving}</Text>
                  <Text style={[p.title, s.end, { writingDirection: rtl ? "rtl" : "ltr" }]}>
                    {balanceText(locale, product, after)}
                  </Text>
                </View>
                {after < 0 && <Text style={[p.attention, dir]}>{c.underZero}</Text>}
              </View>
            )
          )}
          <Button
            size="hero"
            fullWidth
            label={c.save}
            loading={saving}
            disabled={saving || same || !inventory.canManage || live.archived}
            onPress={() => void save()}
          />
        </>
      }
    >
      <View style={s.way}>
        <Segments
          testID="correct-way"
          options={ways.map((id) => ({
            id,
            name: id === "count" ? c.iCounted : id === "less" ? c.gotLess : c.gotMore,
          }))}
          value={way}
          disabled={saving}
          onChange={(next) => {
            Keyboard.dismiss();
            setError("");
            setWay(next);
            // "Broken" is no reason for having more.
            if (!own) setReason("");
          }}
        />
        <Text style={[p.hint, dir]}>
          {way === "count" ? c.countHint : way === "less" ? c.lessHint : c.moreHint}
        </Text>
      </View>
      {way === "count" ? (
        <View style={s.counts}>
          {(product.sizes ? sizes : [{ id: "", name: product.unit }]).map(({ id, name }) => (
            <View key={id} style={[s.quantity, row]}>
              <Text style={[p.title, p.grow, dir]}>{name}</Text>
              <Stepper
                value={now[id] || "0"}
                label={`${product.name}, ${name}`}
                whole={!!product.sizes}
                least={0}
                onChange={(value) => count(id, value)}
                onStep={(by) => count(id, stepQuantity(now[id] ?? "", by))}
              />
            </View>
          ))}
        </View>
      ) : (
        <>
          {sizes.length > 1 && (
            <Segments
              testID="stock-size"
              options={sizes}
              value={chosen ?? ""}
              disabled={saving}
              onChange={setSizeId}
            />
          )}
          <View style={[s.quantity, row]}>
            <Text style={[p.title, p.grow, dir]}>
              {`${c.quantity} · ${sizes.find((size) => size.id === chosen)?.name ?? product.unit}`}
            </Text>
            <Stepper
              value={quantity || "0"}
              label={product.name}
              whole={!!product.sizes}
              least={product.sizes ? 1000 : 0}
              onChange={(value) => {
                setError("");
                setQuantity(value);
              }}
              onStep={(by) => {
                setError("");
                setQuantity(stepQuantity(quantity, by, product.sizes ? 1000 : 0));
              }}
            />
          </View>
          <View style={s.reasons}>
            <Text style={[p.title, dir]}>{c.reason}</Text>
            <View accessibilityRole="radiogroup" style={[p.chips, row]}>
              {reasons[way].map((key) => (
                <Chip
                  key={key}
                  radio
                  label={c[key]}
                  chosen={!own && reason === c[key]}
                  disabled={saving}
                  onPress={() => {
                    setError("");
                    setOwn(false);
                    setReason(c[key]);
                  }}
                />
              ))}
              <Chip
                radio
                icon={own ? undefined : "add"}
                label={c.otherReason}
                chosen={own}
                disabled={saving}
                onPress={() => {
                  if (own) return;
                  setError("");
                  setOwn(true);
                  setReason("");
                  setTimeout(() => field.current?.focus(), 60);
                }}
              />
            </View>
          </View>
          {own && (
            <View style={s.field}>
              <FormField
                ref={field}
                label={c.otherReason}
                value={reason}
                editable={!saving}
                maxLength={REASON_LIMIT * 2}
                onChangeText={(value) => {
                  setError("");
                  setReason(value);
                }}
              />
            </View>
          )}
        </>
      )}
      <DayPills
        day={day}
        open={dayOpen}
        onOpen={setDayOpen}
        onDay={setDay}
        typing={typing}
        onTyping={(next) => {
          setTyping(next);
          if (!next) setError("");
        }}
      />
    </StockForm>
  );
}

const s = StyleSheet.create({
  way: { gap: space.sm },
  counts: { gap: space.md },
  quantity: { alignItems: "center", gap: space.md },
  reasons: { gap: space.sm },
  field: { marginBottom: -space.xl },
  sums: { gap: space.xs },
  sum: {
    alignItems: "baseline",
    justifyContent: "space-between",
    flexWrap: "wrap",
    columnGap: space.md,
  },
  end: { flexShrink: 1 },
});

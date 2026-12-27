import { fromTo } from "../lib/from-to";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Image, PixelRatio, Platform, StyleSheet, Text, View, type TextStyle } from "react-native";
import { fonts } from "../lib/fonts";
import { hawalaCopy } from "../lib/hawala-copy";
import { hawalaSlip, type HawalaInput, type HawalaSettings } from "../lib/hawala-model";
import { getLocale } from "../lib/i18n";

export type HawalaSlipHandle = { capture: () => Promise<string> };
type Props = { row: HawalaInput; settings: HawalaSettings; onReady?: (ready: boolean) => void };
type Slip = ReturnType<typeof hawalaSlip>;

// The print layout stays in Dari even on an English / LTR phone. Font sizes
// in the exported image are independent of the device accessibility zoom.
function Line({
  children,
  size = 13,
  color = "#171717",
  left = false,
  bold = false,
  numeric = false,
}: {
  children: string;
  size?: number;
  color?: string;
  left?: boolean;
  bold?: boolean;
  numeric?: boolean;
}) {
  const style: TextStyle = {
    color,
    fontSize: size,
    lineHeight: Math.ceil(size * 1.58),
    fontFamily: bold ? fonts.sansBold : fonts.sansMedium,
    textAlign: left ? "left" : "right",
    writingDirection: numeric ? "ltr" : "rtl",
    flexShrink: 1,
  };
  return (
    <Text allowFontScaling={false} style={style}>
      {numeric ? "\u2066" + children + "\u2069" : children}
    </Text>
  );
}

const grey = "#575757";

function Contact({ label, person }: { label: string; person: Slip["sender"] }) {
  return (
    <View style={[styles.row, styles.section]}>
      {!!person.phone && (
        <View style={styles.phone}>
          <Line left size={11} color={grey}>
            شماره تماس
          </Line>
          <Line left numeric size={14} bold>
            {person.phone}
          </Line>
        </View>
      )}
      <View style={styles.flex}>
        <Line size={12} color={grey}>
          {label}
        </Line>
        <Line size={18} bold>
          {person.name}
        </Line>
        {!!person.father && (
          <Line size={13} color={grey}>
            {"نام پدر · " + person.father}
          </Line>
        )}
      </View>
    </View>
  );
}

export const HawalaSlipImage = forwardRef<HawalaSlipHandle, Props>(function HawalaSlipImage(
  { row, settings, onReady },
  ref,
) {
  const sheet = useRef<React.ComponentRef<typeof View>>(null);
  const [layout, setLayout] = useState({ width: 0, height: 0 });
  const [loaded, setLoaded] = useState("");
  const [broken, setBroken] = useState("");
  let data: Slip | null = null;
  try {
    data = hawalaSlip(row, settings);
  } catch {
    /* Invalid settings drafts are never shared. */
  }
  const logo = data?.logo ?? "";
  const ready =
    !!data &&
    layout.width > 0 &&
    layout.height > 0 &&
    (!logo || (loaded === logo && broken !== logo));
  useEffect(() => {
    onReady?.(ready);
    return () => onReady?.(false);
  }, [ready, onReady]);
  useImperativeHandle(
    ref,
    () => ({
      async capture() {
        if (!ready || !sheet.current) throw new Error("Slip not ready");
        const view = sheet.current;
        const { captureRef } = await import("react-native-view-shot");
        // Wait for both native layout and the image commit. Capture only
        // this non-collapsible card, never the surrounding UI or account.
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        if (view !== sheet.current) throw new Error("Slip closed");
        const ratio = layout.height / layout.width;
        const pixels = Math.min(1120, 4096 / ratio);
        // iOS sizes its graphics renderer in points, Android in pixels.
        const width = Math.round(pixels / (Platform.OS === "ios" ? PixelRatio.get() : 1));
        return captureRef(view, {
          format: "png",
          result: "tmpfile",
          width,
          height: Math.round(width * ratio),
        });
      },
    }),
    [ready, layout],
  );
  if (!data || (logo && logo === broken))
    return <Text accessibilityRole="alert">{hawalaCopy[getLocale()].imageFailed}</Text>;
  const s = data;
  return (
    <View style={styles.outline}>
      <View
        ref={sheet}
        collapsable={false}
        style={styles.sheet}
        onLayout={(e) => {
          const { width, height } = e.nativeEvent.layout;
          setLayout((old) =>
            old.width === width && old.height === height ? old : { width, height },
          );
        }}
      >
        <View style={[styles.row, styles.header]}>
          <View style={styles.number}>
            <Line left size={11} color={grey}>
              نمبر حواله
            </Line>
            <Line left bold numeric size={s.number.length > 9 ? 15 : 21}>
              {s.number}
            </Line>
          </View>
          <View style={styles.flex}>
            <Line size={17} bold>
              {s.company || s.title}
            </Line>
            {!!s.company && (
              <Line size={12} color={grey}>
                {s.title}
              </Line>
            )}
          </View>
          {!!logo && (
            <Image
              key={logo.slice(-100)}
              source={{ uri: logo }}
              resizeMode="contain"
              style={styles.logo}
              onLoad={() => {
                setBroken("");
                setLoaded(logo);
              }}
              onError={() => setBroken(logo)}
            />
          )}
        </View>
        <View style={[styles.row, styles.date]}>
          <View style={styles.flex}>
            <Line left size={12}>
              {s.date}
            </Line>
          </View>
          <View style={styles.flex}>
            <Line size={12} color={grey}>
              {s.origin ? "از " + s.origin : "تاریخ حواله"}
            </Line>
          </View>
        </View>
        <View style={[styles.row, styles.band]}>
          {Array.from({ length: 12 }, (_, i) => (
            <View key={i} style={[styles.arc, { left: i * 5 - 75 }]} />
          ))}
          <View style={styles.currency}>
            <Line left bold size={17} color="white">
              {s.currency}
            </Line>
            <Line left size={12} color="#eee">
              {s.currencyName}
            </Line>
          </View>
          <View style={styles.flex}>
            <Line color="#ddd" size={12}>
              مبلغ حواله
            </Line>
            <Text
              allowFontScaling={false}
              adjustsFontSizeToFit
              numberOfLines={1}
              style={styles.amount}
            >
              {s.displayAmount}
            </Text>
          </View>
        </View>
        {fromTo.map(({ party, receipt }) => (
          <Contact key={party} label={receipt} person={s[party]} />
        ))}
        <View style={styles.place}>
          <View style={styles.row}>
            {!!s.district && (
              <View style={styles.flex}>
                <Line size={12} color={grey}>
                  ولسوالی
                </Line>
                <Line size={16} bold>
                  {s.district}
                </Line>
              </View>
            )}
            <View style={styles.flex}>
              <Line size={12} color={grey}>
                ولایت
              </Line>
              <Line size={16} bold>
                {s.destination}
              </Line>
            </View>
          </View>
          {!!s.address && (
            <View>
              <Line color={grey} size={12}>
                آدرس تحویل
              </Line>
              <Line size={14}>{s.address}</Line>
            </View>
          )}
        </View>
        {(!!s.phones || !!s.note || !!s.office) && (
          <View style={styles.info}>
            {!!s.phones && (
              <View style={styles.row}>
                <View style={styles.flex}>
                  <Line numeric size={13} bold>
                    {s.phones}
                  </Line>
                </View>
                <Line size={12} color={grey}>
                  تماس
                </Line>
              </View>
            )}
            {!!s.office && <Line size={12}>{"آدرس دفتر · " + s.office}</Line>}
            {!!s.note && (
              <Line size={12} color={grey}>
                {s.note}
              </Line>
            )}
          </View>
        )}
        <View style={[styles.row, styles.footer]}>
          <Line left size={11} bold color={grey}>
            KAATA
          </Line>
          <Line size={11} color={grey}>
            رسید حواله
          </Line>
        </View>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  outline: {
    width: "100%",
    alignSelf: "center",
    maxWidth: 440,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#dedede",
    overflow: "hidden",
  },
  sheet: {
    backgroundColor: "white",
    direction: "ltr",
    paddingHorizontal: 17,
    borderTopWidth: 4,
    borderTopColor: "#171717",
  },
  row: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 10 },
  flex: { flex: 1, minWidth: 0 },
  number: { width: "33%" },
  phone: { width: "43%" },
  currency: { width: "27%" },
  header: {
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: "#dedede",
    alignItems: "center",
  },
  logo: { width: 40, height: 40 },
  date: { paddingVertical: 9, alignItems: "center" },
  band: {
    backgroundColor: "#191919",
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    overflow: "hidden",
    alignItems: "center",
  },
  arc: {
    position: "absolute",
    width: 170,
    height: 140,
    borderRadius: 85,
    top: 6,
    borderWidth: 0.5,
    borderColor: "#373737",
  },
  amount: {
    color: "white",
    fontFamily: fonts.sansBold,
    fontSize: 33,
    lineHeight: 45,
    textAlign: "right",
    writingDirection: "ltr",
  },
  section: { paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: "#dedede" },
  place: { paddingVertical: 12, gap: 8, borderBottomWidth: 1, borderBottomColor: "#bcbcbc" },
  info: { paddingVertical: 10, gap: 4, borderBottomWidth: 1, borderBottomColor: "#dedede" },
  footer: { paddingVertical: 9 },
});

import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { colors } from "../lib/colors";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { hawalaCopy } from "../lib/hawala-copy";
import type { HawalaCalendar, HawalaInput, HawalaSettings } from "../lib/hawala-model";
import { getLocale } from "../lib/i18n";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { Button } from "./Button";
import { HawalaSlipImage, type HawalaSlipHandle } from "./HawalaSlipImage";

type Options =
  | {
      kind: "calendar";
      value: HawalaCalendar;
      onChange: (value: HawalaCalendar) => void;
    }
  | {
      kind: "format";
      value: HawalaSettings["format"];
      onChange: (value: HawalaSettings["format"]) => void;
    }
  | {
      kind: "amountMode";
      value: "commission" | "sides";
      onChange: (value: "commission" | "sides") => void;
    }
  | {
      kind: "commissionPayer";
      value: "sender" | "recipient";
      onChange: (value: "sender" | "recipient") => void;
    };

export function HawalaSlipOptions(props: Options) {
  const rtl = useIsRTL();
  const c = hawalaCopy[getLocale()];
  const option = (value: Options["value"], select: () => void) => {
    const checked = value === props.value;
    const label = value === "commission" ? c.commissionMode : c[value];
    return (
      <Pressable
        accessibilityRole="radio"
        accessibilityState={{ checked }}
        style={[s.option, checked && s.selected]}
        onPress={() => {
          if (!checked) select();
        }}
      >
        <Text style={s.label}>
          {checked ? "✓ " : ""}
          {label}
        </Text>
      </Pressable>
    );
  };
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={c[props.kind]}
      style={[s.row, rowDir(rtl)]}
    >
      {props.kind === "calendar" ? (
        <>
          {option("shamsi", () => props.onChange("shamsi"))}
          {option("miladi", () => props.onChange("miladi"))}
        </>
      ) : props.kind === "format" ? (
        <>
          {option("image", () => props.onChange("image"))}
          {option("text", () => props.onChange("text"))}
        </>
      ) : props.kind === "amountMode" ? (
        <>
          {option("commission", () => props.onChange("commission"))}
          {option("sides", () => props.onChange("sides"))}
        </>
      ) : (
        <>
          {option("sender", () => props.onChange("sender"))}
          {option("recipient", () => props.onChange("recipient"))}
        </>
      )}
    </View>
  );
}

// Share only the exact preview that was on screen when the user tapped.
// Changing format, receiving a newer revision, or closing the sheet cancels
// the handoff if capture or the native availability check is still pending.
export function HawalaPngPreview({
  row,
  settings,
  current,
}: {
  row: HawalaInput;
  settings: HawalaSettings;
  current?: () => boolean;
}) {
  const c = hawalaCopy[getLocale()];
  const dir = textDir(useIsRTL());
  const ref = useRef<HawalaSlipHandle>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const pending = useRef(false);
  const mounted = useRef(false);
  const latest = useRef({ row, settings, current });
  latest.current = { row, settings, current };
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  async function share() {
    const valid = () =>
      mounted.current &&
      latest.current.row === row &&
      latest.current.settings === settings &&
      latest.current.current?.();
    if (!ready || pending.current || !ref.current || !valid()) return;
    pending.current = true;
    setBusy(true);
    setFailed(false);
    try {
      const sharing = await import("expo-sharing");
      if (!(await sharing.isAvailableAsync())) throw new Error("Sharing unavailable");
      if (!valid() || !ref.current) return;
      const uri = await ref.current.capture();
      if (valid())
        await sharing.shareAsync(uri, {
          mimeType: "image/png",
          UTI: "public.png",
          dialogTitle: c.shareImage,
        });
    } catch {
      if (valid()) setFailed(true);
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  return (
    <View style={s.preview}>
      <HawalaSlipImage ref={ref} row={row} settings={settings} onReady={setReady} />
      {current && (
        <>
          <Button
            label={c.shareImage}
            icon="share-outline"
            disabled={!ready}
            loading={busy}
            fullWidth
            onPress={share}
          />
          <Text style={[s.hint, dir]}>{c.imageHint}</Text>
          {failed && (
            <Text accessibilityRole="alert" style={[s.error, dir]}>
              {c.imageFailed}
            </Text>
          )}
        </>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  row: { gap: space.sm },
  preview: { gap: space.sm },
  label: { ...typography.labelBold, color: colors.textDefault, textAlign: "center" },
  hint: { ...typography.bodySm, color: colors.textSubtle },
  error: { ...typography.bodySm, color: colors.payText },
  option: {
    flex: 1,
    minWidth: 0,
    minHeight: TOUCH_MIN,
    paddingHorizontal: space.sm,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    alignItems: "center",
    justifyContent: "center",
  },
  selected: { backgroundColor: colors.bgMuted, borderColor: colors.textDefault },
});

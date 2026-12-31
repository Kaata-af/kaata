import { Ionicons } from "@expo/vector-icons";
import { useNetworkState } from "expo-network";
import { useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { SessionSnapshot } from "../lib/auth";
import { colors } from "../lib/colors";
import { bidiIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { getLocale } from "../lib/i18n";
import { rialMoney, rialWords, unusedPhones, type RialPreview } from "../lib/rial-switch";
import { otherUnit } from "../lib/rial-toman";
import { pendingChange, previewChange, saveChange } from "../lib/sync/rial";
import { gutter, icon, radius, space, typography } from "../lib/tokens";
import { Button } from "./Button";

export function RialSettings({ session, vault, enabled, changed, refresh }: {
  session: SessionSnapshot; vault: string; enabled: string[]; changed: boolean; refresh: () => Promise<void>;
}) {
  const lang = getLocale(), c = rialWords[lang], rtl = useIsRTL();
  const network = useNetworkState();
  const online = network.isConnected && network.isInternetReachable !== false;
  const [from, setFrom] = useState<"IRR" | "IRT" | null>(null);
  const [preview, setPreview] = useState<RialPreview | null>(null);
  const [error, setError] = useState<"failed" | "checkFailed" | "pending" | null>(null);
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const back = changed && !enabled.includes("IRR");
  const both = changed && !back && enabled.includes("IRT");
  const ready = preview && !preview.blocks.length;
  function close() {
    setFrom(null);
    setPreview(null);
    setError(null);
  }
  async function act(unit: "IRR" | "IRT") {
    if (!online || lock.current) return;
    lock.current = true;
    setBusy(true);
    setFrom(unit);
    try {
      if (ready || error === "failed") {
        await saveChange(session, vault, preview);
        await refresh();
        close();
      } else if (await pendingChange(session, vault)) {
        setError("failed");
      } else {
        setPreview(await previewChange(session, vault, unit));
        setError(null);
      }
    } catch (reason) {
      setPreview(null);
      const pending = await pendingChange(session, vault).catch(() => null);
      setError(pending ? "failed" : reason instanceof Error && reason.message === "pending" ? "pending" : "checkFailed");
    } finally { lock.current = false; setBusy(false); }
  }
  const body = [styles.body, textDir(rtl)];
  return <View style={styles.card}>
    <Text style={[styles.title, textDir(rtl)]}>{c.title}</Text>
    {!from && <Text style={body}>{c.rule}</Text>}
    {preview && (["collect", "pay"] as const).map(side => {
      const collect = side === "collect";
      const color = collect ? colors.collectText : colors.payText;
      const amount = (unit: "IRR" | "IRT") => <View style={styles.row}>
        <Text style={[typography.numRow, {color}]}>{rialMoney(preview.before[side] ?? "0", unit)}</Text>
        <Text style={styles.body}>{c[unit]}</Text>
      </View>;
      return <View key={side} style={[styles.total, {backgroundColor: collect ? colors.collectBg : colors.payBg}]}>
        <View style={[styles.row, rowDir(rtl)]}>
          <Ionicons name={collect ? "arrow-down-outline" : "arrow-up-outline"} size={icon.trailing} color={color} />
          <Text style={[typography.body, {color}]}>{c[side]}</Text>
        </View>
        <View style={styles.row}>{amount(preview.change.from)}<Text style={styles.body}>=</Text>
          {amount(otherUnit(preview.change.from) as "IRR" | "IRT")}</View>
      </View>;
    })}
    {preview && unusedPhones(preview) && <Text style={body}>{c.unused}</Text>}
    {preview?.phones?.map(({name,model,status},i) =>
      (status === "iphone" || status === "sync" || status === "update") &&
      <Text key={i} style={body}>{name && bidiIsolate(name) + (rtl ? "، " : "’s ")}{bidiIsolate(model || c.phone)}: {c[status]}</Text>)}
    {preview?.blocks.map(({id,reason},i) => reason !== "phone" &&
      <Text key={i} style={body}>{id && id !== vault && bidiIsolate(preview.names?.[id] || id) + ": "}{c[reason as keyof typeof c] ?? c.proof}</Text>)}
    {error && <Text style={body}>{c[error]}</Text>}
    {!online && <Text style={body}>{c.offline}</Text>}
    <View style={styles.buttons}>
      {(from || both) && <View style={styles.action}><Button label={from ? c.cancel : c.back} variant="secondary"
        disabled={busy || (!from && !online)} onPress={from ? close : () => void act("IRT")} /></View>}
      <View style={from || both ? styles.action : undefined}>
        <Button label={!from ? back ? c.back : c.convert : ready ? c.confirm : c.retry} loading={busy}
          disabled={!online} onPress={() => void act(from ?? (back ? "IRT" : "IRR"))} />
      </View>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  card: { marginHorizontal: gutter.settings, paddingVertical: space.md, gap: space.sm },
  title: { ...typography.labelBold, color: colors.textEmphasis },
  body: { ...typography.bodySm, color: colors.textMuted },
  total: { borderRadius: radius.md, padding: space.md, gap: space.xs },
  row: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space.xs },
  buttons: { flexDirection: "row", justifyContent: "flex-end", gap: space.sm },
  action: { flex: 1 },
});

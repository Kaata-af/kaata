import { Ionicons } from "@expo/vector-icons";
import * as Network from "expo-network";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import { readKaataSafety, type KaataSafety } from "../lib/backup-status";
import { colors } from "../lib/colors";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { formatRelative } from "../lib/format";
import { t } from "../lib/i18n";
import { useLedgerRefresh } from "../lib/ledger-events";
import { gutter, space, typography } from "../lib/tokens";
import { startForegroundRefresh } from "../lib/use-vault-summary";

const REFRESH_MS = 5_000;
/** A save asks at once. With nothing on its way a look now and then is enough. */
const QUIET_MS = 30_000;
/** Sending normally takes a second or two. After this it needs a look. */
const SLOW_MS = 30_000;

/** Answers "are my accounts safe?" on Home, and opens Backups. */
export function HomeSafetyLine({ vault }: { vault: string }) {
  const rtl = useIsRTL();
  const router = useRouter();
  const network = Network.useNetworkState();
  const offline = network.isConnected === false || network.isInternetReachable === false;
  const [safety, setSafety] = useState<KaataSafety | null>(null);
  const [now, setNow] = useState(0);
  const waitingSince = useRef<number | null>(null);
  const reads = useRef(0);
  const lastRead = useRef(0);
  const knownOffline = useRef(offline);
  useEffect(() => {
    knownOffline.current = offline;
  }, [offline]);

  const read = useCallback(async () => {
    const run = ++reads.current;
    lastRead.current = Date.now();
    const next = await readKaataSafety(vault).catch(() => null);
    if (run !== reads.current) return;
    const time = Date.now();
    if (next?.kind !== "waiting") waitingSince.current = null;
    else if (knownOffline.current || waitingSince.current === null) waitingSince.current = time;
    setSafety(next);
    setNow(time);
  }, [vault]);
  useFocusEffect(
    useCallback(() => {
      lastRead.current = 0;
      const stop = startForegroundRefresh(async () => {
        const quiet = waitingSince.current === null;
        if (!quiet || Math.abs(Date.now() - lastRead.current) >= QUIET_MS) await read();
      }, REFRESH_MS);
      return () => {
        reads.current++;
        stop();
      };
    }, [read]),
  );
  useLedgerRefresh(vault, () => void read());

  if (!safety) return null;
  const slow = !offline && waitingSince.current !== null && now - waitingSince.current >= SLOW_MS;
  const when = (at: number) => formatRelative(Math.min(at, now), now);
  const [icon, text]: [React.ComponentProps<typeof Ionicons>["name"], string] =
    safety.kind === "cloud"
      ? ["cloud-done-outline", t("home.safety.cloud", { when: when(safety.at) })]
      : safety.kind === "waiting"
        ? offline
          ? ["phone-portrait-outline", t("home.safety.offline")]
          : slow
            ? ["cloud-offline-outline", t("home.safety.slow")]
            : ["cloud-upload-outline", t("home.safety.saving")]
        : safety.kind === "personal"
          ? [
              "cloud-done-outline",
              t("home.safety.personal", {
                destination: t(
                  safety.destination === "googleDrive"
                    ? "backups.googleDrive"
                    : "backups.icloudDrive",
                ),
                when: when(safety.at),
              }),
            ]
          : safety.kind === "personalWaiting"
            ? ["cloud-upload-outline", t("backups.noBackupYet")]
            : safety.kind === "personalPaused"
              ? ["cloud-offline-outline", t("backups.automaticPaused")]
              : [
                  "phone-portrait-outline",
                  t(safety.kind === "signedOut" ? "home.safety.signedOut" : "home.safety.phone"),
                ];
  const atRisk =
    slow ||
    safety.kind === "phone" ||
    safety.kind === "signedOut" ||
    safety.kind === "personalPaused";
  return (
    <Pressable
      testID="home-safety"
      accessibilityRole="button"
      accessibilityLabel={text}
      accessibilityHint={t("backups.title")}
      hitSlop={{ top: 6, bottom: 6 }}
      onPress={() => router.push("/backups")}
      style={({ pressed }) => [s.row, rowDir(rtl), pressed && s.pressed]}
    >
      <Ionicons name={icon} size={16} color={atRisk ? colors.textEmphasis : colors.textMuted} />
      <Text style={[s.text, textDir(rtl), atRisk && s.atRisk]} numberOfLines={2}>
        {text}
      </Text>
      <Ionicons
        name={rtl ? "chevron-back" : "chevron-forward"}
        size={14}
        color={colors.textSubtle}
      />
    </Pressable>
  );
}

const s = StyleSheet.create({
  row: {
    alignItems: "center",
    gap: space.sm,
    minHeight: 32,
    marginHorizontal: gutter.ledger,
    marginTop: -space.sm,
    marginBottom: space.sm,
  },
  pressed: { opacity: 0.6 },
  text: { ...typography.hint, flexShrink: 1, color: colors.textMuted },
  atRisk: { color: colors.textEmphasis },
});

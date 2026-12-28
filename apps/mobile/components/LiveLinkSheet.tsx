// Sending an account: the bill of today, or the live link that always shows the
// newest. One sheet for the choice and for everything the link can do.
//
// The rules (docs/live-link.md): an address is only shared from a good answer of
// this opening, it never opens by itself, a wish that was overtaken by somebody
// else is asked again and never repeated, and switching off is always there.
import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import * as Network from "expo-network";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import {
  AccessibilityInfo,
  Animated,
  AppState,
  Linking,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  useWindowDimensions,
  View,
  type ViewInstance,
} from "react-native";
import { getBillLinksEnabled, getBillPreferences } from "../lib/bill-link-settings";
import { colors } from "../lib/colors";
import { bidiIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { getLocale, type LocaleCode } from "../lib/i18n";
import { useLedgerRefresh } from "../lib/ledger-events";
import {
  cachedLiveLink,
  createLiveLink,
  readLiveLink,
  renewLiveLink,
  setLiveLinkNotes,
  turnOffLiveLink,
} from "../lib/live-link";
import { liveLinkText, type LiveLinkKey } from "../lib/live-link-copy";
import {
  linkDesk,
  linkView,
  startLink,
  type LinkNotice,
  type LinkWay,
} from "../lib/live-link-view";
import { usePrimary } from "../lib/primary-theme";
import { syncActiveVaultNow } from "../lib/sync/scheduler";
import { icon, radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { useOverlayAnimation } from "../lib/use-overlay-animation";
import { useSheetDrag } from "../lib/use-sheet-drag";
import { Button } from "./Button";
import { LoadingIndicator } from "./LoadingIndicator";
import { ProtectedModal as Modal } from "./ProtectedModal";
import { RecordActions } from "./RecordActions";
import { SheetBackdrop } from "./SheetBackdrop";
import { SheetHandle } from "./SheetHandle";
import { SheetSurface } from "./SheetSurface";

/** The next step stands where the last one was. A second tap never lands on it. */
const ARM_MS = 350;
/** A sheet that waits for unsent tallies looks again this often. */
const WAIT_MS = 5000;
const COPIED_MS = 2500;
/** From here on two halves are too narrow, as in RecordActions. */
const STACK_FONT_SCALE = 1.6;

type IconName = ComponentProps<typeof Ionicons>["name"];

export type LiveLinkTarget = {
  vaultId: string;
  /** relationships.id, not the person's own id. */
  relationshipId: string;
  personId: string;
  name: string;
  phone: string | null;
};

type Start = "choose" | "link";
type Session = LiveLinkTarget & { start: Start; turn: number };

export function LiveLinkSheet({
  open,
  target,
  onSendBill,
  onSignIn,
  onDismiss,
}: {
  /** null closes it. "choose" asks: bill or link. "link" goes straight to the link. */
  open: Start | null;
  target: LiveLinkTarget;
  /** Runs after the sheet has gone, because the bill may open one of its own. */
  onSendBill: () => void;
  onSignIn: () => void;
  onDismiss: () => void;
}) {
  const visible = open !== null;
  const { rendered, opacity, position } = useOverlayAnimation(visible, 600);
  const drag = useSheetDrag(visible, position, onDismiss);
  // Every opening starts anew, and the last content stays while the sheet leaves.
  const [session, setSession] = useState<Session>(() => ({
    ...target,
    start: open ?? "choose",
    turn: 0,
  }));
  const [wasOpen, setWasOpen] = useState(visible);
  const other =
    session.relationshipId !== target.relationshipId || session.vaultId !== target.vaultId;
  if (visible !== wasOpen || (open && other)) {
    setWasOpen(visible);
    if (open) setSession({ ...target, start: open, turn: session.turn + 1 });
  }
  const back = useRef<() => boolean>(() => false);
  const later = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (later.current) clearTimeout(later.current);
    },
    [],
  );
  if (!rendered) return null;
  const leave = (then: () => void) => {
    if (later.current) clearTimeout(later.current);
    onDismiss();
    later.current = setTimeout(then, 220);
  };
  return (
    <Modal
      visible
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={() => {
        if (!visible || !back.current()) drag.dismiss();
      }}
    >
      <Animated.View style={[StyleSheet.absoluteFill, { opacity }]}>
        <SheetBackdrop onDismiss={drag.dismiss} />
      </Animated.View>
      <Animated.View
        style={[styles.container, { transform: [{ translateY: drag.translateY }] }]}
        pointerEvents={visible ? "box-none" : "none"}
      >
        <SheetSurface {...drag.surfacePanHandlers} maxHeightRatio={0.9} style={styles.sheet}>
          <SheetHandle panHandlers={drag.panHandlers} onDismiss={drag.dismiss} />
          <LiveLinkSteps
            key={session.turn}
            session={session}
            visible={visible}
            back={back}
            scrollProps={drag.scrollProps}
            onSendBill={() => leave(onSendBill)}
            onSignIn={() => leave(onSignIn)}
          />
        </SheetSurface>
      </Animated.View>
    </Modal>
  );
}

type Question = { what: "notes_on" | "renew" | "off"; seen: number };

const questions: Record<
  Question["what"],
  { title: LiveLinkKey; text: LiveLinkKey; yes: LiveLinkKey; no: LiveLinkKey }
> = {
  notes_on: { title: "askNotes", text: "askNotesSays", yes: "yesNotes", no: "noNotes" },
  renew: { title: "askRenew", text: "askRenewSays", yes: "yesRenew", no: "noRenew" },
  off: { title: "askOff", text: "askOffSays", yes: "yesOff", no: "noOff" },
};

export function LiveLinkSteps({
  session,
  visible,
  back,
  scrollProps,
  onSendBill,
  onSignIn,
}: {
  session: Session;
  visible: boolean;
  back: { current: () => boolean };
  scrollProps?: ComponentProps<typeof ScrollView>;
  onSendBill: () => void;
  onSignIn: () => void;
}) {
  const { vaultId, relationshipId, personId, phone } = session;
  const isRTL = useIsRTL();
  const primary = usePrimary();
  const network = Network.useNetworkState();
  const { fontScale } = useWindowDimensions();
  const locale = getLocale();
  const say = (key: LiveLinkKey, count = 0) =>
    liveLinkText(locale, key, { name: bidiIsolate(session.name), count: String(count) });

  const [step, setStep] = useState<Start>(session.start);
  const [question, setQuestion] = useState<Question | null>(null);
  const [copied, setCopied] = useState(false);
  const [linksOn, setLinksOn] = useState(true);
  const messageLang = useRef<LocaleCode>(locale);
  const [, redraw] = useState(0);
  const [desk] = useState(() =>
    linkDesk(
      {
        read: () => readLiveLink(vaultId, relationshipId),
        create: (review) => createLiveLink(vaultId, relationshipId, review),
        renew: (review) => renewLiveLink(vaultId, relationshipId, review),
        off: (request) => turnOffLiveLink(vaultId, relationshipId, request),
        showNotes: (review) => setLiveLinkNotes(vaultId, relationshipId, true, review),
        hideNotes: (request) => setLiveLinkNotes(vaultId, relationshipId, false, request),
      },
      startLink(cachedLiveLink(vaultId, relationshipId)),
      () => redraw((count) => count + 1),
    ),
  );
  desk.open = visible;
  const { memory, busy } = desk;

  const watching = visible && step === "link";
  useLayoutEffect(() => {
    if (visible) desk.enter();
    return () => desk.leave();
  }, [desk, visible]);
  useEffect(() => {
    if (!watching) return;
    let here = true;
    void desk.look();
    void getBillLinksEnabled(vaultId).then(
      (on) => {
        if (here) setLinksOn(on);
      },
      () => undefined,
    );
    void getBillPreferences(vaultId, personId).then(
      ({ language }) => {
        if (language === "en" || language === "fa" || language === "ps")
          messageLang.current = language;
      },
      () => undefined,
    );
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") void desk.look();
    });
    return () => {
      here = false;
      sub.remove();
    };
  }, [watching, desk, vaultId, personId]);
  useLedgerRefresh(vaultId, () => void desk.look(), watching);

  const view = linkView(memory, linksOn);
  const online = network.isConnected !== false;
  const lacksInternet = memory.reason === "needs_internet";
  useEffect(() => {
    if (watching && online && lacksInternet) void desk.look();
    // Only when the connection comes back, not after every failed try.
  }, [online]);
  useEffect(() => {
    if (!watching || !view.waits) return;
    void syncActiveVaultNow().catch(() => undefined);
    const timer = setInterval(() => void desk.look(), WAIT_MS);
    return () => clearInterval(timer);
  }, [watching, view.waits, desk]);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  // What stands here now is as new as a new window.
  const scene = question ? question.what : step === "choose" ? "choose" : view.face;
  const shownAt = useRef(0);
  const heading = useRef<ViewInstance | null>(null);
  const lastScene = useRef<string | null>(null);
  useLayoutEffect(() => {
    shownAt.current = Date.now();
    if (lastScene.current !== null && heading.current)
      AccessibilityInfo.sendAccessibilityEvent(heading.current, "focus");
    lastScene.current = scene;
  }, [scene]);
  const tap = (then: () => void) => () => {
    const age = Date.now() - shownAt.current;
    if (desk.busy || (age >= 0 && age < ARM_MS)) return;
    then();
  };

  const canGoBack = !!question || (step === "link" && session.start === "choose");
  const goBack = () => {
    if (question) setQuestion(null);
    else setStep("choose");
  };
  back.current = () => {
    if (!canGoBack) return false;
    if (!desk.busy) goBack();
    return true;
  };

  const answer = async ({ what, seen }: Question) => {
    await desk.change(what, seen);
    if (desk.open) setQuestion(null);
  };
  const hand = async (way: LinkWay, url: string) => {
    if (way === "copy") {
      await Clipboard.setStringAsync(url);
      if (!desk.open) return;
      setCopied(true);
      AccessibilityInfo.announceForAccessibility(say("copied"));
      return;
    }
    const words = liveLinkText(
      messageLang.current,
      way === "others" ? "messageOthers" : "message",
      { name: session.name },
    );
    const text = `${words}\n${url}`;
    if (way === "whatsapp") {
      const number = phone?.replace(/[^0-9+]/g, "");
      const to = number ? `phone=${encodeURIComponent(number)}&` : "";
      try {
        await Linking.openURL(`whatsapp://send?${to}text=${encodeURIComponent(text)}`);
        return;
      } catch {
        // No WhatsApp on this phone: any other app will do.
      }
    }
    if (desk.open) await Share.share({ message: text });
  };
  const send = (way: LinkWay, make = false) =>
    void desk.send(way, (url) => hand(way, url), make, memory.state?.generation ?? 0);

  const title = (text: string) =>
    canGoBack ? (
      <Pressable
        ref={heading}
        testID="live-link-back"
        accessibilityRole="button"
        accessibilityLabel={`${say("back")}, ${text}`}
        disabled={!!busy}
        onPress={tap(goBack)}
        style={({ pressed }) => [styles.back, rowDir(isRTL), pressed && styles.pressed]}
      >
        <Ionicons
          name={isRTL ? "chevron-forward" : "chevron-back"}
          size={icon.row}
          color={colors.textEmphasis}
        />
        <Text style={[styles.title, textDir(isRTL)]}>{text}</Text>
      </Pressable>
    ) : (
      <View ref={heading} accessible accessibilityRole="header" style={styles.head}>
        <Text style={[styles.title, textDir(isRTL)]}>{text}</Text>
      </View>
    );
  const page = (head: ReactNode, body: ReactNode) => (
    <>
      {head}
      <ScrollView {...scrollProps} style={styles.scroll} bounces={false}>
        <View style={styles.body}>{body}</View>
      </ScrollView>
    </>
  );

  // ─── Bill or link ─────────────────────────────────────────────────────────
  if (step === "choose") {
    const choice = (
      name: "bill" | "name",
      hint: LiveLinkKey,
      sign: IconName,
      onPress: () => void,
      on = false,
    ) => (
      <Pressable
        key={name}
        testID={`live-link-choose-${name}`}
        accessibilityRole="button"
        accessibilityLabel={`${say(name)}${on ? `, ${say("on")}` : ""}`}
        accessibilityHint={say(hint)}
        onPress={tap(onPress)}
        style={({ pressed }) => [styles.choice, rowDir(isRTL), pressed && styles.pressed]}
      >
        <Ionicons name={sign} size={icon.row} color={colors.textEmphasis} />
        <View style={styles.grow}>
          <View style={[styles.choiceName, rowDir(isRTL)]}>
            <Text style={styles.label}>{say(name)}</Text>
            {on ? (
              <View style={[styles.chip, rowDir(isRTL)]}>
                <View style={styles.dot} />
                <Text style={styles.chipText}>{say("on")}</Text>
              </View>
            ) : null}
          </View>
          <Text style={[styles.hint, textDir(isRTL)]}>{say(hint)}</Text>
        </View>
        <Ionicons
          name={isRTL ? "chevron-back" : "chevron-forward"}
          size={icon.trailing}
          color={colors.textMuted}
        />
      </Pressable>
    );
    return page(
      title(say("send")),
      <View style={styles.choices}>
        {choice("bill", "billSays", "receipt-outline", onSendBill)}
        <View style={styles.divider} />
        {choice(
          "name",
          "linkSays",
          "sync-outline",
          () => setStep("link"),
          !!memory.state?.active,
        )}
      </View>,
    );
  }

  // ─── A question ───────────────────────────────────────────────────────────
  if (question) {
    const { title: asks, text, yes, no } = questions[question.what];
    const wide = fontScale > STACK_FONT_SCALE;
    return page(
      title(say("name")),
      <>
        <Text accessibilityRole="header" style={[styles.question, textDir(isRTL)]}>
          {say(asks)}
        </Text>
        <Text style={[styles.text, textDir(isRTL)]}>{say(text)}</Text>
        <View style={[styles.pair, wide ? styles.stack : rowDir(isRTL)]}>
          <View style={!wide && styles.half}>
            <Button
              label={say(no)}
              variant="secondary"
              fullWidth
              disabled={!!busy}
              onPress={tap(() => setQuestion(null))}
            />
          </View>
          <View style={!wide && styles.half}>
            <Button
              label={say(yes)}
              fullWidth
              loading={!!busy}
              onPress={tap(() => void answer(question))}
            />
          </View>
        </View>
      </>,
    );
  }

  // ─── The link ─────────────────────────────────────────────────────────────
  const face = view.face;
  const ask = (what: Question["what"]) =>
    tap(() => setQuestion({ what, seen: memory.state?.generation ?? 0 }));
  const status = (sign: IconName, name: LiveLinkKey, text: LiveLinkKey, on = false) => (
    <View accessible style={[styles.status, rowDir(isRTL)]}>
      <View style={[styles.disc, on && styles.discOn]}>
        <Ionicons
          name={sign}
          size={icon.row}
          color={on ? colors.collectStrong : colors.textMuted}
        />
      </View>
      <View style={styles.grow}>
        <Text style={[styles.label, textDir(isRTL)]}>{say(name)}</Text>
        <Text style={[styles.text, textDir(isRTL)]}>{say(text)}</Text>
      </View>
    </View>
  );
  const notice = (item: LinkNotice) => (
    <View
      collapsable={false}
      accessible={!item.retry}
      accessibilityLiveRegion="polite"
      style={[styles.notice, rowDir(isRTL)]}
    >
      <Ionicons
        name={item.calm ? "checkmark-circle" : view.waits ? "time-outline" : "alert-circle"}
        size={icon.row}
        color={item.calm ? colors.collectStrong : view.waits ? colors.textMuted : colors.needsYou}
      />
      <View style={styles.grow}>
        {item.title ? (
          <Text style={[styles.label, textDir(isRTL)]}>{say(item.title, memory.waiting)}</Text>
        ) : null}
        <Text style={[styles.text, textDir(isRTL)]}>{say(item.text)}</Text>
        {item.retry ? (
          <Pressable
            testID="live-link-again"
            accessibilityRole="button"
            disabled={!!busy}
            onPress={tap(() => void desk.again())}
            style={[styles.again, rowDir(isRTL)]}
          >
            <Text style={styles.againText}>{say("tryAgain")}</Text>
            {busy === "look" ? (
              <LoadingIndicator size={14} color={colors.textEmphasis} decorative />
            ) : null}
          </Pressable>
        ) : null}
      </View>
    </View>
  );
  const make = (label: LiveLinkKey) => (
    <Button
      label={say(label)}
      icon="logo-whatsapp"
      size="hero"
      fullWidth
      showLabelWhileLoading
      disabled={!view.can || (!!busy && busy !== "create")}
      loading={busy === "create"}
      onPress={tap(() => send("whatsapp", true))}
    />
  );
  const said = view.notice ? notice(view.notice) : null;
  let body: ReactNode;
  if (face === "signIn")
    body = (
      <>
        {status("log-in-outline", "signIn", "signInSays")}
        <Button label={say("signInButton")} size="hero" fullWidth onPress={tap(onSignIn)} />
      </>
    );
  else if (face === "barred")
    body = linksOn
      ? status("lock-closed-outline", "barred", "barredSays")
      : status("lock-closed-outline", "linksOff", "linksOffSays");
  else if (face === "on") {
    const shows = view.notes;
    body = (
      <>
        {status("link", "isOn", "isOnSays", true)}
        {said}
        <Button
          label={say("sendWhatsApp")}
          icon="logo-whatsapp"
          size="hero"
          fullWidth
          showLabelWhileLoading
          disabled={!view.can || (!!busy && busy !== "whatsapp")}
          loading={busy === "whatsapp"}
          onPress={tap(() => send("whatsapp"))}
        />
        <RecordActions
          testID="live-link-share"
          place="inside"
          start={{
            label: say(copied ? "copied" : "copy"),
            icon: copied ? "checkmark-outline" : "copy-outline",
            busy: busy === "copy",
            disabled: !view.can || (!!busy && busy !== "copy"),
            onPress: () => send("copy"),
          }}
          end={{
            label: say("others"),
            icon: "share-social-outline",
            busy: busy === "others",
            disabled: !view.can || (!!busy && busy !== "others"),
            onPress: () => send("others"),
          }}
        />
        <Pressable
          testID="live-link-notes"
          accessibilityRole="switch"
          accessibilityLabel={say("notes")}
          accessibilityHint={say(shows ? "notesOn" : "notesOff")}
          accessibilityState={{
            checked: shows,
            busy: busy === "notes_off",
            disabled: !!busy || (!shows && !view.can),
          }}
          disabled={!!busy || (!shows && !view.can)}
          onPress={shows ? tap(() => void desk.change("notes_off")) : ask("notes_on")}
          style={({ pressed }) => [styles.notes, rowDir(isRTL), pressed && styles.pressed]}
        >
          <View style={styles.grow}>
            <Text style={[styles.label, textDir(isRTL)]}>{say("notes")}</Text>
            <Text style={[styles.hint, textDir(isRTL)]}>{say(shows ? "notesOn" : "notesOff")}</Text>
          </View>
          {busy === "notes_off" ? (
            <LoadingIndicator size={icon.trailing} color={colors.textEmphasis} decorative />
          ) : null}
          <View pointerEvents="none" importantForAccessibility="no-hide-descendants">
            <Switch
              value={shows}
              disabled={!shows && !view.can}
              trackColor={{ true: primary.color, false: colors.borderEmphasis }}
              thumbColor={colors.bgDefault}
            />
          </View>
        </Pressable>
        <RecordActions
          testID="live-link-change"
          place="inside"
          start={{
            label: say("renew"),
            icon: "refresh-outline",
            disabled: !!busy || !view.can,
            onPress: ask("renew"),
          }}
          end={{
            label: say("off"),
            icon: "power-outline",
            disabled: !!busy,
            onPress: ask("off"),
          }}
        />
      </>
    );
  } else if (face === "closed")
    body = (
      <>
        {status("lock-closed-outline", "closed", linksOn ? "closedSays" : "closedLinks")}
        <RecordActions
          testID="live-link-change"
          place="inside"
          end={{
            label: say("off"),
            icon: "power-outline",
            disabled: !!busy,
            onPress: ask("off"),
          }}
        />
      </>
    );
  else if (face === "off")
    body = (
      <>
        {status("power-outline", "isOff", "isOffSays")}
        {said}
        {make("makeNew")}
      </>
    );
  else
    body = (
      <>
        {(
          [
            ["sync-outline", "factNew"],
            ["eye-outline", "factWho"],
            ["power-outline", "factOff"],
          ] as const
        ).map(([sign, text]) => (
          <View key={text} style={[styles.fact, rowDir(isRTL)]}>
            <Ionicons name={sign} size={icon.row} color={colors.textEmphasis} />
            <Text style={[styles.factText, textDir(isRTL)]}>{say(text)}</Text>
          </View>
        ))}
        {said}
        {make("make")}
      </>
    );
  return page(title(say("name")), body);
}

const styles = StyleSheet.create({
  container: { position: "absolute", left: 0, right: 0, bottom: 0 },
  sheet: {
    paddingTop: 8,
    paddingBottom: 0,
    backgroundColor: colors.bgDefault,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    borderTopWidth: 1,
    borderTopColor: colors.borderDefault,
  },
  scroll: { flexGrow: 0, flexShrink: 1, minHeight: 0 },
  head: { paddingHorizontal: space.xl, paddingVertical: 10 },
  back: {
    alignItems: "center",
    gap: space.sm,
    minHeight: TOUCH_MIN,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
  },
  title: { ...typography.title, flexShrink: 1, color: colors.textEmphasis },
  pressed: { backgroundColor: colors.bgMuted },
  body: { gap: space.md, paddingHorizontal: space.xl, paddingTop: space.xs, paddingBottom: 20 },
  grow: { flex: 1, minWidth: 0 },
  label: { ...typography.labelBold, color: colors.textEmphasis, flexShrink: 1 },
  hint: { ...typography.bodySm, color: colors.textSubtle },
  text: { ...typography.body, color: colors.textSubtle },
  choices: { marginHorizontal: -space.xl, marginBottom: -12 },
  choice: {
    alignItems: "center",
    gap: 14,
    minHeight: 68,
    paddingHorizontal: space.xl,
    paddingVertical: space.md,
  },
  choiceName: { alignItems: "center", flexWrap: "wrap", columnGap: space.sm },
  divider: { height: 1, marginHorizontal: space.xl, backgroundColor: colors.borderSubtle },
  chip: {
    alignItems: "center",
    gap: 5,
    paddingHorizontal: space.sm,
    borderRadius: radius.pill,
    backgroundColor: colors.collectBg,
  },
  chipText: { ...typography.hint, color: colors.collectText },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.collectStrong },
  fact: { alignItems: "flex-start", gap: 14 },
  factText: { ...typography.label, flex: 1, minWidth: 0, color: colors.textDefault },
  status: { alignItems: "flex-start", gap: space.md },
  disc: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.bgMuted,
  },
  discOn: { backgroundColor: colors.collectBg },
  notice: {
    alignItems: "flex-start",
    gap: 10,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.bgMuted,
  },
  again: { alignItems: "center", gap: space.sm, minHeight: TOUCH_MIN, marginBottom: -space.sm },
  againText: {
    ...typography.labelBold,
    color: colors.textEmphasis,
    textDecorationLine: "underline",
  },
  notes: {
    alignItems: "center",
    gap: space.md,
    minHeight: 60,
    marginHorizontal: -space.xl,
    paddingHorizontal: space.xl,
    paddingVertical: space.sm,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: colors.borderSubtle,
  },
  question: { ...typography.title, color: colors.textEmphasis },
  pair: { gap: space.sm, marginTop: space.xs },
  half: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 },
  stack: { flexDirection: "column-reverse" },
});

import { Ionicons } from "@expo/vector-icons";
import { StyleSheet, Text, View } from "react-native";
import { colors } from "../../lib/colors";
import { ltrIsolate } from "../../lib/direction";
import { t } from "../../lib/i18n";
import { inventoryHomeCopy } from "../../lib/inventory-copy";
import { say } from "../../lib/stock-text";
import { radius, space, typography } from "../../lib/tokens";
import { Button } from "../Button";
import { EntrySaveBar } from "../EntrySaveBar";
import { InitialAvatar } from "../InitialAvatar";
import { LoadingIndicator } from "../LoadingIndicator";
import { SheetScrollView } from "../PageSheet";
import { ScreenHeader } from "../SettingsScreen";
import { Heading, p, useLocaleText } from "./parts";

export type MemberPhone = {
  key: string;
  /** The member's name as the member list writes it. */
  name: string;
  /** "Android" or "iPhone". */
  platform: string;
  version: string;
  /** From checkInventoryDevices: true must update, null nobody can tell. */
  older: boolean | null;
};
export type PhoneCheck =
  { state: "checking" } | { state: "failed" } | { state: "done"; phones: readonly MemberPhone[] };

/** Between Save and the first size of a kaata. It takes the place of the setup in the
 *  same sheet, so the way back keeps everything that was filled in. */
export function FirstSizeStep({
  check,
  saving,
  problem,
  onBack,
  onCheck,
  onTurnOn,
}: {
  check: PhoneCheck;
  problem?: string;
  saving?: boolean;
  onBack: () => void;
  onCheck: () => void;
  onTurnOn: () => void;
}) {
  const { c, rtl, row, dir, locale } = useLocaleText();
  const quoted = (name: string) => (rtl ? `«${name}»` : `“${name}”`);
  const phones =
    check.state === "done"
      ? // Those that need somebody stand first.
        [...check.phones].sort((a, b) => rank(a) - rank(b))
      : [];
  const closed = {
    inventory: quoted(inventoryHomeCopy[locale].title),
    daybook: quoted(t("books.title")),
  };
  // An iPhone can be too old while the App Store has nothing newer. Then waiting is the
  // better answer, and there is no way back from the other one.
  const wait = phones.some((phone) => phone.older && phone.platform === "iPhone");
  return (
    <>
      <ScreenHeader title={c.sizes} isRTL={rtl} onBack={onBack} backDisabled={saving} />
      <SheetScrollView style={p.grow} contentContainerStyle={s.content}>
        <Text accessibilityRole="header" style={[s.title, dir]}>
          {c.turnOnTitle}
        </Text>
        <View style={s.words}>
          {[
            c.turnOnSync,
            say(locale, "turnOnClosed", closed),
          ].map((text, i) => (
            <View key={text} style={[s.point, row]}>
              <Ionicons
                name={i ? "lock-closed-outline" : "cloud-upload-outline"}
                size={20}
                color={colors.textSubtle}
              />
              <Text style={[p.body, p.grow, dir]}>{text}</Text>
            </View>
          ))}
        </View>
        <View>
          <Heading title={c.phones} />
          {check.state === "checking" ? (
            <View style={[s.phone, row]}>
              <LoadingIndicator size={18} decorative />
              <Text style={[p.hint, p.grow, dir]}>{c.checking}</Text>
            </View>
          ) : check.state === "failed" ? (
            <View style={[s.failed, row]}>
              <Ionicons name="alert-circle" size={20} color={colors.needsYou} />
              <Text style={[p.attention, p.grow, dir]}>{c.checkFailed}</Text>
            </View>
          ) : (
            phones.map((phone) => <Phone key={phone.key} phone={phone} />)
          )}
          {wait && (
            <View style={[s.wait, row]}>
              <Ionicons name="logo-apple" size={20} color={colors.needsYouText} />
              <Text style={[p.attention, p.grow, dir]}>{say(locale, "turnOnIphone", closed)}</Text>
            </View>
          )}
        </View>
      </SheetScrollView>
      <EntrySaveBar>
        <Text accessibilityLiveRegion="polite" style={[p.attention, dir]}>
          {problem ?? c.noWayBack}
        </Text>
        {wait && <Button label={t("common.notNow")} fullWidth disabled={saving} onPress={onBack} />}
        <Button
          label={c.turnOn}
          variant={wait ? "secondary" : "primary"}
          fullWidth
          loading={saving}
          onPress={onTurnOn}
        />
        <Button
          label={c.checkAgain}
          variant="secondary"
          icon="refresh-outline"
          fullWidth
          disabled={saving || check.state === "checking"}
          onPress={onCheck}
        />
      </EntrySaveBar>
    </>
  );
}

const rank = (phone: MemberPhone) => (phone.older ? 0 : phone.older === null ? 1 : 2);

function Phone({ phone }: { phone: MemberPhone }) {
  const { c, row, dir } = useLocaleText();
  const fine = phone.older === false;
  return (
    <View style={[s.phone, row]}>
      <Ionicons
        name={fine ? "checkmark-circle-outline" : phone.older ? "alert-circle" : "help-circle"}
        size={22}
        color={fine ? colors.textSubtle : colors.needsYou}
      />
      <View style={p.grow}>
        <Text style={[p.title, dir]}>{phone.name}</Text>
        <Text style={[p.small, dir]}>
          {[phone.platform, phone.version ? ltrIsolate(phone.version) : c.noVersion]
            .filter(Boolean)
            .join(" · ")}
        </Text>
      </View>
      <Text style={[fine ? p.hint : s.act, s.state, dir]}>
        {fine ? c.ready : phone.older ? c.mustUpdate : c.lookYourself}
      </Text>
    </View>
  );
}

/** Staff who manage goods see this instead of a form the server would refuse. */
export function AskOwnerStep({ owner, onBack }: { owner: string; onBack: () => void }) {
  const { c, rtl, row, dir, locale } = useLocaleText();
  return (
    <>
      <ScreenHeader title={c.sizes} isRTL={rtl} onBack={onBack} />
      <SheetScrollView style={p.grow} contentContainerStyle={s.content}>
        <Text accessibilityRole="header" style={[s.title, dir]}>
          {c.askOwnerTitle}
        </Text>
        <Text style={[p.body, dir]}>{say(locale, "askOwner", { name: owner })}</Text>
        <View style={[s.owner, row]}>
          <InitialAvatar
            size={40}
            label={Array.from(owner.trim())[0] ?? ""}
            backgroundColor={colors.borderDefault}
          />
          <View style={p.grow}>
            <Text style={[p.title, dir]}>{owner}</Text>
            <Text style={[p.small, dir]}>{c.ownerOf}</Text>
          </View>
        </View>
      </SheetScrollView>
      <EntrySaveBar action={{ label: c.understood, onPress: onBack }} />
    </>
  );
}

const s = StyleSheet.create({
  content: { padding: space.lg, gap: space.lg },
  title: { ...typography.heading, color: colors.textEmphasis },
  words: { gap: space.md },
  point: { alignItems: "flex-start", gap: space.md },
  phone: {
    minHeight: 58,
    alignItems: "center",
    gap: space.md,
    paddingVertical: space.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  state: { flexShrink: 1, maxWidth: "42%" },
  act: {
    ...typography.bodySm,
    fontFamily: typography.labelBold.fontFamily,
    color: colors.needsYouText,
  },
  wait: {
    gap: space.md,
    marginTop: space.md,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.needsYouPaper,
  },
  failed: {
    gap: space.md,
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.needsYouEdge,
    backgroundColor: colors.needsYouPaper,
  },
  owner: {
    alignItems: "center",
    gap: space.md,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.bgMuted,
  },
});

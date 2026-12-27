import { StyleSheet, Text, View } from "react-native";
import { colors } from "../../lib/colors";
import { ltrIsolate, rowDir, textDir } from "../../lib/direction";
import { t } from "../../lib/i18n";
import { typography } from "../../lib/tokens";
import { Button } from "../Button";
import { PublicPersonAvatar } from "../PublicPersonAvatar";

/** Who this page is about, and the way to their Kaata profile. */
export function MemberHeader(props: {
  name: string;
  email?: string | null;
  /** The email was here and was taken away: its line keeps its height. */
  keepEmailLine?: boolean;
  picture?: string | null;
  gold?: boolean;
  onProfile?: () => void;
  /** Instead of the button, for somebody without an account. */
  note?: string | null;
  isRTL: boolean;
}) {
  const { isRTL } = props;
  return (
    <View style={styles.block}>
      <View style={[styles.row, rowDir(isRTL)]}>
        <PublicPersonAvatar
          size={64}
          person={{
            name: props.name,
            picture_url: props.picture ?? undefined,
            is_gold: props.gold,
          }}
        />
        <View style={styles.text}>
          <Text
            style={[styles.name, textDir(isRTL)]}
            accessibilityRole="header"
            accessibilityLabel={
              props.gold ? `${props.name}, ${t("peopleProfile.gold")}` : props.name
            }
            numberOfLines={2}
          >
            {props.name}
          </Text>
          {props.email || props.keepEmailLine ? (
            <Text
              style={[
                styles.email,
                props.email?.includes("@")
                  ? { writingDirection: "ltr", textAlign: isRTL ? "right" : "left" }
                  : textDir(isRTL),
              ]}
              numberOfLines={1}
            >
              {props.email?.includes("@") ? ltrIsolate(props.email) : (props.email ?? " ")}
            </Text>
          ) : null}
        </View>
      </View>
      {props.onProfile ? (
        <Button
          variant="secondary"
          fullWidth
          icon="person-circle-outline"
          label={t("peopleProfile.view")}
          onPress={props.onProfile}
        />
      ) : props.note ? (
        <Text style={[styles.note, textDir(isRTL)]}>{props.note}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { paddingTop: 16, paddingBottom: 14, paddingHorizontal: 20, gap: 14 },
  // The picture's 4 px frame is outside the 20 px line.
  row: { alignItems: "center", gap: 12, marginHorizontal: -4 },
  text: { flex: 1, minWidth: 0 },
  name: { ...typography.heading, color: colors.textEmphasis },
  email: { ...typography.bodySm, color: colors.textSubtle, marginTop: 2 },
  note: { ...typography.bodySm, color: colors.textSubtle },
});

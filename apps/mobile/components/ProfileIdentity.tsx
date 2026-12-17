import { useState } from "react";
import { Image, StyleSheet, Text, View } from "react-native";
import { colors } from "../lib/colors";
import { fonts } from "../lib/fonts";
import { InitialAvatar } from "./InitialAvatar";
import { ProfileGoldRing } from "./ProfileGoldRing";

const AVATAR_SIZE = 104;

/** The caller chooses the identity fields this viewer is allowed to see. */
export function ProfileIdentity({
  name,
  subtitle,
  picture,
  gold = false,
}: {
  name: string;
  subtitle?: string;
  picture?: string;
  gold?: boolean;
}) {
  const [failedPhoto, setFailedPhoto] = useState<string | null>(null);
  const avatar =
    picture && /^https:\/\//i.test(picture) && failedPhoto !== picture ? (
      <Image
        source={{ uri: picture }}
        style={styles.avatar}
        onError={() => setFailedPhoto(picture)}
        accessibilityIgnoresInvertColors
      />
    ) : (
      <InitialAvatar
        size={AVATAR_SIZE}
        label={Array.from(name.trim())[0]?.toUpperCase() ?? "?"}
        backgroundColor={colors.bgSubtle}
      />
    );
  return (
    <View style={styles.identity}>
      <View
        style={styles.portrait}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {gold ? (
          <ProfileGoldRing size={AVATAR_SIZE}>{avatar}</ProfileGoldRing>
        ) : (
          <View style={styles.ring}>{avatar}</View>
        )}
      </View>
      <Text style={styles.name} accessibilityRole="header">
        {name}
      </Text>
      {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
    </View>
  );
}

export const profileStyles = StyleSheet.create({
  scroll: { flex: 1, minHeight: 0, backgroundColor: colors.bgMuted },
  content: { paddingHorizontal: 16, paddingTop: 20, paddingBottom: 24, gap: 16 },
  group: {
    backgroundColor: colors.bgDefault,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    overflow: "hidden",
  },
});

const styles = StyleSheet.create({
  identity: { alignItems: "center", paddingHorizontal: 8, paddingTop: 4 },
  portrait: { marginBottom: 10 },
  ring: {
    backgroundColor: colors.bgDefault,
    borderRadius: AVATAR_SIZE,
    padding: 4,
  },
  avatar: {
    width: AVATAR_SIZE,
    height: AVATAR_SIZE,
    borderRadius: AVATAR_SIZE / 2,
    backgroundColor: colors.bgSubtle,
  },
  name: {
    color: colors.textEmphasis,
    maxWidth: "100%",
    fontFamily: fonts.sansSemi,
    fontSize: 24,
    textAlign: "center",
  },
  subtitle: {
    color: colors.textSubtle,
    maxWidth: "100%",
    fontFamily: fonts.sansRegular,
    fontSize: 14,
    textAlign: "center",
  },
});

import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import { Image, Pressable, StyleSheet } from "react-native";
import { colors } from "../lib/colors";
import { t } from "../lib/i18n";
import { TOUCH_MIN } from "../lib/tokens";
import { InitialAvatar } from "./InitialAvatar";

const size = 36;

export function HomeProfileButton({
  picture,
  profileName,
  disabled = false,
  onPress,
}: {
  picture?: string | null;
  profileName?: string | null;
  disabled?: boolean;
  onPress: () => void;
}) {
  const [failedPhoto, setFailedPhoto] = useState<string | null>(null);
  const photo =
    picture && /^https:\/\/\S+$/i.test(picture) && picture !== failedPhoto ? picture : null;
  const initial = Array.from(profileName?.trim() || "")[0]?.toUpperCase();

  return (
    <Pressable
      testID="home-profile"
      accessibilityRole="button"
      accessibilityLabel={t("menu.title.profile")}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [s.button, pressed && s.pressed]}
    >
      {photo ? (
        <Image
          key={photo}
          source={{ uri: photo }}
          accessible={false}
          accessibilityIgnoresInvertColors
          onError={() => setFailedPhoto(photo)}
          style={s.photo}
        />
      ) : initial ? (
        <InitialAvatar size={size} label={initial} backgroundColor={colors.borderDefault} />
      ) : (
        <Ionicons name="person-circle-outline" size={size} color={colors.actionPrimary} />
      )}
    </Pressable>
  );
}

const s = StyleSheet.create({
  button: {
    width: TOUCH_MIN,
    height: TOUCH_MIN,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: { opacity: 0.55 },
  photo: { width: size, height: size, borderRadius: size / 2, backgroundColor: colors.bgSubtle },
});

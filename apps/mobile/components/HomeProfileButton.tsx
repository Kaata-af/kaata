import { Ionicons } from "@expo/vector-icons";
import { Image, Pressable, StyleSheet, type PressableProps } from "react-native";
import { colors } from "../lib/colors";
import { useProfilePhoto } from "../lib/profile-photo";
import { GoldTabIcon } from "./GoldTabIcon";
import { InitialAvatar } from "./InitialAvatar";
import { goldHighlight, ProfileGoldRing } from "./ProfileGoldRing";

const size = 32;

export function HomeProfileButton({
  picture,
  gravatar,
  profileName,
  gold,
  ...button
}: Omit<PressableProps, "children"> & {
  picture?: string | null;
  gravatar?: string | null;
  profileName?: string | null;
  gold?: boolean;
}) {
  const { photo, onError } = useProfilePhoto(gravatar, picture);
  const initial = Array.from(profileName?.trim() || "")[0]?.toUpperCase();

  const avatar = photo ? (
    <Image
      key={photo}
      source={{ uri: photo }}
      accessible={false}
      accessibilityIgnoresInvertColors
      onError={onError}
      style={s.photo}
    />
  ) : initial ? (
    <InitialAvatar
      size={size}
      label={initial}
      backgroundColor={gold ? colors.goldBlack : colors.borderDefault}
      color={gold ? goldHighlight : undefined}
    />
  ) : gold ? (
    <GoldTabIcon tab="profile" selected={button["aria-selected"] === true} />
  ) : (
    <Ionicons name="person-circle-outline" size={size} color={colors.actionPrimary} />
  );
  return (
    <Pressable {...button}>
      {gold ? (
        <ProfileGoldRing size={size} backgroundColor={colors.goldBlack}>
          {avatar}
        </ProfileGoldRing>
      ) : (
        avatar
      )}
    </Pressable>
  );
}

const s = StyleSheet.create({
  photo: { width: size, height: size, borderRadius: size / 2, backgroundColor: colors.bgSubtle },
});

import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import { Image, Pressable, StyleSheet, View, type PressableProps } from "react-native";
import { colors } from "../lib/colors";
import { useProfilePhoto } from "../lib/profile-photo";
import { GoldTabIcon } from "./GoldTabIcon";
import { InitialAvatar } from "./InitialAvatar";
import { ProfileGoldRing } from "./ProfileGoldRing";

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
  const { photo, loaded, behind, sourceOf, onLoad, onError } = useProfilePhoto(gravatar, picture);
  const initial = Array.from(profileName?.trim() || "")[0]?.toUpperCase();

  const letter = initial ? (
    <InitialAvatar
      size={size}
      label={initial}
      backgroundColor={gold ? colors.goldBlack : colors.borderDefault}
      color={gold ? colors.textInverted : undefined}
    />
  ) : null;
  // After a photo failed, the next try loads over what already stands there.
  const [failed, setFailed] = useState(false);
  const fail = () => {
    setFailed(true);
    onError();
  };
  const avatar = photo ? (
    <View style={s.frame}>
      {failed && !loaded && !behind ? letter : null}
      {[behind, photo].map((url) =>
        url ? (
          <Image
            key={url}
            source={sourceOf(url)}
            accessible={false}
            accessibilityIgnoresInvertColors
            onLoad={url === photo ? onLoad : undefined}
            onError={url === photo ? fail : undefined}
            style={s.photo}
          />
        ) : null,
      )}
    </View>
  ) : letter ? (
    letter
  ) : gold ? (
    <GoldTabIcon tab="profile" color={colors.textInverted} />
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
  frame: { width: size, height: size, borderRadius: size / 2, backgroundColor: colors.bgSubtle },
  photo: { position: "absolute", width: size, height: size, borderRadius: size / 2 },
});

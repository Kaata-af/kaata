import { Image, StyleSheet, Text, View } from "react-native";
import { colors } from "../lib/colors";
import { fonts } from "../lib/fonts";
import { useProfilePhoto } from "../lib/profile-photo";
import { InitialAvatar } from "./InitialAvatar";
import { ProfileGoldRing } from "./ProfileGoldRing";

const AVATAR_SIZE = 104;

/** The caller chooses the identity fields this viewer is allowed to see. */
export function ProfileIdentity({
  name,
  subtitle,
  picture,
  gravatar,
  gold = false,
}: {
  name: string;
  subtitle?: string;
  picture?: string;
  gravatar?: string | null;
  gold?: boolean;
}) {
  const { photo, loaded, behind, sourceOf, onLoad, onError } = useProfilePhoto(gravatar, picture);
  // The initial stays under a photo that is still on its way. Somebody without
  // one used to see an empty circle on every visit, and then the letter. A photo
  // that Home has already drawn is there from the first frame, without it.
  const avatar = (
    <View style={styles.avatar}>
      {loaded || behind ? null : (
        <InitialAvatar
          size={AVATAR_SIZE}
          label={Array.from(name.trim())[0]?.toUpperCase() ?? "?"}
          backgroundColor={colors.bgSubtle}
        />
      )}
      {[behind, photo].map((url) =>
        url ? (
          <Image
            key={url}
            source={sourceOf(url)}
            style={styles.photo}
            fadeDuration={0}
            onLoad={url === photo ? onLoad : undefined}
            onError={url === photo ? onError : undefined}
            accessibilityIgnoresInvertColors
          />
        ) : null,
      )}
    </View>
  );
  return (
    <View style={styles.identity}>
      <View
        style={styles.portrait}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <ProfileGoldRing size={AVATAR_SIZE} gold={gold}>
          {avatar}
        </ProfileGoldRing>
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
  avatar: {
    width: AVATAR_SIZE,
    height: AVATAR_SIZE,
    borderRadius: AVATAR_SIZE / 2,
    backgroundColor: colors.bgSubtle,
  },
  photo: {
    position: "absolute",
    width: AVATAR_SIZE,
    height: AVATAR_SIZE,
    borderRadius: AVATAR_SIZE / 2,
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

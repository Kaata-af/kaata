import { useState } from "react";
import { Image, StyleSheet, View } from "react-native";
import type { DiscoveredPerson } from "../lib/people-search";
import { InitialAvatar } from "./InitialAvatar";
import { ProfileGoldRing } from "./ProfileGoldRing";

export function PublicPersonAvatar({
  person,
  size = 36,
  backgroundColor,
}: {
  person: Pick<DiscoveredPerson, "name" | "picture_url" | "is_gold">;
  size?: number;
  backgroundColor?: string;
}) {
  const portrait = <Portrait key={person.picture_url} person={person} size={size} />;
  return person.is_gold === true ? (
    <ProfileGoldRing size={size} backgroundColor={backgroundColor}>
      {portrait}
    </ProfileGoldRing>
  ) : (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.frame}
    >
      {portrait}
    </View>
  );
}

function Portrait({
  person,
  size,
}: {
  person: Pick<DiscoveredPerson, "name" | "picture_url">;
  size: number;
}) {
  const [status, setStatus] = useState<"loading" | "loaded" | "failed">("loading");
  const initials = (
    <InitialAvatar label={Array.from(person.name.trim())[0]?.toUpperCase() ?? "?"} size={size} />
  );
  const uri = person.picture_url;
  if (!uri || !/^https:\/\//i.test(uri) || status === "failed") return initials;
  return (
    <View style={[styles.portrait, { width: size, height: size, borderRadius: size / 2 }]}>
      {status === "loading" ? initials : null}
      <Image
        accessible={false}
        source={{ uri }}
        style={[StyleSheet.absoluteFill, { width: size, height: size }]}
        resizeMode="cover"
        fadeDuration={0}
        onLoad={() => setStatus("loaded")}
        onError={() => setStatus("failed")}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { padding: 4 },
  portrait: { overflow: "hidden" },
});

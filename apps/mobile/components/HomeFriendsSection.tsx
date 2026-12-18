import { Ionicons } from "@expo/vector-icons";
import { useRef } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { colors } from "../lib/colors";
import { ltrIsolate, rowDir, textDir, trackingSafe, useIsRTL } from "../lib/direction";
import { fonts } from "../lib/fonts";
import { t } from "../lib/i18n";
import type { DiscoveredPerson } from "../lib/people-search";
import { normalize, scoreMatch } from "../lib/search";
import { radius, TOUCH_MIN, typography } from "../lib/tokens";
import { useFriends } from "../lib/use-friends";
import { LoadingIndicator } from "./LoadingIndicator";
import { PublicPersonAvatar } from "./PublicPersonAvatar";

export function HomeFriendsSection(props: {
  matchesOnly?: boolean;
  query: string;
  enabled?: boolean;
  disabled?: boolean;
  /** Includes server matches for phone numbers and cross-script spellings. */
  directoryMatches?: readonly DiscoveredPerson[];
  /** Already represented in the customer list for this search. */
  excludeAccountIds?: ReadonlySet<string>;
  onSelect: (person: DiscoveredPerson) => void;
}) {
  const rtl = useIsRTL();
  const friends = useFriends(props.enabled ?? true);
  const latest = useRef(props);
  latest.current = props;
  const query = normalize(props.query).replace(/^@/, "");
  const byAccount = new Map(
    friends.rows
      .map((person) => ({
        person,
        score: query
          ? Math.max(scoreMatch(query, person.name), scoreMatch(query, person.username ?? ""))
          : 1,
      }))
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score || a.person.name.localeCompare(b.person.name))
      .map(({ person }) => [person.account_id, person]),
  );
  if (query)
    for (const person of props.directoryMatches ?? [])
      if (person.is_friend && !friends.removedAccountIds.has(person.account_id))
        byAccount.set(person.account_id, person);
  const people = [...byAccount.values()].filter(
    (person) => !props.excludeAccountIds?.has(person.account_id),
  );
  const available = () => friends.isCurrent() && !latest.current.disabled;
  if (props.matchesOnly && (!query || !people.length)) return null;
  if (!friends.accountId || (byAccount.size > 0 && people.length === 0)) return null;
  return (
    <View testID="home-friends-section" style={styles.section}>
      <Text accessibilityRole="header" style={[styles.title, textDir(rtl), trackingSafe(rtl)]}>
        {t("friends.title")}
      </Text>
      {people.length > 0 ? (
        <View style={styles.card}>
          {people.map((person, index) => (
            <Pressable
              key={person.account_id}
              testID={`home-friend-${person.account_id}`}
              accessibilityRole="button"
              accessibilityLabel={[
                person.name,
                person.is_gold === true ? t("peopleProfile.gold") : null,
                t("peopleProfile.view"),
              ]
                .filter(Boolean)
                .join(", ")}
              accessibilityState={{ disabled: !!props.disabled }}
              disabled={props.disabled}
              onPress={() => {
                if (available()) latest.current.onSelect(person);
              }}
              style={({ pressed }) => [
                styles.row,
                rowDir(rtl),
                index > 0 && styles.divider,
                pressed && styles.pressed,
              ]}
            >
              <PublicPersonAvatar person={person} size={40} />
              <View style={styles.identity}>
                <Text style={[styles.name, textDir(rtl)]}>{person.name}</Text>
                <Text style={[styles.subtitle, textDir(rtl)]}>
                  {person.username ? ltrIsolate(`@${person.username}`) : t("peopleSearch.friend")}
                </Text>
              </View>
              <Ionicons
                name={rtl ? "chevron-back" : "chevron-forward"}
                size={18}
                color={colors.textSubtle}
              />
            </Pressable>
          ))}
        </View>
      ) : null}
      {!people.length && !friends.loaded && friends.loading ? (
        <View style={[styles.status, rowDir(rtl)]} accessibilityLiveRegion="polite">
          <LoadingIndicator size="small" color={colors.textSubtle} decorative />
          <Text style={[styles.hint, textDir(rtl)]}>{t("friends.loading")}</Text>
        </View>
      ) : !people.length && friends.offline && !friends.loaded ? (
        <Text style={[styles.hint, styles.empty, textDir(rtl)]}>{t("friends.offline")}</Text>
      ) : !people.length && friends.loaded && !friends.failed ? (
        <Text style={[styles.hint, styles.empty, textDir(rtl)]}>
          {t(query ? "friends.searchEmpty" : "friends.emptyHint")}
        </Text>
      ) : null}
      {friends.failed && !friends.offline ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("friends.failed")}
          disabled={props.disabled}
          onPress={() => {
            if (available()) friends.retry();
          }}
          style={styles.status}
        >
          <Text style={[styles.hint, textDir(rtl)]}>
            {t("friends.failed")} {t("peopleProfile.retry")}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { paddingHorizontal: 16, marginTop: 12, marginBottom: 8 },
  title: {
    ...typography.caption,
    color: colors.textSubtle,
    textTransform: "uppercase",
    marginBottom: 8,
  },
  card: {
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.md,
    overflow: "hidden",
    backgroundColor: colors.bgDefault,
  },
  row: { alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 12, minHeight: 64 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderDefault },
  pressed: { backgroundColor: colors.bgMuted },
  identity: { flex: 1, minWidth: 0 },
  name: { fontSize: 15, fontFamily: fonts.sansSemi, color: colors.textEmphasis, flexShrink: 1 },
  subtitle: { fontSize: 12, fontFamily: fonts.sansRegular, color: colors.textSubtle, marginTop: 2 },
  hint: { ...typography.bodySm, color: colors.textSubtle, flexShrink: 1 },
  status: { minHeight: TOUCH_MIN, alignItems: "center", gap: 8, paddingVertical: 8 },
  empty: { paddingVertical: 8 },
});

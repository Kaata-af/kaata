import { useLayoutEffect, type ReactElement } from "react";
import { StyleSheet, View } from "react-native";
import type { ListRest } from "../lib/list-rest";
import { useDrawable } from "../lib/sponsor-pictures";

/** Only the empty template participates in layout. Never keep a withdrawn
 * creative mounted, even while its space belongs to this visit. */
export function SponsorSlot({
  space,
  cut,
  rest,
  children,
}: {
  space: ReactElement;
  cut: boolean;
  rest: ListRest;
  children: ReactElement<{ slides?: readonly { image_url: string }[] }> | null;
}) {
  const drawable = useDrawable(children?.props.slides, true);
  const live = !!children && !cut && drawable;
  useLayoutEffect(() => rest.layoutChanged(), [rest, live]);
  return (
    <View
      testID="home-sponsor-slot"
      onLayout={rest.layoutChanged}
      style={styles.slot}
      pointerEvents={live ? "auto" : "none"}
    >
      <View
        style={styles.hidden}
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {space}
      </View>
      {live ? <View style={StyleSheet.absoluteFill}>{children}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  slot: { overflow: "hidden" },
  hidden: { opacity: 0 },
});

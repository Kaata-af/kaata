import { useEffect, useRef, type ReactNode } from "react";
import { AccessibilityInfo, StyleSheet, Text, View, type ViewInstance } from "react-native";
import { colors } from "../../lib/colors";
import { rowDir, textDir } from "../../lib/direction";
import { membersText } from "../../lib/members-copy";
import { typography } from "../../lib/tokens";
import { Button } from "../Button";
import { SectionHeader } from "../SettingsScreen";
import { Appear } from "./Appear";

/** The role a person has, in words. "Change" opens the choices in this place. */
export function RoleBlock(props: {
  title: string;
  line: string;
  /** Why nothing can be changed here. */
  reason?: string | null;
  /** The last change didn't work. */
  failure?: string | null;
  open?: boolean;
  busy?: boolean;
  /** Something else about this person is under way. */
  disabled?: boolean;
  onChange?: () => void;
  /** The choices, while open. */
  children?: ReactNode;
  isRTL: boolean;
}) {
  const { isRTL, open } = props;
  // A screen reader goes to the chosen role on opening (RoleChoices) and comes
  // back here on closing.
  const button = useRef<ViewInstance>(null);
  const was = useRef(!!open);
  useEffect(() => {
    if (was.current && !open && button.current)
      AccessibilityInfo.sendAccessibilityEvent(button.current, "focus");
    was.current = !!open;
  }, [open]);
  return (
    <>
      <SectionHeader label={membersText("role")} isRTL={isRTL} />
      <View style={[styles.block, rowDir(isRTL)]}>
        <View style={styles.text}>
          <Text style={[styles.title, textDir(isRTL)]}>{props.title}</Text>
          <Text style={[styles.line, textDir(isRTL)]} accessibilityLiveRegion="polite">
            {props.failure ?? props.line}
          </Text>
          {props.reason ? (
            <Text style={[styles.line, textDir(isRTL)]}>{props.reason}</Text>
          ) : null}
        </View>
        {props.onChange ? (
          <View ref={button} accessible={false} collapsable={false}>
            <Button
              size="pill"
              variant="muted"
              icon={open ? "close-outline" : "create-outline"}
              label={membersText(open ? "close" : "change")}
              onPress={props.onChange}
              loading={props.busy}
              disabled={!!props.disabled}
              expanded={open}
            />
          </View>
        ) : null}
      </View>
      {open ? (
        <Appear>{props.children}</Appear>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  // With very large text the button moves below the words.
  block: {
    flexWrap: "wrap",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 20,
    paddingTop: 4,
    paddingBottom: 14,
  },
  text: { flexGrow: 1, flexShrink: 1, flexBasis: 180, minWidth: 0 },
  title: { ...typography.title, color: colors.textEmphasis },
  line: { ...typography.bodySm, color: colors.textSubtle, marginTop: 2 },
});

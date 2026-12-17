import type { ReactNode, RefObject } from "react";
import { useEffect, useRef } from "react";
import { BackHandler, ScrollView, StyleSheet, View, type ViewInstance } from "react-native";
import { SheetBackdrop } from "./SheetBackdrop";
import { colors } from "../lib/colors";
import { lift } from "../lib/tokens";

export type FilterAnchor = { x: number; y: number; width: number; height: number };
export type FilterViewport = {
  width: number;
  height: number;
  topInset?: number;
  bottomInset?: number;
};

/** Coordinates are relative to the full-screen host, including the navigation. */
export function filterPopoverLayout(anchor: FilterAnchor, viewport: FilterViewport, below = false) {
  const gutter = 12;
  const gap = 8;
  const top = gutter + Math.max(0, viewport.topInset ?? 0);
  const width = Math.max(0, viewport.width - gutter * 2);
  const anchorY = Math.max(top + gap, Math.min(anchor.y, viewport.height));
  const left = (viewport.width - width) / 2;
  const arrowLeft = Math.max(12, Math.min(anchor.x + anchor.width / 2 - left - 5, width - 22));
  if (below) {
    const panelTop = Math.max(top, anchor.y + anchor.height + gap);
    return {
      left,
      width,
      top: panelTop,
      maxHeight: Math.max(0, viewport.height - panelTop - gutter - (viewport.bottomInset ?? 0)),
      arrowLeft,
    };
  }
  return {
    left,
    width,
    bottom: Math.max(gap, viewport.height - anchorY + gap),
    maxHeight: Math.max(0, anchorY - top - gap),
    arrowLeft,
  };
}

/** An anchored overlay: opening filters never changes the customer list's layout. */
export function HomeFilterPopover(props: {
  visible: boolean;
  below?: boolean;
  contextKey: string;
  anchor: FilterAnchor | null;
  viewport: FilterViewport;
  blurTarget: RefObject<ViewInstance | null>;
  disabled?: boolean;
  keyboardVisible?: boolean;
  onDismissKeyboard?: () => void;
  onDismiss: () => void;
  renderToggle?: (control: { onPress: () => void; disabled: boolean }) => ReactNode;
  children: ReactNode;
}) {
  const latest = useRef(props);
  latest.current = props;
  const mounted = useRef(true);
  const session = useRef({ visible: props.visible, key: props.contextKey, version: 0 });
  if (session.current.visible !== props.visible || session.current.key !== props.contextKey) {
    session.current = {
      visible: props.visible,
      key: props.contextKey,
      version: session.current.version + 1,
    };
  }
  const version = session.current.version;
  const current = () =>
    mounted.current && session.current.visible && session.current.version === version;
  const dismiss = () => {
    if (current() && !latest.current.disabled) latest.current.onDismiss();
  };
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!props.visible) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!current()) return false;
      // A Back press during native keyboard dismissal belongs to the keyboard,
      // so the popup remains open until a subsequent press.
      if (latest.current.keyboardVisible && latest.current.onDismissKeyboard) {
        latest.current.onDismissKeyboard();
        return true;
      }
      dismiss();
      return true;
    });
    return () => back.remove();
  }, [props.visible, props.contextKey]);

  if (!props.visible || !props.anchor || props.viewport.width <= 0 || props.viewport.height <= 0)
    return null;
  const { arrowLeft, ...position } = filterPopoverLayout(props.anchor, props.viewport, props.below);
  return (
    <View style={styles.overlay} pointerEvents="box-none" accessibilityViewIsModal>
      <SheetBackdrop blurTarget={props.blurTarget} disabled={props.disabled} onDismiss={dismiss} />
      <View style={[styles.panel, position]}>
        <View
          pointerEvents="none"
          style={[styles.arrow, props.below ? styles.up : styles.down, { left: arrowLeft }]}
          accessible={false}
        />
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="always"
          bounces={false}
          nestedScrollEnabled
          pointerEvents={props.disabled ? "none" : "auto"}
        >
          {props.children}
        </ScrollView>
      </View>
      {props.renderToggle ? (
        <View
          testID="filter-popover-toggle"
          style={[
            styles.toggle,
            {
              left: props.anchor.x,
              top: props.anchor.y,
              width: props.anchor.width,
              height: props.anchor.height,
            },
          ]}
        >
          {props.renderToggle({ onPress: dismiss, disabled: Boolean(props.disabled) })}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFill, zIndex: 40 },
  toggle: { position: "absolute" },
  panel: {
    position: "absolute",
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: 14,
    backgroundColor: colors.bgDefault,
    ...lift,
  },
  scroll: { flexGrow: 0, flexShrink: 1, minHeight: 0, borderRadius: 14 },
  content: { padding: 8, gap: 8 },
  down: { bottom: -6, transform: [{ rotate: "45deg" }] },
  up: { top: -6, transform: [{ rotate: "225deg" }] },
  arrow: {
    position: "absolute",
    width: 10,
    height: 10,
    backgroundColor: colors.bgDefault,
    borderRightWidth: 1,
    borderBottomWidth: 1,
    borderColor: colors.borderDefault,
  },
});

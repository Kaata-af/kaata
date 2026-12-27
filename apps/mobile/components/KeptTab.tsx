// A page of the tab bar that was opened once stays as it was: its rows, its scroll
// position, its open book. Coming back shows it at once instead of building it again
// behind grey blocks.
//
// While it is hidden it costs nothing: React stops its effects (reads, timers,
// listeners, the keyboard), and it is not drawn again until it is shown. On the way
// back its effects start as on a first visit, so everything is read again under the
// page that already stands there.
import { Activity, useRef, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";

/** Give it a key with the kaata and the account, so nothing stays from another one. */
export function KeptTab({ active, children }: { active: boolean; children: ReactNode }) {
  const page = useRef<ReactNode>(null);
  if (active) page.current = children;
  if (page.current === null) return null;
  return (
    <Activity mode={active ? "visible" : "hidden"}>
      <View style={styles.page}>{page.current}</View>
    </Activity>
  );
}

const styles = StyleSheet.create({ page: { flex: 1, minHeight: 0 } });

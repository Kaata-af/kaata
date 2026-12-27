// A customer without a single tally. This is where one that was added by mistake is
// noticed, so Edit and Remove from list stand in the middle of the empty page.
import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { ConfirmDialog } from "./ConfirmDialog";
import { EmptyState } from "./EmptyState";
import { RecordActions } from "./RecordActions";
import { useToast } from "./Toast";
import { useIsRTL } from "../lib/direction";
import { editText } from "../lib/edit-text";
import { belongsToOpenKaata, useCustomerScope } from "../lib/home-scope";
import { removeReviewed, reviewQuestion, type RemovalPrompt } from "../lib/quick-removal";

export function EmptyCustomer({
  person,
  vaultId,
  subtitle,
  onEdit,
  onRemoved,
  removable,
}: {
  person: { id: string; name: string };
  vaultId: string | null;
  subtitle?: string;
  /** Left out for somebody who may not change customers. */
  onEdit?: () => void;
  /** The customer is off the list: leave the page. */
  onRemoved: () => void;
  /** Not for a customer who shares an account with me. */
  removable: boolean;
}) {
  const isRTL = useIsRTL();
  const toast = useToast();
  const running = useRef(false);
  const [busy, setBusy] = useState(false);

  const owner = useCustomerScope();
  const [prompt, setPrompt] = useState<RemovalPrompt | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const target = useRef(person.id);
  target.current = person.id;
  const current = () =>
    mounted.current && belongsToOpenKaata(owner) && owner.vaultId === vaultId && target.current === person.id;
  const visible = !!prompt && current() && belongsToOpenKaata(prompt.review.scope) &&
    prompt.review.people.some(row => row.id === person.id);

  async function remove(reviewed = false) {
    if (running.current || !owner || !current() || (reviewed && !visible)) return;
    running.current = true;
    setBusy(true);
    try {
      const result = await removeReviewed([person], owner, {
        current, prompt: reviewed ? prompt : null, expectPrivate: true,
      });
      if (!current()) return;
      setPrompt(result.prompt ?? null);
      if (result.gone.length) onRemoved();
      else if (result.problem) toast.push(result.problem, "error");
    } catch {
      if (current()) toast.push(editText("failed"), "error");
    } finally {
      running.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  return (
    <View style={styles.page}>
      <EmptyState size="inline" title={editText("noTallies")} subtitle={subtitle} isRTL={isRTL} />
      {onEdit ? (
        <RecordActions
          testID="empty-customer"
          place="inside"
          start={{
            label: editText("edit"),
            icon: "create-outline",
            onPress: onEdit,
            disabled: busy,
          }}
          end={
            removable
              ? {
                  label: editText("removeFromList"),
                  icon: "archive-outline",
                  busy,
                  onPress: () => void remove(),
                }
              : null
          }
        />
      ) : null}
      <ConfirmDialog
        {...reviewQuestion(prompt)}
        visible={visible}
        guarded
        scrollable
        confirmDisabled={busy || !!prompt?.review.missing.length}
        onCancel={() => setPrompt(null)}
        onConfirm={() => void remove(true)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { paddingVertical: 24, paddingHorizontal: 20 },
});

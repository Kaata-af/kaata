import { useLocalSearchParams, useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { EmptyState } from "../components/EmptyState";
import { HawalaPage } from "../components/HawalaPage";
import { ScreenHeader } from "../components/SettingsScreen";
import { colors } from "../lib/colors";
import { getAccountIdSync } from "../lib/db-tx";
import { useIsRTL } from "../lib/direction";
import { hawalaCopy } from "../lib/hawala-copy";
import { getLocale } from "../lib/i18n";
import { transactionUUID } from "../lib/transaction-model";
import { useTransactions } from "../lib/transactions";

// A tally can outlive its original account association after a correction.
// Resolve the journal ID, never the note, customer, or current hawala number.
export default function LinkedHawala() {
  const { id, vault, account } = useLocalSearchParams<{
    id?: string;
    vault?: string;
    account?: string;
  }>();
  const router = useRouter();
  const rtl = useIsRTL();
  const c = hawalaCopy[getLocale()];
  const book = useTransactions();
  const close = () => (router.canGoBack() ? router.back() : router.replace("/"));
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bgDefault }}>
      <ScreenHeader title={c.title} isRTL={rtl} onBack={close} />
      {typeof id === "string" &&
      transactionUUID.test(id) &&
      account &&
      account === getAccountIdSync() &&
      vault &&
      book.vaultId === vault ? (
        <HawalaPage book={book} linked={{ id, close }} bottomClearance={0} />
      ) : (
        <EmptyState title={c.failed} isRTL={rtl} />
      )}
    </SafeAreaView>
  );
}

import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { InventoryHome } from "../components/inventory/InventoryHome";
import { p } from "../components/inventory/parts";
import { ScreenHeader } from "../components/SettingsScreen";
import { useIsRTL } from "../lib/direction";
import { getLocale } from "../lib/i18n";
import { inventoryHomeCopy } from "../lib/inventory-copy";

export default function InventoryScreen() {
  const router = useRouter();
  const rtl = useIsRTL();
  return (
    <SafeAreaView style={p.page}>
      <InventoryHome
        header={
          <ScreenHeader
            title={inventoryHomeCopy[getLocale()].title}
            isRTL={rtl}
            onBack={() => router.back()}
          />
        }
        bottomClearance={0}
      />
    </SafeAreaView>
  );
}

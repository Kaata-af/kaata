import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { inventoryStyles } from "../components/InventoryControls";
import { InventoryPage } from "../components/InventoryPage";
import { ScreenHeader } from "../components/SettingsScreen";
import { useIsRTL } from "../lib/direction";
import { getLocale } from "../lib/i18n";
import { inventoryHomeCopy } from "../lib/inventory-copy";

export default function InventoryScreen() {
  const router = useRouter();
  const rtl = useIsRTL();
  return (
    <SafeAreaView style={inventoryStyles.page}>
      <InventoryPage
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

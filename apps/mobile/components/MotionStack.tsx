import { Stack, useRouter } from "expo-router";
import { useEffect, useState, type PropsWithChildren } from "react";
import { AppState } from "react-native";
import { colors } from "../lib/colors";
import { goldPrimary, PrimaryTheme, standardPrimary } from "../lib/primary-theme";
import { usePro } from "../lib/pro";
import {
  getSessionAccountIdSync,
  onAccountIdentityChanged,
  onLimitedAccessChanged,
} from "../lib/db-tx";
import { useSheetMotionPreference } from "./SheetBackdrop";

/** Change navigation motion without replacing the navigator or its routes. */
export function MotionStack({ children }: PropsWithChildren) {
  const gold = usePro();
  const reducedMotion = useSheetMotionPreference();
  const router = useRouter();
  const [accessEpoch, setAccessEpoch] = useState(0);
  useEffect(
    () =>
      onLimitedAccessChanged((lostActive) => {
        if (!lostActive) return;
        // Discard already-rendered customer, member and report screens as soon
        // as a full seat is downgraded, including screens behind the top one.
        setAccessEpoch((epoch) => epoch + 1);
        router.dismissTo("/");
      }),
    [router],
  );
  useEffect(() => {
    // Access changes must reach phones even when automatic backup is off.
    const check = () => {
      if (!getSessionAccountIdSync()) return;
      void import("../lib/vault-api").then(({ listVaults }) => listVaults()).catch(() => {});
    };
    check();
    const unsubscribe = onAccountIdentityChanged(check);
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") check();
    });
    return () => {
      unsubscribe();
      listener.remove();
    };
  }, []);
  return (
    <PrimaryTheme.Provider value={gold.active ? goldPrimary : standardPrimary}>
      <Stack
        key={accessEpoch}
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.bgDefault },
          animation: reducedMotion ? "none" : "default",
        }}
      >
        {children}
      </Stack>
    </PrimaryTheme.Provider>
  );
}

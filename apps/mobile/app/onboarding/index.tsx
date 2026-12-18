import { getLocales } from "expo-localization";
import { Redirect, type Href } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { colors } from "../../lib/colors";
import { getAppMeta, getLocalSelf } from "../../lib/db";
import { parseOnboardingStep, pickInitialRoute } from "../../lib/onboarding-route";
import { LoadingIndicator } from "../../components/LoadingIndicator";

// `/onboarding` (no trailing path) used to be the single-step name form.
// Now it's a directory of {language, calendar, auth, profile, kaata, ...} screens.
// Keep this index stub so anyone (deep links, hard-coded references,
// future Settings "Re-do setup" affordance) hitting `/onboarding` lands
// on a real screen instead of an ambiguous 404.

export default function OnboardingIndex() {
  const [target, setTarget] = useState<Href | null>(null);
  useEffect(() => {
    let cancelled = false;
    const deviceLang = (getLocales()[0]?.languageCode ?? "en").toLowerCase();
    const deviceIsPersian = deviceLang === "fa" || deviceLang === "prs" || deviceLang === "ps";
    void (async () => {
      const [self, rawStep, accountId, restoreAccountId, cancelledDeletionAccountId] =
        await Promise.all([
          getLocalSelf(),
          getAppMeta("onboarding_step"),
          getAppMeta("account_id"),
          getAppMeta("onboarding_restore_account"),
          getAppMeta("account_deletion_cancelled"),
        ]);
      if (!cancelled)
        setTarget(
          (
            "/" +
            pickInitialRoute({
              hasOnboarded: !!self,
              onboardingStep: parseOnboardingStep(rawStep),
              accountId,
              restoreAccountId,
              deviceIsPersian,
              cancelledDeletionAccountId,
            })
          ).replace("/index", "/") as Href,
        );
    })().catch(() => {
      if (!cancelled) setTarget(deviceIsPersian ? "/onboarding/calendar" : "/onboarding/language");
    });
    return () => {
      cancelled = true;
    };
  }, []);
  if (target) return <Redirect href={target} />;
  return (
    <View style={{ flex: 1, backgroundColor: colors.bgWarm, justifyContent: "center" }}>
      <LoadingIndicator color={colors.textSubtle} />
    </View>
  );
}

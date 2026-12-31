import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { BackHandler, KeyboardAvoidingView, Platform, ScrollView, StyleSheet } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { DebtsAfterForm } from "../../components/DebtsAfterForm";
import { OnboardingHeader, OnboardingIntro, onboardingStyles } from "../../components/Onboarding";
import { debtsAfterCopy } from "../../lib/debts-after-copy";
import { withPerson } from "../../lib/debts-after-model";
import { currentDebtsAfter, debtsAfterScope, saveDebtsAfter } from "../../lib/debts-after-store";
import { useIsRTL } from "../../lib/direction";
import { getLocale } from "../../lib/i18n";
import { useOnboardingKeyboardScroll } from "../../lib/use-onboarding-keyboard-scroll";

// One question between the first kaata and its confirmation. The kaata exists and
// the setup is done, so leaving here loses nothing and the question never returns:
// it can be answered in the profile. The next screen still opens an invitation.
export default function OnboardingDebtsScreen() {
  // Paint again when the language changes.
  useIsRTL();
  const c = debtsAfterCopy[getLocale()];
  const router = useRouter();
  const { name } = useLocalSearchParams<{ name?: string }>();
  const { scrollProps, focusInput, blurInput } = useOnboardingKeyboardScroll();
  const left = useRef(false);

  function goOn() {
    if (left.current) return;
    left.current = true;
    router.replace({ pathname: "/onboarding/success", params: name ? { name } : {} });
  }
  // Whoever opened this page, also when somebody else signs in meanwhile.
  const [scope] = useState(debtsAfterScope);
  const go = useRef(goOn);
  go.current = goOn;
  useEffect(() => {
    if (scope === null || currentDebtsAfter().name) go.current();
    // Android's Back is the same as Later.
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      go.current();
      return true;
    });
    return () => back.remove();
  }, [scope]);

  return (
    <SafeAreaView style={onboardingStyles.screen}>
      <OnboardingHeader />
      <KeyboardAvoidingView
        style={styles.body}
        behavior="height"
        enabled={Platform.OS === "android"}
      >
        <ScrollView
          {...scrollProps}
          style={styles.body}
          contentContainerStyle={onboardingStyles.content}
          showsVerticalScrollIndicator={false}
        >
          <OnboardingIntro title={c.question} description={c.onboardingIntro} />
          <DebtsAfterForm
            initial={{ name: "", phone: "" }}
            onSave={async (person, phone) => {
              if (scope === null) return goOn();
              // Only a first person. Another one is chosen in the profile.
              await saveDebtsAfter(scope, (now) => (now.name ? now : withPerson(now, person, phone)));
              goOn();
            }}
            otherLabel={c.later}
            onOther={goOn}
            focusInput={focusInput}
            blurInput={blurInput}
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({ body: { flex: 1 } });

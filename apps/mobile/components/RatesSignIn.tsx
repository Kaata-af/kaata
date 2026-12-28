import { useState } from "react";
import { useIsRTL } from "../lib/direction";
import { getLocale, t } from "../lib/i18n";
import { ratesCopy } from "../lib/rates-copy";
import { Button } from "./Button";
import { EmptyState } from "./EmptyState";
import { SignInHere } from "./SignInHere";

/** Exchange rates come with the account. A phone can lose its sign-in while one of
 * their pages is open. The page stays, and shows them again after signing in. */
export function RatesSignIn() {
  const rtl = useIsRTL();
  const [signing, setSigning] = useState(false);
  return (
    <>
      <EmptyState
        icon="log-in-outline"
        title={t("home.safety.signedOut")}
        subtitle={ratesCopy[getLocale()].signIn}
        isRTL={rtl}
        action={<Button label={t("home.safety.signIn")} onPress={() => setSigning(true)} />}
      />
      {signing ? (
        <SignInHere onClose={() => setSigning(false)} onSignedIn={() => setSigning(false)} />
      ) : null}
    </>
  );
}

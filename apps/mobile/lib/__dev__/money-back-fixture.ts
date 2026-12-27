import { compileUI, jsx, uiHooks } from "./ui-fixture";

export function moneyBackFixture(hooks: ReturnType<typeof uiHooks>) {
  let blocked: ((options: { repeat: () => void }) => void) | null = null;
  const module = compileUI("../../components/useMoneyBack", {
    react: hooks.react,
    "react/jsx-runtime": { jsx },
    "react-native": { Keyboard: { dismiss() {} } },
    "expo-router": {
      usePreventRemove: (prevent: boolean, callback: typeof blocked) => {
        blocked = prevent ? callback : null;
        return () => { blocked = null; };
      },
    },
    "../lib/i18n": { getLocale: () => "en", t: (key: string) => key },
    "../lib/transaction-copy": { transactionCopy: { en: { draftTitle: "Leave without saving?" } } },
    "./ConfirmDialog": { ConfirmDialog: "ConfirmDialog" },
  });
  return { module, pop: (repeat: () => void) => blocked ? blocked({ repeat }) : repeat() };
}

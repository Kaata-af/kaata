import { requireOptionalNativeModule } from "expo-modules-core";

export type CheckoutAvailability = "available" | "unsupported" | "unverified";

type Storefront = {
  hesabPayAvailability?: () => Promise<CheckoutAvailability>;
  canOpenHesabPay?: () => Promise<boolean>;
};

// Never expose the store's country or reuse a previous result. An old binary
// returned false for both an unsupported store and a failed lookup.
export async function hesabPayAvailability(): Promise<CheckoutAvailability> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const store = requireOptionalNativeModule<Storefront>("KaataStorefront");
    if (!store) return "unverified";
    const check = store.hesabPayAvailability
      ? store.hesabPayAvailability()
      : store.canOpenHesabPay?.().then((ok) => (ok === true ? "available" : "unverified"));
    const result = await Promise.race([
      check,
      new Promise<"unverified">((resolve) => {
        timeout = setTimeout(() => resolve("unverified"), 6000);
      }),
    ]);
    return result === "available" || result === "unsupported" ? result : "unverified";
  } catch {
    return "unverified";
  } finally {
    clearTimeout(timeout);
  }
}

export async function canOpenHesabPay(): Promise<boolean> {
  return (await hesabPayAvailability()) === "available";
}

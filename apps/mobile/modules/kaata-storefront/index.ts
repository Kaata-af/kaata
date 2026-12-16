import { requireOptionalNativeModule } from "expo-modules-core";

type Storefront = { canOpenHesabPay(): Promise<boolean> };

// Older binaries, Expo Go and signed-out stores can still sync membership.
export async function canOpenHesabPay(): Promise<boolean> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const store = requireOptionalNativeModule<Storefront>("KaataStorefront");
    if (!store) return false;
    return (
      (await Promise.race([
        store.canOpenHesabPay(),
        new Promise<false>((resolve) => {
          timeout = setTimeout(() => resolve(false), 6000);
        }),
      ])) === true
    );
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

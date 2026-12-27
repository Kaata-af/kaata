// The real memory of ad pictures, on a phone whose pictures, internet and
// visits a test controls.
import { compileUI, uiHooks } from "./ui-fixture";

export function sponsorPictures(react: object = uiHooks().react) {
  const drawable = new Set<string>();
  const asked: string[] = [];
  const renewed: string[] = [];
  let online = true;
  let visit: (() => void | (() => void)) | null = null;
  let leave: void | (() => void);
  let network: ((state: { isConnected: boolean }) => void) | null = null;
  let foreground: (() => void) | null = null;
  const api = compileUI("../sponsor-pictures", {
    react: { ...react, useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read() },
    "react-native": {
      AppState: {
        currentState: "active",
        addEventListener: (_event: string, listener: () => void) => {
          foreground = listener;
          return { remove: () => (foreground = null) };
        },
      },
      Image: {
        getSize: async (url: string) => {
          asked.push(url);
          if (!drawable.has(url)) throw new Error("Not a picture");
          return { width: 640, height: 100 };
        },
      },
    },
    "expo-network": {
      addNetworkStateListener: (listener: typeof network) => {
        network = listener;
        return { remove: () => (network = null) };
      },
    },
    "expo-router": {
      useFocusEffect: (effect: () => void | (() => void)) => {
        if (visit === effect) return;
        leave?.();
        visit = effect;
        leave = effect();
      },
    },
    "./api": { getBackendUrl: async () => "https://api.example.invalid/" },
    "./sponsor-artwork-cache": {
      renewSponsorArtwork: async (backend: string, url: string) => {
        renewed.push(backend + " " + url);
        if (!online) throw new Error("Offline");
        drawable.add(url);
      },
    },
  }) as typeof import("../sponsor-pictures");
  return {
    api,
    drawable,
    asked,
    renewed,
    offline: () => void (online = false),
    connect: () => {
      online = true;
      network?.({ isConnected: true });
    },
    openHome: () => {
      leave?.();
      leave = visit?.();
    },
    openApp: () => foreground?.(),
  };
}

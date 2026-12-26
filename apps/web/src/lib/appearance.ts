import { useSyncExternalStore } from "react";

// How the web app looks on this device. It starts in the light look, and every
// page outside /app always stays in it.
export const APPEARANCES = ["light", "dark", "system"] as const;
export type Appearance = (typeof APPEARANCES)[number];

const KEY = "kaata_web_appearance";
const CHANGED = "kaata:appearance";
const NIGHT = "(prefers-color-scheme: dark)";

export function savedAppearance(): Appearance {
  try {
    const saved = localStorage.getItem(KEY);
    return saved === "dark" || saved === "system" ? saved : "light";
  } catch {
    return "light";
  }
}

export function saveAppearance(value: Appearance) {
  try {
    if (value === "light") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, value);
  } catch {
    // A browser that keeps nothing stays in the light look.
  }
  window.dispatchEvent(new Event(CHANGED));
}

export function appearanceIsDark(): boolean {
  const saved = savedAppearance();
  return saved === "dark" || (saved === "system" && window.matchMedia(NIGHT).matches);
}

// Another tab, and the phone's own switch at sunset, change it as well.
function watch(update: () => void) {
  const night = window.matchMedia(NIGHT);
  night.addEventListener("change", update);
  window.addEventListener("storage", update);
  window.addEventListener(CHANGED, update);
  return () => {
    night.removeEventListener("change", update);
    window.removeEventListener("storage", update);
    window.removeEventListener(CHANGED, update);
  };
}

export const useAppearance = () =>
  useSyncExternalStore<Appearance>(watch, savedAppearance, () => "light");
export const useDark = () => useSyncExternalStore(watch, appearanceIsDark, () => false);

export const isAppAddress = (pathname: string) => /^\/app(\/|$)/.test(pathname);

// The browser colors its own bar like the page, or like the gray bar at the
// top of the app on a phone.
const BARS = { light: ["#ffffff", "#f5f5f5"], dark: ["#171717", "#121212"] };
export function paintBrowserBar(gray = false) {
  const meta = document.querySelector<HTMLMetaElement>("meta[name=theme-color]");
  const dark = document.documentElement.classList.contains("dark");
  if (meta) meta.content = BARS[dark ? "dark" : "light"][gray ? 1 : 0];
}

export function showAppearance(dark: boolean) {
  document.documentElement.classList.toggle("dark", dark);
  const scheme = document.querySelector<HTMLMetaElement>("meta[name=color-scheme]");
  if (scheme) scheme.content = dark ? "dark" : "only light";
  paintBrowserBar();
}

// The same decision, made in the head of /app before anything is drawn, so a
// dark page never flashes white. The page's security rules let this text run by
// its fingerprint: appearance.test.ts names the line in the Caddyfile to change.
export const appearanceScript = [
  `try{var a=localStorage.getItem("${KEY}");`,
  `if(a==="dark"||a==="system"&&matchMedia("${NIGHT}").matches){`,
  `document.documentElement.classList.add("dark");`,
  `document.querySelector("meta[name=color-scheme]").content="dark";`,
  `document.querySelector("meta[name=theme-color]").content="${BARS.dark[0]}"}}catch(e){}`,
].join("");

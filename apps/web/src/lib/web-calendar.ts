import { useSyncExternalStore } from "react";
import type { Lang } from "./language";

// The months a date field shows. It starts with the calendar of the language
// and remembers another choice on this device. Saved dates never depend on it.
export type WebCalendar = "jalali" | "gregorian";

const KEY = "kaata_web_calendar";
const CHANGED = "kaata:calendar";

function saved(): WebCalendar | null {
  try {
    const value = localStorage.getItem(KEY);
    return value === "jalali" || value === "gregorian" ? value : null;
  } catch {
    return null;
  }
}

export function saveCalendar(value: WebCalendar) {
  try {
    localStorage.setItem(KEY, value);
  } catch {
    // A browser that keeps nothing goes back to the calendar of the language.
  }
  window.dispatchEvent(new Event(CHANGED));
}

function watch(update: () => void) {
  window.addEventListener("storage", update);
  window.addEventListener(CHANGED, update);
  return () => {
    window.removeEventListener("storage", update);
    window.removeEventListener(CHANGED, update);
  };
}

export function useCalendar(lang: Lang): WebCalendar {
  const choice = useSyncExternalStore(watch, saved, () => null);
  return choice ?? (lang === "en" ? "gregorian" : "jalali");
}

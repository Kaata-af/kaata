import type { PhonePlatform } from "./web-phone";
import { WEB_ROUTES, WORKSPACE_PATHS } from "./web-routes";

/** The pages people reach from an ad, each for its own kind of reader. */
export type LandingPage = "home" | "personal" | "inventory" | "hawala";

// Kaata for iPhone 3.0 has no hawalas yet. Empty this list once a version from
// 3.1 on is public in the App Store.
const MISSING_ON_IPHONE: readonly LandingPage[] = ["hawala"];

/**
 * Where someone can start on this device. A phone goes straight to its store.
 * A computer opens the counter tools in the browser, and shows the code to scan
 * for the pages that are about a phone.
 */
export function startingPoint(
  page: LandingPage,
  phone: PhonePlatform | null,
): "play" | "appstore" | "download" | "web" {
  if (phone === "android") return "play";
  if (phone === "ios") return MISSING_ON_IPHONE.includes(page) ? "web" : "appstore";
  if (phone) return "download";
  return page === "hawala" || page === "inventory" ? "web" : "download";
}

/** Kaata web, opened on what the page is about. */
export const landingWorkspace = (page?: LandingPage) =>
  page === "hawala" || page === "inventory" ? WORKSPACE_PATHS[page] : WEB_ROUTES.workspace;

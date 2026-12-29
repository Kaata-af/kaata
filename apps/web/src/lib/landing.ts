import type { PhonePlatform } from "./web-phone";
import { WEB_ROUTES, WORKSPACE_PATHS } from "./web-routes";

/**
 * The pages people reach from an ad or a message. The first four are each for
 * their own kind of reader.
 */
export type LandingPage = "home" | "personal" | "inventory" | "hawala" | "pricing" | "links";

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
  if (phone === "ios") return "appstore";
  if (phone) return "download";
  return page === "hawala" || page === "inventory" ? "web" : "download";
}

/** Kaata web, opened on what the page is about. */
export const landingWorkspace = (page?: LandingPage) =>
  page === "hawala" || page === "inventory" ? WORKSPACE_PATHS[page] : WEB_ROUTES.workspace;

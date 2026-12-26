import { readWebBrowserValue, writeWebBrowserValue } from "./web-browser-storage";
import { WEB_ROUTES, workspacePeople, workspacePlace, workspaceSettings } from "./web-routes";

function workspaceReturnKey(accountID: string) {
  return `kaata_web_last_page:${accountID}`;
}

function workspaceReturnPath(pathname: string) {
  if (workspacePlace(pathname) || workspaceSettings(pathname)) return pathname.replace(/\/$/, "");
  if (workspacePeople(pathname)) return WEB_ROUTES.people;
}

export function readWorkspaceReturn(accountID: string) {
  try {
    const saved = readWebBrowserValue(workspaceReturnKey(accountID));
    if (saved) return workspaceReturnPath(saved) ?? WEB_ROUTES.workspace;
  } catch {
    // Browsers without storage still open the workspace.
  }
  return WEB_ROUTES.workspace;
}

export function rememberWorkspaceReturn(accountID: string, pathname: string) {
  const path = workspaceReturnPath(pathname);
  if (!path) return;
  try {
    writeWebBrowserValue(workspaceReturnKey(accountID), path);
  } catch {
    // Navigation still works in browsers without storage.
  }
}

import { WebApiError, webSessionRequest, type WebSession } from "./web-auth";

export function parseWebDiscovery(value: unknown): boolean {
  if (
    !value ||
    typeof value !== "object" ||
    typeof (value as Record<string, unknown>).discovery_enabled !== "boolean"
  )
    throw new WebApiError("Search visibility could not be confirmed.", 502, "invalid_response");
  return (value as { discovery_enabled: boolean }).discovery_enabled;
}

export async function getWebDiscovery(session: WebSession, signal?: AbortSignal): Promise<boolean> {
  return parseWebDiscovery(await webSessionRequest(session, "/v1/account/me", { signal }));
}

/** One request per explicit choice. A lost response must be reconciled with GET. */
export async function setWebDiscovery(
  session: WebSession,
  enabled: boolean,
  signal?: AbortSignal,
): Promise<boolean> {
  const value = await webSessionRequest(session, "/v1/account/discovery", {
    method: "PUT",
    body: JSON.stringify({ enabled }),
    signal,
  });
  const saved = parseWebDiscovery(value);
  if (saved !== enabled)
    throw new WebApiError("Search visibility could not be confirmed.", 502, "invalid_response");
  return saved;
}

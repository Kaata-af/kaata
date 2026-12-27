// Execute the real snapshot fetch with controlled headers/body and deadline.
// No network, account credentials, or persistent database is involved.
import assert from "node:assert/strict";
import { compileUI, deferred, settleUI } from "./ui-fixture";

function fixture(status = 200) {
  const headers = deferred<void>();
  const body = deferred<unknown>();
  let deadline: (() => void) | null = null;
  let signal: AbortSignal | undefined;
  let clearCount = 0;
  let bodyReads = 0;
  const restore = compileUI(
    "../restore",
    {
      "./credit-policy-cache": {},
      "./credit-alert-observation": require("../credit-alert-observation"),
      "./api": { getBackendUrl: async () => "https://snapshot.invalid" },
      "./auth": { getSessionJWT: async () => "synthetic-session" },
      "./db-tx": { getDb: async () => ({ getFirstAsync: async () => null }) },
      "./currency-sync": require("../currency-sync"),
      "./hlc": {},
      "./projection/field-hlc": {},
      "./entry-date": require("../entry-date"),
      "./currency-metadata": require("../currency-metadata"),
      "./currency-scope": require("../currency-scope"),
      "./customer-group-restore": {},
      "./projection/ingest-row": {},
      "./projection/sweep": {},
      "./sync/cursor": {},
    },
    {
      setTimeout: (callback: () => void, ms: number) => {
        assert.equal(ms, 30_000);
        deadline = callback;
        return 1;
      },
      clearTimeout: (id: number) => {
        assert.equal(id, 1);
        clearCount++;
        deadline = null;
      },
      fetch: async (url: string, init: RequestInit) => {
        assert.equal(url, "https://snapshot.invalid/v1/sync/snapshot?vault_id=joined-kaata");
        assert.equal(
          (init.headers as Record<string, string>).Authorization,
          "Bearer synthetic-session",
        );
        signal = init.signal!;
        await headers.promise;
        return {
          status,
          ok: status >= 200 && status < 300,
          json: () => {
            bodyReads++;
            return body.promise;
          },
        };
      },
    },
  );
  return {
    restore,
    headers,
    body,
    get signal() {
      return signal;
    },
    get clearCount() {
      return clearCount;
    },
    get bodyReads() {
      return bodyReads;
    },
    fireDeadline() {
      assert.ok(deadline, "deadline must remain active through body consumption");
      deadline();
    },
    run: (fallbackToEvents = false) =>
      restore.fetchSnapshot({ defaultVaultId: "joined-kaata", fallbackToEvents }),
  };
}

async function run() {
  // A stalled body after successful headers must be bounded even when the
  // mocked body reader never observes AbortSignal (native implementations can
  // deliver cancellation late). This is the invite pre-witness stall regression.
  const stalledBody = fixture();
  const pendingBody = stalledBody.run();
  stalledBody.headers.resolve();
  await settleUI();
  assert.equal(stalledBody.bodyReads, 1);
  assert.equal(stalledBody.clearCount, 0, "headers alone must not clear timeout");
  const bodyRejected = assert.rejects(pendingBody, stalledBody.restore.RestoreTimeoutError);
  stalledBody.fireDeadline();
  await bodyRejected;
  assert.equal(stalledBody.signal?.aborted, true);
  assert.equal(stalledBody.clearCount, 1);
  stalledBody.body.resolve({ late: true });
  await settleUI();

  // The same deadline also bounds a fetch which never returns headers.
  const stalledHeaders = fixture();
  const pendingHeaders = stalledHeaders.run();
  await settleUI();
  const headersRejected = assert.rejects(
    pendingHeaders,
    stalledHeaders.restore.RestoreTimeoutError,
  );
  stalledHeaders.fireDeadline();
  await headersRejected;
  assert.equal(stalledHeaders.signal?.aborted, true);
  assert.equal(stalledHeaders.bodyReads, 0);

  const slowDownload = fixture();
  const fallingBack = slowDownload.run(true);
  slowDownload.headers.resolve();
  await settleUI();
  slowDownload.fireDeadline();
  assert.equal(await fallingBack, null, "ordinary recovery can pull smaller pages after a timeout");
  for (const status of [401, 403, 429, 503]) {
    const refused = fixture(status);
    refused.headers.resolve();
    if (status === 503) assert.equal(await refused.run(true), null);
    else await assert.rejects(refused.run(true), "auth/rate-limit errors cannot become a bare seed");
  }

  const successful = fixture();
  const completed = successful.run();
  successful.headers.resolve();
  await settleUI();
  assert.equal(successful.clearCount, 0);
  const snapshot = {
    vault_id: "joined-kaata", snapshot_server_seq: 4, generated_at_ms: 1,
    vault: { id: "joined-kaata", name: "Shop", currency: "AFN", is_default: 1, created_at: 1, updated_at: 1 },
    hlc_last: { pms: 0, l: 0, did: "" }, users: [], relationships: [], entries: [], events: [],
  };
  for (const invalid of [
    { vault_id: "other" }, { vault: { ...snapshot.vault, id: "other" } },
    { snapshot_server_seq: -1 }, { snapshot_server_seq: 1.5 }, { snapshot_server_seq: 2 ** 53 },
    { entries: undefined }, { relationships: [null] }, { users: {} }, { hlc_last: null },
    { entries: [{ id: "debt", vault_id: "joined-kaata", relationship_id: "absent", amount_afn: 1,
      type: "debt", created_at: 1, updated_at: 1, is_deleted: 0, is_settled: 0 }] },
    { events: [{ server_seq: 4 }] }, { shop_profile: { vault_id: "other" } },
  ]) {
    const wrong = fixture();
    wrong.headers.resolve();
    wrong.body.resolve({ ...snapshot, ...invalid });
    await assert.rejects(wrong.run(true), /invalid_snapshot/);
  }
  successful.body.resolve(snapshot);
  assert.equal(await completed, snapshot);
  assert.equal(successful.clearCount, 1);
  assert.equal(successful.signal?.aborted, false);

  const absent = fixture(404);
  const missing = absent.run();
  absent.headers.resolve();
  assert.equal(await missing, null);
  assert.equal(absent.bodyReads, 0);
  assert.equal(absent.clearCount, 1);

  const expired = fixture(401);
  const unauthorized = expired.run();
  expired.headers.resolve();
  await assert.rejects(unauthorized, expired.restore.RestoreSessionExpiredError);
  assert.equal(expired.bodyReads, 0);
  assert.equal(expired.clearCount, 1);

  const malformed = fixture();
  const invalid = malformed.run();
  malformed.headers.resolve();
  await settleUI();
  const syntaxError = new SyntaxError("truncated snapshot");
  const invalidRejected = assert.rejects(invalid, (error) => error === syntaxError);
  malformed.body.reject(syntaxError);
  await invalidRejected;
  assert.equal(malformed.clearCount, 1);
  assert.equal(malformed.signal?.aborted, false);

  console.log(
    "snapshot-timeout: headers, body, event fallback, access refusals and malformed snapshots passed",
  );
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

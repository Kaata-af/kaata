// Open invitations: what the server's list means, and taking one back.
import assert from "node:assert/strict";
import type { SentInvitation } from "../vault-api";
import { ApiError, ME, membersFixture, uuid } from "./members-fixture";

const NOW = Date.parse("2027-01-10T12:00:00Z");
const farid = uuid("c");
const row = (more: Record<string, unknown> = {}) =>
  ({
  invite_id: uuid("1"),
  kind: "account",
  account_id: farid,
  name: " Farid ",
  picture_url: "https://pictures.test/f",
  role: "clerk",
  custom_role_name: "Cashier",
  expires_at: "2027-01-12T12:00:00Z",
  can_withdraw: true,
  ...more,
}) as SentInvitation;

async function main() {
  const f = membersFixture("list");
  const { readSentInvitations, openInvitations, endInvitation } = f.load(
    "lib/sent-invitations",
  ) as typeof import("../sent-invitations");

  assert.equal(readSentInvitations(undefined), null, "a server that says nothing isn't empty");
  assert.deepEqual(readSentInvitations([]), []);
  assert.deepEqual(readSentInvitations([row()]), [
    {
      id: farid,
      inviteId: uuid("1"),
      kind: "account",
      name: "Farid",
      picture: "https://pictures.test/f",
      role: "clerk",
      roleName: "Cashier",
      endsAt: NOW + 2 * 86_400_000,
      canTakeBack: true,
    },
  ]);
  const link = readSentInvitations([
    row({ kind: "link", invite_id: "link_7", account_id: undefined, name: undefined }),
  ])![0];
  assert.deepEqual([link.id, link.inviteId, link.kind, link.name], ["link_7", "link_7", "link", null]);
  const two = readSentInvitations([row(), row({ invite_id: uuid("2"), role: "editor" })])!;
  assert.deepEqual(two.map((item) => item.role), ["clerk"], "the newest one of a person");

  const rows = readSentInvitations([row()])!;
  assert.equal(openInvitations(rows, new Set(), NOW).length, 1);
  assert.equal(openInvitations(rows, new Set([farid]), NOW).length, 0, "already in");
  assert.equal(openInvitations(rows, new Set(), NOW + 3 * 86_400_000).length, 0, "ended");

  const session = { accountId: ME, jwt: "token-1", bindingVersion: 1 } as never;
  const take = (still?: () => boolean) => endInvitation("v", uuid("1"), session, still);
  assert.equal(await take(), "done");
  assert.deepEqual(f.calls.withdraw, [["v", uuid("1")]]);
  for (const [error, answer] of [
    [new ApiError(404, "invite_ended"), "ended"],
    [new ApiError(409, "invite_already_accepted"), "accepted"],
    [new ApiError(403, "owner_only"), "owner_only"],
    [new ApiError(404), "not_yet"],
    [new ApiError(405), "not_yet"],
    [new ApiError(500), "failed"],
    [new TypeError("offline"), "failed"],
    [new ApiError(401), "failed"],
  ] as const) {
    f.state.fail.withdraw = error;
    assert.equal(await take(), answer, String(error));
  }
  f.state.fail = {};
  const sent = f.count("withdraw");
  assert.equal(await take(() => false), "failed");
  f.state.vault = "other";
  assert.equal(await take(), "failed");
  assert.equal(f.count("withdraw"), sent, "another kaata is open: nothing is sent");
  console.log("PASS sent invitations: reading, ended, members, links, taking back, older server");
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

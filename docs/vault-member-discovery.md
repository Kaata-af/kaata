# Find and invite Kaata members

The existing **Members → Add member** screen reuses the people directory. An
owner or manager can search a discoverable account by name, username, or full
phone number, choose Editor, Clerk, or Viewer, and confirm the recipient and
role. The existing shareable-link option remains on the same screen.

The recipient sees a member invitation in the existing notification inbox.
Review opens the existing invitation screen. Only acceptance grants access;
searching, selecting a person, and sending a request create no financial
contact and grant no membership. Declining removes the server-side request.
Search privacy follows the account's existing “Let people find me” setting;
Ninja accounts remain outside the directory.

## Server contract

- `vault_account_invites: true` in `/v1/sync/capabilities` gates sending.
- `POST /v1/vaults/{id}/account-invites` accepts `target_account_id` and `role`.
  It returns `invite_id`, the nonsecret `v_<UUID>` selector, `delivery: in_app`,
  and an ISO expiry. This distinct endpoint prevents older servers from
  interpreting an unknown recipient field as a wildcard link invitation.
- `GET /v1/vaults/invites/pending?include_account_invites=1` includes direct
  requests. Omitting that flag preserves the legacy email-only response, so
  older clients cannot overwrite their per-vault link-token cache with a
  different request's role or inviter. The new inbox keeps direct rows in
  account-scoped memory and never writes that legacy cache.
- Authenticated `GET` and `DELETE /v1/vaults/invites/requests/{id}` preview and
  decline a request only for its recipient. Public link preview never resolves
  a direct selector. Acceptance uses the existing authenticated accept route
  and membership witness, journal, admission, and materialization pipeline.

Migration 083 keeps pending `account_id` null and stores the target separately.
Creation requires an active owner or manager and an active target who is
discoverable or an [accepted friend](people-profiles.md) of the inviter.
Preview and acceptance recheck the recipient, inviter authority, expiry, and
Kaata state. Turning off discovery after a request was sent does not strand it.
Switching accounts or sessions invalidates stale UI and network results.

Duplicate sends preserve the original request and expiry. A different pending
role requires resolving the earlier request; it cannot silently change the
recipient's grant. Limits are 20 pending requests per Kaata and 50 per recipient.
Existing members cannot be invited again. Previously removed members require
owner-signed readmission, which this flow deliberately refuses until the
membership-chain readmission protocol is supported.

## Sent invitations and withdrawal in 3.2.0

`GET /v1/vaults` adds optional `picture_url` on active members and, for
the owner, `custom_role_name` on members with an assigned custom role.
An owner or manager with member-management permission receives
`sent_invitations` on each vault. An empty array means none are open.
Absence means the server did not supply this information. The list includes
other authorized senders' invitations, newest first.

```json
{
  "sent_invitations": [
    {
      "invite_id": "96c82369-265d-47de-83ad-60f87c442eec",
      "kind": "account",
      "account_id": "40c4c11c-dc75-44a1-9fbb-721525ad24f3",
      "name": "Mina",
      "picture_url": "https://example.org/photo",
      "role": "viewer",
      "custom_role_name": "Stock reader",
      "invited_at": "2026-12-26T14:00:00Z",
      "expires_at": "2027-01-02T14:00:00Z",
      "can_withdraw": true
    },
    {
      "invite_id": "link_512",
      "kind": "link",
      "role": "clerk",
      "invited_at": "2026-12-26T13:00:00Z",
      "expires_at": "2027-01-02T13:00:00Z",
      "can_withdraw": true
    }
  ]
}
```

Name, picture and custom role name are optional. Treat each ID as opaque.
It identifies one issuance, so a replacement always has a different ID.
Links expose neither the token nor its hash. Legacy email and ownership
invitations remain separate. A returning member who has consented moves
to the owner's readmission queue.

`DELETE /v1/vaults/{vault_id}/invites/{invite_id}` returns 204 on withdrawal
and on a repeat. The server locks accounts, the vault and the invitation in
acceptance order. An acceptance or readmission consent that wins first gives
the sender 409 `invite_already_accepted`. A stale, expired, replaced or
declined selector gives 404 `invite_ended`. Acceptance after withdrawal also
returns 404 `invite_ended`. Missing authority gives 403 `owner_only` or
`not_member`. Managers can withdraw ordinary editor, clerk and viewer grants.
Only owners can withdraw manager, custom-role and readmission grants.
Withdrawal handles the request and emits the existing
`vault_invite_cancelled` notification in the same transaction.

## Verification

The full backend vault suite passed 104 tests. The focused account-invitation
suite passed 16 real-PostgreSQL tests, including recipient-only access, no
pending ACL grant, deduplication, immutable roles, revoked authority, membership
witnesses, and byte-for-byte legacy pending-response compatibility.

Mobile verification covers the real API transport, authenticated preview and
decline, sender role confirmation, existing inbox navigation and badge counts,
sign-out and account/session races, and the existing join and ownership paths.
Member-discovery, people-discovery, email-auth (91), members-screen, ownership,
English/Dari/Pashto, language restart, and TypeScript checks passed.

Automated checks use isolated fixtures and databases. No real person received
an invitation during development. A full two-account device acceptance test
remains tester QA.

The feature is available in Android internal build 86 and iOS TestFlight build 51. See [testing distribution](2.3.2-member-discovery-testing.md) for delivery
evidence and verification limits.

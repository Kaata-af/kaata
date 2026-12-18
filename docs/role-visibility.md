# Staff visibility in Kaata

## Roles and access to features

A role sets the maximum authority a member can have. Custom roles let owners narrow ledger, customer and team actions within that role. Feature access gives a member permission to work in a specific part of the Kaata. Gold belongs to the person using it.

| Role | Ledger authority | Inventory grant the owner can give |
| --- | --- | --- |
| Owner | Owns the Kaata and controls access | Manage stock |
| Manager | Corrects the ledger and can invite or manage members below their rank | Hidden, View, Record stock, Manage stock |
| Editor | Adds and corrects permitted entries and customers | Hidden, View, Record stock, Manage stock |
| Clerk | Adds permitted entries and customers | Hidden, View, Record stock |
| Viewer | Reads permitted records | Hidden, View |

Open **Members** to set Inventory access separately from the **Cash, bills and income & expenses** grant.

- **View** gives access to the saved catalog, on-hand counts and product photos. It works on Free.
- **Record stock** adds the ability to use products in otherwise permitted tallies and bills. The person recording stock needs Gold.
- **Manage stock** adds product, adjustment and product-photo management. It does not grant financial editing or access to Cash Book.
- **Hidden** keeps the inventory catalog out of the member's workspace. Limited visibility roles also keep Inventory hidden.

Inventory starts hidden for new staff. Existing members may show their previous role-based access until the owner picks a new grant. Downgrading a member lowers the maximum grant, and re-inviting a removed member starts with Inventory hidden. The owner can always read their Kaata's saved stock.

## Set up a private clerk

1. On the owner's phone, open the Kaata and go to **Members → Custom roles → New role**.
2. Start with **Clerk** and give the role a name. Leave tally creation on. Customer creation is optional.
3. Turn off **See other members’ tallies**. This also turns off **Show balances and totals**. Switch off **Show the member list** if the clerk should work without seeing the team.
4. Save the role. Pick it directly when inviting a new member by account or link. For an existing clerk, choose the member under **Assign to members** and select the saved role.

For a read-only role, start with **Viewer**. To restore the preset, choose **Use built-in role**. Matching the member's starting role is required. A change to a saved definition applies to all its assigned members.

## What the settings cover

| Setting switched off | Effect |
| --- | --- |
| See other members’ tallies | Only undeleted private tallies originally created by this account are returned, across its devices. An amendment does not change authorship. Entries without a known creator are omitted. |
| Show balances and totals | Hides calculated balances, totals and settlement information. Anyone who can read the amounts can still add them up. Use own tallies only for stronger privacy. |
| Show the member list | Withholds the roster and other members’ contact details. The inviter can still be identified during an invitation and by the signed enrollment proof. |

Any of these restrictions opens the online workspace on mobile and web. Staff can find all active private customers, including customers added by other staff. Personal customer notes, team notes, shared accounts, reports, exports and credit management are unavailable there. A limited clerk can add private customers and tallies when granted those permissions. Limited viewers cannot make changes.

## Rollout and recovery

- Apply backend migration `110_vault_role_visibility.sql` and roll out the new server to all instances before enabling limited roles in the clients. Older servers can serve full history. Update mobile and web clients before inviting staff. Existing roles and memberships keep their previous defaults.
- The server applies the selected role on acceptance, before the first read. An older client cannot save over a restricted definition by omitting its visibility fields. A pending invitation prevents deletion or expansion of that role until it is accepted, declined, cancelled or expires.
- The server filters the ledger and denies full sync for a restricted member. The phone retains only an unconfirmed signed write for retries in the limited workflow. A restricted member needs an internet connection to open the book and save changes.
- Updated phones suspend nearby ledger transfers for the book once they learn of a pending or active limited seat. Older phones and disconnected devices cannot reliably enforce a new restriction. Use updated, connected devices and refresh membership before relying on these rules.
- When an updated phone learns of a downgrade, it closes access to the previous local ledger and preserves any unsent work. A later explicit full grant can restore access. A role change cannot retract prior downloads, screenshots, backups or offline copies.

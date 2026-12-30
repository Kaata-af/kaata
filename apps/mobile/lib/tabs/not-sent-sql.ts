/**
 * A tally of this account that the server refused for good, and that its author hasn't
 * deleted. `f` is tab_failed_ops, the account is the one value to bind. The customer's
 * page (lib/customer-details.ts) and the line on Home both ask this: if they ever differ,
 * the line stays and nobody can clear it.
 */
export const notSentTally = `f.op='append'
    AND json_type(f.payload)='object'
    AND COALESCE(json_extract(f.payload,'$._local.account_id'),json_extract(f.payload,'$.account_id'))=?
    AND json_extract(f.payload,'$._kaata_dismissed') IS NULL
    AND NOT EXISTS (SELECT 1 FROM tab_outbox o WHERE o.id=f.id)
    AND NOT EXISTS (SELECT 1 FROM tab_entries e WHERE e.id=f.id)`;

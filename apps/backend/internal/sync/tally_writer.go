package sync

// The correction's author evidence names the requester. File and stock
// permissions, including a clerk's own-entry exception, follow the original
// writer. Match each predecessor within this tab and fail closed on a broken
// chain. Both callers lock the current entry and the tab before a write.
const tallyWriterSQL = ` JOIN LATERAL (
 WITH RECURSIVE chain AS (
   SELECT e.id,e.replaces_entry_id,e.created_by,COALESCE(e.author_evidence_account_id,e.author_account_id) AS actor
   UNION
   SELECT prev.id,prev.replaces_entry_id,prev.created_by,COALESCE(prev.author_evidence_account_id,prev.author_account_id)
   FROM chain c JOIN tab_entries prev ON prev.id=c.replaces_entry_id AND prev.tab_id=e.tab_id
 )
 SELECT created_by,actor FROM chain WHERE replaces_entry_id IS NULL
) writer ON true `

-- Match ledger writers. On contention the runner rolls back this attempt
-- and retries with a fresh transaction.
SET LOCAL lock_timeout = '250ms';
LOCK TABLE tabs, tab_entries, tab_entry_removal_requests, cashbook_records, tab_notifications
  IN ACCESS EXCLUSIVE MODE;

-- Extend 089's registry so the existing unique pending index covers both
-- kinds, even during a rolling deploy. Never expose corrections as removals.
ALTER TABLE tab_entry_removal_requests
  ADD COLUMN replacement jsonb,
  ADD COLUMN decider_member_role text,
  ADD COLUMN reversal_id uuid REFERENCES tab_entries(id),
  ADD COLUMN replacement_id uuid REFERENCES tab_entries(id);
ALTER TABLE tab_entries
  ADD COLUMN correction_request_id uuid REFERENCES tab_entry_removal_requests(id),
  ADD COLUMN replaces_entry_id uuid REFERENCES tab_entries(id),
  ADD COLUMN replaced_by_entry_id uuid REFERENCES tab_entries(id),
  ADD CONSTRAINT single_pending_proposal CHECK
    (correction_request_id IS NULL OR removal_state IS DISTINCT FROM 'pending');
CREATE INDEX cashbook_current_shared_tally ON cashbook_records(id) WHERE kind='shared' AND is_current;
ALTER TABLE tab_notifications
  ADD COLUMN proposed_minor bigint,
  ADD COLUMN proposed_direction text,
  ADD COLUMN reminder_ended boolean NOT NULL DEFAULT false;

-- 089 requires a real opposing account for any completed vote. Move the
-- complete pending evidence into a terminal archive for endings without a
-- vote, releasing the pending slot without fabricating a decider.
CREATE TABLE tab_entry_proposal_ends (
  id uuid PRIMARY KEY,
  tab_id uuid NOT NULL REFERENCES tabs(id) ON DELETE CASCADE,
  entry_id uuid NOT NULL REFERENCES tab_entries(id) ON DELETE CASCADE,
  requested_by text NOT NULL,
  requester_account_id uuid NOT NULL,
  requester_member_role text NOT NULL,
  expected_rev bigint NOT NULL,
  requested_at_ms bigint NOT NULL,
  replacement jsonb,
  state text NOT NULL CHECK (state IN ('withdrawn','closed')),
  withdrawn_by_account_id uuid,
  CHECK ((state='withdrawn') = (withdrawn_by_account_id IS NOT NULL)),
  ended_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION end_tab_proposals(book uuid, request uuid, revision bigint, actor uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  UPDATE tab_entries SET removal_request_id=NULL, removal_requested_by=NULL,
    removal_state=NULL, rev=revision
  WHERE tab_id=book AND removal_state='pending'
    AND (request IS NULL OR removal_request_id=request);
  -- A correction may follow an already declined removal. Leave that
  -- verdict and its legacy pointers intact.
  UPDATE tab_entries SET correction_request_id=NULL, rev=revision
  WHERE tab_id=book AND correction_request_id IS NOT NULL
    AND (request IS NULL OR correction_request_id=request);
  WITH ended AS (
    DELETE FROM tab_entry_removal_requests
    WHERE tab_id=book AND state='pending' AND (request IS NULL OR id=request)
    RETURNING *
  )
  INSERT INTO tab_entry_proposal_ends
    (id,tab_id,entry_id,requested_by,requester_account_id,requester_member_role,
     expected_rev,requested_at_ms,replacement,state,withdrawn_by_account_id)
  SELECT id,tab_id,entry_id,requested_by,requester_account_id,requester_member_role,
    expected_rev,requested_at_ms,replacement,
    CASE WHEN request IS NULL THEN 'closed' ELSE 'withdrawn' END,actor FROM ended;
END;
$$;

-- Individual, group and account-deletion closes all advance rev after
-- setting closed_at. Use that same revision for every affected original.
CREATE FUNCTION end_closed_tab_proposals() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM tab_entry_removal_requests WHERE tab_id=NEW.id AND state='pending') THEN
    PERFORM end_tab_proposals(NEW.id,NULL,NEW.rev);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER end_closed_tab_proposals AFTER UPDATE OF rev ON tabs
  FOR EACH ROW WHEN (NEW.closed_at IS NOT NULL AND NEW.rev > OLD.rev)
  EXECUTE FUNCTION end_closed_tab_proposals();

-- Repair legacy stranded requests with a revision visible to incremental pulls.
UPDATE tabs t SET rev=rev+1 WHERE closed_at IS NOT NULL AND EXISTS
  (SELECT 1 FROM tab_entry_removal_requests r WHERE r.tab_id=t.id AND r.state='pending');

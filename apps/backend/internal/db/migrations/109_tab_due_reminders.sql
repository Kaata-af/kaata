-- One opt-in, one-shot reminder per currency leg. The due worker removes
-- the schedule and writes both parties' inbox notices in one transaction.
CREATE TABLE tab_due_reminders (
  tab_id UUID PRIMARY KEY,
  entry_id UUID NOT NULL REFERENCES tab_entries(id) ON DELETE CASCADE,
  due_at_ms BIGINT NOT NULL CHECK (due_at_ms > 0),
  scheduled_by UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  FOREIGN KEY (tab_id, role) REFERENCES tab_parties(tab_id, role) ON DELETE CASCADE
);
CREATE INDEX tab_due_reminders_next ON tab_due_reminders(due_at_ms);
CREATE INDEX tab_notifications_shared_due ON tab_notifications(tab_id, created_at)
  WHERE event_kind = 'shared_due';

-- What the operator writes down about a customer, when to come back to them, and
-- which tasks of the admin's Today page are finished. Only the admin reads these.
CREATE TABLE customer_notes (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- whatsapp: a chat was opened from the admin. Whether it was sent is not known.
  -- done: a follow-up that was finished, with its reason.
  kind TEXT NOT NULL CHECK (kind IN ('note', 'whatsapp', 'done')),
  body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX customer_notes_account ON customer_notes (account_id, id DESC);

-- One open follow-up per customer. A new date replaces the old one.
CREATE TABLE customer_follow_ups (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  due_on DATE NOT NULL,
  reason TEXT NOT NULL DEFAULT '' CHECK (char_length(reason) <= 200),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Tasks are worked out from the data each time. The key names the event, such as
-- the day Gold ended, so the same customer's next event is a new task.
CREATE TABLE operator_tasks (
  key TEXT PRIMARY KEY CHECK (char_length(key) BETWEEN 1 AND 200),
  account_id UUID REFERENCES accounts(id) ON DELETE CASCADE,
  hidden_until DATE, -- NULL: finished
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX operator_tasks_account ON operator_tasks (account_id);

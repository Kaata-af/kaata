-- An operator can take a recorded payment back: a test checkout, a refund, the
-- same money recorded twice. The payment stays on record but no longer counts
-- towards Gold, revenue or an invoice. A checkout keeps its status and the
-- provider's transaction number, so a repeated webhook cannot add the time
-- again.
ALTER TABLE web_pro_orders
  ADD COLUMN cancelled_at TIMESTAMPTZ,
  ADD COLUMN cancel_kind TEXT CHECK (cancel_kind IN ('test', 'refunded', 'duplicate', 'mistake', 'other')),
  ADD COLUMN cancel_note TEXT CHECK (char_length(cancel_note) BETWEEN 1 AND 240),
  ADD CONSTRAINT web_pro_orders_cancelled_check CHECK (
    (cancelled_at IS NULL) = (cancel_kind IS NULL)
    AND (cancelled_at IS NULL OR status = 'paid')
    AND (cancelled_at IS NOT NULL OR cancel_note IS NULL)
  );

ALTER TABLE web_pro_manual_payments
  ADD COLUMN cancelled_at TIMESTAMPTZ,
  ADD COLUMN cancel_kind TEXT CHECK (cancel_kind IN ('test', 'refunded', 'duplicate', 'mistake', 'other')),
  ADD COLUMN cancel_note TEXT CHECK (char_length(cancel_note) BETWEEN 1 AND 240),
  ADD CONSTRAINT web_pro_manual_payments_cancelled_check CHECK (
    (cancelled_at IS NULL) = (cancel_kind IS NULL)
    AND (cancelled_at IS NOT NULL OR cancel_note IS NULL)
  );

-- A cancelled payment gives its reference and its activation back, so the same
-- money can be recorded again the right way.
DROP INDEX web_pro_manual_payments_reference;
CREATE UNIQUE INDEX web_pro_manual_payments_reference
  ON web_pro_manual_payments(LOWER(reference)) WHERE cancelled_at IS NULL;
ALTER TABLE web_pro_manual_payments DROP CONSTRAINT web_pro_manual_payments_activation_grant_id_key;
CREATE UNIQUE INDEX web_pro_manual_payments_activation
  ON web_pro_manual_payments(activation_grant_id) WHERE cancelled_at IS NULL;

-- Every cancellation and every payment put back, in order. The operation ID
-- makes a repeated request answer with what already happened, and the invoice
-- lets a payment that is put back settle the same invoice again.
CREATE TABLE web_pro_payment_changes (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  operation_id UUID NOT NULL UNIQUE,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  payment_id UUID NOT NULL,
  payment_source TEXT NOT NULL CHECK (payment_source IN ('manual', 'hesabpay')),
  action TEXT NOT NULL CHECK (action IN ('cancel', 'restore')),
  kind TEXT,
  note TEXT,
  invoice_id UUID,
  invoice_action TEXT CHECK (invoice_action IN ('void', 'reopen', 'settle', 'keep')),
  gold_until_before TIMESTAMPTZ,
  gold_until_after TIMESTAMPTZ,
  moved_payments INTEGER NOT NULL,
  changed_at TIMESTAMPTZ NOT NULL,
  CHECK ((action = 'cancel') = (kind IS NOT NULL)),
  CHECK ((invoice_id IS NULL) = (invoice_action IS NULL))
);
CREATE INDEX web_pro_payment_changes_payment ON web_pro_payment_changes(account_id, payment_id, id DESC);

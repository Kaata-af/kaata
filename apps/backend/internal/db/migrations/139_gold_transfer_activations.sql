-- An operator can explicitly match a transfer to one earlier activation.
-- Ordinary complimentary access and existing payment rows stay independent.
ALTER TABLE web_pro_manual_grants ADD UNIQUE (account_id, id);

ALTER TABLE web_pro_manual_payments
  DROP CONSTRAINT web_pro_manual_payments_method_check,
  ADD CONSTRAINT web_pro_manual_payments_method_check
    CHECK (method IN ('cash', 'bank_transfer', 'hesabpay_transfer', 'atoma_pay', 'other')),
  ADD COLUMN activation_grant_id UUID UNIQUE,
  ADD FOREIGN KEY (account_id, activation_grant_id)
    REFERENCES web_pro_manual_grants(account_id, id) DEFERRABLE INITIALLY DEFERRED;

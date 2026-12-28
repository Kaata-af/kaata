-- Mobile credit sent to the operator (Me2U) is one more way to pay for Gold.
-- The list only grows, so saved payments and an older server stay valid.
SET LOCAL lock_timeout = '250ms';
ALTER TABLE web_pro_manual_payments
  DROP CONSTRAINT web_pro_manual_payments_method_check,
  ADD CONSTRAINT web_pro_manual_payments_method_check
    CHECK (method IN ('cash', 'bank_transfer', 'hesabpay_transfer', 'atoma_pay', 'me2u', 'other'));

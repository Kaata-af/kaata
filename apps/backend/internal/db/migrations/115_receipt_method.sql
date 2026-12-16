-- Null preserves unclassified historical tallies. Only the receiving side
-- can record a payment method, and never on an opening or reversal.
ALTER TABLE tab_entries ADD COLUMN receipt_method text
  CHECK (receipt_method IS NULL OR (
    receipt_method IN ('cash', 'bank', 'other') AND kind='entry'
    AND ((created_by='a' AND direction='b_to_a')
      OR (created_by='b' AND direction='a_to_b'))
  ));

ALTER TABLE cashbook_records DROP CONSTRAINT cashbook_records_kind_check;
ALTER TABLE cashbook_records ADD CONSTRAINT cashbook_records_kind_check
  CHECK (kind IN ('day','private','shared','exchange'));

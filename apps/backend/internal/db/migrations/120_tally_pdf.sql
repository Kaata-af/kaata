-- Only the authenticated tally can carry a PDF. Keep bill_media_copies
-- restricted to photos and voice notes for permanent public links.
ALTER TABLE tally_attachments
  DROP CONSTRAINT tally_attachments_content_type_check,
  ADD CONSTRAINT tally_attachments_content_type_check
    CHECK (content_type IN ('image/jpeg','audio/mp4','audio/webm','application/pdf'));

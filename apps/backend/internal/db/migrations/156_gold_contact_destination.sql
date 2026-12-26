ALTER TABLE gold_sales_contact
    ADD COLUMN destination TEXT NOT NULL DEFAULT 'website'
        CHECK (destination IN ('website', 'whatsapp', 'telegram')),
    ADD COLUMN telegram_username TEXT NOT NULL DEFAULT ''
        CHECK (telegram_username = '' OR telegram_username ~ '^[A-Za-z][A-Za-z0-9_]{4,31}$'),
    ADD COLUMN help_message TEXT NOT NULL DEFAULT ''
        CHECK (char_length(help_message) <= 500),
    ADD CONSTRAINT gold_sales_contact_telegram_required
        CHECK (destination <> 'telegram' OR telegram_username <> '');

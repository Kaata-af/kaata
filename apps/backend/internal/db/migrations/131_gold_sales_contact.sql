CREATE TABLE gold_sales_contact (
    singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
    whatsapp_e164 TEXT NOT NULL CHECK (whatsapp_e164 ~ '^[+][1-9][0-9]{7,14}$'),
    message TEXT NOT NULL DEFAULT '' CHECK (char_length(message) <= 500),
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0)
);

-- Start with the public Kaata contact already published on the website.
INSERT INTO gold_sales_contact (whatsapp_e164) VALUES ('+93781696644');

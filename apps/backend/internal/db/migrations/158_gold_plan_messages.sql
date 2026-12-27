ALTER TABLE gold_sales_contact
    ADD COLUMN monthly_message TEXT NOT NULL DEFAULT ''
        CHECK (char_length(monthly_message) <= 500),
    ADD COLUMN yearly_message TEXT NOT NULL DEFAULT ''
        CHECK (char_length(yearly_message) <= 500);

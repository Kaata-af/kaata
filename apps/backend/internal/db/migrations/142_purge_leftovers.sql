-- Deleting a kaata for good used to leave these rows behind. New purges clear
-- them with the other records (purgedTables in archive_purge.go). This clears
-- them for kaatas whose ledger is already gone.
DO $$
DECLARE leftover text;
BEGIN
  FOREACH leftover IN ARRAY ARRAY[
    'cashbook_records',
    'customer_credit_limits',
    'customer_credit_limit_notifications',
    'customer_credit_limit_notification_revisions',
    'customer_credit_alerts',
    'customer_credit_alert_revisions',
    'customer_credit_event_refusals',
    'customer_credit_tab_refusals',
    'credit_push_subscriptions',
    'abandoned_shared_invites'
  ] LOOP
    EXECUTE format(
      'DELETE FROM %I WHERE vault_id IN (SELECT vault_id FROM vaults WHERE purged_at IS NOT NULL)',
      leftover);
  END LOOP;
END $$;

-- Used only by authorized endpoints. A stock-only reader receives one net
-- number per product and no prices or individual transaction information.
CREATE FUNCTION inventory_transaction_totals(book uuid)
RETURNS TABLE(product text, net numeric, factor bigint)
LANGUAGE sql STABLE AS $$
 SELECT l->>'product_id', SUM((l->>'qty_milli')::bigint *
   COALESCE((l->>'size_factor')::bigint,inventory_original_factor(p.data)) *
   CASE WHEN t.kind='purchase' THEN 1 ELSE -1 END), MAX(inventory_original_factor(p.data))
 FROM book_transactions t CROSS JOIN LATERAL jsonb_array_elements(t.stock) l
 JOIN inventory_records p ON p.vault_id=book AND p.kind='product' AND p.is_current
   AND p.id=(l->>'product_id')::uuid
 WHERE t.vault_id=book AND t.is_current AND NOT t.deleted AND t.stock <> '[]'::jsonb
 GROUP BY l->>'product_id'
$$;

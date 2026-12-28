-- Consult even superseded/deleted sources before changing a conversion.
-- Filter to a single book before expanding JSON arrays.
CREATE FUNCTION inventory_size_history(book uuid, product uuid)
RETURNS TABLE(size_id text, milli bigint)
LANGUAGE sql STABLE AS $$
 SELECT data->>'size_id',(data->>'delta_milli')::bigint FROM inventory_records
 WHERE vault_id=book AND kind='adjustment' AND data->>'product_id'=product::text
 UNION ALL
 SELECT l->>'size_id',(l->>'qty_milli')::bigint FROM inventory_records i,
 jsonb_array_elements(i.data->'stock') l
 WHERE i.vault_id=book AND i.kind IN ('private','shared') AND l->>'product_id'=product::text
 UNION ALL
 SELECT l->>'size_id',(l->>'qty_milli')::bigint FROM book_transactions t,
 jsonb_array_elements(t.stock) l WHERE t.vault_id=book AND l->>'product_id'=product::text
$$;

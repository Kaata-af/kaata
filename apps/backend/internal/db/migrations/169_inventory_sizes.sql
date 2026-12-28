-- Existing revisions keep their meaning. A missing factor denotes the old unit.
CREATE FUNCTION inventory_original_factor(product jsonb) RETURNS bigint
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT COALESCE((SELECT (s->>'factor')::bigint FROM jsonb_array_elements(product->'sizes') s
                   WHERE s->>'name'=product->>'unit' AND NOT COALESCE((s->>'retired')::boolean,false)),1)
$$;

CREATE INDEX inventory_sized_books ON inventory_records(vault_id)
 WHERE is_current AND kind='product' AND data ? 'sizes';

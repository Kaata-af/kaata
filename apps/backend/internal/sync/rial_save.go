package sync

import (
	"context"
	"encoding/json"
	"github.com/jackc/pgx/v5"
)

// The receipt retains the original financial fields. Keep the mutation IDs
// used by attachment and photo foreign keys. Advance each stream's cursor.
func (p *rialPlan) save(ctx context.Context, tx pgx.Tx, v string) error {
	c := p.Preview.Change
	if _, err := tx.Exec(ctx, "UPDATE vaults SET currency=$2,default_entry_currency=$3 WHERE vault_id=$1", v, c.Currency, c.Default); err != nil {
		return err
	}
	for i, row := range p.Rows {
		old := p.Before[i]
		if !p.Changed[old.key()] {
			continue
		}
		m := row.Data
		var query string
		switch row.Source {
		case "sale":
			query = `UPDATE book_transactions SET amount_minor=($3::jsonb->>'amount_minor')::bigint,currency=$3::jsonb->>'currency',bill=NULLIF($3::jsonb->'bill','null'::jsonb),stock=$3::jsonb->'stock',revision=(SELECT MAX(revision)+1 FROM book_transactions WHERE vault_id=$1) WHERE vault_id=$1 AND revision=$2 AND is_current`
		case "inventory":
			query = `UPDATE inventory_records SET data=$3,revision=next_inventory_revision($1) WHERE vault_id=$1 AND revision=$2 AND is_current`
		case "cash":
			query = `UPDATE cashbook_records SET data=$3::jsonb->'data',id=$3::jsonb->>'id',revision=(SELECT MAX(revision)+1 FROM cashbook_records WHERE vault_id=$1) WHERE vault_id=$1 AND revision=$2 AND is_current`
			m = map[string]any{"data": m, "id": row.ID}
		case "hawala":
			query = `UPDATE book_hawalas SET data=$3::jsonb-'cancelled',revision=(SELECT MAX(revision)+1 FROM book_hawalas WHERE vault_id=$1) WHERE vault_id=$1 AND revision=$2`
		case "rates":
			query = `UPDATE exchange_rate_settings SET data=$3,revision=revision+1 WHERE vault_id=$1 AND revision=$2`
		case "limit":
			tag, err := tx.Exec(ctx, `UPDATE customer_credit_limits SET currency=$4,max_collect_minor=$5,max_pay_minor=$6,updated_at_ms=GREATEST(updated_at_ms+1,(extract(epoch FROM clock_timestamp())*1000)::bigint)
 WHERE vault_id=$1 AND relationship_id=$2 AND currency=$3`, v, row.ID, old.Kind, row.Kind, nullableNumber(m["max_collect_minor"]), nullableNumber(m["max_pay_minor"]))
			if err != nil {
				return err
			}
			if tag.RowsAffected() != 1 {
				return errRialConflict
			}
			continue
		case "alert":
			rev, err := nextCreditAlertRevision(ctx, tx, v)
			if err != nil {
				return err
			}
			tag, err := tx.Exec(ctx, "UPDATE customer_credit_alerts SET groups=$3,updated_at_ms=$4 WHERE vault_id=$1 AND relationship_id=$2", v, row.ID, m["groups"], rev)
			if err != nil {
				return err
			}
			if tag.RowsAffected() != 1 {
				return errRialConflict
			}
			continue
		default:
			return errRialConflict
		}
		b, err := json.Marshal(m)
		if err != nil {
			return err
		}
		tag, err := tx.Exec(ctx, query, v, old.Revision, b)
		if err != nil {
			return err
		}
		if tag.RowsAffected() != 1 {
			return errRialConflict
		}
	}
	return nil
}
func nullableNumber(v any) any {
	if v == nil {
		return nil
	}
	return number(v)
}

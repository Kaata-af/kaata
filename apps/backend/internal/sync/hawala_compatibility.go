package sync

import (
	"context"
	"encoding/json"
)

type hawalaBaseline struct {
	EventID string          `json:"event_id"`
	Payload json.RawMessage `json:"payload"`
}

// Pre-journal snapshot restores can lack the original signed creation locally.
// Return only previously downloaded ledger facts, never the private journal.
func (s *Service) hawalaBaselines(ctx context.Context, vault string, after int64) ([]hawalaBaseline, error) {
	rows, err := s.pool.Query(ctx, `SELECT event_id::text,payload FROM events
        WHERE vault_id=$1::uuid AND event_type='entry_created' AND redacted_at IS NULL
          AND payload ? 'hawala_id' AND server_seq <= $2 ORDER BY server_seq`, vault, after)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []hawalaBaseline{}
	for rows.Next() {
		var row hawalaBaseline
		if err := rows.Scan(&row.EventID, &row.Payload); err != nil {
			return nil, err
		}
		result = append(result, row)
	}
	return result, rows.Err()
}

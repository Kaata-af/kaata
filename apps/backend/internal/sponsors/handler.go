package sponsors

import (
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/matee/kaata-backend/internal/mediastore"
)

type Handler struct {
	pool          *pgxpool.Pool
	media         mediastore.Store
	mediaRequired bool
}

func NewHandler(pool *pgxpool.Pool) *Handler {
	return &Handler{pool: pool}
}

// SetMediaStore is called once at startup. Existing inline media stays
// readable during migration even when new uploads require object storage.
func (h *Handler) SetMediaStore(store mediastore.Store, required bool) {
	h.media, h.mediaRequired = store, required
}

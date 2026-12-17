package gold

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
)

var ErrRequired = errors.New("Kaata Gold is required for this feature")

const RequiredCode = "pro_required"

// The paid account is the person using the feature. Neither the vault
// owner's subscription nor the legacy free workspace trial is inherited.
func Require(ctx context.Context, q interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}, account string) error {
	if account == "" {
		return ErrRequired
	}
	var active bool
	if err := q.QueryRow(ctx, `SELECT EXISTS (
		SELECT 1 FROM active_kaata_pro WHERE account_id=$1::uuid)`, account).Scan(&active); err != nil {
		return err
	}
	if !active {
		return ErrRequired
	}
	return nil
}

// Kaata supports both troy ounces and fine milligrams.
func Metal(currency string) bool {
	return currency == "XAU" || currency == "XAG" || currency == "AUM" || currency == "AGM"
}

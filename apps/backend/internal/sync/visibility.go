package sync

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/credit"
)

// This member still has access through the filtered ledger. Never signal a
// membership revocation to an older client when refusing a full-log read.
var ErrVisibilityRestricted = errors.New("full ledger access required")

// Limited seats write online from their own authenticated installation. A
// relayed event, an old role at the event clock or a caller-supplied actor
// cannot expand their access. Normal membership proofs, permissions and
// credit admission still apply after this narrower check.
func admitLimitedEvent(ctx context.Context, tx pgx.Tx, in PushInput, role string, ev *PushEvent, state *creditProjection) error {
	if in.Session == nil || in.Session.AccountID != in.AccountID || in.Session.InstallID != in.DeviceID ||
		ev.HLC.DeviceID != in.DeviceID || ev.SchemaVersion != 1 || !ledgerUUID(in.VaultID) || !ledgerUUID(ev.EventID) ||
		(ev.ActorAccountID != nil && *ev.ActorAccountID != in.AccountID) {
		return ErrVisibilityRestricted
	}
	target, relID := derefStr(ev.TargetID), derefStr(ev.RelationshipID)
	switch ev.EventType {
	case EventVaultMemberAdded:
		var member memberAddedWire
		if !limitedPayload(ev.Payload, "account_id", "role", "witness") ||
			json.Unmarshal(ev.Payload, &member) != nil || relID != "" || target != in.AccountID ||
			member.AccountID != in.AccountID || member.Role != role || member.OwnershipTransfer != nil {
			return ErrVisibilityRestricted
		}
	case EventVaultDeviceAdded:
		var device deviceAddedWire
		if !limitedPayload(ev.Payload, "account_id", "device_id", "device_pubkey", "witness") ||
			json.Unmarshal(ev.Payload, &device) != nil || relID != "" || target != in.DeviceID ||
			device.AccountID != in.AccountID || device.DeviceID != in.DeviceID ||
			device.DevicePubkey != derefStr(ev.SignerDevicePubkeyB64) {
			return ErrVisibilityRestricted
		}
	case EventPersonAdded, EventEntryCreated:
		if ev.ActorAccountID == nil || !CheckEventPermissionByRole(role, ev.EventType) ||
			!ledgerUUID(target) || !ledgerUUID(relID) {
			return ErrVisibilityRestricted
		}
	default:
		return ErrVisibilityRestricted
	}
	signer := verifiedEventSigner(in.VaultID, ev)
	if signer == nil {
		return ErrVisibilityRestricted
	}
	vault, _ := uuid.Parse(in.VaultID)
	author, _ := uuid.Parse(in.AccountID)
	bound, err := signingDeviceBound(ctx, tx, vault, author, in.DeviceID, signer)
	if err != nil {
		return err
	}
	if !bound {
		return ErrVisibilityRestricted
	}
	// Reusing a customer or row ID can overwrite a projection. Permit
	// identical retries, including a retry after a customer was archived.
	var exists bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM events WHERE event_id=$1::uuid)`, ev.EventID).Scan(&exists); err != nil {
		return err
	}
	if exists {
		if retry, err := creditDuplicateMatches(ctx, tx, in.VaultID, *ev); err != nil || retry {
			return err
		}
		return ErrVisibilityRestricted
	}
	if IsMembershipEventType(ev.EventType) {
		return nil
	}
	var shared bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM tab_parties
		WHERE vault_id=$1::uuid AND relationship_id=$2::uuid)`, in.VaultID, relID).Scan(&shared); err != nil {
		return err
	}
	if shared {
		return ErrVisibilityRestricted
	}
	p, err := state.load(ctx, tx, in.VaultID)
	if err != nil {
		return err
	}
	if ev.EventType == EventPersonAdded {
		var person personAddedPayload
		// The signed extra field is inert for limited authors. Never project it.
		if !limitedPayload(ev.Payload, "user_id", "name", "phone_e164", "relationship_context", "customer_number") ||
			json.Unmarshal(ev.Payload, &person) != nil || person.UserID != target || strings.TrimSpace(person.Name) == "" ||
			person.RelationshipContext != "peer" || p.Users[target] != nil || p.Relationships[relID] != nil {
			return ErrVisibilityRestricted
		}
		return nil
	}
	var entry entryCreatedPayload
	if !limitedPayload(ev.Payload, "entry_id", "relationship_id", "type", "amount_afn", "currency", "note", "occurred_at_ms", "recorded_at_ms", "receipt_method") ||
		json.Unmarshal(ev.Payload, &entry) != nil || entry.EntryID != target || entry.RelationshipID != relID ||
		(entry.ReceiptMethod != nil && (entry.Type != "payment" || !credit.ValidReceiptMethod(*entry.ReceiptMethod))) ||
		(entry.Type != "debt" && entry.Type != "payment") || p.Entries[target] != nil ||
		entry.OccurredAtMS <= 0 || entry.OccurredAtMS > 8_640_000_000_000_000 ||
		(entry.RecordedAtMS != nil && (*entry.RecordedAtMS <= 0 || *entry.RecordedAtMS > 8_640_000_000_000_000)) {
		return ErrVisibilityRestricted
	}
	amount, err := credit.Minor(entry.AmountAFN.String())
	if err != nil || amount <= 0 || amount > 999999999999 || !credit.ValidCurrency(entry.Currency) {
		return ErrVisibilityRestricted
	}
	rel := p.Relationships[relID]
	if rel == nil || rel.ArchivedAt != nil || !visibleCustomer(p.Users[rel.UserBID]) {
		return ErrVisibilityRestricted
	}
	return nil
}

// Reject imported/backfill state and spelling variants which Go's
// case-insensitive field matching could interpret differently from mobile.
func limitedPayload(raw json.RawMessage, allowed ...string) bool {
	var fields map[string]json.RawMessage
	if json.Unmarshal(raw, &fields) != nil {
		return false
	}
	for key, value := range fields {
		if !slices.Contains(allowed, key) || (key == "amount_afn" && bytes.HasPrefix(bytes.TrimSpace(value), []byte{'"'})) {
			return false
		}
	}
	return true
}

func ledgerUUID(raw string) bool {
	id, err := uuid.Parse(raw)
	return err == nil && id != uuid.Nil && id.String() == raw
}

func visibleCustomer(user *UserProjection) bool {
	return user != nil && user.ArchivedAt == nil && !user.IsLocalSelf
}

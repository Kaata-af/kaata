package tabs

// Shared accounts require a session. Party tokens are only invitation proofs
// on join/bind and are never accepted by the ledger read/write resolver.
// Directly bound accounts have party authority; other kaata members keep their
// viewer/clerk/editor/manager/owner permissions. X-Kaata-Party is only a selector.

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/matee/kaata-backend/internal/auth"
)

// Party is the resolved caller: which side of which tab, with the bindings
// the write routes need and the privilege the caller reaches it with.
type Party struct {
	ActorAccountID   string // authenticated writer, NOT necessarily the bound party owner
	ActorInstallID   *string
	TabID            string
	Role             string // 'a' | 'b'
	Label            string
	AccountID        *string
	VaultID          *string
	RelationshipID   *string
	JoinedAt         *time.Time
	AccountBoundOnce bool
	// MemberRole is "" when the caller holds the party token or IS the
	// bound account (full party rights); otherwise the caller's
	// vault_members.role in the party's kaata, which allows() ranks.
	MemberRole string
	// BoundMemberRole is the bound account's OWN role in the party's kaata,
	// when it is a member there. It caps the bound account's rights: an
	// editor who linked the account and was later made a clerk acts as a
	// clerk, credit limits included (audit #24). Evidence and attribution
	// still record the bound account as "account" through MemberRole.
	BoundMemberRole string
	// nil means the caller uses their preset. A non-nil empty list is an
	// assigned custom role that grants none of the optional write actions.
	customPermissions []string
}

// effectiveRole is the kaata role that governs this caller: a delegated
// member's role, else the bound account's own role in the party's kaata.
func (p Party) effectiveRole() string {
	if p.MemberRole != "" {
		return p.MemberRole
	}
	return p.BoundMemberRole
}

// Role ranks — roles v2 order, identical to sync.roleRank but declared here
// so tabs never imports sync (sync would then have to know about tabs for
// the poke and the two would cycle). Unknown roles rank 0 and fail closed.
var roleRank = map[string]int{"viewer": 1, "clerk": 2, "editor": 3, "manager": 4, "owner": 5}

const (
	// rankClerk gates append: a clerk writes new tallies into the book.
	rankClerk = 2
	// rankEditor gates accept / dispute / void / settle / close / label / regenerate:
	// anything that changes the standing of what is already there.
	rankEditor = 3
)

// allows reports whether the caller may perform an action of the given
// minimum rank. A personal party without a kaata seat keeps its own authority.
func (p Party) allows(minRank int) bool {
	role := p.effectiveRole()
	if role == "" {
		return true
	}
	return roleRank[role] >= minRank
}

func (p Party) allowsAction(minRank int, permission string) bool {
	return p.allows(minRank) && (permission == "" || p.customPermissions == nil ||
		slices.Contains(p.customPermissions, permission))
}

// Other is the counterparty's role.
func (p Party) Other() string { return otherRole(p.Role) }

// partyCols is the SELECT list both resolvers share.
const partyCols = `p.tab_id::text, p.role, p.label, p.account_id::text, p.vault_id::text,
	p.relationship_id::text, p.joined_at, p.account_bound_once`

// PartyByToken resolves a capability token. tabID "" skips the URL check
// (the /t/{token} page has no tab id). Every failure is ErrNotFound: unknown
// token, oversized token, token for another tab.
func (s *Service) PartyByToken(ctx context.Context, token, tabID string) (Party, error) {
	token = strings.TrimSpace(token)
	// Bound the sha256 work before hashing (vaults.InviteInfo discipline).
	if token == "" || len(token) > maxTokenLen {
		return Party{}, ErrNotFound
	}
	var p Party
	err := s.pool.QueryRow(ctx, `
		SELECT `+partyCols+` FROM tab_parties p WHERE p.token_hash = $1
	`, hashPartyToken(token)).Scan(&p.TabID, &p.Role, &p.Label, &p.AccountID, &p.VaultID, &p.RelationshipID, &p.JoinedAt, &p.AccountBoundOnce)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return Party{}, ErrNotFound
	case err != nil:
		return Party{}, fmt.Errorf("party by token: %w", err)
	}
	if tabID != "" && p.TabID != tabID {
		return Party{}, ErrNotFound
	}
	return p, nil
}

// PartyByAccount resolves a session account against one tab: the directly
// bound party first, else a party whose kaata the account is an active
// member of (with that membership's role). ErrNotFound when neither.
func (s *Service) PartyByAccount(ctx context.Context, tabID, accountID string) (Party, error) {
	return s.partyByAccountRole(ctx, tabID, accountID, "")
}

// A person can be a member of both parties' kaatas. The app supplies the
// side of its local contact; this is a selector, NEVER an authorization grant.
func (s *Service) partyByAccountRole(ctx context.Context, tabID, accountID, role string) (Party, error) {
	return partyByAccountRoleQuery(ctx, s.pool, tabID, accountID, role)
}

func partyByAccountRoleQuery(ctx context.Context, q querier, tabID, accountID, role string) (Party, error) {
	if role != "" && role != "a" && role != "b" {
		return Party{}, ErrNotFound
	}
	if _, err := uuid.Parse(tabID); err != nil {
		return Party{}, ErrNotFound
	}
	var (
		p          Party
		direct     bool
		memberRole string
		matches    int
	)
	// COALESCE on the boolean: `p.account_id = $2` is NULL for an unbound
	// party and DESC ordering puts NULLs FIRST in Postgres, which would rank
	// an unbound party above the caller's own.
	// A directly bound account may be the editor who originally linked this
	// Kaata. Explicit removal from this side overrides that recovery binding;
	// a missing legacy membership row remains compatible with older links.
	// Readmission creates a new active seat and retains the revoked historical
	// seat, so current membership must win over that history. A limited
	// seat cannot read a full tab, even if it originally bound this side.
	err := q.QueryRow(ctx, `
		SELECT `+partyCols+`,
		       COALESCE(p.account_id = $2::uuid, FALSE),
		       COALESCE(vm.role, ''), cr.permissions, COUNT(*) OVER ()
		  FROM tab_parties p
		  LEFT JOIN vault_members vm
		         ON vm.vault_id = p.vault_id AND vm.account_id = $2::uuid
		        AND vm.accepted_at IS NOT NULL AND vm.revoked_at IS NULL
		  LEFT JOIN vault_custom_roles cr
		         ON cr.vault_id = vm.vault_id AND cr.id = vm.custom_role_id AND vm.role <> 'owner'
		 WHERE p.tab_id = $1::uuid AND (p.account_id = $2::uuid OR vm.id IS NOT NULL)
		   AND NOT vault_limited(p.vault_id, $2::uuid)
		   AND (vm.id IS NOT NULL OR NOT EXISTS(SELECT 1 FROM vault_members removed WHERE removed.vault_id=p.vault_id
		     AND removed.account_id=$2::uuid AND removed.revoked_at IS NOT NULL))
		   AND ($3 = '' OR p.role = $3)
		 ORDER BY COALESCE(p.account_id = $2::uuid, FALSE) DESC, p.role ASC
		 LIMIT 1
	`, tabID, accountID, role).Scan(&p.TabID, &p.Role, &p.Label, &p.AccountID, &p.VaultID, &p.RelationshipID, &p.JoinedAt, &p.AccountBoundOnce,
		&direct, &memberRole, &p.customPermissions, &matches)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return Party{}, ErrNotFound
	case err != nil:
		return Party{}, fmt.Errorf("party by account: %w", err)
	}
	// A member of both books must choose the visible side. A directly bound
	// participant remains the deterministic default for older clients.
	if role == "" && !direct && matches > 1 {
		return Party{}, ErrNotFound
	}
	p.ActorAccountID = accountID
	if !direct {
		p.MemberRole = memberRole
	} else {
		p.BoundMemberRole = memberRole
	}
	return p, nil
}

// touchParty stamps last_seen_at (and install_id from the session, when
// any) on every successful resolution. Best-effort and a separate statement
// on purpose: it must never fail a request or join a mutation's transaction.
func (s *Service) touchParty(ctx context.Context, p Party, installID *string) {
	if p.ActorAccountID == "" {
		return
	}
	tx, err := s.beginMutation(ctx, &p.ActorAccountID)
	if err != nil {
		if !errors.Is(err, ErrAuthRequired) {
			log.Printf("tabs: touch party %s/%s: %v", p.TabID, p.Role, err)
		}
		return
	}
	defer func() { _ = tx.Rollback(ctx) }()
	// Account deletion takes the same account lock before clearing this
	// metadata. A request resolved before erasure must not put it back.
	if _, err := tx.Exec(ctx, `
		UPDATE tab_parties p
		   SET last_seen_at = NOW(), install_id = COALESCE($3::uuid, install_id)
		 WHERE p.tab_id = $1::uuid AND p.role = $2
		   AND NOT vault_limited(p.vault_id, $4::uuid)
		   AND ((p.account_id = $4::uuid AND NOT EXISTS(
		     SELECT 1 FROM vault_members removed WHERE removed.vault_id=p.vault_id
		       AND removed.account_id=$4::uuid AND removed.revoked_at IS NOT NULL)) OR EXISTS (
		     SELECT 1 FROM vault_members vm WHERE vm.vault_id=p.vault_id
		       AND vm.account_id=$4::uuid AND vm.accepted_at IS NOT NULL AND vm.revoked_at IS NULL))
	`, p.TabID, p.Role, installID, p.ActorAccountID); err != nil {
		log.Printf("tabs: touch party %s/%s: %v", p.TabID, p.Role, err)
		return
	}
	if err := tx.Commit(ctx); err != nil {
		log.Printf("tabs: touch party %s/%s: %v", p.TabID, p.Role, err)
	}
}

// tabTokenFromHeader extracts the token from `Authorization: Tab <token>`
// (scheme case-insensitive). "" for any other scheme or an empty token, so a
// Bearer session header falls through to the claims path.
func tabTokenFromHeader(authz string) string {
	authz = strings.TrimSpace(authz)
	if len(authz) < 5 || !strings.EqualFold(authz[:4], "Tab ") {
		return ""
	}
	return strings.TrimSpace(authz[4:])
}

// installIDFromClaims returns the session's install id as a nullable uuid
// string, or nil for anonymous callers / a malformed claim.
func installIDFromClaims(claims *auth.SessionClaims) *string {
	if claims == nil {
		return nil
	}
	if _, err := uuid.Parse(claims.InstallID); err != nil {
		return nil
	}
	id := claims.InstallID
	return &id
}

// resolveParty applies the §3.2 order to one request and stamps the party.
// tabID is the URL's {tab_id} ("" for the /t/{token} page). ErrNotFound is
// the only failure a caller can see; database errors are wrapped.
func (h *Handler) resolveParty(r *http.Request, tabID string) (Party, error) {
	ctx := r.Context()
	claims, _ := auth.ClaimsFromContext(ctx)
	if claims == nil && strings.HasPrefix(strings.ToLower(r.Header.Get("Authorization")), "bearer ") {
		return Party{}, ErrAuthRequired
	}

	if claims != nil {
		p, err := h.svc.partyByAccountRole(ctx, tabID, claims.AccountID, r.Header.Get("X-Kaata-Party"))
		if err != nil {
			return Party{}, err
		}
		p.ActorInstallID = installIDFromClaims(claims)
		h.svc.touchParty(ctx, p, p.ActorInstallID)
		return p, nil
	}
	return Party{}, ErrNotFound
}

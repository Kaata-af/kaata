package webpro

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/matee/kaata-backend/internal/httpx"
)

type SalesContact struct {
	WhatsAppE164     string `json:"whatsapp_e164"`
	Message          string `json:"message"`
	Destination      string `json:"destination"`
	TelegramUsername string `json:"telegram_username"`
	HelpMessage      string `json:"help_message"`
	MonthlyMessage   string `json:"monthly_message"`
	YearlyMessage    string `json:"yearly_message"`
}

type adminSalesContact struct {
	SalesContact
	Revision int `json:"revision"`
}

var (
	salesContactPhone    = regexp.MustCompile(`^\+[1-9][0-9]{7,14}$`)
	salesContactTelegram = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]{4,31}$`)
)

const salesContactFields = "whatsapp_e164, message, destination, telegram_username, help_message, monthly_message, yearly_message, revision"

func (contact *adminSalesContact) scan(row pgx.Row) error {
	return row.Scan(&contact.WhatsAppE164, &contact.Message, &contact.Destination,
		&contact.TelegramUsername, &contact.HelpMessage, &contact.MonthlyMessage, &contact.YearlyMessage,
		&contact.Revision)
}

func validSalesContactMessage(message string) bool {
	return utf8.RuneCountInString(message) <= 500 && !strings.ContainsFunc(message, func(r rune) bool {
		// JSON decoders replace unpaired surrogates with RuneError.
		return r == utf8.RuneError || (unicode.IsControl(r) && r != '\n' && r != '\r' && r != '\t')
	})
}

func optionalSalesContactText(raw json.RawMessage) (*string, bool) {
	if raw == nil {
		return nil, true
	}
	var text *string
	if json.Unmarshal(raw, &text) != nil || text == nil {
		return nil, false
	}
	trimmed := strings.TrimSpace(*text)
	return &trimmed, true
}

func optionalSalesContactMessage(raw json.RawMessage) (*string, bool) {
	message, valid := optionalSalesContactText(raw)
	return message, valid && (message == nil || validSalesContactMessage(*message))
}

func (h *Handler) SalesContact(w http.ResponseWriter, r *http.Request) {
	h.readSalesContact(w, r, false)
}

func (h *Handler) AdminSalesContact(w http.ResponseWriter, r *http.Request) {
	h.readSalesContact(w, r, true)
}

func (h *Handler) readSalesContact(w http.ResponseWriter, r *http.Request, admin bool) {
	privateResponse(w)
	var contact adminSalesContact
	err := contact.scan(h.svc.pool.QueryRow(r.Context(), `SELECT `+salesContactFields+` FROM gold_sales_contact WHERE singleton`))
	if err != nil {
		httpx.ErrorCode(w, http.StatusServiceUnavailable, "sales_contact_unavailable", "Gold sales contact is temporarily unavailable.")
		return
	}
	if admin {
		httpx.JSON(w, http.StatusOK, contact)
		return
	}
	httpx.JSON(w, http.StatusOK, contact.SalesContact)
}

func (h *Handler) SaveSalesContact(w http.ResponseWriter, r *http.Request) {
	privateResponse(w)
	var input struct {
		WhatsAppE164     string          `json:"whatsapp_e164"`
		Message          *string         `json:"message"`
		Destination      json.RawMessage `json:"destination"`
		TelegramUsername json.RawMessage `json:"telegram_username"`
		HelpMessage      json.RawMessage `json:"help_message"`
		MonthlyMessage   json.RawMessage `json:"monthly_message"`
		YearlyMessage    json.RawMessage `json:"yearly_message"`
		Revision         int             `json:"revision"`
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 32<<10))
	decoder := json.NewDecoder(bytes.NewReader(body))
	decoder.DisallowUnknownFields()
	if err != nil || !utf8.Valid(body) || decoder.Decode(&input) != nil || decoder.Decode(new(any)) != io.EOF || input.Message == nil || input.Revision < 1 {
		httpx.ErrorCode(w, http.StatusBadRequest, "sales_contact_invalid", "Enter a sales number and message setting.")
		return
	}
	phone := strings.TrimSpace(input.WhatsAppE164)
	if !salesContactPhone.MatchString(phone) {
		httpx.ErrorCode(w, http.StatusBadRequest, "sales_contact_invalid", "Enter a WhatsApp number with + followed by the country code and number.")
		return
	}
	message := strings.TrimSpace(*input.Message)
	if !validSalesContactMessage(message) {
		httpx.ErrorCode(w, http.StatusBadRequest, "sales_contact_invalid", "Enter a plain-text message of up to 500 characters.")
		return
	}
	destination, valid := optionalSalesContactText(input.Destination)
	if !valid || (destination != nil && *destination != "website" && *destination != "whatsapp" && *destination != "telegram") {
		httpx.ErrorCode(w, http.StatusBadRequest, "sales_contact_invalid", "Choose website, WhatsApp or Telegram.")
		return
	}
	telegram, valid := optionalSalesContactText(input.TelegramUsername)
	if !valid {
		httpx.ErrorCode(w, http.StatusBadRequest, "sales_contact_invalid", "Enter a valid Telegram username.")
		return
	}
	if telegram != nil && *telegram != "" {
		*telegram = strings.TrimPrefix(*telegram, "@")
		if !salesContactTelegram.MatchString(*telegram) {
			httpx.ErrorCode(w, http.StatusBadRequest, "sales_contact_invalid", "Enter a valid Telegram username.")
			return
		}
	}
	help, valid := optionalSalesContactMessage(input.HelpMessage)
	if !valid {
		httpx.ErrorCode(w, http.StatusBadRequest, "sales_contact_invalid", "Enter a plain-text help message of up to 500 characters.")
		return
	}
	monthly, valid := optionalSalesContactMessage(input.MonthlyMessage)
	if !valid {
		httpx.ErrorCode(w, http.StatusBadRequest, "sales_contact_invalid", "Enter a plain-text monthly message of up to 500 characters.")
		return
	}
	yearly, valid := optionalSalesContactMessage(input.YearlyMessage)
	if !valid {
		httpx.ErrorCode(w, http.StatusBadRequest, "sales_contact_invalid", "Enter a plain-text yearly message of up to 500 characters.")
		return
	}

	var saved adminSalesContact
	err = saved.scan(h.svc.pool.QueryRow(r.Context(), `
		UPDATE gold_sales_contact
		SET whatsapp_e164 = $1, message = $2, destination = COALESCE($3, destination),
			telegram_username = COALESCE($4, telegram_username), help_message = COALESCE($5, help_message),
			monthly_message = COALESCE($6, monthly_message), yearly_message = COALESCE($7, yearly_message),
			revision = revision + 1
		WHERE singleton AND revision = $8 RETURNING `+salesContactFields,
		phone, message, destination, telegram, help, monthly, yearly, input.Revision))
	if errors.Is(err, pgx.ErrNoRows) {
		httpx.ErrorCode(w, http.StatusConflict, "sales_contact_conflict", "Gold sales settings changed. Reload the current settings before saving.")
		return
	}
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23514" && pgErr.ConstraintName == "gold_sales_contact_telegram_required" {
		httpx.ErrorCode(w, http.StatusBadRequest, "sales_contact_invalid", "Enter a Telegram username to use Telegram.")
		return
	}
	if err != nil {
		httpx.ErrorCode(w, http.StatusServiceUnavailable, "sales_contact_unavailable", "Could not save the Gold sales contact. Reload to see the current settings.")
		return
	}
	httpx.JSON(w, http.StatusOK, saved)
}

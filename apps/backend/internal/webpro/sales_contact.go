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
	"github.com/matee/kaata-backend/internal/httpx"
)

type SalesContact struct {
	WhatsAppE164 string `json:"whatsapp_e164"`
	Message      string `json:"message"`
}

type adminSalesContact struct {
	SalesContact
	Revision int `json:"revision"`
}

var salesContactPhone = regexp.MustCompile(`^\+[1-9][0-9]{7,14}$`)

func validSalesContactMessage(message string) bool {
	return utf8.RuneCountInString(message) <= 500 && !strings.ContainsFunc(message, func(r rune) bool {
		// JSON decoders replace unpaired surrogates with RuneError.
		return r == utf8.RuneError || (unicode.IsControl(r) && r != '\n' && r != '\r' && r != '\t')
	})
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
	err := h.svc.pool.QueryRow(r.Context(), `SELECT whatsapp_e164, message, revision FROM gold_sales_contact WHERE singleton`).
		Scan(&contact.WhatsAppE164, &contact.Message, &contact.Revision)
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
		WhatsAppE164 string  `json:"whatsapp_e164"`
		Message      *string `json:"message"`
		Revision     int     `json:"revision"`
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 8192))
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
	var saved adminSalesContact
	err = h.svc.pool.QueryRow(r.Context(), `
		UPDATE gold_sales_contact SET whatsapp_e164 = $1, message = $2, revision = revision + 1
		WHERE singleton AND revision = $3 RETURNING whatsapp_e164, message, revision`, phone, message, input.Revision).
		Scan(&saved.WhatsAppE164, &saved.Message, &saved.Revision)
	if errors.Is(err, pgx.ErrNoRows) {
		httpx.ErrorCode(w, http.StatusConflict, "sales_contact_conflict", "Gold sales settings changed. Reload the current settings before saving.")
		return
	}
	if err != nil {
		httpx.ErrorCode(w, http.StatusServiceUnavailable, "sales_contact_unavailable", "Could not save the Gold sales contact. Reload to see the current settings.")
		return
	}
	httpx.JSON(w, http.StatusOK, saved)
}

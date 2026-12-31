# =============================================================================
# Kaata web — Vite + React SPA, served by Caddy.
# Build from the REPOSITORY ROOT for the shared palette and pure domain logic:
#   docker build -f apps/web/Dockerfile .
# Dokploy: Dockerfile = apps/web/Dockerfile; Docker context = .
# Dockerfile.dockerignore limits this root context to explicit public build inputs.
# =============================================================================

# -----------------------------------------------------------------------------
# Stage 1: build the static bundle
# -----------------------------------------------------------------------------
FROM oven/bun:1.3-alpine AS build
WORKDIR /app/apps/web

# Build-time env. Override per-environment in Dokploy via build args.
# Vite embeds these into the bundle at build time; changing them requires
# a rebuild.
ARG VITE_BACKEND_URL=https://api.kaata.af
ARG VITE_WHATSAPP_CONTACT_URL=https://wa.me/93781696644
ARG VITE_APP_STORE_CAMPAIGN_PROVIDER_TOKEN=129143317
ENV VITE_BACKEND_URL=$VITE_BACKEND_URL
ENV VITE_WHATSAPP_CONTACT_URL=$VITE_WHATSAPP_CONTACT_URL
ENV VITE_APP_STORE_CAMPAIGN_PROVIDER_TOKEN=$VITE_APP_STORE_CAMPAIGN_PROVIDER_TOKEN

COPY apps/web/package.json apps/web/bun.lock ./
RUN bun install --frozen-lockfile

COPY apps/web/ ./
COPY apps/_shared/brand-palette.json /app/apps/_shared/brand-palette.json
# Portable domain logic also used by the released mobile app; no native code.
COPY apps/mobile/lib/rial-toman.ts apps/mobile/lib/rial-switch.ts apps/mobile/lib/currency-catalog.ts apps/mobile/lib/calculator.ts apps/mobile/lib/calculator-input.ts \
     apps/mobile/lib/vault-preferences-model.ts apps/mobile/lib/customer-list-preferences.ts \
     apps/mobile/lib/live-link-model.ts apps/mobile/lib/inventory-undo-types.ts apps/mobile/lib/inventory-units.ts \
     apps/mobile/lib/live-link-copy.ts apps/mobile/lib/live-link-view.ts \
     apps/mobile/lib/money.ts apps/mobile/lib/digits.ts apps/mobile/lib/bidi.ts apps/mobile/lib/transaction-model.ts apps/mobile/lib/inventory-model.ts \
     apps/mobile/lib/transfer-model.ts apps/mobile/lib/transfer-copy.ts apps/mobile/lib/from-to.ts \
     apps/mobile/lib/customer-number-words.ts \
     apps/mobile/lib/hawala-model.ts apps/mobile/lib/hawala-copy.ts apps/mobile/lib/hawala-numbering.ts apps/mobile/lib/hawala-notes.ts \
     apps/mobile/lib/entry-action-presets.ts \
     apps/mobile/lib/jalali.ts apps/mobile/lib/tally-date-filter.ts apps/mobile/lib/typed-date.ts apps/mobile/lib/running-balance.ts \
     apps/mobile/lib/receipt-method.ts apps/mobile/lib/types.ts apps/mobile/lib/balance-check.ts apps/mobile/lib/metal-weight.ts \
     apps/mobile/lib/bill-template.ts apps/mobile/lib/hlc.ts apps/mobile/lib/tally-media-format.ts \
     apps/mobile/lib/group-name.ts apps/mobile/lib/group-memberships.ts \
     apps/mobile/lib/bill-draft.ts apps/mobile/lib/bill-book-copy.ts apps/mobile/lib/transaction-date.ts \
     apps/mobile/lib/exchange-rate.ts apps/mobile/lib/product-barcode.ts apps/mobile/lib/inventory-view.ts \
     apps/mobile/lib/cash-book-model.ts apps/mobile/lib/cash-count.ts apps/mobile/lib/cash-copy.ts \
     apps/mobile/lib/sale-cost.ts apps/mobile/lib/profit.ts apps/mobile/lib/profit-copy.ts \
     apps/mobile/lib/exchange-rates.ts apps/mobile/lib/exchange-quote.ts apps/mobile/lib/price-message.ts apps/mobile/lib/rates-copy.ts apps/mobile/lib/rates-model.ts apps/mobile/lib/bill-rates.ts apps/mobile/lib/sale-bill.ts apps/mobile/lib/inventory-trade.ts apps/mobile/lib/stock-correct.ts apps/mobile/lib/size-ladder.ts \
     apps/mobile/lib/kaata-deletion.ts apps/mobile/lib/uuid-v5.ts apps/mobile/lib/entry-correction-model.ts \
     apps/mobile/lib/entry-correction-ids.ts apps/mobile/lib/edit-copy.ts apps/mobile/lib/record-view.ts \
     apps/mobile/lib/recurring-tally-conflict-types.ts \
     apps/mobile/lib/stock-copy.ts apps/mobile/lib/stock-text.ts apps/mobile/lib/stock-value.ts apps/mobile/lib/product-rights.ts apps/mobile/lib/tally-search.ts \
     apps/mobile/lib/transaction-view.ts apps/mobile/lib/transaction-copy.ts apps/mobile/lib/inventory-copy.ts apps/mobile/lib/inventory-report.ts apps/mobile/lib/inventory-report-copy.ts /app/apps/mobile/lib/
COPY apps/mobile/lib/tabs/types.ts apps/mobile/lib/tabs/tally-policy.ts apps/mobile/lib/tabs/direction.ts apps/mobile/lib/tabs/wire.ts \
     /app/apps/mobile/lib/tabs/
COPY apps/mobile/lib/export/shared-record.ts /app/apps/mobile/lib/export/
RUN bun run build

# -----------------------------------------------------------------------------
# Stage 2: serve
# -----------------------------------------------------------------------------
FROM caddy:2-alpine

COPY apps/web/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/apps/web/dist /srv

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
	CMD wget -qO- http://localhost/ > /dev/null || exit 1

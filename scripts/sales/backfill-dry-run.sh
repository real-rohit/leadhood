#!/usr/bin/env bash
# Sales ledger (S1) backfill dry run against prod, READ-ONLY (default_transaction_read_only = on in the
# SQL). Prints counts only. Usage: scripts/sales/backfill-dry-run.sh [org-id]
# Default org: Stone eXpert; default forms: the three proposed sale forms (owner question 11).
set -euo pipefail
ORG="${1:-e062021f-560c-4bf0-84c8-b45d1fb07cba}"
DISPATCH="${DISPATCH_FORM:-cf32612a-b3f6-464c-89c5-6a05ba6b5ee7}"   # New Form For Dispatch to customer
WA_SALES="${WA_SALES_FORM:-26b06c18-ea2a-4f17-9052-6fd0f3831a3c}"   # WhatsApp Sales · Pending dispatch details
ORDERS="${ORDERS_FORM:-6a8337cb-3015-4488-aef9-967add63df63}"       # Order Booking (SRS Orders)
DIR="$(cd "$(dirname "$0")" && pwd)"
ssh -o BatchMode=yes -J coolify aws \
  "C=\$(sudo docker ps --format '{{.Names}}' | grep c93jmsq3e03iinv7ubcwjqxq | head -1); sudo docker exec -i \$C psql -U postgres -d postgres -v ON_ERROR_STOP=1 -v org=$ORG -v dispatch=$DISPATCH -v wa_sales=$WA_SALES -v orders=$ORDERS" \
  < "$DIR/backfill-dry-run.sql"

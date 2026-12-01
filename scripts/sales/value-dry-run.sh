#!/usr/bin/env bash
# Sale values (S3) backfill DRY RUN for one org. Read-only: pulls the sale-form entries, purchase rows,
# products and price history (default_transaction_read_only = on), works out estimates offline with the
# same rules as the app, prints counts only, and deletes the pull. Writes nothing on the server.
#   scripts/sales/value-dry-run.sh [org-id] [mappings.json]
set -euo pipefail
ORG="${1:-e062021f-560c-4bf0-84c8-b45d1fb07cba}"
MAPS="$(cd "$(dirname "${2:-$0}")" && pwd)/$(basename "${2:-$(dirname "$0")/value-dry-run-mappings.stone-expert.json}")"
FORMS=$(python3 -c "import json,sys;print(','.join(\"'%s'\"%k for k in json.load(open(sys.argv[1]))))" "$MAPS")
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
cat > "$TMP/q.sql" <<SQL
set default_transaction_read_only=on;
\t on
\a
select json_build_object(
 'entries', (select json_agg(json_build_object('id', s.id, 'formId', s.form_id, 'createdAt', s.created_at, 'leadId', s.lead_id, 'payload', s.payload)) from ops_form_submissions s where s.deleted_at is null and s.organization_id = '$ORG' and s.form_id::text in ($FORMS)),
 'purchases', (select json_agg(json_build_object('leadId', cp.lead_id, 'value', cp.value, 'currency', cp.currency, 'products', cp.products, 'closedAt', cp.closed_at)) from customer_purchases cp where cp.organization_id = '$ORG'),
 'products', (select json_agg(json_build_object('id', p.id, 'name', p.name, 'basePrice', p.base_price, 'unit', p.unit, 'currency', p.currency, 'deleted', p.deleted_at is not null, 'meta', (select json_agg(kv.value) from jsonb_each_text(p.metadata) kv where length(kv.value) < 60))) from products p where p.organization_id = '$ORG'),
 'changes', (select json_agg(json_build_object('productId', c.product_id, 'at', c.created_at, 'from', c.details->'changes'->'basePrice'->>'from', 'to', c.details->'changes'->'basePrice'->>'to')) from product_change_log c where c.organization_id = '$ORG' and c.details->'changes' ? 'basePrice')
);
SQL
ssh -J coolify aws 'sudo docker exec -i c93jmsq3e03iinv7ubcwjqxq psql -U postgres -d postgres' < "$TMP/q.sql" 2>/dev/null | grep '^{' > "$TMP/pull.json"
cd "$(dirname "$0")/../../backend"
npx tsx src/modules/sales/value/cli/value-dry-run.ts "$TMP/pull.json" "$MAPS"

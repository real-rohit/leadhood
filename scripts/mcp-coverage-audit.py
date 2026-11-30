#!/usr/bin/env python3
"""MCP coverage audit: which backend routes have no MCP tool calling the same service method.
Run from the repo root:  python3 scripts/mcp-coverage-audit.py"""
import re, glob, collections

def ctor_map(s):
    return {m.group(1): m.group(2) for m in re.finditer(r"(?:private|public|protected)\s+(?:readonly\s+)?(\w+)\??\s*:\s*(\w+)", s)}

# DI tokens bound to a class (`{ provide: TOKEN, useExisting: Service }`), so a getter that resolves a
# token through ModuleRef still maps to the real service.
TOKENS = {}
for f in glob.glob('backend/src/modules/**/*.module.ts', recursive=True):
    for t, c in re.findall(r"provide:\s*(\w+)\s*,\s*use(?:Existing|Class):\s*(\w+)", open(f).read()):
        TOKENS[t] = c

def getter_map(s):
    """`private get manage(): DeviceManagePort { return this.moduleRef.get(DeviceManageService ...) }`
    (or `this.service<...>(DeviceManageService)`): services the MCP executors resolve lazily."""
    out = {}
    for m in re.finditer(r"\bget\s+(\w+)\(\)\s*:\s*[\w<>]+\s*\{([^}]*)\}", s):
        r = re.search(r"(?:moduleRef\.get|this\.service|this\.lazy)(?:<[^>]*>)?\(\s*(\w+)", m.group(2))
        if r:
            out[m.group(1)] = TOKENS.get(r.group(1), r.group(1))
    return out

# Per file: two executors may use the same field name for different services.
covered = set()
for f in glob.glob('backend/src/modules/mcp/mcp-*.service.ts') + glob.glob('backend/src/modules/mcp/mcp-*.executor.ts'):
    src = open(f).read()
    emap = {**ctor_map(src), **getter_map(src)}
    covered |= {f"{emap[a]}.{b}" for a, b in re.findall(r"this\.(\w+)!?\.(\w+)\(", src) if a in emap}
SKIP = ('mcp', 'admin', 'playground', 'onboarding')
# Routes the owner decided stay UI-only (no MCP tool on purpose). Each needs a reason.
UI_ONLY = {
    # Stops the AI Agent answer streaming on screen right now; nothing to do over MCP (2026-11-03).
    'POST /assistant/chat/stop',
    # Public beacon from the customer's browser (like the pitch beacon); not for a team member to call (2026-11-04).
    'POST /catalogs/share/:slug/track',
    # CSV file download of the products table; get_product_interest returns the same rows as data (2026-11-04).
    'GET /catalogs/analytics/export.csv',
    # ---- AI Agent / AI Employees / Browser hands / call reports (2026-11-10) ----
    # The in-app AI Agent chat itself: an MCP client is already the user's own chat over the same
    # tools, so chatting with the agent through MCP would be a chat inside a chat. Confirm / cancel act
    # on a card the agent proposed inside that on-screen thread; clear wipes that on-screen thread.
    'POST /assistant/chat',
    'POST /assistant/chat/stream',
    'POST /assistant/actions/:id/confirm',
    'POST /assistant/actions/:id/cancel',
    'DELETE /assistant/messages',
    # Upload of a voice note recorded with the app's microphone for an instruction; over MCP the
    # instruction is written as text (create_agent_directive).
    'POST /assistant/directives/voice',
    # Member / team picker data for the AI employee form; list_team and list_teams return the same.
    'GET /assistant/employees/people',
    # The person's own Start press on the web (refused for every AI kind by DeviceManageService);
    # start_phone_lookup creates the job that waits for that press.
    'POST /browser-hands/lookup/jobs/:id/start',
    # A setup helper's approval: a person decides it in Approvals (decide_ai_employee_hold is the MCP
    # path, person only); PlaybookRunsService refuses every AI actor.
    'POST /browser-playbooks/runs/:id/holds/:holdId/decide',
    # The Android app's call-log sync: uploads of the phone's own call journal rows (device data), and
    # the in-app "this call did not match" report on a journal row (needs the phone's row fingerprint).
    # The resulting queue is on MCP (list_call_sync_reports, resolve_call_sync_report).
    'POST /agent-reports/phone-call-events',
    'POST /agent-reports/phone-call-events/journal',
    'POST /agent-reports/phone-call-events/report',
}
# Route prefixes that are machine APIs, not app features: no MCP tool on purpose.
INTERNAL_PREFIXES = {
    # The Capture extension's signed browser bridge (DeviceAuthGuard, device key, not a user login):
    # pair, pull, command results, screenshot upload, panel sessions, the panel's own Start / approve
    # buttons (nonce-bound, person only) and the phone lookup loop. The person-facing side is on MCP
    # (list_browser_devices, request_browser_task, get_browser_task, get_phone_lookup_jobs, ...).
    '/device/': 'browser extension bridge',
}
# Checks a route runs before its real work; a tool calling one does not cover the route.
GUARD_METHODS = {'assertEnabled', 'assertOn', 'assertManager', 'orgState', 'isCallSyncEnabled'}
# Core CRM modules (2026-11-10). Webhooks, callbacks, public links and file streams: called by Meta,
# Razorpay, Evolution, the mail server or a customer's browser, never by a signed-in team member.
_WEBHOOK = 'webhook from the provider (signed / secret), not a member action'
_PUBLIC = 'public link opened by a customer (token in the URL), no signed-in member'
_STREAM = 'file stream for the browser'
_OAUTH = 'OAuth sign-in in a browser popup (Meta / LinkedIn / Google consent screen); MCP cannot click it'
UI_ONLY_REASONS = {
    'POST /webhooks/razorpay': _WEBHOOK,
    'POST /webhooks/doubletick': _WEBHOOK,
    'POST /webhooks/evolution': _WEBHOOK,
    'POST /webhooks/meta-whatsapp': _WEBHOOK,
    'POST /webhooks/instagram': _WEBHOOK,
    'POST /webhooks/messenger': _WEBHOOK,
    'GET /internal/email/recipient': 'mail-server call with the ingest secret, not a member action',
    'POST /internal/email/inbound': 'mail-server call with the ingest secret, not a member action',
    'GET /public/billing-plans': 'public price list for the website',
    'GET /public/landing-proof': 'public 30-day proof numbers for the website home page',
    'GET /public/proformas/:token': _PUBLIC,
    'GET /public/proformas/:token/pdf': _PUBLIC,
    'POST /public/proformas/:token/accept': _PUBLIC,
    'GET /public/sent-photo/:token/:name': _PUBLIC,
    'GET /public/action-card': _PUBLIC,
    'GET /public/action-card/messages': _PUBLIC,
    'POST /public/action-card/reply': _PUBLIC,
    'POST /public/action-card/notes': _PUBLIC,
    'POST /public/action-card/upload': _PUBLIC,
    'POST /public/action-card/acknowledge-personal-reply': _PUBLIC,
    'GET /public/action-card/media': _PUBLIC,
    'POST /public/action-card/agent-feedback': _PUBLIC,
    'GET /public/leads/:id': _PUBLIC,
    'POST /public/leads/:id/agent-feedback': _PUBLIC,
    'GET /pitches/public/:slug': _PUBLIC,
    'POST /pitches/public/:slug/view': _PUBLIC,
    'POST /pitches/public/:slug/track': _PUBLIC,
    'GET /catalogs/share/:slug': _PUBLIC,
    'GET /r/:code': 'public short-link redirect clicked by a customer',
    'GET /media/file/:filename': _STREAM,
    'POST /social/accounts/:provider/connect': _OAUTH,
    'GET /social/oauth/:provider/callback': _OAUTH,
    'POST /social/meta/connect': _OAUTH,
    'POST /social/meta/save': _OAUTH + ' (saves the accounts picked after it)',
    'POST /social/meta/business/discover': _OAUTH,
    'POST /social/meta/business/save': _OAUTH + ' (saves the business assets picked after it)',
    'POST /organizations/:organizationId/whatsapp-instances/meta-cloud/embedded-signup':
        _OAUTH + '; connect_meta_cloud_manual connects with the keys',
    'POST /billing/verify': 'Razorpay checkout callback in the browser after the owner pays; payments are never made over MCP (create_billing_payment_link + refresh_billing_status)',
    'PATCH /organizations/members/:userId/password': 'sets a login password; a password must never be typed into an AI chat',
    'POST /organizations/members': 'adds a member with a password (required for a new user); invite_team_member adds people without one',
    'GET /organizations/members/lookup': 'email lookup for the Add member form above; invite_team_member reports an existing user',
    'POST /products/ai-extract': 'web form helper (AI fills the product form from pasted text); the connected AI does this and saves with create_product',
    'POST /products/ai-suggest': 'web form helper (AI suggests products from a call transcript); the connected AI does this with search_products',
    'GET /products/ai-lookup': 'web form helper (AI guesses product details by name); the connected AI does this with search_products',
    'POST /ai/intent': 'AI test helper for the settings screen (classify one text); the connected AI does this itself',
    'POST /ai/extract': 'AI test helper for the settings screen (extract fields from one text); the connected AI does this itself',
    'POST /ai/generate-goal-schema': 'web form helper (drafts a goal JSON for the form, saves nothing); the connected AI drafts it itself',
    'POST /products/catalogue-pdf': 'PDF file download; create_catalog_share_link shares the same products as a link',
    'POST /inbox/conversations/:id/upload-media': 'web upload step before sending; send_message takes a public mediaUrl',
    'POST /inbox/import-non-crm-call-recording': 'phone app background sync of call recordings (device id header); attach_call_recording adds one by hand',
    'POST /inbox/non-crm-call-recordings/promote': 'phone app: turns a synced non-CRM call recording (device fingerprint) into a lead; create_lead + attach_call_recording do it by hand',
    'POST /inbox/conversations/simulate-incoming': 'developer test helper that fakes a customer message; not real work',
    'GET /inbox/conversations/ids': 'select-all helper for bulk actions (ids only); search_conversations returns the same chats',
    'POST /leads/import-jobs': 'chunked browser upload of a big file; import_leads does the same import over MCP',
    'PUT /leads/import-jobs/:id/chunks/:index': 'chunked browser upload of a big file; import_leads does the same import over MCP',
    'POST /leads/import-jobs/:id/verify': 'chunked browser upload of a big file; import_leads does the same import over MCP',
    'POST /leads/import-jobs/:id/commit': 'chunked browser upload of a big file; import_leads does the same import over MCP',
    'GET /leads/import-jobs/:id': 'chunked browser upload of a big file; import_leads does the same import over MCP',
    'GET /leads/board': 'kanban layout of the lead list; search_leads (stageId) and get_leads_overview (per stage) give the data',
    'GET /leads/facets': 'filter dropdown counts; get_lead_filter_fields + search_leads give the same',
    'POST /operations/forms/:id/unique-taken': 'live duplicate check while typing; submit_ops_form refuses a taken unique value',
    'GET /operations/forms/:id/prior-entries': 'type-ahead from earlier entries while filling; list_ops_form_submissions searches them',
    'GET /documents/hsn/master-status': 'row count / last refresh of the shared HSN list for the picker; search_hsn reads the list',
    'GET /admin/hsn/status': 'System Console (super admin) upkeep of the shared GST HSN directory, not an org feature',
    'GET /admin/hsn/search': 'System Console (super admin) upkeep of the shared GST HSN directory; search_hsn searches it',
    'POST /admin/hsn/refresh': 'System Console (super admin) upkeep of the shared GST HSN directory, not an org feature',
    'POST /admin/hsn/import': 'System Console (super admin) file import of the shared GST HSN directory, not an org feature',
    'GET /pitches/config': 'module on / off flag for the web menu; pitch tools are hidden when it is off',
    'GET /task-engine/questions/badge': 'menu badge counts; list_questions (scope forMe, status open) lists the same',
}
UI_ONLY |= set(UI_ONLY_REASONS)

# Routes an existing tool covers through another service method (the audit cannot see it).
COVERED_BY = {
    'GET /admin/billing/plans': 'get_billing_plans',
    'PUT /admin/billing/plans': 'update_billing_plans',
    'DELETE /admin/billing/plans': 'update_billing_plans',
    'GET /admin/billing/landing-proof': 'get_landing_proof',
    'PUT /admin/billing/landing-proof': 'update_landing_proof_settings',
    'GET /proformas/:id/pdf': 'get_proforma_pdf_link',
    'POST /products': 'create_product',
    'POST /media/upload-file': 'upload_product_media',
    'POST /media/upload-many': 'create_product',
    'GET /operations/forms/:id': 'get_ops_form',
    'GET /organizations/member-templates/:id': 'list_member_templates',
    'GET /task-engine/team-roles': 'get_teams_overview',
    'GET /task-engine/templates/:id/orphan-tasks': 'get_chain_health',
    'GET /v1/broadcasts/doubletick-instances/:id/templates': 'list_doubletick_templates',
    'GET /pitches/block-types': 'get_pitch_guide',
    # SocialDiscoveryService.queueForComment only forwards to CommentAssistService.add.
    'POST /social/discover/queue-comment': 'add_comment_post',
}
_tool_src = ''.join(open(f).read() for f in glob.glob('backend/src/modules/mcp/*.tools.ts') + ['backend/src/modules/mcp/mcp-tools.catalog.ts'])
_bad = [t for t in COVERED_BY.values() if f"'{t}'" not in _tool_src]
if _bad:
    raise SystemExit(f"COVERED_BY names tools that do not exist: {_bad}")

rows = []
for f in sorted(glob.glob('backend/src/modules/**/*.controller.ts', recursive=True)):
    mod = f.replace('backend/src/modules/', '').split('/')[0]
    if mod in SKIP:
        continue
    s = open(f).read()
    cm = ctor_map(s)
    # A file can hold several controllers: each route takes the base of the nearest @Controller above it.
    bases = [(m.start(), m.group(1) or '') for m in re.finditer(r"@Controller\(\s*(?:'([^']*)')?", s)]
    parts = re.split(r"(?=@(?:Get|Post|Put|Patch|Delete)\()", s)
    pos = len(parts[0])
    for p in parts[1:]:
        base = next((b for at, b in reversed(bases) if at < pos), '')
        pos += len(p)
        rm = re.match(r"@(Get|Post|Put|Patch|Delete)\(\s*(?:'([^']*)')?", p)
        route = f"{rm.group(1).upper()} /{base}/{rm.group(2) or ''}".replace('//', '/').rstrip('/')
        body = p[:8000]
        nxt = re.search(r"\n  @(?:Get|Post|Put|Patch|Delete)\(", body[5:])
        if nxt:
            body = body[:nxt.start() + 5]
        calls = [f"{cm[a]}.{b}" for a, b in re.findall(r"this\.(\w+)!?\.(\w+)\(", body) if a in cm]
        # A guard call (is the feature on, may this person manage) does not make the route covered.
        calls = [c for c in calls if c.split('.')[1] not in GUARD_METHODS]
        status = 'COVERED' if any(c in covered for c in calls) else ('NOCALL' if not calls else 'MISSING')
        if status == 'MISSING' and (route in UI_ONLY or any(route.split(' ', 1)[1].startswith(p) for p in INTERNAL_PREFIXES)):
            status = 'UI_ONLY'
        elif status == 'MISSING' and route in COVERED_BY:
            status = 'COVERED'
        rows.append((mod, status, route, calls[:2]))
cnt = collections.Counter((r[0], r[1]) for r in rows)
print('module | covered | missing | no-call')
for md in sorted({r[0] for r in rows}):
    print(f"{md} | {cnt[(md, 'COVERED')]} | {cnt[(md, 'MISSING')]} | {cnt[(md, 'NOCALL')]}")
print(f"ui-only (exempt): {sum(1 for r in rows if r[1] == 'UI_ONLY')}")
print()
for r in rows:
    if r[1] == 'MISSING':
        print(f"{r[0]:18} {r[2]:60} {','.join(r[3])}")

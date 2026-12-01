# Super Admin Console redesign

**Status:** Implemented · **Date:** 2026-10-19

## Goal
The console was one long page. It had an onboarding form, a table with duplicate rows (one row per owner) and buttons stacked in a column, and showed only four totals. A superadmin needs to:
1. See the platform's health at a glance.
2. Find any org or person quickly.
3. Act on it without going into the tenant.

## Information architecture (`/admin/...`)
| Route | Purpose |
|---|---|
| `/admin` | **Overview**. KPI tiles (orgs by status, users, leads, messages, WhatsApp health, AI cost), a 30-day signups chart, a "Needs attention" list and recent orgs. |
| `/admin/organizations` | **Organizations table**. Search, status filter, sortable columns. One row per org with metrics. A row opens the detail page. |
| `/admin/organizations/[id]` | **Org detail**. Header with status, plan and actions (View tenant, Merge accounts). Tabs: Overview metrics, Members (add existing login with a role, change role, remove, reset password), WhatsApp numbers, Subscription (plan, status, extend trial, notes). |
| `/admin/users` | **People**. Search across all logins, status filter. Shows each person's orgs and roles and their last login. Actions: reset password, suspend or reactivate. |
| `/admin/onboard` | **Onboard tenant** form (moved off the dashboard). |
| `/admin/mobile-app` | Mobile app policy and releases (the existing cards). |

## API contract (superadmin only, under the API prefix)

### `GET /admin/overview`
```jsonc
{
  "generatedAt": "iso",
  "organizations": { "total": 0, "active": 0, "trial": 0, "expired": 0, "suspended": 0, "newLast30Days": 0 },
  "users": { "total": 0, "activeLast7Days": 0, "superAdmins": 0 },
  "leads": { "total": 0, "today": 0, "last7Days": 0 },
  "messages": { "last24h": 0, "last7Days": 0 },
  "whatsapp": { "total": 0, "connected": 0, "disconnected": 0 },
  "ai": { "costLast30Days": 0.0, "tokensLast30Days": 0 },
  "signups": [{ "date": "YYYY-MM-DD", "organizations": 0 }],  // last 30 days, oldest first, every day present
  "attention": [{
    "organizationId": "uuid", "name": "Acme",
    "kind": "trial_expiring | expired | whatsapp_disconnected | inactive",
    "detail": "Trial ends in 2 days"
  }]
}
```

### `GET /admin/organizations`
```jsonc
{ "organizations": [{
  "id": "uuid", "name": "Acme", "slug": "acme", "createdAt": "iso",
  "subscription": { "status": "trial|active|expired|suspended", "plan": "...", "trialEndsAt": "iso|null", "...": "resolveSubscription()" },
  "owners": [{ "id": "uuid", "name": "Ankit", "email": "a@b.c" }],
  "membersCount": 4,
  "leadsTotal": 1200, "leads7d": 80,
  "messages7d": 950,
  "lastActivityAt": "iso|null",
  "whatsapp": { "total": 2, "connected": 1 },
  "aiCost30d": 12.34
}] }
```

### `GET /admin/organizations/:id`
```jsonc
{
  "id": "uuid", "name": "Acme", "slug": "acme", "createdAt": "iso", "timezone": "Asia/Kolkata",
  "subscription": { "...": "as above" },
  "metrics": { "membersCount": 0, "leadsTotal": 0, "leads7d": 0, "messages7d": 0, "lastActivityAt": "iso|null", "whatsapp": { "total": 0, "connected": 0 }, "aiCost30d": 0, "mcpConnections": 0 },
  "members": [{ "id": "uuid", "name": "Ankit", "email": "a@b.c", "role": "owner|admin|manager|agent", "status": "active|suspended", "lastLoginAt": "iso|null", "otherOrganizations": 1 }],
  "whatsappInstances": [{ "id": "uuid", "name": "Sales", "phoneNumber": "+91…", "status": "CONNECTED|DISCONNECTED|QR_REQUIRED|CONNECTING|ERROR", "provider": "evolution", "lastSeenAt": "iso|null" }]
}
```

### `GET /admin/users?q=&status=active|suspended&limit=50&offset=0`
```jsonc
{ "total": 120, "users": [{
  "id": "uuid", "name": "Ankit", "email": "a@b.c", "status": "active|suspended", "isSuperAdmin": false,
  "createdAt": "iso", "lastLoginAt": "iso|null",
  "organizations": [{ "id": "uuid", "name": "Acme", "role": "owner" }]
}] }
```

### Controls
- `POST /admin/users/:id/status` `{ "status": "active" | "suspended" }`. Suspending revokes the user's sessions. A superadmin account cannot be suspended.
- `POST /admin/users/reset-password` `{ email, newPassword }` (existing; works for any login).
- `POST /admin/organizations/:id/members` `{ email, role }`. An **existing login** joins the org with that role (owner allowed). If they are already a member, their role is updated.
- `PATCH /admin/organizations/:id/members/:userId` `{ role }`.
- `DELETE /admin/organizations/:id/members/:userId` removes the membership. The last owner cannot be removed or demoted.
- `POST /admin/organizations/:id/subscription` `{ plan?, status?, trialDays?, notes? }` (existing). `status` may be `trial | active | expired | suspended`.
- Existing endpoints that stay:
  - `POST /admin/organizations/onboard`
  - `POST /admin/organizations/:id/merge-members`
  - `GET /admin/organizations/:id/members`
  - `GET /admin/users/search`
  - the mobile-app endpoints
  - `GET /admin/stats` (kept for compatibility)

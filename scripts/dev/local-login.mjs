#!/usr/bin/env node
// Local testing only: signs 12h access tokens for the local test accounts, so a browser or a
// curl call can act as the owner or an agent without a password. Refuses any non-local DB.
//   node --env-file=backend/.env scripts/dev/local-login.mjs
// Writes scripts/dev/.local-tokens.json (git-ignored) and prints names / roles only:
//   { org, accounts: [{ key: "owner" | "agent" | "agent2" | "manager", id, name, role, token }] }
// Browser: localStorage.setItem('accessToken', token); localStorage.setItem('refreshToken', token); then reload.
// curl:    -H "Authorization: Bearer <token>" -H "x-organization-id: <org>"
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(resolve(here, '../../backend/package.json'));
const postgres = require('postgres');
const jwt = require('jsonwebtoken');

const url = process.env.DATABASE_URL || '';
if (!/@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url)) {
  throw new Error('DATABASE_URL is not a local database — refusing to sign tokens');
}
if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET missing (pass --env-file=backend/.env)');

const sql = postgres(url, { max: 1 });
// The local test org: the one "Local Admin" owns (LOCAL_OWNER_NAME picks another owner when a
// local DB was restored from a dump that has no Local Admin).
const ownerName = process.env.LOCAL_OWNER_NAME || 'Local Admin';
const rows = await sql`
  select u.id, u.email, u.name, u.is_super_admin, m.organization_id, m.role
  from organization_memberships m join users u on u.id = m.user_id
  where m.organization_id = (
    select m2.organization_id from organization_memberships m2 join users u2 on u2.id = m2.user_id
    where m2.role = 'owner' and u2.name = ${ownerName} limit 1)
    and m.blocked_at is null
  order by m.role, u.name`;
await sql.end();
if (!rows.length) {
  throw new Error(`No org owned by "${ownerName}" in the local DB (set LOCAL_OWNER_NAME to another owner)`);
}

const sign = (r) =>
  jwt.sign(
    {
      sub: r.id,
      email: r.email,
      isSuperAdmin: !!r.is_super_admin,
      organizationId: r.organization_id,
      role: r.role,
    },
    process.env.JWT_SECRET,
    { expiresIn: '12h' },
  );

const accounts = [];
const pick = (role, key, n = 0) => {
  const r = rows.filter((x) => x.role === role)[n];
  if (r) accounts.push({ key, id: r.id, name: r.name, role: r.role, token: sign(r) });
};
pick('owner', 'owner');
pick('manager', 'manager');
pick('agent', 'agent');
pick('agent', 'agent2', 1);

const out = resolve(here, '.local-tokens.json');
writeFileSync(out, JSON.stringify({ org: rows[0].organization_id, accounts }, null, 2));
for (const a of accounts) console.log(`${a.key.padEnd(8)} ${a.name} (${a.role}) ${a.id}`);
console.log(`org ${rows[0].organization_id}\nTokens in ${out}`);

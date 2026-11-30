export function isWhatsAppGroupJid(jid: string | null | undefined): boolean {
  return String(jid || '')
    .trim()
    .toLowerCase()
    .endsWith('@g.us');
}

export function phoneDigits(value: string | null | undefined): string {
  return String(value || '').replace(/\D/g, '');
}

export function jidMatchesPhone(
  jid: string | null | undefined,
  phone: string | null | undefined,
): boolean {
  const d = phoneDigits(phone);
  const j = phoneDigits(String(jid || '').split('@')[0]);
  if (!d || !j) return false;
  return j === d || j.endsWith(d) || d.endsWith(j);
}

export function participantIdentityJids(participant: unknown): string[] {
  const p = (participant || {}) as Record<string, unknown>;
  return [
    'id',
    'jid',
    'phone',
    'phoneNumber',
    'wuid',
    'lid',
    'pn',
  ]
    .map((k) => String(p[k] || '').trim())
    .filter(Boolean);
}

export function participantHasAdminRole(participant: unknown): boolean {
  const p = (participant || {}) as Record<string, unknown>;
  if (p.admin === true || p.isAdmin === true || p.isSuperAdmin === true) {
    return true;
  }
  const role = String(
    p.admin ?? p.role ?? p.participantAdmin ?? '',
  ).toLowerCase();
  return (
    role === 'admin' ||
    role === 'superadmin' ||
    role === 'super_admin' ||
    role === 'super-admin'
  );
}

/** True when the connected WhatsApp number is owner or admin of this Evolution group. */
export function evolutionGroupWeAreAdmin(
  group: Record<string, unknown> | null | undefined,
  ourPhone: string | null | undefined,
): boolean {
  const phone = phoneDigits(ourPhone);
  if (!phone || !group) return false;
  const owner = String(
    group.owner || group.subjectOwner || group.ownerJid || '',
  );
  if (owner && jidMatchesPhone(owner, phone)) return true;
  const parts = Array.isArray(group.participants) ? group.participants : [];
  return parts.some((raw) => {
    const ids = participantIdentityJids(raw);
    const isUs = ids.some((id) => jidMatchesPhone(id, phone));
    if (!isUs) return false;
    if (participantHasAdminRole(raw)) return true;
    // Owner is always admin; Evolution often stores owner as a LID while
    // the matching participant carries phoneNumber: "91…@s.whatsapp.net".
    return Boolean(owner && ids.includes(owner));
  });
}

export function evolutionGroupSubject(
  group: Record<string, unknown> | null | undefined,
  fallback = '',
): string {
  if (!group) return fallback;
  const subject = String(
    group.subject || group.name || group.topic || fallback || '',
  ).trim();
  return subject.slice(0, 512);
}

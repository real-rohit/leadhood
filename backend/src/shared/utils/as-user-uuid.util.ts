const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** FK-safe user id: null for 'system', 'whatsapp_device', or any non-UUID. */
export function asUserUuid(id: string | null | undefined): string | null {
  if (!id) return null;
  return UUID_RE.test(id) ? id : null;
}

/**
 * Meta channel connections (Instagram, Messenger) store an app secret and a
 * long-lived access token. Those never leave the server: reads get a masked
 * hint plus "is it saved" flags, and a blank value on save keeps the stored one.
 */

type ChannelSecretRow = {
  appSecret?: string | null;
  pageAccessToken?: string | null;
  verifyToken?: string | null;
};

export function maskSecret(value: string | null | undefined): string {
  const v = (value || '').trim();
  if (!v) return '';
  return `••••${v.slice(-4)}`;
}

/** For the web settings screens: secrets masked, verify token kept (needed for Meta webhook setup). */
export function redactChannelSecrets<T extends ChannelSecretRow>(
  row: T,
): Omit<T, 'appSecret' | 'pageAccessToken'> & {
  appSecret: string;
  pageAccessToken: string;
  hasAppSecret: boolean;
  hasAccessToken: boolean;
} {
  const { appSecret, pageAccessToken, ...rest } = row;
  return {
    ...rest,
    appSecret: maskSecret(appSecret),
    pageAccessToken: maskSecret(pageAccessToken),
    hasAppSecret: Boolean((appSecret || '').trim()),
    hasAccessToken: Boolean((pageAccessToken || '').trim()),
  };
}

/** For MCP: same as the web, minus the webhook verify token. */
export function redactChannelSecretsForMcp<T extends ChannelSecretRow>(
  row: T,
) {
  const { verifyToken, ...rest } = redactChannelSecrets(row);
  return { ...rest, hasVerifyToken: Boolean((verifyToken || '').trim()) };
}

/**
 * A submitted secret replaces the stored one only when it is a real new value:
 * blank or the masked hint we sent out means "keep what is saved".
 */
export function keepOrReplaceSecret(
  submitted: string | null | undefined,
  stored: string | null | undefined,
): string {
  const v = (submitted || '').trim();
  if (!v || v.startsWith('••••')) return (stored || '').trim();
  return v;
}

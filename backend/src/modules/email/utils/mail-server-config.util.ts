/**
 * Amazon SES (SESv2) settings. All from env, never in code. SES is "on" (identities are created for
 * send domains) when AWS_SES_REGION is set; sending goes through it only with EMAIL_SEND_MODE=ses.
 * Credentials: AWS_SES_ACCESS_KEY_ID + AWS_SES_SECRET_ACCESS_KEY, else the SDK default chain.
 */
export function sesConfig() {
  const region = process.env.AWS_SES_REGION?.trim() || null;
  return {
    enabled: !!region,
    region,
    accessKeyId: process.env.AWS_SES_ACCESS_KEY_ID?.trim() || null,
    secretAccessKey: process.env.AWS_SES_SECRET_ACCESS_KEY?.trim() || null,
    /** Configuration set with the SNS event destination (bounce / complaint / delivery). */
    configurationSet: process.env.AWS_SES_CONFIGURATION_SET?.trim() || null,
    /** Custom MAIL FROM = <this>.<domain>, so SPF aligns for DMARC. */
    mailFromSubdomain: (process.env.EMAIL_SES_MAIL_FROM_SUBDOMAIN || 'bounce')
      .trim()
      .toLowerCase(),
    /** SNS topics whose messages the webhook accepts (comma separated ARNs). Empty = webhook off. */
    snsTopicArns: (process.env.EMAIL_SES_SNS_TOPIC_ARNS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  };
}

/** Mail server settings from env (one VPS, one MX host for every domain). */
export function mailServerConfig() {
  const platformDomain = (process.env.EMAIL_PLATFORM_DOMAIN || 'ventaiq.si')
    .trim()
    .toLowerCase();
  return {
    platformDomain,
    /** MX target + EHLO name; must match the PTR of the server IP. */
    mxHost: (process.env.EMAIL_MX_HOST || `mail.${platformDomain}`)
      .trim()
      .toLowerCase(),
    serverIpv4: (process.env.EMAIL_SERVER_IPV4 || '127.0.0.1').trim(),
    serverIpv6: (process.env.EMAIL_SERVER_IPV6 || '').trim() || null,
    /**
     * direct = straight to the recipient's MX (needs outbound port 25) · relay = always EMAIL_RELAY_URL ·
     * ses = Amazon SES API over HTTPS (port 443) · log = no network (dev)
     */
    sendMode: (process.env.EMAIL_SEND_MODE || 'direct').trim().toLowerCase() as
      'direct' | 'relay' | 'ses' | 'log',
    /** Mails per org per UTC day that leave our server (local delivery is free). 0 = no cap. */
    dailyCapPerOrg: Math.max(
      0,
      Number(process.env.EMAIL_DAILY_CAP_PER_ORG ?? 2000) || 0,
    ),
    ses: sesConfig(),
    relayUrl: process.env.EMAIL_RELAY_URL?.trim() || null,
    /** host:port to use instead of MX lookup (local testing only) */
    directMxOverride: process.env.EMAIL_DIRECT_MX_OVERRIDE?.trim() || null,
    ingestSecret: process.env.EMAIL_INGEST_SECRET?.trim() || null,
    spamThreshold: Number(process.env.EMAIL_SPAM_THRESHOLD || 6),
    systemFrom: (process.env.EMAIL_SYSTEM_FROM || `no-reply@${platformDomain}`)
      .trim()
      .toLowerCase(),
    systemFromName: process.env.EMAIL_SYSTEM_FROM_NAME?.trim() || 'Leadhood',
    /** Customers forward their own mailbox to <slug>-<random>@this domain (MX → our server).
     *  Owner rule: the main domain, no subdomain; the random suffix keeps them apart from
     *  official/team boxes. */
    forwardDomain: (process.env.EMAIL_FORWARD_DOMAIN || platformDomain)
      .trim()
      .toLowerCase(),
    /** TXT record customers include in their SPF to send as their own domain through us. */
    spfInclude: (process.env.EMAIL_SPF_INCLUDE || `_spf.${platformDomain}`)
      .trim()
      .toLowerCase(),
    /** DKIM selector we ask customers to publish for "send as" domains. */
    sendAsSelector: (process.env.EMAIL_SEND_AS_SELECTOR || 'ventaiq')
      .trim()
      .toLowerCase(),
  };
}

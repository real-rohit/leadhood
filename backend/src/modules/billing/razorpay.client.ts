import { createHmac, timingSafeEqual } from 'node:crypto';

/** Leadhood's own Razorpay account (plan billing). Set in the backend env. */
export function razorpayEnv() {
  return {
    keyId: (process.env.RAZORPAY_KEY_ID || '').trim(),
    keySecret: (process.env.RAZORPAY_KEY_SECRET || '').trim(),
    webhookSecret: (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim(),
  };
}

export function razorpayConfigured(): boolean {
  const env = razorpayEnv();
  return !!(env.keyId && env.keySecret);
}

function safeEqualHex(received: string, expected: string): boolean {
  const a = Buffer.from(received, 'hex');
  const b = Buffer.from(expected, 'hex');
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

/** Razorpay signs webhooks with `X-Razorpay-Signature`: HMAC-SHA256(raw body, webhook secret) in hex. */
export function isValidRazorpayWebhook(
  rawBody: Buffer | string | undefined,
  signature: string | undefined,
  secret: string,
): boolean {
  if (!rawBody || !signature || !secret) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
  return safeEqualHex(signature.trim(), expected);
}

/** Checkout success for a subscription: HMAC-SHA256(`payment_id|subscription_id`, key secret). */
export function isValidSubscriptionPayment(
  paymentId: string,
  subscriptionId: string,
  signature: string,
  keySecret: string,
): boolean {
  if (!paymentId || !subscriptionId || !signature || !keySecret) return false;
  const expected = createHmac('sha256', keySecret)
    .update(`${paymentId}|${subscriptionId}`)
    .digest('hex');
  return safeEqualHex(signature.trim(), expected);
}

export type RazorpaySubscription = {
  id: string;
  plan_id: string;
  status: string;
  current_start?: number | null;
  current_end?: number | null;
  charge_at?: number | null;
  short_url?: string;
  notes?: Record<string, string>;
};

export class RazorpayError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Thin Razorpay REST client (basic auth with the key id + secret). */
export async function razorpayRequest<T>(
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  body?: Record<string, unknown>,
): Promise<T> {
  const { keyId, keySecret } = razorpayEnv();
  if (!keyId || !keySecret) throw new RazorpayError('Razorpay is not configured', 503);
  const res = await fetch(`https://api.razorpay.com/v1${path}`, {
    method,
    headers: {
      Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const json = (await res.json().catch(() => ({}))) as any;
  if (!res.ok) {
    throw new RazorpayError(json?.error?.description || `Razorpay error ${res.status}`, res.status);
  }
  return json as T;
}

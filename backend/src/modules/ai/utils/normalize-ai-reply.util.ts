export type AiReplyImage = { url?: string; caption?: string; [key: string]: unknown };
export type AiReplyDocument = { url?: string; caption?: string; [key: string]: unknown };

export interface NormalizedAiReply {
  message: string;
  images: AiReplyImage[];
  documents: AiReplyDocument[];
  resolvedObjections: string[];
  /** True when we recovered from prose+JSON dual output or nested JSON-in-message. */
  recovered: boolean;
}

function stripCodeFences(raw: string): string {
  return raw
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

function asObjectArray(value: unknown): any[] {
  return Array.isArray(value) ? value.filter((v) => v && typeof v === 'object') : [];
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v) => typeof v === 'string' && v.trim() !== '')
    .map((v) => v.trim());
}

function tryParseJsonObject(text: string): Record<string, any> | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return null;
  const candidates = [trimmed, repairInvalidJsonStringEscapes(trimmed)];
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, any>;
      }
    } catch {
      // try next
    }
  }
  return null;
}

/**
 * Models often emit invalid JSON escapes like `\'` inside strings.
 * JSON only allows \\ \" \/ \b \f \n \r \t \uXXXX — fix the common ones.
 */
export function repairInvalidJsonStringEscapes(text: string): string {
  if (!text) return text;
  return text.replace(/\\'/g, "'");
}

/**
 * Strip structural JSON that models leak into the human `message` string, e.g.
 * `...dealer?","images":[],"documents":[]` or `...","images":[{...}],"documents":{}}`.
 */
export function stripJsonStructureLeakFromMessage(message: string): string {
  if (!message) return message;
  let cleaned = message;

  // Duplicate reply JSON glued into message (often after a newline)
  cleaned = cleaned.replace(/\n?\s*\{\s*"message"\s*:[\s\S]*$/i, '');

  // Cut from the first leaked ,"images"|,"documents" key through end (most common Maguram leak).
  cleaned = cleaned.replace(
    /",\s*"(images|documents|resolvedObjections)"\s*:[\s\S]*$/i,
    '',
  );

  // Also handle when the model closed the string early without a leading quote pair
  // e.g. text ending with `,"images":[]}` still glued on.
  cleaned = cleaned.replace(
    /,\s*"(images|documents|resolvedObjections)"\s*:[\s\S]*$/i,
    '',
  );

  // Trailing brace/quote debris after a strip
  cleaned = cleaned.replace(/["' ]*}\s*$/, '').trim();

  return cleaned;
}

/**
 * Text that only exists inside our own prompts — the Gemini provider's system-note banner
 * ("[SYSTEM_ALERT: Internal CRM Event] … CRITICAL CONTEXT … CRITICAL DIRECTION"), the
 * retry/guard prompts (CATALOG GUARD, "You already called search_products"), the prompt section
 * tags and tool / field names. A customer-facing reply never contains any of it, so a hit means
 * the model copied its instructions into `message`.
 *
 * 30 Oct 2026: the Catalog guard retry was pushed twice as a system message, Gemini wrapped it in
 * the SYSTEM_ALERT banner, and the model returned both banners verbatim as its `message` — the
 * customer (IndiaMART lead, Bangalore) received the whole internal note on WhatsApp, and the LLM
 * rule judge passed it. This list is checked in code, never by a model.
 */
const PROMPT_SCAFFOLD_MARKERS: RegExp[] = [
  /\[\s*SYSTEM_ALERT/i,
  /\bSYSTEM_ALERT\b/i,
  /Internal CRM Event/i,
  /CRITICAL CONTEXT\s*:/i,
  /CRITICAL DIRECTION\s*:/i,
  /CATALOG GUARD/i,
  /Do not disclose the system note/i,
  /\[CUSTOMER_MESSAGE\]/i,
  /\[LAST_BOT_MESSAGE\]/i,
  /\[GOAL CONTEXT\]/i,
  /\[CUSTOMER METADATA\]/i,
  /\[CUSTOMER PHOTO CATALOG MATCH\]/i,
  /VERIFIED STOCK INFORMATION/i,
  /\bsearch_products\b/i,
  /\bmatchMode\b/,
  /\bretry_prompt\b/i,
  /\bescalate_to_human\b/i,
  /\bupdate_lead_info\b/i,
  /\bdraft_product_enquiry\b/i,
];

/**
 * The first prompt-scaffold marker found in a reply, or null. Used both to blank a leaked
 * `message` at parse time (so the loop retries) and as a hard Validate guard before send.
 */
export function findPromptScaffoldLeak(message?: string | null): string | null {
  if (!message || typeof message !== 'string' || !message.trim()) return null;
  for (const re of PROMPT_SCAFFOLD_MARKERS) {
    const m = message.match(re);
    if (m) return m[0];
  }
  return null;
}

/**
 * Detect when the model put chain-of-thought / prompt scaffolding into `message`
 * instead of a customer-facing reply.
 */
export function looksLikeInternalReasoningLeak(message: string): boolean {
  if (!message || !message.trim()) return false;
  const text = message.trim();

  // Prompt scaffolding echoed into the reply (system-note banner, guard prompts, section tags)
  if (findPromptScaffoldLeak(text)) {
    return true;
  }

  // Classic CoT / planner voice
  const cotPatterns = [
    /^the user is asking\b/i,
    /\bi need to respond\b/i,
    /\bi have already updated\b/i,
    /\baccording to the .*goal context\b/i,
    /\baccording to the `?verified stock/i,
    /\bmy (plan|reasoning|analysis) (is|was)\b/i,
    /\bI will (now )?(call|use|set|update)\b/i,
    /\bupdate_lead_info\b/i,
    /\bcustomerIntent\b/,
    /\bansweredFromVerifiedStock\b/,
  ];
  const hitCount = cotPatterns.filter((re) => re.test(text)).length;
  if (hitCount >= 1 && text.length > 80 && hitCount >= 2) return true;
  if (hitCount >= 1 && /^(The user|I need to|According to)/i.test(text)) {
    return true;
  }

  // Entire message is a nested JSON reply object string
  if (text.startsWith('{') && /"message"\s*:/.test(text)) {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed.message === 'string') return false; // handled elsewhere
    } catch {
      // truncated JSON leak
      if (/"message"\s*:\s*"/.test(text)) return true;
    }
  }

  return false;
}

/**
 * Find a trailing JSON object embedded after prose (or after a first JSON).
 * Scans `{` positions from the end so the innermost/last payload wins.
 */
function extractTrailingJsonObject(text: string): {
  prefix: string;
  json: Record<string, any> | null;
} {
  const trimmed = text.trim();
  for (let i = trimmed.length - 1; i >= 0; i--) {
    if (trimmed[i] !== '{') continue;
    const candidate = trimmed.slice(i);
    const parsed = tryParseJsonObject(candidate);
    if (!parsed) continue;
    const hasReplyShape =
      typeof parsed.message === 'string' ||
      Array.isArray(parsed.images) ||
      Array.isArray(parsed.documents) ||
      Array.isArray(parsed.resolvedObjections);
    if (!hasReplyShape) continue;
    return {
      prefix: trimmed.slice(0, i).trim(),
      json: parsed,
    };
  }
  return { prefix: trimmed, json: null };
}

/**
 * If `message` itself contains a nested reply JSON (common Gemini dual-format
 * after tool calls), hoist images/docs and keep only the human text.
 */
function unwrapNestedReplyInMessage(
  message: string,
  images: AiReplyImage[],
  documents: AiReplyDocument[],
  resolvedObjections: string[],
): {
  message: string;
  images: AiReplyImage[];
  documents: AiReplyDocument[];
  resolvedObjections: string[];
  recovered: boolean;
} {
  const { prefix, json } = extractTrailingJsonObject(message);
  if (!json) {
    return { message, images, documents, resolvedObjections, recovered: false };
  }

  const nestedMessage =
    typeof json.message === 'string' ? json.message.trim() : '';
  const nestedImages = asObjectArray(json.images);
  const nestedDocs = asObjectArray(json.documents);
  const nestedObjections = asStringArray(json.resolvedObjections);

  const cleanMessage =
    prefix ||
    nestedMessage ||
    // prefix empty + nested message empty → drop the raw JSON blob
    '';

  return {
    message: cleanMessage,
    images: images.length > 0 ? images : nestedImages,
    documents: documents.length > 0 ? documents : nestedDocs,
    resolvedObjections:
      resolvedObjections.length > 0 ? resolvedObjections : nestedObjections,
    recovered: true,
  };
}

/**
 * Map product search hits → outbound media payloads for auto-attach.
 * Default: ONE photo per product, max 3 products (WhatsApp-friendly).
 * Photos first; videos only if a product has no photo (still 1 media each).
 */
export function collectProductImagesForOutbound(
  products: Array<{
    name?: string;
    images?: unknown[] | null;
    videos?: unknown[] | null;
  }>,
  maxImages = 3,
  opts?: { maxPerProduct?: number },
): AiReplyImage[] {
  const maxPerProduct = Math.max(1, opts?.maxPerProduct ?? 1);
  const out: AiReplyImage[] = [];
  const seen = new Set<string>();

  const pushEntry = (img: unknown, productName?: string) => {
    if (out.length >= maxImages) return false;
    const url =
      typeof img === 'string'
        ? img.trim()
        : img &&
            typeof img === 'object' &&
            typeof (img as any).url === 'string'
          ? String((img as any).url).trim()
          : '';
    if (!url || seen.has(url)) return false;
    seen.add(url);
    const caption =
      (img &&
      typeof img === 'object' &&
      typeof (img as any).caption === 'string'
        ? String((img as any).caption).trim()
        : '') ||
      (typeof productName === 'string' ? productName : undefined);
    out.push(caption ? { url, caption } : { url });
    return true;
  };

  for (const product of products || []) {
    if (out.length >= maxImages) break;
    let addedForProduct = 0;
    const imgs = Array.isArray(product.images) ? product.images : [];
    for (const img of imgs) {
      if (addedForProduct >= maxPerProduct) break;
      if (pushEntry(img, product.name)) addedForProduct++;
      if (out.length >= maxImages) return out;
    }
    // Only fall back to video when this product had no usable photo.
    if (addedForProduct === 0) {
      const vids = Array.isArray(product.videos) ? product.videos : [];
      for (const vid of vids) {
        if (addedForProduct >= maxPerProduct) break;
        if (pushEntry(vid, product.name)) addedForProduct++;
        if (out.length >= maxImages) return out;
      }
    }
  }
  return out;
}

/**
 * Cap LLM/auto-attached media: one entry per product caption, max N.
 * Keeps first occurrence order (callers should already sort best-match first).
 */
export function capOutboundImagesOnePerProduct(
  images: AiReplyImage[] | null | undefined,
  maxProducts = 3,
): AiReplyImage[] {
  if (!Array.isArray(images) || images.length === 0) return [];
  const out: AiReplyImage[] = [];
  const seenCaption = new Set<string>();
  const seenUrl = new Set<string>();

  for (const img of images) {
    if (out.length >= maxProducts) break;
    const url = typeof img?.url === 'string' ? img.url.trim() : '';
    if (!url || seenUrl.has(url)) continue;
    const caption = (img.caption || '').trim();
    const key = caption.toLowerCase() || url;
    if (seenCaption.has(key)) continue;
    seenCaption.add(key);
    seenUrl.add(url);
    out.push(caption ? { url, caption } : { url });
  }
  return out;
}

/**
 * True when the model claims nothing was found / no photos / product missing —
 * do not auto-attach unrelated catalog images onto that denial.
 */
export function messageDeniesCatalogAvailability(message?: string | null): boolean {
  if (!message || typeof message !== 'string') return false;
  const t = message.toLowerCase();
  return (
    /\b(no|not|n't)\b.{0,40}\b(photo|image|pic|stock|product|find|found|available)\b/i.test(
      t,
    ) ||
    /\b(we|i|our)\s+(do\s*not|don't|dont)\s+have\b/i.test(t) ||
    /\b(do\s*not|don't|dont)\s+have\s+(that|this|it|those|these|any)\b/i.test(t) ||
    /\bnot\s+(in\s+)?(our\s+)?(stock|catalog|inventory)\b/i.test(t) ||
    /\bout\s+of\s+stock\b/i.test(t) ||
    /\bunavailable\b/i.test(t) ||
    /nahi\s*mil/i.test(t) ||
    /nahi\s*hai/i.test(t) ||
    /stock\s*mein\s*nahi/i.test(t) ||
    /पास\s*नहीं/i.test(message) ||
    /नहीं\s*(मिल|है)/i.test(message) ||
    /photo\s*nahi/i.test(t) ||
    /system\s*mein\s*naya\s*photo\s*nahi/i.test(t) ||
    /couldn'?t\s+find/i.test(t) ||
    /unable\s+to\s+find/i.test(t)
  );
}

/**
 * Force another model turn when the reply denies catalog availability without a
 * verified empty search — or denies after exact/similar hits came back.
 * Honest empty search (matchMode=empty) may deny.
 */
export function shouldForceCatalogSearchRetry(opts: {
  replyMessage?: string | null;
  searchProductsCalled: boolean;
  matchMode?: string | null;
}): boolean {
  if (!messageDeniesCatalogAvailability(opts.replyMessage)) return false;
  if (!opts.searchProductsCalled) return true;
  const mode = opts.matchMode || '';
  if (mode === 'exact' || mode === 'similar') return true;
  // empty / unknown after search → allow honest denial
  return false;
}

export const CATALOG_SEARCH_REQUIRED_RETRY_PROMPT =
  'CATALOG GUARD: You claimed a product/stock/photo is unavailable without a verified catalog search, or you denied availability even though search_products returned matches. Call search_products NOW with the short product name the customer asked for (1-3 words, e.g. "galala"). Preferred/process products are NOT the full catalog — never say unavailable based only on them. If search returns products, present those with images/prices. Only say unavailable after search_products returns matchMode empty.';

/**
 * Fires when the model called search_products this turn but produced no accompanying "message" —
 * the generic SEARCH_RESULT_MESSAGE_REQUIRED_RETRY_PROMPT doesn't mention the search at all, so a
 * model that's uncertain what to do with an empty/similar result tends to just call search_products
 * again instead of answering, burning the turn's retry budget until it gives up and escalates
 * instead of presenting what it already found. See ai-orchestration-redesign/
 * 06-current-state-and-resume-guide.md §10u for the real conversation this was traced from.
 */
export const SEARCH_RESULT_MESSAGE_REQUIRED_RETRY_PROMPT =
  'You already called search_products this turn and received a result — do NOT call search_products again for the same request. Respond now with a customer-facing message based on that result: if it found matches, present them (real name/price/image from the result, best match first); if it found no matches, tell the customer you don\'t have that exact item and offer the closest alternative from the result, or say you will confirm live stock with the team. Do not escalate to a human just because the search came back empty — answer using what search_products already told you. You MUST output a non-empty "message" field this turn.';

/** Escalation reasons that are really "we don't have X" — require search first. */
export function isProductUnavailableEscalationReason(
  reason?: string | null,
): boolean {
  if (!reason?.trim()) return false;
  const t = reason.toLowerCase();
  return (
    messageDeniesCatalogAvailability(reason) ||
    /\b(not\s+in\s+(stock|catalog)|product\s+not\s+found|no\s+such\s+product|missing\s+from\s+(stock|catalog))\b/i.test(
      t,
    ) ||
    /\b(don't|dont|do\s*not)\s+carry\b/i.test(t) ||
    /nahi\s*(hai|mil)/i.test(t)
  );
}

/**
 * Auto-attach search images only for real catalog hits, never on empty/pitch
 * or when the reply text denies availability.
 */
export function shouldAutoAttachSearchImages(opts: {
  matchMode?: string | null;
  replyMessage?: string | null;
  searchImageCount: number;
  alreadyHasImages: boolean;
}): boolean {
  if (opts.alreadyHasImages) return false;
  if (!opts.searchImageCount || opts.searchImageCount <= 0) return false;
  const mode = opts.matchMode || '';
  if (mode !== 'exact' && mode !== 'similar') return false;
  if (messageDeniesCatalogAvailability(opts.replyMessage)) return false;
  return true;
}

/**
 * "[Name] ji, …" / "Mr. [Name]" — a rule placeholder the model copied instead of filling.
 * Drop it (and a trailing "ji" / comma) so the customer never sees square brackets.
 */
export function stripNamePlaceholder(message: string): string {
  if (!message || !/\[\s*name\s*\]/i.test(message)) return message;
  return message
    .replace(/\b(Mr|Mrs|Ms)\.?\s*\[\s*name\s*\]/gi, '')
    .replace(/\[\s*name\s*\]\s*(ji\b)?\s*,?[ \t]*/gi, '')
    .replace(/^[\s,]+/, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/**
 * Normalize model output into a single customer-facing reply payload.
 * Handles:
 * - clean JSON
 * - prose + trailing JSON (images in the trailing object)
 * - JSON whose `message` field embeds another JSON blob with images
 * - structural `","images":[]` leaks inside the message string
 */
export function normalizeAiReplyText(
  raw: string | null | undefined,
): NormalizedAiReply {
  const empty: NormalizedAiReply = {
    message: '',
    images: [],
    documents: [],
    resolvedObjections: [],
    recovered: false,
  };

  if (!raw || !raw.trim()) return empty;

  const cleaned = stripCodeFences(raw);
  let recovered = false;

  // Path A: whole response is JSON
  let parsed = tryParseJsonObject(cleaned);
  let prosePrefix = '';

  // Path B: prose (or broken start) + trailing JSON
  if (!parsed) {
    const extracted = extractTrailingJsonObject(cleaned);
    if (extracted.json) {
      parsed = extracted.json;
      prosePrefix = extracted.prefix;
      recovered = true;
    }
  }

  if (!parsed) {
    // Pure prose — only accept if it doesn't look like raw JSON
    if (cleaned.startsWith('{') || cleaned.startsWith('```')) {
      return empty;
    }
    const prose = stripJsonStructureLeakFromMessage(cleaned);
    if (looksLikeInternalReasoningLeak(prose)) {
      return { ...empty, recovered: true };
    }
    const named = stripNamePlaceholder(prose);
    return {
      ...empty,
      message: named,
      recovered: named !== cleaned,
    };
  }

  let message =
    typeof parsed.message === 'string' ? parsed.message.trim() : '';
  let images = asObjectArray(parsed.images);
  let documents = asObjectArray(parsed.documents);
  let resolvedObjections = asStringArray(parsed.resolvedObjections);

  // Prefer leading prose when the model emitted text then JSON
  if (prosePrefix && !prosePrefix.startsWith('{')) {
    message = prosePrefix;
  }

  const unwrapped = unwrapNestedReplyInMessage(
    message,
    images,
    documents,
    resolvedObjections,
  );
  message = unwrapped.message;
  images = unwrapped.images;
  documents = unwrapped.documents;
  resolvedObjections = unwrapped.resolvedObjections;
  if (unwrapped.recovered) recovered = true;

  const beforeLeakStrip = message;
  message = stripJsonStructureLeakFromMessage(message);
  if (message !== beforeLeakStrip) recovered = true;

  if (looksLikeInternalReasoningLeak(message)) {
    // Drop CoT / scaffolding — better empty (loop may retry) than leak internals
    recovered = true;
    message = '';
  }

  const beforeName = message;
  message = stripNamePlaceholder(message);
  if (message !== beforeName) recovered = true;

  return {
    message,
    images,
    documents,
    resolvedObjections,
    recovered,
  };
}

/**
 * Ground semantic-memory LLM mappings against lead memory so fast-forward
 * still works for real aliases (name, product_type, Breccia → colour) but
 * rejects invented routing / enum assumptions (e.g. customerSegment=Marble Fitter).
 */

const GENERIC_STOPWORDS = new Set([
  'the',
  'and',
  'or',
  'for',
  'a',
  'an',
  'of',
  'to',
  'in',
  'on',
  'at',
  'with',
  'from',
  'by',
  'is',
  'are',
  'was',
  'be',
  'as',
  'vs',
  'per',
]);

/** Product words that appear in material memory AND in segment labels — not enough alone. */
const MATERIAL_ONLY_TOKENS = new Set([
  'marble',
  'granite',
  'stone',
  'tiles',
  'tile',
  'italian',
  'indian',
  'quartz',
  'slab',
  'slabs',
]);

/** Explicit keyword evidence for common routing / segment enum values. */
const ROUTING_VALUE_EVIDENCE: Record<string, string[]> = {
  'marble fitter': [
    'fitter',
    'mistri',
    'labour',
    'labor',
    'installation',
    'installer',
    'fitting',
    'channel partner',
  ],
  'home buyer': [
    'home buyer',
    'homebuyer',
    'end user',
    'end_user',
    'apne ghar',
    'my home',
    'own home',
    'renovation',
    'flooring',
    'kitchen top',
    'bedroom',
    'pooja',
    'ghar ke liye',
  ],
  'builder / project client': [
    'builder',
    'project client',
    'project',
    'flats',
    'apartment',
    'tower',
    'bulk',
  ],
  'architect / interior designer': [
    'architect',
    'interior designer',
    'interior',
    'designer',
    'client ke liye',
  ],
  'marble dealer / reseller': [
    'dealer',
    'reseller',
    'wholesale',
    'godown',
    'aage bechna',
    'rate list',
  ],
  'tiles dealer': ['tiles dealer', 'tile dealer', 'tiles shop'],
  'export (indian)': ['export', 'exporter', 'container', 'overseas'],
  end_user: ['end user', 'end_user', 'apne ghar', 'home buyer', 'ghar ke liye'],
  builder_project: ['builder', 'project', 'flats', 'tower'],
  retailer_dealer: ['dealer', 'reseller', 'wholesale', 'godown'],
  architect_designer: ['architect', 'interior designer', 'designer'],
  marble_fitter: [
    'fitter',
    'mistri',
    'labour',
    'labor',
    'installation',
    'fitting',
  ],
  indian_exporter: ['export', 'exporter', 'container', 'overseas'],
  international_buyer: ['international', 'export buyer', 'overseas'],
};

export function isRoutingOrClassificationField(key: string): boolean {
  const kl = key.toLowerCase().replace(/[^a-z0-9]/g, '');
  return (
    kl.includes('segment') ||
    kl.includes('leadtype') ||
    kl.includes('customertype') ||
    kl.includes('buyertype') ||
    kl.includes('businesstype') ||
    kl.includes('persona') ||
    kl.includes('channelpartner') ||
    kl === 'role' ||
    kl === 'lead_type' ||
    kl.includes('customercategory') ||
    kl.includes('whois')
  );
}

function normalizeText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean' || typeof value === 'number') {
    return String(value).toLowerCase();
  }
  return String(value).toLowerCase().trim();
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2 && !GENERIC_STOPWORDS.has(t));
}

/** Flatten memory values into one searchable blob (exclude confidence / meta keys). */
export function flattenMemoryBlob(memory: Record<string, any>): string {
  if (!memory) return '';
  const parts: string[] = [];
  for (const [key, value] of Object.entries(memory)) {
    const kl = key.toLowerCase();
    if (kl.endsWith('_confidence') || kl === 'last_updated' || kl === 'intent') {
      continue;
    }
    if (value === null || value === undefined || value === '') continue;
    if (typeof value === 'object') {
      try {
        parts.push(JSON.stringify(value).toLowerCase());
      } catch {
        // ignore
      }
      continue;
    }
    parts.push(normalizeText(value));
  }
  return parts.join(' | ');
}

function memoryHasExactOrAliasValue(
  memory: Record<string, any>,
  key: string,
  value: unknown,
): boolean {
  const target = normalizeText(value);
  if (!target) return false;

  if (normalizeText(memory[key]) === target) return true;

  // Same value under a close alias key
  const keyNorm = key.toLowerCase().replace(/[^a-z0-9]/g, '');
  for (const [mk, mv] of Object.entries(memory)) {
    if (normalizeText(mv) !== target) continue;
    const mkNorm = mk.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (mkNorm === keyNorm) return true;
    if (mkNorm.includes(keyNorm) || keyNorm.includes(mkNorm)) return true;
  }

  return false;
}

function blobHasPhrase(blob: string, phrase: string): boolean {
  const p = phrase.toLowerCase().trim();
  if (!p) return false;
  if (blob.includes(p)) return true;
  // token boundary for short words
  const tokens = new Set(tokenize(blob));
  return tokenize(p).every((t) => tokens.has(t));
}

function hasRoutingKeywordEvidence(value: string, blob: string): boolean {
  const v = value.toLowerCase().trim();
  const hints = ROUTING_VALUE_EVIDENCE[v];
  if (hints && hints.some((h) => blobHasPhrase(blob, h))) {
    return true;
  }

  // Fallback: distinctive tokens (not material-only) must appear
  const tokens = tokenize(v).filter((t) => !MATERIAL_ONLY_TOKENS.has(t));
  if (tokens.length === 0) {
    // Enum is only material words (unlikely for routing) — require full phrase
    return blob.includes(v);
  }
  return tokens.some((t) => blobHasPhrase(blob, t));
}

function isEnumValueGrounded(
  value: string,
  blob: string,
  enumValues: unknown[],
): boolean {
  const v = value.toLowerCase().trim();
  if (!v) return false;

  // Full enum string already in memory
  if (blob.includes(v)) return true;

  if (hasRoutingKeywordEvidence(v, blob)) return true;

  // Distinctive tokens vs other enums: require a token unique to this choice
  const others = enumValues
    .map((e) => normalizeText(e))
    .filter((e) => e && e !== v);
  const myTokens = tokenize(v).filter((t) => !MATERIAL_ONLY_TOKENS.has(t));
  const distinctive = myTokens.filter(
    (t) => !others.some((o) => tokenize(o).includes(t)),
  );
  const required = distinctive.length > 0 ? distinctive : myTokens;
  if (required.length === 0) return false;
  return required.some((t) => blobHasPhrase(blob, t));
}

/**
 * Returns true if `value` for schema field `key` is supported by lead memory
 * (exact/alias copy or keyword evidence) — not a free invention.
 */
export function isSemanticValueGrounded(
  key: string,
  value: unknown,
  memory: Record<string, any>,
  propSchema?: { type?: string; enum?: unknown[] },
): boolean {
  if (value === undefined || value === null || value === '') return false;

  if (memoryHasExactOrAliasValue(memory, key, value)) {
    return true;
  }

  const blob = flattenMemoryBlob(memory);
  const valueStr = normalizeText(value);

  if (typeof value === 'boolean') {
    // Booleans: only when already present under this / alias key (handled above).
    return false;
  }

  if (Array.isArray(propSchema?.enum) && propSchema.enum.length > 0) {
    return isEnumValueGrounded(valueStr, blob, propSchema.enum);
  }

  if (isRoutingOrClassificationField(key)) {
    return hasRoutingKeywordEvidence(valueStr, blob);
  }

  // Generic strings/numbers: value (or its meaningful tokens) must appear in memory
  if (blob.includes(valueStr)) return true;

  const tokens = tokenize(valueStr).filter((t) => t.length >= 3);
  if (tokens.length === 0) return false;
  // Require majority of tokens present (allows light reformatting)
  const hit = tokens.filter((t) => blobHasPhrase(blob, t)).length;
  return hit >= Math.ceil(tokens.length * 0.6);
}

/**
 * Drop ungrounded keys from LLM/alias fulfilledData. Fast-forward stays on;
 * only unsupported assumptions are removed.
 */
export function groundSemanticFulfilledData(
  fulfilledData: Record<string, any>,
  memory: Record<string, any>,
  properties: Record<string, any> = {},
): { grounded: Record<string, any>; rejected: string[] } {
  const grounded: Record<string, any> = {};
  const rejected: string[] = [];
  if (!fulfilledData) return { grounded, rejected };

  for (const [key, value] of Object.entries(fulfilledData)) {
    if (value === undefined || value === null || value === '') continue;
    const prop = properties[key];
    if (isSemanticValueGrounded(key, value, memory, prop)) {
      grounded[key] = value;
    } else {
      rejected.push(key);
    }
  }
  return { grounded, rejected };
}

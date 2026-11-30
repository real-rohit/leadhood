/**
 * A customer replying to our WhatsApp Status arrives as a normal DM whose contextInfo quotes a
 * message from `status@broadcast`; `stanzaId` is the key id of the status they replied to.
 */
export interface StatusReplyContext {
  statusMessageId: string;
  /** What the status was, as far as the quote shows ('image' | 'video' | 'text' | …). */
  quotedType?: string;
  quotedCaption?: string;
}

function contextInfos(msg: any, content: any): any[] {
  const out: any[] = [];
  const push = (c: any) => {
    if (c && typeof c === 'object') out.push(c);
  };
  push(msg?.contextInfo);
  push(msg?.message?.contextInfo);
  for (const holder of [content, msg?.message]) {
    if (!holder || typeof holder !== 'object') continue;
    for (const value of Object.values(holder)) {
      if (value && typeof value === 'object') push((value as any).contextInfo);
    }
  }
  return out;
}

/** The status this message replies to, or null when it isn't a status reply. */
export function statusReplyContext(msg: any, content?: any): StatusReplyContext | null {
  for (const c of contextInfos(msg, content ?? msg?.message)) {
    const remote = String(c.remoteJid || '');
    const id = c.stanzaId || c.stanzaID;
    if (remote !== 'status@broadcast' || typeof id !== 'string' || !id) continue;
    const quoted = c.quotedMessage && typeof c.quotedMessage === 'object' ? c.quotedMessage : {};
    const key = Object.keys(quoted).find((k) => k !== 'messageContextInfo');
    const quotedType = key
      ? key === 'conversation' || key === 'extendedTextMessage'
        ? 'text'
        : key.replace(/Message$/, '')
      : undefined;
    const q = key ? quoted[key] : undefined;
    const caption =
      typeof q === 'string' ? q : typeof q?.caption === 'string' ? q.caption : q?.text;
    return {
      statusMessageId: id.slice(0, 128),
      ...(quotedType ? { quotedType } : {}),
      ...(typeof caption === 'string' && caption ? { quotedCaption: caption.slice(0, 500) } : {}),
    };
  }
  return null;
}

/**
 * Does a Status reply ask for something a person should follow up on? 'price' for rate / price /
 * cost asks, 'interest' for availability, details, catalogue, visit or "send" asks. Greetings,
 * emoji and thanks return null (they only count as replies).
 */
export function statusReplyIntent(text: string | null | undefined): 'price' | 'interest' | null {
  const t = String(text || '').toLowerCase().normalize('NFKC');
  if (!/[\p{L}\p{N}]/u.test(t)) return null;
  const PRICE_WORDS = /\b(?:rate|rates|price|prices|pricing|cost|kitne ka|kitna|kitne|daam|dam|bhav|bhaav|mrp|sq ?ft|sqft|per sq)\b/u;
  const PRICE_MARKS = /₹|\brs\.?\s?\d|भाव|दाम|कीमत|रेट|कितने|कितना/u;
  if (PRICE_WORDS.test(t) || PRICE_MARKS.test(t)) return 'price';
  const INTEREST_WORDS = /\b(?:available|availability|stock|details?|info|catalog|catalogue|sizes?|samples?|send|bhejo|bhejiye|bhejna|dikhao|location|address|visit|showroom|interested|chahiye|chaiye|lena|order|quotation|quote|call me|call karo)\b/u;
  const INTEREST_MARKS = /चाहिए|भेजो|भेजिए|दिखाओ|पता|साइज़|सैंपल/u;
  if (INTEREST_WORDS.test(t) || INTEREST_MARKS.test(t)) return 'interest';
  return null;
}

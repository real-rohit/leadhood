/**
 * Old process / goal engine wording in AI-facing texts (§10bi). The customer-type scripts and template
 * offer briefs were copied byte-exact from the old process goals (they hold real prices and stock),
 * so they still said things like "these were captured in earlier goals — never ask the name", "this
 * process ends", "set answeredFromVerifiedStock via update_lead_info". With the process engine gone
 * (§10bc) those lines mislead the AI — e.g. Home Buyer leads would never be asked their name.
 *
 * Only these exact lines are replaced (null = removed); everything else — prices, stock, sizes — is
 * left untouched. Idempotent: a text with none of them is returned unchanged.
 */
export const OLD_ENGINE_LINE_REPLACEMENTS: Array<[string, string | null]> = [
  // Home Buyer customer type
  ['ALREADY COLLECTED — NEVER ASK THESE AGAIN:', 'ALREADY KNOWN — CHECK FIRST, NEVER RE-ASK:'],
  [
    'These were captured in earlier goals. Use them in your messages, never re-ask them.',
    'Check [WHAT WE ALREADY KNOW] — use what is known in your messages and never re-ask it. If one of these is not known yet (for example the customer name), ask it naturally, one question per message, before the list below.',
  ],
  // Template offer: Agora Beige (dealer broadcast)
  ['LANE A — DEALER BROADCAST FAQ PROCESS (HARD)', 'LANE A — DEALER BROADCAST FAQ (HARD)'],
  [
    'This process handles ONLY replies received from Marble Dealers, Granite Dealers, Resellers and Tile Dealers after the Agora Beige Marble WhatsApp Broadcast.',
    'These instructions are for replies from Marble Dealers, Granite Dealers, Resellers and Tile Dealers after the Agora Beige Marble WhatsApp Broadcast.',
  ],
  [
    'The purpose of this process is ONLY to answer factual questions about the broadcast stock.',
    'First, answer their factual questions about the broadcast stock.',
  ],
  ['Do NOT qualify the dealer in this process.', 'Do NOT qualify the dealer before their stock question is answered.'],
  ["After answering the dealer's stock question, this process must finish immediately.", null],
  [
    'The Dealer Qualification workflow will automatically continue afterwards.',
    'After the stock question is answered, continue with the Dealer / Reseller qualification below.',
  ],
  [
    'If the dealer asks about another material, end this workflow and transfer the conversation to the Material Enquiry process.',
    'If the dealer asks about another material, search the catalog (search_products) and answer about that material.',
  ],
  [
    "After answering the dealer's factual question, set answeredFromVerifiedStock = true and automatically continue to the Dealer Qualification workflow.",
    "After answering the dealer's factual question, continue with the Dealer / Reseller qualification below.",
  ],
  ['## Dealer / Reseller Qualification Goal', '## Dealer / Reseller Qualification'],
  [
    'This goal qualifies Marble Dealers, Granite Dealers, Imported Marble Dealers, Resellers and Tile Dealers interested in purchasing material from Stone eXpert.',
    'This part qualifies Marble Dealers, Granite Dealers, Imported Marble Dealers, Resellers and Tile Dealers interested in purchasing material from Stone eXpert.',
  ],
  ['The objective of this goal is:', 'The objective is:'],
  // Template offer: Breccia
  ['LANE A — TEMPLATE FAQ PROCESS (HARD):', 'LANE A — TEMPLATE FAQ (HARD):'],
  [
    '- This process ONLY answers Breccia broadcast stock/price/offer questions.',
    '- First answer the Breccia broadcast stock / price / offer question.',
  ],
  [
    '- After you have answered their factual stock question from VERIFIED STOCK, set answeredFromVerifiedStock=true.',
    null,
  ],
  [
    '- Process then ends and the normal sales process starts automatically — qualification happens THERE, not here.',
    '- After that, continue the normal conversation (customer type script and stage) — qualification comes after the stock answer, never before it.',
  ],
  [
    '- Reply with ONLY the customer-facing WhatsApp message text. Never output JSON, never output reasoning, never mention GOAL CONTEXT, tools, or field names.',
    '- Never output reasoning and never mention tools or field names in the message.',
  ],
  [
    'After you have answered their stock question using VERIFIED STOCK, set answeredFromVerifiedStock = true via update_lead_info so the process can move to qualification.',
    null,
  ],
  // Template offer: Lasa White
  [
    "This goal handles the customer's first reply after receiving the Lasa White Marble WhatsApp Stock Update.",
    "These instructions handle the customer's reply after receiving the Lasa White Marble WhatsApp Stock Update.",
  ],
  [
    'The stock information provided in this goal is VERIFIED and should always be treated as the latest available information.',
    'The stock information provided here is VERIFIED and should always be treated as the latest available information.',
  ],
  [
    'If the customer asks about any information that is available in this goal, always answer directly using the verified stock details.',
    'If the customer asks about any information that is available here, always answer directly using the verified stock details.',
  ],
  ['The overall objective of this goal is:', 'The overall objective is:'],
  // Behavior rule "Strict One Question Per Message - No Combining"
  [
    'Exception: The customer type question in Goal 2 has 7 options listed but is still ONE question ("Who are you?"). Listed options ≠ multiple questions.',
    'Exception: a question that lists options (e.g. the 7 customer types for "Who are you?") is still ONE question. Listed options ≠ multiple questions.',
  ],
];

const REPLACEMENTS = new Map(OLD_ENGINE_LINE_REPLACEMENTS);

export function cleanOldEngineText(text: string | null | undefined): { text: string; changed: number } {
  const src = text || '';
  let changed = 0;
  const out: string[] = [];
  for (const line of src.split('\n')) {
    const key = line.trimEnd();
    if (REPLACEMENTS.has(key)) {
      changed++;
      const next = REPLACEMENTS.get(key);
      if (next !== null && next !== undefined) out.push(next);
    } else {
      out.push(line);
    }
  }
  return { text: changed ? out.join('\n') : src, changed };
}

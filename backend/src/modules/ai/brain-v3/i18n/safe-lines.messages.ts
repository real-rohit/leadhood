/**
 * Brain v3 safe lines (F2): what the reply says instead of a figure, time, stock claim or number
 * the gate still blocks after the corrective retry. English / Hinglish / Hindi here; the other
 * languages come from the locale files (scripts/export-te-messages.mjs collects the English).
 */
export const BRAIN_V3_SAFE_LINES = {
  price: {
    english: 'The team will confirm this rate and share it with you shortly.',
    hinglish: 'Yeh rate team confirm karke aapko jaldi bata degi.',
    hindi: 'यह रेट टीम कन्फ़र्म करके आपको जल्दी बता देगी।',
  },
  time: {
    english: 'The team confirms the dispatch and delivery date at booking.',
    hinglish: 'Dispatch aur delivery ki date team booking ke time confirm karegi.',
    hindi: 'डिस्पैच और डिलीवरी की तारीख़ टीम बुकिंग के समय कन्फ़र्म करेगी।',
  },
  stock: {
    english: 'The exact stock will be checked with the team and confirmed.',
    hinglish: 'Exact stock team se check karke confirm kiya jayega.',
    hindi: 'सही स्टॉक टीम से चेक करके कन्फ़र्म किया जाएगा।',
  },
  contact: {
    english: 'Our team will contact you from our own number.',
    hinglish: 'Hamari team aapko apne number se contact karegi.',
    hindi: 'हमारी टीम आपको अपने नंबर से संपर्क करेगी।',
  },
} as const;

export type BrainV3SafeLineKey = keyof typeof BRAIN_V3_SAFE_LINES;

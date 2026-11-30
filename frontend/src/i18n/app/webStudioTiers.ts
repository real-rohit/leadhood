/**
 * Video Studio quality tiers (PRD v2.1 FR-07): the names customers see instead of AI companies.
 * Clip tiers: smart_mix, budget, good, best. Voice tiers: basic, natural, premium, own.
 * Used by components/social/studio/studio-tiers.ts (clipTierKey / voiceTierKey) and every older
 * screen that shows a `tier:<id>` tool.
 */
import { m } from './m';

export const MESSAGES = m({
  'webStudioTiers.clip.smart_mix': { english: "Smart Mix", hinglish: "Smart Mix", hindi: "स्मार्ट मिक्स" },
  'webStudioTiers.clip.budget': { english: "Low price", hinglish: "Kam daam", hindi: "कम दाम" },
  'webStudioTiers.clip.good': { english: "Good quality", hinglish: "Achhi quality", hindi: "अच्छी क्वालिटी" },
  'webStudioTiers.clip.best': { english: "Best quality", hinglish: "Best quality", hindi: "सबसे अच्छी क्वालिटी" },
  'webStudioTiers.line.smart_mix': { english: "A good clip at a fair price: we pick the right engine for each scene.", hinglish: "Sahi daam mein achha clip: har scene ke liye hum sahi engine chunte hain.", hindi: "सही दाम में अच्छी क्लिप: हर सीन के लिए हम सही इंजन चुनते हैं।" },
  'webStudioTiers.line.budget': { english: "Lowest price. Fine for simple scenes and quick tests.", hinglish: "Sabse kam daam. Simple scenes aur jaldi test ke liye theek.", hindi: "सबसे कम दाम। आसान सीन और जल्दी टेस्ट के लिए ठीक।" },
  'webStudioTiers.line.good': { english: "Sharp, natural clips for most ads and reels.", hinglish: "Saaf aur natural clips, zyadatar ads aur reels ke liye.", hindi: "साफ़ और नैचुरल क्लिप, ज़्यादातर विज्ञापनों और रील्स के लिए।" },
  'webStudioTiers.line.best': { english: "The most real-looking clips, for hero shots and launches.", hinglish: "Sabse asli dikhne wale clips, khaas shots aur launch ke liye.", hindi: "सबसे असली दिखने वाली क्लिप, ख़ास शॉट और लॉन्च के लिए।" },
  'webStudioTiers.voice.basic': { english: "Basic", hinglish: "Sasti", hindi: "साधारण" },
  'webStudioTiers.voice.natural': { english: "Natural", hinglish: "Natural", hindi: "नैचुरल" },
  'webStudioTiers.voice.premium': { english: "Premium", hinglish: "Premium", hindi: "प्रीमियम" },
  'webStudioTiers.voice.own': { english: "Your own voice", hinglish: "Apni awaaz", hindi: "आपकी अपनी आवाज़" },
  'webStudioTiers.provider.clip': { english: "Leadhood", hinglish: "Leadhood", hindi: "Leadhood" },
  'webStudioTiers.provider.voice': { english: "Leadhood voice", hinglish: "Leadhood awaaz", hindi: "Leadhood आवाज़" },
  'webStudioTiers.perClip': { english: "{credits} credits per 5-second clip", hinglish: "5 second ke clip ke {credits} credits", hindi: "5 सेकंड की क्लिप के {credits} क्रेडिट" },
  'webStudioTiers.unavailable': { english: "Not available right now", hinglish: "Abhi available nahi hai", hindi: "अभी उपलब्ध नहीं है" },
});

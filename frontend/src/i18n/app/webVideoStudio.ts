/** Screen text for the Video Studio caption + motion layer (presets, polish toggles, preview, captions demo). Every key starts with `webVideoStudio.`. */
import { m } from './m';

export const MESSAGES = m({
  // Presets (ids from components/video-studio/captions/core/presets.ts)
  'webVideoStudio.preset.pop': { english: "Word pop", hinglish: "Word pop", hindi: "शब्द पॉप" },
  'webVideoStudio.preset.karaoke': { english: "Karaoke highlight", hinglish: "Karaoke highlight", hindi: "कराओके हाइलाइट" },
  'webVideoStudio.preset.bounce': { english: "Bounce", hinglish: "Bounce", hindi: "उछाल" },
  'webVideoStudio.preset.typewriter': { english: "Typewriter", hinglish: "Typewriter", hindi: "टाइपराइटर" },
  'webVideoStudio.preset.slide_lines': { english: "Slide-in lines", hinglish: "Slide-in lines", hindi: "स्लाइड होती लाइनें" },
  'webVideoStudio.preset.emoji_emphasis': { english: "Emoji + keywords", hinglish: "Emoji + keywords", hindi: "इमोजी + मुख्य शब्द" },
  'webVideoStudio.preset.hormozi': { english: "Bold (Hormozi)", hinglish: "Bold (Hormozi)", hindi: "बोल्ड (Hormozi)" },
  'webVideoStudio.preset.minimal': { english: "Clean minimal", hinglish: "Clean minimal", hindi: "साफ़ और सादा" },
  'webVideoStudio.preset.neon_glow': { english: "Neon glow", hinglish: "Neon glow", hindi: "नियॉन चमक" },
  'webVideoStudio.preset.kinetic_slam': { english: "Kinetic slam", hinglish: "Kinetic slam", hindi: "काइनेटिक स्लैम" },

  // Polish toggles
  'webVideoStudio.polish.punchIn': { english: "Zoom in on key words", hinglish: "Key words par zoom in", hindi: "मुख्य शब्दों पर ज़ूम इन" },
  'webVideoStudio.polish.lowerThirds': { english: "Animated name strip (lower third)", hinglish: "Animated naam patti (lower third)", hindi: "एनिमेटेड नाम पट्टी (लोअर थर्ड)" },
  'webVideoStudio.polish.ctaCard': { english: "End card with button + logo intro", hinglish: "Button wala end card + logo intro", hindi: "बटन वाला एंड कार्ड + लोगो इंट्रो" },
  'webVideoStudio.polish.sfx': { english: "Whoosh and pop sounds", hinglish: "Whoosh aur pop sounds", hindi: "व्हूश और पॉप आवाज़ें" },
  'webVideoStudio.polish.sfxNote': { english: "Sounds play in the final video only; the preview is silent. All sounds are free to use (CC0).", hinglish: "Sounds sirf final video mein bajte hain; preview mein awaaz nahi hoti. Saare sounds free hain (CC0).", hindi: "आवाज़ें सिर्फ़ फ़ाइनल वीडियो में बजती हैं; प्रीव्यू में आवाज़ नहीं होती। सारी आवाज़ें मुफ़्त हैं (CC0)।" },

  // Preview controls
  'webVideoStudio.preview.play': { english: "Play", hinglish: "Play", hindi: "चलाएँ" },
  'webVideoStudio.preview.pause': { english: "Pause", hinglish: "Pause", hindi: "रोकें" },
  'webVideoStudio.preview.restart': { english: "Start again", hinglish: "Phir se shuru", hindi: "फिर से शुरू" },
  'webVideoStudio.preview.scrub': { english: "Video time", hinglish: "Video ka time", hindi: "वीडियो का समय" },

  // Captions demo page
  'webVideoStudio.demo.title': { english: "Animated captions", hinglish: "Animated captions", hindi: "एनिमेटेड कैप्शन" },
  'webVideoStudio.demo.intro': { english: "Try every caption style on a sample marble Reel. The preview runs the same code as the final video, so what you see here is what gets rendered.", hinglish: "Har caption style ek sample marble Reel par try karein. Preview wahi code chalata hai jo final video banata hai, isliye jo yahan dikhe wahi video mein aayega.", hindi: "हर कैप्शन स्टाइल एक सैंपल मार्बल रील पर आज़माएँ। प्रीव्यू वही कोड चलाता है जो फ़ाइनल वीडियो बनाता है, इसलिए जो यहाँ दिखे वही वीडियो में आएगा।" },
  'webVideoStudio.demo.style': { english: "Caption style", hinglish: "Caption style", hindi: "कैप्शन स्टाइल" },
  'webVideoStudio.demo.shape': { english: "Shape", hinglish: "Shape", hindi: "आकार" },
  'webVideoStudio.demo.position': { english: "Position", hinglish: "Position", hindi: "जगह" },
  'webVideoStudio.demo.auto': { english: "Style default", hinglish: "Style ka default", hindi: "स्टाइल का डिफ़ॉल्ट" },
  'webVideoStudio.demo.top': { english: "Top", hinglish: "Upar", hindi: "ऊपर" },
  'webVideoStudio.demo.middle': { english: "Middle", hinglish: "Beech", hindi: "बीच" },
  'webVideoStudio.demo.bottom': { english: "Bottom", hinglish: "Neeche", hindi: "नीचे" },
  'webVideoStudio.demo.font': { english: "Font", hinglish: "Font", hindi: "फ़ॉन्ट" },
  'webVideoStudio.demo.presetFont': { english: "Style default", hinglish: "Style ka default", hindi: "स्टाइल का डिफ़ॉल्ट" },
  'webVideoStudio.demo.uppercase': { english: "Capital letters", hinglish: "Capital letters", hindi: "बड़े अक्षर" },
  'webVideoStudio.demo.on': { english: "On", hinglish: "On", hindi: "चालू" },
  'webVideoStudio.demo.off': { english: "Off", hinglish: "Off", hindi: "बंद" },
  'webVideoStudio.demo.size': { english: "Text size", hinglish: "Text size", hindi: "टेक्स्ट का आकार" },
  'webVideoStudio.demo.speed': { english: "Animation speed", hinglish: "Animation speed", hindi: "एनिमेशन की रफ़्तार" },
  'webVideoStudio.demo.outline': { english: "Outline", hinglish: "Outline", hindi: "आउटलाइन" },
  'webVideoStudio.demo.keywords': { english: "Words to highlight", hinglish: "Highlight karne wale words", hindi: "हाइलाइट करने वाले शब्द" },
  'webVideoStudio.demo.keywordsHelp': { english: "Product names and phrases. Prices and numbers are highlighted on their own.", hinglish: "Product ke naam aur phrases. Price aur numbers apne aap highlight hote hain.", hindi: "प्रोडक्ट के नाम और वाक्यांश। कीमत और नंबर अपने आप हाइलाइट होते हैं।" },
  'webVideoStudio.demo.polish': { english: "Extra polish", hinglish: "Extra polish", hindi: "अतिरिक्त निखार" },
  'webVideoStudio.demo.pages': { english: "{n} caption screens", hinglish: "{n} caption screens", hindi: "{n} कैप्शन स्क्रीन" },
  'webVideoStudio.demo.zooms': { english: "{n} zooms", hinglish: "{n} zooms", hindi: "{n} ज़ूम" },
  'webVideoStudio.demo.sounds': { english: "{n} sounds", hinglish: "{n} sounds", hindi: "{n} आवाज़ें" },
  'webVideoStudio.demo.showJson': { english: "Show timeline JSON (for developers)", hinglish: "Timeline JSON dikhayein (developers ke liye)", hindi: "टाइमलाइन JSON दिखाएँ (डेवलपर के लिए)" },
  'webVideoStudio.demo.hideJson': { english: "Hide timeline JSON", hinglish: "Timeline JSON chhupayein", hindi: "टाइमलाइन JSON छिपाएँ" },
});

/**
 * Screen text for the "Product search tests" tab of AI test results (/dashboard/ai-tests): the
 * product search scored on the discovery test set (chat brain v3, D6). Every key starts with
 * `webAiSearchTests.`.
 */
import { m } from './m';

export const MESSAGES = m({
  'webAiSearchTests.tab.chat': { english: "Chat tests", hinglish: "Chat tests", hindi: "चैट टेस्ट" },
  'webAiSearchTests.tab.search': { english: "Product search tests", hinglish: "Product search tests", hindi: "प्रोडक्ट खोज टेस्ट" },

  'webAiSearchTests.intro': { english: "How well the AI finds the right product. Real customer requests from your chats (names and phone numbers removed): stones asked by name or with a wrong spelling, colour, budget, use, thickness or finish, stones you do not stock, photos and voice notes. Each request has its right answer, checked against your catalog. Scores are counted by code, not by an AI.", hinglish: "AI sahi product kitna achha dhoondhta hai. Aapki chats ki asli customer requests (naam aur phone number hata kar): naam se ya galat spelling se maange gaye stone, colour, budget, use, thickness ya finish, jo stone aap nahi rakhte, photos aur voice notes. Har request ka sahi jawab aapke catalog se check kiya gaya hai. Score code ginta hai, AI nahi.", hindi: "AI सही प्रोडक्ट कितनी अच्छी तरह ढूँढता है। आपकी चैट की असली ग्राहक माँगें (नाम और फ़ोन नंबर हटाकर): नाम से या गलत स्पेलिंग से माँगे गए पत्थर, रंग, बजट, इस्तेमाल, मोटाई या फ़िनिश, जो पत्थर आप नहीं रखते, फ़ोटो और वॉइस नोट। हर माँग का सही जवाब आपके कैटलॉग से जाँचा गया है। स्कोर कोड गिनता है, AI नहीं।" },
  'webAiSearchTests.loading': { english: "Loading product search tests…", hinglish: "Product search tests load ho rahe hain…", hindi: "प्रोडक्ट खोज टेस्ट लोड हो रहे हैं…" },
  'webAiSearchTests.loadError': { english: "Could not load the product search tests", hinglish: "Product search tests load nahi hue", hindi: "प्रोडक्ट खोज टेस्ट लोड नहीं हुए" },
  'webAiSearchTests.readOnly': { english: "Only an owner or admin can start a product search test run. You can read every result.", hinglish: "Product search test run sirf owner ya admin shuru kar sakte hain. Aap saare results padh sakte hain.", hindi: "प्रोडक्ट खोज टेस्ट रन सिर्फ़ मालिक या एडमिन शुरू कर सकते हैं। आप सारे नतीजे पढ़ सकते हैं।" },

  'webAiSearchTests.set.title': { english: "Product search test set {version}", hinglish: "Product search test set {version}", hindi: "प्रोडक्ट खोज टेस्ट सेट {version}" },
  'webAiSearchTests.set.summary': { english: "{n} real requests ({photo} with a photo, {voice} voice notes), checked against {lots} live lots", hinglish: "{n} asli requests ({photo} photo wali, {voice} voice notes), {lots} live lots se check", hindi: "{n} असली माँगें ({photo} फ़ोटो वाली, {voice} वॉइस नोट), {lots} लाइव लॉट से जाँची गईं" },
  'webAiSearchTests.set.labels': { english: "Right answers written by Claude Opus 5.5 and checked by code against the catalog. How sure: {high} high, {medium} medium, {low} low. Checked by a person: {checked}.", hinglish: "Sahi jawab Claude Opus 5.5 ne likhe aur code ne catalog se check kiye. Kitna pakka: {high} high, {medium} medium, {low} low. Insaan ne check kiye: {checked}.", hindi: "सही जवाब Claude Opus 5.5 ने लिखे और कोड ने कैटलॉग से जाँचे। कितने पक्के: {high} ऊँचे, {medium} मध्यम, {low} कम। किसी व्यक्ति ने जाँचे: {checked}।" },

  'webAiSearchTests.start.title': { english: "Run a product search test", hinglish: "Product search test chalayein", hindi: "प्रोडक्ट खोज टेस्ट चलाएँ" },
  'webAiSearchTests.start.engine': { english: "Search engine", hinglish: "Search engine", hindi: "खोज इंजन" },
  'webAiSearchTests.start.families': { english: "Only these kinds", hinglish: "Sirf ye kinds", hindi: "सिर्फ़ ये प्रकार" },
  'webAiSearchTests.start.allFamilies': { english: "All kinds", hinglish: "Saare kinds", hindi: "सारे प्रकार" },
  'webAiSearchTests.start.modality': { english: "Only", hinglish: "Sirf", hindi: "सिर्फ़" },
  'webAiSearchTests.start.allModalities': { english: "Text, photo and voice", hinglish: "Text, photo aur voice", hindi: "टेक्स्ट, फ़ोटो और आवाज़" },
  'webAiSearchTests.start.help': { english: "Nothing is sent to any customer. A run uses a little AI credit (search words and photo checks); see the cost first. At most {max} USD per run.", hinglish: "Kisi customer ko kuch nahi jaata. Run thoda AI credit kharch karta hai (search words aur photo check); pehle cost dekhein. Ek run mein zyada se zyada {max} USD.", hindi: "किसी ग्राहक को कुछ नहीं भेजा जाता। रन थोड़ा AI क्रेडिट खर्च करता है (खोज शब्द और फ़ोटो जाँच); पहले लागत देखें। एक रन में ज़्यादा से ज़्यादा {max} USD।" },
  'webAiSearchTests.start.estimate': { english: "{n} requests ({photo} with a photo), about {cost}.", hinglish: "{n} requests ({photo} photo wali), lagbhag {cost}.", hindi: "{n} माँगें ({photo} फ़ोटो वाली), लगभग {cost}।" },

  'webAiSearchTests.engine.today': { english: "Today's search (as live)", hinglish: "Aaj ka search (jaisa live hai)", hindi: "आज की खोज (जैसी लाइव है)" },

  'webAiSearchTests.runs.engine': { english: "Search engine", hinglish: "Search engine", hindi: "खोज इंजन" },
  'webAiSearchTests.runs.size': { english: "{n} requests", hinglish: "{n} requests", hindi: "{n} माँगें" },
  'webAiSearchTests.runs.empty': { english: "No product search test has run yet.", hinglish: "Abhi tak koi product search test nahi chala.", hindi: "अभी तक कोई प्रोडक्ट खोज टेस्ट नहीं चला।" },

  'webAiSearchTests.metric.top1': { english: "Right product first", hinglish: "Sahi product pehle", hindi: "सही प्रोडक्ट पहले" },
  'webAiSearchTests.metric.top3': { english: "Right in top 3", hinglish: "Top 3 mein sahi", hindi: "टॉप 3 में सही" },
  'webAiSearchTests.metric.wrongSubstitution': { english: "Wrong substitution", hinglish: "Galat badla", hindi: "गलत बदला" },
  'webAiSearchTests.metric.correctAbstention': { english: "Said \"we do not have it\"", hinglish: "\"Hamare paas nahi hai\" bola", hindi: "\"हमारे पास नहीं है\" कहा" },
  'webAiSearchTests.metric.mustHaveViolation': { english: "Broke a must-have", hinglish: "Zaroori shart todi", hindi: "ज़रूरी शर्त तोड़ी" },
  'webAiSearchTests.metric.falseAbstention': { english: "Said nothing when we had it", hinglish: "Product tha phir bhi kuch nahi bataya", hindi: "प्रोडक्ट था फिर भी कुछ नहीं बताया" },
  'webAiSearchTests.metric.score': { english: "Score", hinglish: "Score", hindi: "स्कोर" },
  'webAiSearchTests.metric.cases': { english: "Requests", hinglish: "Requests", hindi: "माँगें" },

  'webAiSearchTests.modality.all': { english: "All", hinglish: "Sab", hindi: "सब" },
  'webAiSearchTests.modality.text': { english: "Text", hinglish: "Text", hindi: "टेक्स्ट" },
  'webAiSearchTests.modality.photo': { english: "Photo", hinglish: "Photo", hindi: "फ़ोटो" },
  'webAiSearchTests.modality.voice': { english: "Voice note", hinglish: "Voice note", hindi: "वॉइस नोट" },

  'webAiSearchTests.family.named': { english: "Asked by name", hinglish: "Naam se maanga", hindi: "नाम से माँगा" },
  'webAiSearchTests.family.misspelt': { english: "Wrong spelling", hinglish: "Galat spelling", hindi: "गलत स्पेलिंग" },
  'webAiSearchTests.family.colour_type': { english: "Colour or stone type", hinglish: "Colour ya stone type", hindi: "रंग या पत्थर का प्रकार" },
  'webAiSearchTests.family.budget': { english: "Budget", hinglish: "Budget", hindi: "बजट" },
  'webAiSearchTests.family.use': { english: "Use (kitchen, stairs…)", hinglish: "Use (kitchen, stairs…)", hindi: "इस्तेमाल (रसोई, सीढ़ी…)" },
  'webAiSearchTests.family.style': { english: "Light / dark, thickness, finish", hinglish: "Light / dark, thickness, finish", hindi: "हल्का / गहरा, मोटाई, फ़िनिश" },
  'webAiSearchTests.family.not_stocked': { english: "Not in stock (Kota, Makrana…)", hinglish: "Stock mein nahi (Kota, Makrana…)", hindi: "स्टॉक में नहीं (कोटा, मकराना…)" },
  'webAiSearchTests.family.photo': { english: "Photo", hinglish: "Photo", hindi: "फ़ोटो" },
  'webAiSearchTests.family.voice': { english: "Voice note", hinglish: "Voice note", hindi: "वॉइस नोट" },
  'webAiSearchTests.family.multi_turn': { english: "Needs earlier messages", hinglish: "Pichhle messages chahiye", hindi: "पिछले संदेश चाहिए" },

  'webAiSearchTests.photoKind.slab_closeup': { english: "Slab close-up", hinglish: "Slab close-up", hindi: "स्लैब पास से" },
  'webAiSearchTests.photoKind.installed': { english: "Installed floor or wall", hinglish: "Laga hua floor ya wall", hindi: "लगा हुआ फ़र्श या दीवार" },
  'webAiSearchTests.photoKind.catalog_screenshot': { english: "Catalog screenshot", hinglish: "Catalog screenshot", hindi: "कैटलॉग स्क्रीनशॉट" },
  'webAiSearchTests.photoKind.not_stone': { english: "Not a stone", hinglish: "Stone nahi", hindi: "पत्थर नहीं" },

  'webAiSearchTests.confidence.high': { english: "Label sure", hinglish: "Label pakka", hindi: "लेबल पक्का" },
  'webAiSearchTests.confidence.medium': { english: "Label fairly sure", hinglish: "Label kaafi pakka", hindi: "लेबल काफ़ी पक्का" },
  'webAiSearchTests.confidence.low': { english: "Label unsure", hinglish: "Label pakka nahi", hindi: "लेबल पक्का नहीं" },

  'webAiSearchTests.answer.match': { english: "Said \"we have it\"", hinglish: "\"Hamare paas hai\" bola", hindi: "\"हमारे पास है\" कहा" },
  'webAiSearchTests.answer.partial': { english: "Offered the closest", hinglish: "Sabse milta-julta dikhaya", hindi: "सबसे मिलता-जुलता दिखाया" },
  'webAiSearchTests.answer.none': { english: "Found nothing", hinglish: "Kuch nahi mila", hindi: "कुछ नहीं मिला" },

  'webAiSearchTests.problem.wrong_substitution': { english: "Wrong substitution", hinglish: "Galat badla", hindi: "गलत बदला" },
  'webAiSearchTests.problem.must_have_colour': { english: "Wrong colour", hinglish: "Galat colour", hindi: "गलत रंग" },
  'webAiSearchTests.problem.must_have_stone_type': { english: "Wrong stone type", hinglish: "Galat stone type", hindi: "गलत पत्थर का प्रकार" },
  'webAiSearchTests.problem.must_have_budget': { english: "Over budget", hinglish: "Budget se bahar", hindi: "बजट से बाहर" },
  'webAiSearchTests.problem.must_have_thickness': { english: "Wrong thickness", hinglish: "Galat thickness", hindi: "गलत मोटाई" },
  'webAiSearchTests.problem.must_have_finish': { english: "Wrong finish", hinglish: "Galat finish", hindi: "गलत फ़िनिश" },
  'webAiSearchTests.problem.must_have_tone': { english: "Too light or too dark", hinglish: "Zyada light ya zyada dark", hindi: "ज़्यादा हल्का या ज़्यादा गहरा" },

  'webAiSearchTests.detail.title': { english: "Product search test run", hinglish: "Product search test run", hindi: "प्रोडक्ट खोज टेस्ट रन" },
  'webAiSearchTests.detail.latency': { english: "Time (typical / slow)", hinglish: "Time (aam / slow)", hindi: "समय (आम / धीमा)" },
  'webAiSearchTests.detail.highConfidence': { english: "Sure labels only", hinglish: "Sirf pakke labels", hindi: "सिर्फ़ पक्के लेबल" },
  'webAiSearchTests.detail.cases': { english: "Requests", hinglish: "Requests", hindi: "माँगें" },
  'webAiSearchTests.detail.family': { english: "Kind of request", hinglish: "Request ka kind", hindi: "माँग का प्रकार" },
  'webAiSearchTests.detail.photoKind': { english: "Kind of photo", hinglish: "Photo ka kind", hindi: "फ़ोटो का प्रकार" },
  'webAiSearchTests.detail.casesFor': { english: "Requests: {family}", hinglish: "Requests: {family}", hindi: "माँगें: {family}" },
  'webAiSearchTests.detail.allCases': { english: "Requests", hinglish: "Requests", hindi: "माँगें" },
  'webAiSearchTests.detail.allFamilies': { english: "All kinds", hinglish: "Saare kinds", hindi: "सारे प्रकार" },
  'webAiSearchTests.detail.onlyFailed': { english: "Only the ones it got wrong", hinglish: "Sirf jo galat hue", hindi: "सिर्फ़ जो गलत हुए" },
  'webAiSearchTests.detail.noResults': { english: "No requests to show.", hinglish: "Dikhane ke liye koi request nahi.", hindi: "दिखाने के लिए कोई माँग नहीं।" },
  'webAiSearchTests.detail.expected': { english: "Right answer", hinglish: "Sahi jawab", hindi: "सही जवाब" },
  'webAiSearchTests.detail.returned': { english: "Search gave", hinglish: "Search ne diya", hindi: "खोज ने दिया" },
});

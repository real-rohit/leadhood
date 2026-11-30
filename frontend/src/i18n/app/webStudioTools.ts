/** Screen text for the Video Studio "Generate with" picker (one B-roll slot) and the default B-roll tool. Every key starts with `webStudioTools.`. */
import { m } from './m';

export const MESSAGES = m({
  // Button + picker
  'webStudioTools.button': { english: "Generate with", hinglish: "Isse banayein", hindi: "इससे बनाएँ" },
  'webStudioTools.title': { english: "Generate this B-roll with", hinglish: "Yeh B-roll kisse banayein", hindi: "यह B-roll किससे बनाएँ" },
  'webStudioTools.intro': { english: "Pick how to fill this B-roll slot. Free tools run at once; a paid tool shows its cost and asks first.", hinglish: "Chunein ki yeh B-roll slot kaise bharein. Free tools turant chalte hain; paid tool pehle kharcha dikhata hai aur poochta hai.", hindi: "चुनें कि यह B-roll स्लॉट कैसे भरें। मुफ़्त टूल तुरंत चलते हैं; पैसे वाला टूल पहले खर्च दिखाता है और पूछता है।" },
  'webStudioTools.loading': { english: "Loading the tools…", hinglish: "Tools load ho rahe hain…", hindi: "टूल लोड हो रहे हैं…" },
  'webStudioTools.loadFailed': { english: "Could not load the tools: {error}", hinglish: "Tools load nahi ho paaye: {error}", hindi: "टूल लोड नहीं हो पाए: {error}" },
  'webStudioTools.none': { english: "No tool can fill this slot right now.", hinglish: "Abhi koi tool yeh slot nahi bhar sakta.", hindi: "अभी कोई टूल यह स्लॉट नहीं भर सकता।" },
  'webStudioTools.suggestedWhy': { english: "AI suggests {tool}: {reason}", hinglish: "AI ka sujhaav {tool}: {reason}", hindi: "AI का सुझाव {tool}: {reason}" },
  'webStudioTools.use': { english: "Use {tool}", hinglish: "{tool} use karein", hindi: "{tool} इस्तेमाल करें" },
  'webStudioTools.pickOne': { english: "Pick a tool above.", hinglish: "Upar se ek tool chunein.", hindi: "ऊपर से एक टूल चुनें।" },
  'webStudioTools.cancel': { english: "Cancel", hinglish: "Cancel", hindi: "रद्द करें" },

  // Groups
  'webStudioTools.group.own': { english: "Your own media", hinglish: "Aapka apna media", hindi: "आपका अपना मीडिया" },
  'webStudioTools.group.veo': { english: "AI clips", hinglish: "AI clips", hindi: "AI क्लिप" },
  'webStudioTools.group.ai_video': { english: "Other AI video", hinglish: "Doosre AI video", hindi: "दूसरे AI वीडियो" },
  'webStudioTools.group.external': { english: "External (your browser)", hinglish: "Bahar ka tool (aapka browser)", hindi: "बाहरी टूल (आपका ब्राउज़र)" },
  'webStudioTools.group.ai_image': { english: "AI picture", hinglish: "AI picture", hindi: "AI तस्वीर" },
  'webStudioTools.group.import': { english: "Import a file", hinglish: "File import karein", hindi: "फ़ाइल इम्पोर्ट करें" },

  // Badges
  'webStudioTools.badge.suggested': { english: "Suggested", hinglish: "Sujhaav", hindi: "सुझाया गया" },
  'webStudioTools.badge.current': { english: "Used now", hinglish: "Abhi yahi laga hai", hindi: "अभी यही लगा है" },
  'webStudioTools.badge.unavailable': { english: "Not available", hinglish: "Abhi nahi chalega", hindi: "अभी उपलब्ध नहीं" },
  'webStudioTools.badge.audio': { english: "With sound", hinglish: "Awaaz ke saath", hindi: "आवाज़ के साथ" },

  // Cost
  'webStudioTools.cost.free': { english: "Free", hinglish: "Free", hindi: "मुफ़्त" },
  'webStudioTools.cost.credits': { english: "about {n} credits", hinglish: "lagbhag {n} credits", hindi: "लगभग {n} क्रेडिट" },
  'webStudioTools.cost.ownPlan': { english: "Billed by your own plan", hinglish: "Aapke apne plan se bill hoga", hindi: "आपके अपने प्लान से बिल होगा" },

  // Speed
  'webStudioTools.speed.instant': { english: "Ready at once", hinglish: "Turant taiyaar", hindi: "तुरंत तैयार" },
  'webStudioTools.speed.fast': { english: "Fast", hinglish: "Jaldi", hindi: "जल्दी" },
  'webStudioTools.speed.medium': { english: "A few minutes", hinglish: "Kuch minute", hindi: "कुछ मिनट" },
  'webStudioTools.speed.slow': { english: "Slow (several minutes)", hinglish: "Dheere (kai minute)", hindi: "धीमा (कई मिनट)" },

  // Facts
  'webStudioTools.maxSeconds': { english: "Up to {n} s", hinglish: "{n} s tak", hindi: "{n} सेकंड तक" },
  'webStudioTools.anyLength': { english: "Any length", hinglish: "Koi bhi lambai", hindi: "कोई भी लंबाई" },
  'webStudioTools.aspects': { english: "Shapes: {list}", hinglish: "Shapes: {list}", hindi: "आकार: {list}" },
  'webStudioTools.needs': { english: "Needs: {list}", hinglish: "Chahiye: {list}", hindi: "ज़रूरत: {list}" },
  'webStudioTools.need.product_photo': { english: "a product photo", hinglish: "product ki photo", hindi: "प्रोडक्ट की फ़ोटो" },
  'webStudioTools.need.reference_images': { english: "reference photos", hinglish: "reference photos", hindi: "रेफ़रेंस फ़ोटो" },
  'webStudioTools.need.first_frame': { english: "a first frame", hinglish: "pehla frame", hindi: "पहला फ़्रेम" },
  'webStudioTools.need.last_frame': { english: "a last frame", hinglish: "aakhri frame", hindi: "आख़िरी फ़्रेम" },
  'webStudioTools.need.veo_clip': { english: "an AI clip of this video", hinglish: "is video ka ek AI clip", hindi: "इस वीडियो की एक AI क्लिप" },
  'webStudioTools.need.gemini_key': { english: "an AI key", hinglish: "AI key", hindi: "AI की" },
  'webStudioTools.need.api_key': { english: "the provider's API key", hinglish: "provider ki API key", hindi: "प्रोवाइडर की API की" },
  'webStudioTools.need.connected_app': { english: "a connected app", hinglish: "ek connected app", hindi: "एक जुड़ा हुआ ऐप" },
  'webStudioTools.need.chrome_extension': { english: "the Chrome extension", hinglish: "Chrome extension", hindi: "Chrome एक्सटेंशन" },
  'webStudioTools.need.file': { english: "a video file", hinglish: "ek video file", hindi: "एक वीडियो फ़ाइल" },

  // Prompt
  'webStudioTools.prompt': { english: "What it should show (optional)", hinglish: "Isme kya dikhe (optional)", hindi: "इसमें क्या दिखे (वैकल्पिक)" },
  'webStudioTools.promptPlaceholder': { english: "For example: a close-up of the polished floor in morning light", hinglish: "Jaise: subah ki roshni mein chamakte floor ka close-up", hindi: "जैसे: सुबह की रोशनी में चमकते फ़र्श का क्लोज़-अप" },

  // Veo mode inputs
  'webStudioTools.veo.refTitle': { english: "Reference photos", hinglish: "Reference photos", hindi: "रेफ़रेंस फ़ोटो" },
  'webStudioTools.veo.refDefault': { english: "Uses the product's own photos (up to {n}).", hinglish: "Product ki apni photos use hongi ({n} tak).", hindi: "प्रोडक्ट की अपनी फ़ोटो इस्तेमाल होंगी ({n} तक)।" },
  'webStudioTools.veo.refUrls': { english: "Other photo links instead (optional, up to {n})", hinglish: "Iski jagah doosri photo links (optional, {n} tak)", hindi: "इसकी जगह दूसरी फ़ोटो लिंक (वैकल्पिक, {n} तक)" },
  'webStudioTools.veo.linkPlaceholder': { english: "Paste a link and press Enter", hinglish: "Link paste karke Enter dabayein", hindi: "लिंक पेस्ट करके Enter दबाएँ" },
  'webStudioTools.veo.firstTitle': { english: "First frame", hinglish: "Pehla frame", hindi: "पहला फ़्रेम" },
  'webStudioTools.veo.firstDefault': { english: "The product photo, unless you paste another link.", hinglish: "Product ki photo, jab tak aap doosra link paste na karein.", hindi: "प्रोडक्ट की फ़ोटो, जब तक आप दूसरा लिंक पेस्ट न करें।" },
  'webStudioTools.veo.firstPlaceholder': { english: "Link to the first picture (optional)", hinglish: "Pehli picture ka link (optional)", hindi: "पहली तस्वीर का लिंक (वैकल्पिक)" },
  'webStudioTools.veo.lastTitle': { english: "Last frame (needed)", hinglish: "Aakhri frame (zaroori)", hindi: "आख़िरी फ़्रेम (ज़रूरी)" },
  'webStudioTools.veo.lastHelp': { english: "The picture the clip ends on: pick a product photo or paste a link.", hinglish: "Jis picture par clip khatam ho: product photo chunein ya link paste karein.", hindi: "जिस तस्वीर पर क्लिप ख़त्म हो: प्रोडक्ट फ़ोटो चुनें या लिंक पेस्ट करें।" },
  'webStudioTools.veo.lastPlaceholder': { english: "Link to the last picture", hinglish: "Aakhri picture ka link", hindi: "आख़िरी तस्वीर का लिंक" },
  'webStudioTools.veo.lastMissing': { english: "Pick or paste the last frame first.", hinglish: "Pehle aakhri frame chunein ya paste karein.", hindi: "पहले आख़िरी फ़्रेम चुनें या पेस्ट करें।" },
  'webStudioTools.veo.noPhotos': { english: "This product has no photos to pick from. Paste a link.", hinglish: "Is product ki koi photo nahi hai. Link paste karein.", hindi: "इस प्रोडक्ट की कोई फ़ोटो नहीं है। लिंक पेस्ट करें।" },
  'webStudioTools.veo.photoAlt': { english: "Product photo {n}", hinglish: "Product photo {n}", hindi: "प्रोडक्ट फ़ोटो {n}" },
  'webStudioTools.veo.extendTitle': { english: "AI clip to continue", hinglish: "Kaunsa AI clip aage badhayein", hindi: "कौन-सी AI क्लिप आगे बढ़ाएँ" },
  'webStudioTools.veo.extendNewest': { english: "The newest one (default)", hinglish: "Sabse naya (default)", hindi: "सबसे नया (डिफ़ॉल्ट)" },
  'webStudioTools.veo.extendClip': { english: "AI clip {n}", hinglish: "AI clip {n}", hindi: "AI क्लिप {n}" },

  // Cost confirm
  'webStudioTools.confirm.title': { english: "This uses AI credits", hinglish: "Isme AI credits lagenge", hindi: "इसमें AI क्रेडिट लगेंगे" },
  'webStudioTools.confirm.bodyCredits': { english: "This will use about {n} credits. Go ahead?", hinglish: "Isme lagbhag {n} credits lagenge. Aage badhein?", hindi: "इसमें लगभग {n} क्रेडिट लगेंगे। आगे बढ़ें?" },
  'webStudioTools.confirm.tool': { english: "Tool: {tool}", hinglish: "Tool: {tool}", hindi: "टूल: {tool}" },
  'webStudioTools.confirm.ok': { english: "Yes, go ahead", hinglish: "Haan, aage badhein", hindi: "हाँ, आगे बढ़ें" },
  'webStudioTools.confirm.back': { english: "Back", hinglish: "Wapas", hindi: "वापस" },
  'webStudioTools.cancelled': { english: "Nothing was made and nothing was charged.", hinglish: "Kuch nahi bana aur koi kharcha nahi hua.", hindi: "कुछ नहीं बना और कोई खर्च नहीं हुआ।" },

  // Results
  'webStudioTools.started': { english: "Making the clip. It shows up here when it is ready.", hinglish: "Clip ban raha hai. Taiyaar hone par yahan dikhega.", hindi: "क्लिप बन रहा है। तैयार होने पर यहाँ दिखेगा।" },
  'webStudioTools.done': { english: "B-roll changed", hinglish: "B-roll badal gaya", hindi: "B-roll बदल गया" },
  'webStudioTools.unavailable': { english: "{tool} cannot make this clip now.", hinglish: "{tool} abhi yeh clip nahi bana sakta.", hindi: "{tool} अभी यह क्लिप नहीं बना सकता।" },

  // Import
  'webStudioTools.import.wrongType': { english: "Pick an MP4, WebM or MOV video.", hinglish: "MP4, WebM ya MOV video chunein.", hindi: "MP4, WebM या MOV वीडियो चुनें।" },
  'webStudioTools.import.tooBig': { english: "The file is bigger than {mb} MB.", hinglish: "File {mb} MB se badi hai.", hindi: "फ़ाइल {mb} MB से बड़ी है।" },
  'webStudioTools.import.uploading': { english: "Uploading the video: {pct}%", hinglish: "Video upload ho raha hai: {pct}%", hindi: "वीडियो अपलोड हो रहा है: {pct}%" },
  'webStudioTools.import.done': { english: "Video file added to this slot", hinglish: "Video file is slot mein lag gayi", hindi: "वीडियो फ़ाइल इस स्लॉट में लग गई" },

  // B-roll slots in the Edit step
  'webStudioTools.slots.title': { english: "B-roll slots", hinglish: "B-roll slots", hindi: "B-roll स्लॉट" },
  'webStudioTools.slots.help': { english: "Fill any slot with your own media, an AI clip, another AI tool, an AI picture or a video file with Generate with.", hinglish: "\"Isse banayein\" se kisi bhi slot mein apna media, AI clip, doosra AI tool, AI picture ya video file lagayein.", hindi: "\"इससे बनाएँ\" से किसी भी स्लॉट में अपना मीडिया, AI क्लिप, दूसरा AI टूल, AI तस्वीर या वीडियो फ़ाइल लगाएँ।" },

  // Default tool
  'webStudioTools.default.label': { english: "Default tool for B-roll", hinglish: "B-roll ka default tool", hindi: "B-roll का डिफ़ॉल्ट टूल" },
  'webStudioTools.default.help': { english: "The tool the AI suggests first for every B-roll slot. A paid tool still shows its cost and asks before it runs.", hinglish: "Har B-roll slot ke liye AI sabse pehle yahi tool sujhayega. Paid tool phir bhi chalne se pehle kharcha dikhakar poochega.", hindi: "हर B-roll स्लॉट के लिए AI सबसे पहले यही टूल सुझाएगा। पैसे वाला टूल फिर भी चलने से पहले खर्च दिखाकर पूछेगा।" },
  'webStudioTools.default.projectHelp': { english: "For this video only. The Studio settings keep the default for new videos.", hinglish: "Sirf is video ke liye. Naye videos ka default Studio settings mein rehta hai.", hindi: "सिर्फ़ इस वीडियो के लिए। नए वीडियो का डिफ़ॉल्ट Studio सेटिंग्स में रहता है।" },
  'webStudioTools.default.auto': { english: "Auto (AI suggests per slot)", hinglish: "Auto (AI har slot ke liye sujhaye)", hindi: "ऑटो (AI हर स्लॉट के लिए सुझाए)" },
  'webStudioTools.default.unknown': { english: "{id} (not in the list now)", hinglish: "{id} (abhi list mein nahi)", hindi: "{id} (अभी सूची में नहीं)" },
  'webStudioTools.default.notAvailable': { english: "{tool} (not available now)", hinglish: "{tool} (abhi nahi chalega)", hindi: "{tool} (अभी उपलब्ध नहीं)" },
  'webStudioTools.default.loadFailed': { english: "Could not load the B-roll tools.", hinglish: "B-roll tools load nahi ho paaye.", hindi: "B-roll टूल लोड नहीं हो पाए।" },
  'webStudioTools.default.saved': { english: "Default B-roll tool saved", hinglish: "B-roll ka default tool save ho gaya", hindi: "B-roll का डिफ़ॉल्ट टूल सेव हो गया" },
});

/**
 * Studio → Settings → AI models: the model of each Studio job (Automatic by default, with the
 * retired-model fallback) and the credits of one typical job per model. Credits only, never money.
 */
import { m } from './m';

export const MESSAGES = m({
  'webStudioModels.sec': { english: "AI models", hinglish: "AI models", hindi: "AI मॉडल" },
  'webStudioModels.secHint': { english: "Which AI does each Studio job. Automatic is recommended: when an AI company retires a model, the next working model takes over by itself, so no video step stops.", hinglish: "Studio ka har kaam kaunsa AI karega. Automatic best hai: jab koi AI company model band karti hai, agla chalne wala model apne aap kaam sambhal leta hai, isliye video ka koi step nahi rukta.", hindi: "Studio का हर काम कौन-सा AI करेगा। Automatic सबसे अच्छा है: जब कोई AI कंपनी मॉडल बंद करती है, अगला चलने वाला मॉडल अपने आप काम संभाल लेता है, इसलिए वीडियो का कोई चरण नहीं रुकता।" },
  'webStudioModels.job.script': { english: "Script writing", hinglish: "Script likhna", hindi: "स्क्रिप्ट लिखना" },
  'webStudioModels.job.scriptHint': { english: "Writes the script, line rewrites, ideas and the post caption.", hinglish: "Script, line rewrite, ideas aur post caption likhta hai.", hindi: "स्क्रिप्ट, लाइन दोबारा लिखना, आइडिया और पोस्ट कैप्शन लिखता है।" },
  'webStudioModels.job.planning': { english: "Scene planning", hinglish: "Scene planning", hindi: "सीन प्लानिंग" },
  'webStudioModels.job.planningHint': { english: "Picks the best take, plans the B-roll scenes, applies your edit comments and checks the video.", hinglish: "Sabse achha take chunta hai, B-roll scenes plan karta hai, aapke edit comments lagata hai aur video check karta hai.", hindi: "सबसे अच्छा टेक चुनता है, B-roll सीन प्लान करता है, आपके एडिट कमेंट लगाता है और वीडियो जाँचता है।" },
  'webStudioModels.job.timings': { english: "Word timings (listening to takes)", hinglish: "Word timings (takes sunna)", hindi: "शब्दों का समय (टेक सुनना)" },
  'webStudioModels.job.timingsHint': { english: "Listens to each take and narration so captions appear exactly when each word is said.", hinglish: "Har take aur narration sunta hai taaki captions theek usi waqt aayein jab shabd bola jaye.", hindi: "हर टेक और नैरेशन सुनता है ताकि कैप्शन ठीक उसी समय आएँ जब शब्द बोला जाए।" },
  'webStudioModels.job.image': { english: "AI images", hinglish: "AI images", hindi: "AI तस्वीरें" },
  'webStudioModels.job.imageHint': { english: "Makes the AI pictures used as B-roll and backgrounds.", hinglish: "B-roll aur background ke liye AI pictures banata hai.", hindi: "B-roll और बैकग्राउंड के लिए AI तस्वीरें बनाता है।" },
  'webStudioModels.job.voice': { english: "Narration voice", hinglish: "Narration voice", hindi: "नैरेशन आवाज़" },
  'webStudioModels.job.voiceHint': { english: "Reads the script for voice-over videos. Same setting as Faceless videos below.", hinglish: "Voice-over videos ke liye script padhta hai. Neeche Faceless videos wali setting hi hai.", hindi: "वॉइस-ओवर वीडियो के लिए स्क्रिप्ट पढ़ता है। नीचे Faceless वीडियो वाली सेटिंग ही है।" },
  'webStudioModels.auto': { english: "Automatic (recommended) · now {model} · {per}", hinglish: "Automatic (recommended) · abhi {model} · {per}", hindi: "Automatic (सुझाया गया) · अभी {model} · {per}" },
  'webStudioModels.per.script': { english: "about {credits} per script", hinglish: "lagbhag {credits} har script", hindi: "लगभग {credits} प्रति स्क्रिप्ट" },
  'webStudioModels.per.video': { english: "about {credits} per video", hinglish: "lagbhag {credits} har video", hindi: "लगभग {credits} प्रति वीडियो" },
  'webStudioModels.per.minute': { english: "about {credits} per minute of recording", hinglish: "lagbhag {credits} har minute recording", hindi: "लगभग {credits} प्रति मिनट रिकॉर्डिंग" },
  'webStudioModels.per.voiceMinute': { english: "about {credits} per minute of narration", hinglish: "lagbhag {credits} har minute narration", hindi: "लगभग {credits} प्रति मिनट नैरेशन" },
  'webStudioModels.per.image': { english: "about {credits} per image", hinglish: "lagbhag {credits} har image", hindi: "लगभग {credits} प्रति तस्वीर" },
  'webStudioModels.option': { english: "{name} · {per}", hinglish: "{name} · {per}", hindi: "{name} · {per}" },
  'webStudioModels.notLive': { english: "{name} (not available now)", hinglish: "{name} (abhi available nahi)", hindi: "{name} (अभी उपलब्ध नहीं)" },
  'webStudioModels.notLiveHelp': { english: "This model is not available on your AI key right now. Studio keeps working: the next working model answers instead. Pick another model or Automatic.", hinglish: "Ye model abhi aapki AI key par available nahi hai. Studio chalta rahega: agla chalne wala model jawab dega. Doosra model ya Automatic chunein.", hindi: "यह मॉडल अभी आपकी AI key पर उपलब्ध नहीं है। Studio चलता रहेगा: अगला चलने वाला मॉडल जवाब देगा। दूसरा मॉडल या Automatic चुनें।" },
  'webStudioModels.group.claude': { english: "Claude", hinglish: "Claude", hindi: "Claude" },
  'webStudioModels.group.gemini': { english: "Google AI", hinglish: "Google AI", hindi: "Google AI" },
  'webStudioModels.group.openai': { english: "OpenAI", hinglish: "OpenAI", hindi: "OpenAI" },
  'webStudioModels.group.elevenlabs': { english: "Premium voices", hinglish: "Premium awaazein", hindi: "प्रीमियम आवाज़ें" },
  'webStudioModels.loading': { english: "Loading the models…", hinglish: "Models load ho rahe hain…", hindi: "मॉडल लोड हो रहे हैं…" },
  'webStudioModels.loadFailed': { english: "Could not load the model list. Automatic keeps working.", hinglish: "Model list load nahi hui. Automatic chalta rahega.", hindi: "मॉडल सूची लोड नहीं हुई। Automatic चलता रहेगा।" },
  'webStudioModels.noGeminiKey': { english: "Add an AI key in Settings → AI to pick these models.", hinglish: "Ye models chunne ke liye Settings → AI mein AI key jodein.", hindi: "ये मॉडल चुनने के लिए Settings → AI में AI key जोड़ें।" },
  'webStudioModels.estimate': { english: "Credits are estimates for a typical job; the exact amount depends on the length of each video.", hinglish: "Credits ek aam kaam ka andaza hain; asli credits har video ki lambai par depend karte hain.", hindi: "क्रेडिट एक आम काम का अनुमान हैं; असली क्रेडिट हर वीडियो की लंबाई पर निर्भर करते हैं।" },
});

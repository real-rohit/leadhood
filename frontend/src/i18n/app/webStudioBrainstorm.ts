/** Screen text for "Brainstorm with AI" in the Video Studio's New video dialog (web). Every key starts with `webStudioBrainstorm.`. */
import { m } from './m';

export const MESSAGES = m({
  // ---------------- The two ways into a new video ----------------
  'webStudioBrainstorm.way.quick': { english: "Quick", hinglish: "Quick", hindi: "झटपट" },
  'webStudioBrainstorm.way.brainstorm': { english: "Brainstorm with AI", hinglish: "AI ke saath brainstorm", hindi: "AI के साथ विचार करें" },
  'webStudioBrainstorm.intro': { english: "Chat with the AI about the video you want. It suggests ideas from your products and offers; pick one and it writes the script.", hinglish: "Jo video chahiye uske baare mein AI se baat karein. Woh aapke products aur offers se ideas deta hai; ek chunein aur woh script likh dega.", hindi: "जो वीडियो चाहिए उसके बारे में AI से बात करें। वह आपके प्रोडक्ट और ऑफ़र से आइडिया देता है; एक चुनें और वह स्क्रिप्ट लिख देगा।" },

  // ---------------- Pickers ----------------
  'webStudioBrainstorm.pick.productsHelp': { english: "Optional: the ideas are about these products.", hinglish: "Optional: ideas in products ke baare mein honge.", hindi: "वैकल्पिक: आइडिया इन प्रोडक्ट के बारे में होंगे।" },
  'webStudioBrainstorm.pick.offerHelp': { english: "Optional: a live offer the ideas can use.", hinglish: "Optional: chalu offer jo ideas mein aa sakta hai.", hindi: "वैकल्पिक: चालू ऑफ़र जो आइडिया में आ सकता है।" },
  'webStudioBrainstorm.pick.aiPicks': { english: "Let the AI pick", hinglish: "AI ko chunne dein", hindi: "AI को चुनने दें" },
  'webStudioBrainstorm.pick.length': { english: "Length", hinglish: "Lambai", hindi: "लंबाई" },

  // ---------------- Chat ----------------
  'webStudioBrainstorm.chat.empty': { english: "Say what the video is for, who should watch it, or just ask for ideas. Try one of these:", hinglish: "Batayein video kis liye hai, kaun dekhega, ya bas ideas maangein. Inme se ek try karein:", hindi: "बताएँ वीडियो किस लिए है, कौन देखेगा, या बस आइडिया माँगें। इनमें से एक आज़माएँ:" },
  'webStudioBrainstorm.chat.you': { english: "You", hinglish: "Aap", hindi: "आप" },
  'webStudioBrainstorm.chat.ai': { english: "AI", hinglish: "AI", hindi: "AI" },
  'webStudioBrainstorm.chat.thinking': { english: "The AI is thinking of ideas…", hinglish: "AI ideas soch raha hai…", hindi: "AI आइडिया सोच रहा है…" },
  'webStudioBrainstorm.chat.label': { english: "Message to the AI", hinglish: "AI ko message", hindi: "AI को संदेश" },
  'webStudioBrainstorm.chat.placeholder': { english: "e.g. A reel for Diwali buyers who want a new floor", hinglish: "jaise: Diwali par naya floor chahne waale buyers ke liye reel", hindi: "जैसे: दिवाली पर नया फ़र्श चाहने वाले ग्राहकों के लिए रील" },
  'webStudioBrainstorm.chat.send': { english: "Send", hinglish: "Bhejein", hindi: "भेजें" },
  'webStudioBrainstorm.chat.hint': { english: "Enter sends, Shift + Enter adds a new line. Each message uses a little of the marketing AI budget.", hinglish: "Enter se jaata hai, Shift + Enter se nayi line. Har message marketing AI budget thoda use karta hai.", hindi: "Enter से भेजें, Shift + Enter से नई लाइन। हर संदेश मार्केटिंग AI बजट का थोड़ा हिस्सा लेता है।" },
  'webStudioBrainstorm.chat.ideasReady': { english: "Here are some ideas.", hinglish: "Yeh rahe kuch ideas.", hindi: "ये रहे कुछ आइडिया।" },
  'webStudioBrainstorm.starter.week': { english: "Give me video ideas for this week", hinglish: "Is hafte ke liye video ideas do", hindi: "इस हफ़्ते के लिए वीडियो आइडिया दो" },
  'webStudioBrainstorm.starter.question': { english: "A video that answers what customers ask most", hinglish: "Aisa video jo customers ka sabse common sawaal answer kare", hindi: "ऐसा वीडियो जो ग्राहकों का सबसे आम सवाल का जवाब दे" },
  'webStudioBrainstorm.starter.new': { english: "Show off our newest products", hinglish: "Hamare naye products dikhao", hindi: "हमारे नए प्रोडक्ट दिखाओ" },

  // ---------------- Ideas ----------------
  'webStudioBrainstorm.ideas.title': { english: "Ideas", hinglish: "Ideas", hindi: "आइडिया" },
  'webStudioBrainstorm.ideas.empty': { english: "Ideas show up here once you send a message.", hinglish: "Message bhejne ke baad ideas yahan dikhenge.", hindi: "संदेश भेजने के बाद आइडिया यहाँ दिखेंगे।" },
  'webStudioBrainstorm.idea.hook': { english: "Opens with: “{text}”", hinglish: "Shuruaat: “{text}”", hindi: "शुरुआत: “{text}”" },
  'webStudioBrainstorm.idea.products': { english: "Products: {n}", hinglish: "Products: {n}", hindi: "प्रोडक्ट: {n}" },
  'webStudioBrainstorm.idea.refine': { english: "Change it", hinglish: "Badlein", hindi: "बदलें" },
  'webStudioBrainstorm.idea.make': { english: "Make this video", hinglish: "Yeh video banayein", hindi: "यह वीडियो बनाएँ" },
  'webStudioBrainstorm.idea.refinePrefix': { english: "For \"{title}\": ", hinglish: "\"{title}\" ke liye: ", hindi: "\"{title}\" के लिए: " },

  // ---------------- Errors ----------------
  'webStudioBrainstorm.error.ask': { english: "The AI could not answer", hinglish: "AI jawab nahi de paya", hindi: "AI जवाब नहीं दे पाया" },
});

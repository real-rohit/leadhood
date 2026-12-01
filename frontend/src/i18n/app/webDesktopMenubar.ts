/** Screen text for the Desktop OS top menu bar (experimental). Every key starts with `webDesktopMenubar.`. */
import { m } from './m';

export const MESSAGES = m({
  // ---- bar
  'webDesktopMenubar.bar': { english: "Menu bar", hinglish: "Menu bar", hindi: "मेन्यू बार" },
  'webDesktopMenubar.desktop': { english: "Desktop", hinglish: "Desktop", hindi: "डेस्कटॉप" },

  // ---- brand menu
  'webDesktopMenubar.brand': { english: "Leadhood menu", hinglish: "Leadhood menu", hindi: "Leadhood मेन्यू" },
  'webDesktopMenubar.about': { english: "About Leadhood", hinglish: "Leadhood ke baare mein", hindi: "Leadhood के बारे में" },
  'webDesktopMenubar.aboutBody': { english: "Leadhood is your AI platform for sales, chats and work. Your AI agent is in the middle of the desktop: ask it anything.", hinglish: "Leadhood aapka AI platform hai sales, chats aur kaam ke liye. Aapka AI agent desktop ke beech mein hai: usse kuch bhi poocho.", hindi: "Leadhood आपका AI प्लेटफ़ॉर्म है बिक्री, चैट और काम के लिए। आपका AI एजेंट डेस्कटॉप के बीच में है: उससे कुछ भी पूछें।" },
  'webDesktopMenubar.prefs': { english: "My preferences", hinglish: "Meri settings", hindi: "मेरी पसंद" },
  'webDesktopMenubar.switchOrg': { english: "Switch business", hinglish: "Business badlo", hindi: "बिज़नेस बदलें" },
  'webDesktopMenubar.switchOrgTitle': { english: "Pick a business", hinglish: "Business chuno", hindi: "बिज़नेस चुनें" },
  'webDesktopMenubar.noOrgs': { english: "No other business", hinglish: "Koi aur business nahi", hindi: "कोई और बिज़नेस नहीं" },
  'webDesktopMenubar.lock': { english: "Lock screen", hinglish: "Screen lock karo", hindi: "स्क्रीन लॉक करें" },
  'webDesktopMenubar.unlock': { english: "Open", hinglish: "Kholo", hindi: "खोलें" },
  'webDesktopMenubar.locked': { english: "Screen locked", hinglish: "Screen lock hai", hindi: "स्क्रीन लॉक है" },
  'webDesktopMenubar.logout': { english: "Log out", hinglish: "Log out", hindi: "लॉग आउट" },

  // ---- default app menus
  'webDesktopMenubar.go': { english: "Go", hinglish: "Jao", hindi: "जाएँ" },
  'webDesktopMenubar.help': { english: "Help", hinglish: "Madad", hindi: "मदद" },
  'webDesktopMenubar.closeApp': { english: "Close {name}", hinglish: "{name} band karo", hindi: "{name} बंद करें" },
  'webDesktopMenubar.askAgent': { english: "Ask the AI agent", hinglish: "AI agent se poocho", hindi: "AI एजेंट से पूछें" },
  'webDesktopMenubar.helpAi': { english: "Do this with your AI", hinglish: "Apne AI se karo", hindi: "अपने AI से करें" },
  'webDesktopMenubar.helpNone': { english: "No AI prompts for this screen", hinglish: "Is screen ke liye AI prompt nahi", hindi: "इस स्क्रीन के लिए AI प्रॉम्प्ट नहीं" },
  'webDesktopMenubar.promptCopied': { english: "Prompt copied. Paste it in your AI chat.", hinglish: "Prompt copy ho gaya. Apne AI chat mein paste karo.", hindi: "प्रॉम्प्ट कॉपी हो गया। अपनी AI चैट में पेस्ट करें।" },
  'webDesktopMenubar.app.inbox': { english: "Chats", hinglish: "Chats", hindi: "चैट" },
  'webDesktopMenubar.app.leads': { english: "Leads", hinglish: "Leads", hindi: "लीड" },
  'webDesktopMenubar.app.tasks': { english: "Tasks", hinglish: "Kaam", hindi: "काम" },
  'webDesktopMenubar.app.catalog': { english: "Products", hinglish: "Products", hindi: "प्रोडक्ट" },
  'webDesktopMenubar.app.team': { english: "Team", hinglish: "Team", hindi: "टीम" },
  'webDesktopMenubar.app.settings': { english: "Settings", hinglish: "Settings", hindi: "सेटिंग" },

  // ---- status items
  'webDesktopMenubar.agentWorking': { english: "AI agent is working", hinglish: "AI agent kaam kar raha hai", hindi: "AI एजेंट काम कर रहा है" },
  'webDesktopMenubar.agentIdle': { english: "AI agent is ready", hinglish: "AI agent taiyaar hai", hindi: "AI एजेंट तैयार है" },
  'webDesktopMenubar.agentOff': { english: "AI agent is off", hinglish: "AI agent band hai", hindi: "AI एजेंट बंद है" },
  'webDesktopMenubar.credits': { english: "AI credits: {left} left", hinglish: "AI credits: {left} bache", hindi: "AI क्रेडिट: {left} बचे" },
  'webDesktopMenubar.creditsUnlimited': { english: "AI credits: no limit", hinglish: "AI credits: koi limit nahi", hindi: "AI क्रेडिट: कोई सीमा नहीं" },
  'webDesktopMenubar.whatsapp': { english: "WhatsApp: {on} of {all} connected", hinglish: "WhatsApp: {all} mein se {on} jude", hindi: "WhatsApp: {all} में से {on} जुड़े" },
  'webDesktopMenubar.whatsappNone': { english: "No WhatsApp number yet", hinglish: "Abhi koi WhatsApp number nahi", hindi: "अभी कोई WhatsApp नंबर नहीं" },
  'webDesktopMenubar.language': { english: "Language", hinglish: "Bhasha", hindi: "भाषा" },
  'webDesktopMenubar.search': { english: "Search (Ctrl+K)", hinglish: "Search (Ctrl+K)", hindi: "खोजें (Ctrl+K)" },
  'webDesktopMenubar.clock': { english: "Today and notifications", hinglish: "Aaj aur notifications", hindi: "आज और सूचनाएँ" },

  // ---- control center
  'webDesktopMenubar.controlCenter': { english: "Quick settings", hinglish: "Quick settings", hindi: "क्विक सेटिंग्स" },
  'webDesktopMenubar.nc.title': { english: "Notifications", hinglish: "Notifications", hindi: "सूचनाएँ" },
  'webDesktopMenubar.nc.empty': { english: "No new notifications", hinglish: "Koi nayi notification nahi", hindi: "कोई नई सूचना नहीं" },
  'webDesktopMenubar.cc.title': { english: "Today", hinglish: "Aaj", hindi: "आज" },
  'webDesktopMenubar.cc.close': { english: "Close", hinglish: "Band karo", hindi: "बंद करें" },
  'webDesktopMenubar.cc.leads': { english: "Leads", hinglish: "Leads", hindi: "लीड" },
  'webDesktopMenubar.cc.won': { english: "Won", hinglish: "Jeete", hindi: "जीते" },
  'webDesktopMenubar.cc.aiHandled': { english: "AI replied", hinglish: "AI ne jawab diya", hindi: "AI ने जवाब दिया" },
  'webDesktopMenubar.cc.replyTime': { english: "Reply time", hinglish: "Jawab ka time", hindi: "जवाब का समय" },
  'webDesktopMenubar.cc.minutes': { english: "{n} min", hinglish: "{n} min", hindi: "{n} मिनट" },
  'webDesktopMenubar.cc.agentLine': { english: "From your AI agent", hinglish: "Aapke AI agent se", hindi: "आपके AI एजेंट से" },
  'webDesktopMenubar.cc.quick': { english: "Quick settings", hinglish: "Quick settings", hindi: "जल्दी सेटिंग" },
  'webDesktopMenubar.cc.aiShort': { english: "AI replies", hinglish: "AI jawab", hindi: "AI जवाब" },
  'webDesktopMenubar.cc.aiChats': { english: "AI replies in my chats", hinglish: "Mere chats mein AI jawab", hindi: "मेरी चैट में AI जवाब" },
  'webDesktopMenubar.cc.dnd': { english: "Do not disturb", hinglish: "Disturb mat karo", hindi: "परेशान न करें" },
  'webDesktopMenubar.cc.sounds': { english: "Sounds", hinglish: "Awaaz", hindi: "आवाज़" },
  'webDesktopMenubar.cc.motion': { english: "Animations", hinglish: "Animation", hindi: "एनिमेशन" },
  'webDesktopMenubar.cc.motionFull': { english: "Full", hinglish: "Poora", hindi: "पूरा" },
  'webDesktopMenubar.cc.motionLess': { english: "Less", hinglish: "Kam", hindi: "कम" },
  'webDesktopMenubar.cc.motionOff': { english: "Off", hinglish: "Band", hindi: "बंद" },
  'webDesktopMenubar.cc.textSize': { english: "Text size", hinglish: "Akshar ka size", hindi: "अक्षर का आकार" },
  'webDesktopMenubar.on': { english: "On", hinglish: "On", hindi: "चालू" },
  'webDesktopMenubar.off': { english: "Off", hinglish: "Off", hindi: "बंद" },
});

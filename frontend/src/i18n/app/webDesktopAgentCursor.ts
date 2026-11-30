/** Desktop OS (experimental): the AI cursor that drives the screen. Every key starts with `webDesktopAgentCursor.`. */
import { m } from './m';

export const MESSAGES = m({
  // ---- control bar
  'webDesktopAgentCursor.pause': { english: "Pause", hinglish: "Roko", hindi: "रोकें" },
  'webDesktopAgentCursor.resume': { english: "Resume", hinglish: "Phir chalao", hindi: "फिर चलाएँ" },
  'webDesktopAgentCursor.takeOver': { english: "Take over", hinglish: "Main karunga", hindi: "मैं करूँगा" },
  'webDesktopAgentCursor.stop': { english: "Stop", hinglish: "Band karo", hindi: "बंद करें" },
  'webDesktopAgentCursor.youTookControl': { english: "You took control — Resume?", hinglish: "Aapne control le liya — phir chalaun?", hindi: "आपने कंट्रोल ले लिया — फिर चलाऊँ?" },
  'webDesktopAgentCursor.agentWorking': { english: "AI is working…", hinglish: "AI kaam kar raha hai…", hindi: "AI काम कर रहा है…" },
  'webDesktopAgentCursor.stopped': { english: "Stopped. What was done is kept.", hinglish: "Ruk gaya. Jo ho gaya, woh rahega.", hindi: "रुक गया। जो हो गया, वह रहेगा।" },
  'webDesktopAgentCursor.done': { english: "Done", hinglish: "Ho gaya", hindi: "हो गया" },
  'webDesktopAgentCursor.opening': { english: "Opening {app}…", hinglish: "{app} khol raha hoon…", hindi: "{app} खोल रहा हूँ…" },
  'webDesktopAgentCursor.controls': { english: "AI control", hinglish: "AI control", hindi: "AI कंट्रोल" },

  // ---- demo narration
  'webDesktopAgentCursor.say.letMeDoIt': { english: "Let me do it for you.", hinglish: "Main kar deta hoon.", hindi: "मैं कर देता हूँ।" },
  'webDesktopAgentCursor.say.openLeads': { english: "Opening Leads…", hinglish: "Leads khol raha hoon…", hindi: "लीड्स खोल रहा हूँ…" },
  'webDesktopAgentCursor.say.searchCity': { english: "Searching {city}…", hinglish: "{city} dhoondh raha hoon…", hindi: "{city} खोज रहा हूँ…" },
  'webDesktopAgentCursor.say.openLead': { english: "Opening this lead…", hinglish: "Yeh lead khol raha hoon…", hindi: "यह लीड खोल रहा हूँ…" },
  'webDesktopAgentCursor.say.openTasks': { english: "Opening Tasks…", hinglish: "Tasks khol raha hoon…", hindi: "टास्क खोल रहा हूँ…" },
  'webDesktopAgentCursor.say.filterToday': { english: "Showing today's tasks…", hinglish: "Aaj ke tasks dikha raha hoon…", hindi: "आज के टास्क दिखा रहा हूँ…" },
  'webDesktopAgentCursor.say.lookDown': { english: "Looking further down…", hinglish: "Neeche dekh raha hoon…", hindi: "नीचे देख रहा हूँ…" },
  'webDesktopAgentCursor.say.allDone': { english: "All done!", hinglish: "Sab ho gaya!", hindi: "सब हो गया!" },

  // ---- app names (default narration "Opening {app}…")
  'webDesktopAgentCursor.app.leads': { english: "Leads", hinglish: "Leads", hindi: "लीड्स" },
  'webDesktopAgentCursor.app.tasks': { english: "Tasks", hinglish: "Tasks", hindi: "टास्क" },
  'webDesktopAgentCursor.app.inbox': { english: "Inbox", hinglish: "Inbox", hindi: "इनबॉक्स" },
  'webDesktopAgentCursor.app.followups': { english: "Follow-ups", hinglish: "Follow-ups", hindi: "फ़ॉलो-अप" },
  'webDesktopAgentCursor.app.products': { english: "Products", hinglish: "Products", hindi: "प्रोडक्ट" },
});

/** Desktop OS widgets (experimental). Every key starts with `webDesktopWidgets.`. */
import { m } from './m';

export const MESSAGES = m({
  // ---- widget names (one word) and gallery lines
  'webDesktopWidgets.clock.title': { english: "Clock", hinglish: "Ghadi", hindi: "घड़ी" },
  'webDesktopWidgets.clock.blurb': { english: "Time here and in one more city.", hinglish: "Yahan ka time aur ek aur shehar ka.", hindi: "यहाँ का समय और एक और शहर का।" },
  'webDesktopWidgets.today.title': { english: "Today", hinglish: "Aaj", hindi: "आज" },
  'webDesktopWidgets.today.blurb': { english: "New leads, open chats, tasks due and visits.", hinglish: "Naye leads, khuli chats, aaj ke tasks aur visits.", hindi: "नए लीड, खुली चैट, आज के काम और विज़िट।" },
  'webDesktopWidgets.funnel.title': { english: "Funnel", hinglish: "Funnel", hindi: "फ़नल" },
  'webDesktopWidgets.funnel.blurb': { english: "How many leads are at each stage.", hinglish: "Har stage par kitne leads hain.", hindi: "हर चरण पर कितने लीड हैं।" },
  'webDesktopWidgets.target.title': { english: "Target", hinglish: "Target", hindi: "लक्ष्य" },
  'webDesktopWidgets.target.blurb': { english: "Today's work against the target, and deals won.", hinglish: "Aaj ka kaam target ke saamne, aur jeete hue deals.", hindi: "आज का काम लक्ष्य के सामने, और जीते सौदे।" },
  'webDesktopWidgets.tasks.title': { english: "Tasks", hinglish: "Tasks", hindi: "काम" },
  'webDesktopWidgets.tasks.blurb': { english: "What you must do today.", hinglish: "Aaj aapko kya karna hai.", hindi: "आज आपको क्या करना है।" },
  'webDesktopWidgets.escalations.title': { english: "Waiting", hinglish: "Intezaar", hindi: "इंतज़ार" },
  'webDesktopWidgets.escalations.blurb': { english: "Customers waiting for a person to reply.", hinglish: "Customers jo kisi insaan ke jawab ka intezaar kar rahe hain.", hindi: "ग्राहक जो किसी व्यक्ति के जवाब का इंतज़ार कर रहे हैं।" },
  'webDesktopWidgets.aiSpend.title': { english: "AI use", hinglish: "AI use", hindi: "AI उपयोग" },
  'webDesktopWidgets.aiSpend.blurb': { english: "AI credits used today and this month.", hinglish: "Aaj aur is mahine kitne AI credits lage.", hindi: "आज और इस महीने कितने AI क्रेडिट लगे।" },
  'webDesktopWidgets.calendar.title': { english: "Calendar", hinglish: "Calendar", hindi: "कैलेंडर" },
  'webDesktopWidgets.calendar.blurb': { english: "Follow-ups and tasks on today's clock.", hinglish: "Aaj ke follow-ups aur tasks, time ke hisaab se.", hindi: "आज के फ़ॉलो-अप और काम, समय के हिसाब से।" },
  'webDesktopWidgets.note.title': { english: "Note", hinglish: "Note", hindi: "नोट" },
  'webDesktopWidgets.note.blurb': { english: "A quick note only you can see.", hinglish: "Ek chhota note jo sirf aap dekh sakte hain.", hindi: "एक छोटा नोट जो सिर्फ़ आप देख सकते हैं।" },
  'webDesktopWidgets.dashboard.title': { english: "Dashboard", hinglish: "Dashboard", hindi: "डैशबोर्ड" },
  'webDesktopWidgets.dashboard.blurb': { english: "Your pinned dashboard, one tap away.", hinglish: "Aapka pin kiya dashboard, ek tap par.", hindi: "आपका पिन किया डैशबोर्ड, एक टैप पर।" },

  // ---- "What is this?": what each widget shows and what a click does (gallery + card info button)
  'webDesktopWidgets.info.label': { english: "What is this? {name}", hinglish: "Ye kya hai? {name}", hindi: "यह क्या है? {name}" },
  'webDesktopWidgets.about.clock': { english: "Shows the time here and, if you pick one, in a second city. Make it large to choose the city.", hinglish: "Yahan ka time dikhata hai, aur chaho to ek doosre shehar ka bhi. Shehar chunne ke liye ise bada karo.", hindi: "यहाँ का समय दिखाता है, और चाहें तो एक दूसरे शहर का भी। शहर चुनने के लिए इसे बड़ा करें।" },
  'webDesktopWidgets.about.today': { english: "Today's new leads, open chats, tasks due and leads at the visit stage. Click to open the Inbox.", hinglish: "Aaj ke naye leads, khuli chats, baaki tasks aur visit stage wale leads. Inbox kholne ke liye click karo.", hindi: "आज के नए लीड, खुली चैट, बाकी काम और विज़िट चरण वाले लीड। इनबॉक्स खोलने के लिए क्लिक करें।" },
  'webDesktopWidgets.about.funnel': { english: "How many leads are at each stage of your pipeline. Click to open Leads.", hinglish: "Aapke pipeline ki har stage par kitne leads hain. Leads kholne ke liye click karo.", hindi: "आपकी पाइपलाइन के हर चरण पर कितने लीड हैं। लीड खोलने के लिए क्लिक करें।" },
  'webDesktopWidgets.about.target': { english: "Today's calls and finished tasks against the daily target, and deals won today. Click to open Team, where targets are set.", hinglish: "Aaj ki calls aur poore kiye tasks, daily target ke saamne, aur aaj jeete deals. Team kholne ke liye click karo, wahin target set hota hai.", hindi: "आज की कॉल और पूरे किए काम, रोज़ के लक्ष्य के सामने, और आज जीते सौदे। टीम खोलने के लिए क्लिक करें, वहीं लक्ष्य तय होता है।" },
  'webDesktopWidgets.about.tasks': { english: "Your open tasks: due today or with no date, plus late ones from earlier days (marked Late, shown first). Click to open Tasks.", hinglish: "Aapke khule tasks: aaj ke ya bina date wale, aur pichhle dinon ke late tasks (Late likha, sabse pehle). Tasks kholne ke liye click karo.", hindi: "आपके खुले काम: आज के या बिना तारीख़ वाले, और पिछले दिनों के देर वाले काम (देर लिखा, सबसे पहले)। काम खोलने के लिए क्लिक करें।" },
  'webDesktopWidgets.about.escalations': { english: "Chats where a customer is waiting for a person, and how many are being handled. Click to open them.", hinglish: "Wo chats jahan customer kisi insaan ka intezaar kar raha hai, aur kitni dekhi ja rahi hain. Kholne ke liye click karo.", hindi: "वे चैट जहाँ ग्राहक किसी व्यक्ति का इंतज़ार कर रहा है, और कितनी देखी जा रही हैं। खोलने के लिए क्लिक करें।" },
  'webDesktopWidgets.about.aiSpend': { english: "AI credits used today and this month, and how many are left. Click to open AI credits.", hinglish: "Aaj aur is mahine kitne AI credits lage, aur kitne baaki hain. AI credits kholne ke liye click karo.", hindi: "आज और इस महीने कितने AI क्रेडिट लगे, और कितने बाकी हैं। AI क्रेडिट खोलने के लिए क्लिक करें।" },
  'webDesktopWidgets.about.calendar': { english: "Today's follow-ups and tasks in time order. Click to open the Calendar.", hinglish: "Aaj ke follow-ups aur tasks, time ke hisaab se. Calendar kholne ke liye click karo.", hindi: "आज के फ़ॉलो-अप और काम, समय के हिसाब से। कैलेंडर खोलने के लिए क्लिक करें।" },
  'webDesktopWidgets.about.note': { english: "A private note only you can see. Click inside and type; it saves by itself.", hinglish: "Ek private note jo sirf aap dekh sakte ho. Andar click karke likho; apne aap save hota hai.", hindi: "एक निजी नोट जो सिर्फ़ आप देख सकते हैं। अंदर क्लिक करके लिखें; यह अपने आप सेव होता है।" },
  'webDesktopWidgets.about.dashboard': { english: "One of your custom dashboards; large sizes show it live. Click to open it.", hinglish: "Aapka ek custom dashboard; bade size mein live dikhta hai. Kholne ke liye click karo.", hindi: "आपका एक कस्टम डैशबोर्ड; बड़े साइज़ में लाइव दिखता है। खोलने के लिए क्लिक करें।" },
  'webDesktopWidgets.about.unreadChats': { english: "Chats with messages you have not read yet, newest first. Click a chat to open it, or the card to open the Inbox.", hinglish: "Wo chats jinke messages abhi padhe nahi, sabse nayi pehle. Chat kholne ke liye us par click karo, ya Inbox ke liye card par.", hindi: "वे चैट जिनके संदेश अभी पढ़े नहीं, सबसे नई पहले। चैट खोलने के लिए उस पर क्लिक करें, या इनबॉक्स के लिए कार्ड पर।" },
  'webDesktopWidgets.about.needsYou': { english: "Customers the AI handed to a person, and discount approvals waiting for you, oldest first. Click a row to open it.", hinglish: "Wo customers jo AI ne insaan ko diye, aur aapke discount approvals, sabse purane pehle. Kholne ke liye row par click karo.", hindi: "वे ग्राहक जिन्हें AI ने व्यक्ति को सौंपा, और आपकी छूट मंज़ूरियाँ, सबसे पुराने पहले। खोलने के लिए पंक्ति पर क्लिक करें।" },
  'webDesktopWidgets.about.followups': { english: "Leads with a follow-up due today, and those that are late (one per lead, same as the Follow-ups page). Click to open Follow-ups.", hinglish: "Wo leads jinka follow-up aaj hai, aur jo late hain (har lead ek baar, Follow-ups page jaisa). Follow-ups kholne ke liye click karo.", hindi: "वे लीड जिनका फ़ॉलो-अप आज है, और जो देर से हैं (हर लीड एक बार, फ़ॉलो-अप पेज जैसा)। फ़ॉलो-अप खोलने के लिए क्लिक करें।" },
  'webDesktopWidgets.about.calls': { english: "Today's calls, how many connected and total talk time; the large size lists each person. Click to open the calls report.", hinglish: "Aaj ki calls, kitni lagi aur kul baat ka time; bade size mein har insaan alag. Calls report kholne ke liye click karo.", hindi: "आज की कॉल, कितनी लगीं और कुल बात का समय; बड़े साइज़ में हर व्यक्ति अलग। कॉल रिपोर्ट खोलने के लिए क्लिक करें।" },
  'webDesktopWidgets.about.factory': { english: "Production slips due, late and blocked today, and stock running low. Click to open Operations.", hinglish: "Aaj ki production slips, late aur ruki hui, aur kam stock. Operations kholne ke liye click karo.", hindi: "आज की उत्पादन पर्चियाँ, देर वाली और रुकी हुई, और कम स्टॉक। ऑपरेशंस खोलने के लिए क्लिक करें।" },
  'webDesktopWidgets.about.aiEmployees': { english: "Your AI employees: who is working, who waits for your OK and who is asleep. Click a row to open that employee's desk.", hinglish: "Aapke AI employees: kaun kaam kar raha, kaun aapke OK ka intezaar mein, kaun so raha. Us employee ki desk kholne ke liye row par click karo.", hindi: "आपके AI कर्मचारी: कौन काम कर रहा है, कौन आपकी मंज़ूरी के इंतज़ार में, कौन सो रहा है। उस कर्मचारी की डेस्क खोलने के लिए पंक्ति पर क्लिक करें।" },
  'webDesktopWidgets.about.custom': { english: "A widget your business made in Widget Studio. Use its buttons right here.", hinglish: "Aapke business ka Widget Studio mein banaya widget. Iske buttons yahin use karo.", hindi: "आपके बिज़नेस का विजेट स्टूडियो में बनाया विजेट। इसके बटन यहीं इस्तेमाल करें।" },
  'webDesktopWidgets.about.platformTenants': { english: "Active and trial organisations on Leadhood. Click to open Tenants.", hinglish: "Leadhood par active aur trial organisations. Tenants kholne ke liye click karo.", hindi: "Leadhood पर सक्रिय और ट्रायल संगठन। टेनेंट्स खोलने के लिए क्लिक करें।" },
  'webDesktopWidgets.about.platformSignups': { english: "New sign-ups in the last 7 days, and the last 30 days below. Click to open Tenants.", hinglish: "Pichhle 7 din ke naye sign-ups, aur neeche pichhle 30 din ke. Tenants kholne ke liye click karo.", hindi: "पिछले 7 दिन के नए साइन-अप, और नीचे पिछले 30 दिन के। टेनेंट्स खोलने के लिए क्लिक करें।" },
  'webDesktopWidgets.about.platformAiSpend': { english: "What AI cost the platform today and in the last 30 days. Click to open usage.", hinglish: "Aaj aur pichhle 30 din mein platform ka AI kharcha. Usage kholne ke liye click karo.", hindi: "आज और पिछले 30 दिन में प्लेटफ़ॉर्म का AI ख़र्च। उपयोग खोलने के लिए क्लिक करें।" },
  'webDesktopWidgets.about.platformErrors': { english: "Tool errors in the last 24 hours and failed pushes. Click to open the audit log.", hinglish: "Pichhle 24 ghante ke tool errors aur fail hue pushes. Audit log kholne ke liye click karo.", hindi: "पिछले 24 घंटे की टूल त्रुटियाँ और विफल पुश। ऑडिट लॉग खोलने के लिए क्लिक करें।" },

  // ---- empty states that say what to do
  'webDesktopWidgets.target.noneAction': { english: "No target set. Click to set one.", hinglish: "Target set nahi hai. Set karne ke liye click karo.", hindi: "लक्ष्य तय नहीं है। तय करने के लिए क्लिक करें।" },
  'webDesktopWidgets.target.noneAgent': { english: "No target set yet. Your manager sets it.", hinglish: "Abhi target set nahi. Aapke manager set karte hain.", hindi: "अभी लक्ष्य तय नहीं। आपके मैनेजर इसे तय करते हैं।" },
  'webDesktopWidgets.dashboard.emptyAction': { english: "No dashboard yet. Click to make one.", hinglish: "Abhi koi dashboard nahi. Banane ke liye click karo.", hindi: "अभी कोई डैशबोर्ड नहीं। बनाने के लिए क्लिक करें।" },
  'webDesktopWidgets.aiEmployees.emptyAction': { english: "No AI employees yet. Click to add one.", hinglish: "Abhi koi AI employee nahi. Jodne ke liye click karo.", hindi: "अभी कोई AI कर्मचारी नहीं। जोड़ने के लिए क्लिक करें।" },
  'webDesktopWidgets.funnel.emptyAction': { english: "No leads yet. Click to open Leads.", hinglish: "Abhi koi lead nahi. Leads kholne ke liye click karo.", hindi: "अभी कोई लीड नहीं। लीड खोलने के लिए क्लिक करें।" },

  // ---- shared
  'webDesktopWidgets.loadError': { english: "Could not load", hinglish: "Load nahi hua", hindi: "लोड नहीं हुआ" },
  'webDesktopWidgets.retry': { english: "Try again", hinglish: "Dobara try karo", hindi: "फिर से कोशिश करें" },
  'webDesktopWidgets.open': { english: "Open", hinglish: "Kholo", hindi: "खोलें" },
  'webDesktopWidgets.vsYesterday': { english: "{n} yesterday", hinglish: "Kal {n}", hindi: "कल {n}" },

  // ---- clock
  'webDesktopWidgets.clock.here': { english: "Here", hinglish: "Yahan", hindi: "यहाँ" },
  'webDesktopWidgets.clock.second': { english: "Second city", hinglish: "Doosra shehar", hindi: "दूसरा शहर" },
  'webDesktopWidgets.clock.none': { english: "None", hinglish: "Koi nahi", hindi: "कोई नहीं" },
  'webDesktopWidgets.city.dubai': { english: "Dubai", hinglish: "Dubai", hindi: "दुबई" },
  'webDesktopWidgets.city.london': { english: "London", hinglish: "London", hindi: "लंदन" },
  'webDesktopWidgets.city.newYork': { english: "New York", hinglish: "New York", hindi: "न्यूयॉर्क" },
  'webDesktopWidgets.city.singapore': { english: "Singapore", hinglish: "Singapore", hindi: "सिंगापुर" },
  'webDesktopWidgets.city.shanghai': { english: "Shanghai", hinglish: "Shanghai", hindi: "शंघाई" },
  'webDesktopWidgets.city.moscow': { english: "Moscow", hinglish: "Moscow", hindi: "मॉस्को" },
  'webDesktopWidgets.city.india': { english: "India", hinglish: "India", hindi: "भारत" },

  // ---- today
  'webDesktopWidgets.today.leads': { english: "Leads", hinglish: "Leads", hindi: "लीड" },
  'webDesktopWidgets.today.chats': { english: "Open chats", hinglish: "Open chats", hindi: "खुली चैट" },
  'webDesktopWidgets.today.tasks': { english: "Tasks due", hinglish: "Tasks baaki", hindi: "बाकी काम" },
  'webDesktopWidgets.today.visits': { english: "At visit", hinglish: "Visit stage", hindi: "विज़िट पर" },
  'webDesktopWidgets.today.calls': { english: "Calls", hinglish: "Calls", hindi: "कॉल" },

  // ---- funnel
  'webDesktopWidgets.funnel.empty': { english: "No leads yet", hinglish: "Abhi koi lead nahi", hindi: "अभी कोई लीड नहीं" },
  'webDesktopWidgets.funnel.total': { english: "{n} leads", hinglish: "{n} leads", hindi: "{n} लीड" },

  // ---- target
  'webDesktopWidgets.target.won': { english: "Won {n}", hinglish: "Jeete {n}", hindi: "जीते {n}" },
  'webDesktopWidgets.target.of': { english: "{done} of {target}", hinglish: "{target} mein se {done}", hindi: "{target} में से {done}" },
  'webDesktopWidgets.target.none': { english: "No target set", hinglish: "Target set nahi", hindi: "लक्ष्य तय नहीं" },
  'webDesktopWidgets.target.calls': { english: "Calls", hinglish: "Calls", hindi: "कॉल" },
  'webDesktopWidgets.target.tasks': { english: "Tasks", hinglish: "Tasks", hindi: "काम" },

  // ---- tasks
  'webDesktopWidgets.tasks.empty': { english: "Nothing on your list today", hinglish: "Aaj aapki list khaali hai", hindi: "आज आपकी सूची खाली है" },
  'webDesktopWidgets.tasks.late': { english: "Late", hinglish: "Late", hindi: "देर" },
  'webDesktopWidgets.tasks.due': { english: "Due", hinglish: "Aaj", hindi: "आज" },
  'webDesktopWidgets.tasks.toDo': { english: "To do", hinglish: "Karne hain", hindi: "करने हैं" },
  'webDesktopWidgets.tasks.more': { english: "+{n} more", hinglish: "+{n} aur", hindi: "+{n} और" },

  // ---- escalations
  'webDesktopWidgets.escalations.empty': { english: "Nobody waiting", hinglish: "Koi intezaar mein nahi", hindi: "कोई इंतज़ार में नहीं" },
  'webDesktopWidgets.escalations.needs': { english: "Need a person", hinglish: "Insaan chahiye", hindi: "व्यक्ति चाहिए" },
  'webDesktopWidgets.escalations.engaged': { english: "Being handled", hinglish: "Dekhe ja rahe", hindi: "देखे जा रहे" },

  // ---- ai spend
  'webDesktopWidgets.aiSpend.today': { english: "Today", hinglish: "Aaj", hindi: "आज" },
  'webDesktopWidgets.aiSpend.month': { english: "Month", hinglish: "Mahina", hindi: "महीना" },
  'webDesktopWidgets.aiSpend.leftWord': { english: "Left", hinglish: "Baaki", hindi: "बाकी" },
  'webDesktopWidgets.aiSpend.noLimit': { english: "No limit", hinglish: "Koi limit nahi", hindi: "कोई सीमा नहीं" },
  'webDesktopWidgets.aiSpend.credits': { english: "credits", hinglish: "credits", hindi: "क्रेडिट" },
  'webDesktopWidgets.aiSpend.low': { english: "Credits running low", hinglish: "Credits kam ho rahe hain", hindi: "क्रेडिट कम हो रहे हैं" },
  'webDesktopWidgets.aiSpend.out': { english: "Credits finished", hinglish: "Credits khatam", hindi: "क्रेडिट ख़त्म" },

  // ---- calendar
  'webDesktopWidgets.calendar.empty': { english: "Free day", hinglish: "Aaj khaali din", hindi: "आज ख़ाली दिन" },
  'webDesktopWidgets.calendar.followup': { english: "Follow-up", hinglish: "Follow-up", hindi: "फ़ॉलो-अप" },
  'webDesktopWidgets.calendar.task': { english: "Task", hinglish: "Task", hindi: "काम" },

  // ---- note
  'webDesktopWidgets.note.placeholder': { english: "Write here…", hinglish: "Yahan likho…", hindi: "यहाँ लिखें…" },
  'webDesktopWidgets.note.empty': { english: "Jot something down…", hinglish: "Kuch likh lo…", hindi: "कुछ लिख लीजिए…" },

  // ---- dashboard
  'webDesktopWidgets.dashboard.empty': { english: "No dashboard yet", hinglish: "Abhi koi dashboard nahi", hindi: "अभी कोई डैशबोर्ड नहीं" },
  'webDesktopWidgets.dashboard.pick': { english: "Dashboard to show", hinglish: "Kaunsa dashboard dikhana hai", hindi: "कौन-सा डैशबोर्ड दिखाना है" },
  'webDesktopWidgets.dashboard.updated': { english: "Updated {when}", hinglish: "{when} update hua", hindi: "{when} अपडेट हुआ" },

  // ---- edit mode, size menu
  'webDesktopWidgets.menu.small': { english: "Small", hinglish: "Chhota", hindi: "छोटा" },
  'webDesktopWidgets.menu.medium': { english: "Medium", hinglish: "Beech ka", hindi: "मध्यम" },
  'webDesktopWidgets.menu.large': { english: "Large", hinglish: "Bada", hindi: "बड़ा" },
  'webDesktopWidgets.menu.xlarge': { english: "Extra large", hinglish: "Bahut bada", hindi: "बहुत बड़ा" },
  'webDesktopWidgets.menu.edit': { english: "Edit widgets", hinglish: "Widgets badlo", hindi: "विजेट बदलें" },
  'webDesktopWidgets.menu.remove': { english: "Remove", hinglish: "Hatao", hindi: "हटाएँ" },
  'webDesktopWidgets.menu.settings': { english: "Settings", hinglish: "Settings", hindi: "सेटिंग्स" },
  'webDesktopWidgets.edit.done': { english: "Done", hinglish: "Ho gaya", hindi: "हो गया" },
  'webDesktopWidgets.edit.add': { english: "Add widget", hinglish: "Widget jodo", hindi: "विजेट जोड़ें" },
  'webDesktopWidgets.edit.reset': { english: "Reset", hinglish: "Pehle jaisa", hindi: "पहले जैसा" },
  'webDesktopWidgets.edit.arrange': { english: "Arrange", hinglish: "Sajao", hindi: "सजाएँ" },
  'webDesktopWidgets.edit.removeOne': { english: "Remove {name}", hinglish: "{name} hatao", hindi: "{name} हटाएँ" },

  // ---- gallery
  'webDesktopWidgets.gallery.title': { english: "Widgets", hinglish: "Widgets", hindi: "विजेट" },
  'webDesktopWidgets.gallery.placed': { english: "Already on your desktop. Pick a size to change it.", hinglish: "Ye pehle se desktop par hai. Size badalne ke liye size chuno.", hindi: "यह पहले से डेस्कटॉप पर है। साइज़ बदलने के लिए साइज़ चुनें।" },
  'webDesktopWidgets.gallery.hint': { english: "Click to add, or drag onto the desktop.", hinglish: "Jodne ke liye click karo, ya desktop par kheencho.", hindi: "जोड़ने के लिए क्लिक करें, या डेस्कटॉप पर खींचें।" },
  'webDesktopWidgets.gallery.search': { english: "Search widgets", hinglish: "Widgets dhoondo", hindi: "विजेट खोजें" },
  'webDesktopWidgets.gallery.close': { english: "Close", hinglish: "Band karo", hindi: "बंद करें" },
  'webDesktopWidgets.gallery.added': { english: "Added", hinglish: "Jud gaya", hindi: "जुड़ गया" },
  'webDesktopWidgets.gallery.none': { english: "No widget matches", hinglish: "Koi widget nahi mila", hindi: "कोई विजेट नहीं मिला" },
  'webDesktopWidgets.emptyDesktop': { english: "Add your first widget", hinglish: "Pehla widget jodo", hindi: "पहला विजेट जोड़ें" },

  // ---- daily work: Unread chats
  'webDesktopWidgets.unread.title': { english: "Unread chats", hinglish: "Unread chats", hindi: "बिना पढ़ी चैट" },
  'webDesktopWidgets.unread.blurb': { english: "Chats waiting for your reply, newest first.", hinglish: "Jawab ka intezaar karti chats, sabse nayi pehle.", hindi: "जवाब का इंतज़ार करती चैट, सबसे नई पहले।" },
  'webDesktopWidgets.unread.label': { english: "Unread", hinglish: "Unread", hindi: "बिना पढ़ी" },
  'webDesktopWidgets.unread.empty': { english: "Every chat is read", hinglish: "Saari chats padh li", hindi: "सारी चैट पढ़ ली" },
  'webDesktopWidgets.unread.media': { english: "Photo or file", hinglish: "Photo ya file", hindi: "फ़ोटो या फ़ाइल" },
  'webDesktopWidgets.unread.more': { english: "+{n} more", hinglish: "+{n} aur", hindi: "+{n} और" },

  // ---- daily work: Needs you
  'webDesktopWidgets.needsYou.title': { english: "Needs you", hinglish: "Aapki zarurat", hindi: "आपकी ज़रूरत" },
  'webDesktopWidgets.needsYou.blurb': { english: "Customers and approvals waiting for you, oldest first.", hinglish: "Aapka intezaar karte customers aur approvals, sabse purane pehle.", hindi: "आपका इंतज़ार करते ग्राहक और मंज़ूरियाँ, सबसे पुराने पहले।" },
  'webDesktopWidgets.needsYou.label': { english: "Waiting for you", hinglish: "Aapka intezaar", hindi: "आपका इंतज़ार" },
  'webDesktopWidgets.needsYou.empty': { english: "Nothing needs you", hinglish: "Abhi kuch nahi chahiye", hindi: "अभी कुछ नहीं चाहिए" },
  'webDesktopWidgets.needsYou.chats': { english: "Chats", hinglish: "Chats", hindi: "चैट" },
  'webDesktopWidgets.needsYou.approvals': { english: "Approvals", hinglish: "Approvals", hindi: "मंज़ूरियाँ" },
  'webDesktopWidgets.needsYou.chat': { english: "Chat", hinglish: "Chat", hindi: "चैट" },
  'webDesktopWidgets.needsYou.approval': { english: "Approval", hinglish: "Approval", hindi: "मंज़ूरी" },
  'webDesktopWidgets.needsYou.more': { english: "+{n} more", hinglish: "+{n} aur", hindi: "+{n} और" },

  // ---- daily work: Follow-ups
  'webDesktopWidgets.followups.title': { english: "Follow-ups", hinglish: "Follow-ups", hindi: "फ़ॉलो-अप" },
  'webDesktopWidgets.followups.blurb': { english: "Follow-ups due today and the late ones.", hinglish: "Aaj ke follow-ups aur late wale.", hindi: "आज के फ़ॉलो-अप और देर वाले।" },
  'webDesktopWidgets.followups.due': { english: "Due today", hinglish: "Aaj karne hain", hindi: "आज करने हैं" },
  'webDesktopWidgets.followups.today': { english: "Today", hinglish: "Aaj", hindi: "आज" },
  'webDesktopWidgets.followups.late': { english: "Late", hinglish: "Late", hindi: "देर" },
  'webDesktopWidgets.followups.empty': { english: "No follow-ups due", hinglish: "Koi follow-up baaki nahi", hindi: "कोई फ़ॉलो-अप बाकी नहीं" },

  // ---- daily work: Factory today
  'webDesktopWidgets.factory.title': { english: "Factory today", hinglish: "Factory aaj", hindi: "फ़ैक्ट्री आज" },
  'webDesktopWidgets.factory.blurb': { english: "Slips due, late and blocked, and stock running low.", hinglish: "Aaj ki slips, late aur ruki hui, aur kam stock.", hindi: "आज की पर्चियाँ, देर वाली और रुकी हुई, और कम स्टॉक।" },
  'webDesktopWidgets.factory.due': { english: "Slips due", hinglish: "Aaj ki slips", hindi: "आज की पर्चियाँ" },
  'webDesktopWidgets.factory.late': { english: "Late", hinglish: "Late", hindi: "देर" },
  'webDesktopWidgets.factory.blocked': { english: "Blocked", hinglish: "Ruki hui", hindi: "रुकी हुई" },
  'webDesktopWidgets.factory.lowStock': { english: "Low stock", hinglish: "Kam stock", hindi: "कम स्टॉक" },
  'webDesktopWidgets.factory.done': { english: "Done", hinglish: "Ho gayi", hindi: "हो गई" },
  'webDesktopWidgets.factory.empty': { english: "Nothing on the floor today", hinglish: "Aaj floor par kuch nahi", hindi: "आज फ़्लोर पर कुछ नहीं" },

  // ---- daily work: Calls today
  'webDesktopWidgets.calls.title': { english: "Calls today", hinglish: "Aaj ki calls", hindi: "आज की कॉल" },
  'webDesktopWidgets.calls.blurb': { english: "Calls, how many connected and talk time per person.", hinglish: "Calls, kitni lagi aur har insaan ka baat ka time.", hindi: "कॉल, कितनी लगीं और हर व्यक्ति का बात का समय।" },
  'webDesktopWidgets.calls.calls': { english: "Calls", hinglish: "Calls", hindi: "कॉल" },
  'webDesktopWidgets.calls.connected': { english: "Connected", hinglish: "Lagi", hindi: "लगीं" },
  'webDesktopWidgets.calls.talk': { english: "Talk time", hinglish: "Baat ka time", hindi: "बात का समय" },
  'webDesktopWidgets.calls.empty': { english: "No calls yet today", hinglish: "Aaj abhi koi call nahi", hindi: "आज अभी कोई कॉल नहीं" },

  // ---- daily work: AI employees
  'webDesktopWidgets.aiEmployees.title': { english: "AI employees", hinglish: "AI employees", hindi: "AI कर्मचारी" },
  'webDesktopWidgets.aiEmployees.blurb': { english: "Who is working, waiting for your OK or asleep.", hinglish: "Kaun kaam kar raha, kaun aapke OK ka intezaar mein, kaun so raha.", hindi: "कौन काम कर रहा है, कौन आपकी मंज़ूरी के इंतज़ार में, कौन सो रहा है।" },
  'webDesktopWidgets.aiEmployees.working': { english: "Working", hinglish: "Kaam par", hindi: "काम पर" },
  'webDesktopWidgets.aiEmployees.waiting': { english: "Waiting", hinglish: "Intezaar", hindi: "इंतज़ार" },
  'webDesktopWidgets.aiEmployees.asleep': { english: "Asleep", hinglish: "So rahe", hindi: "सो रहे" },
  'webDesktopWidgets.aiEmployees.holds': { english: "to approve", hinglish: "approve karne", hindi: "मंज़ूर करने" },
  'webDesktopWidgets.aiEmployees.more': { english: "+{n} more", hinglish: "+{n} aur", hindi: "+{n} और" },
  'webDesktopWidgets.aiEmployees.empty': { english: "No AI employees yet", hinglish: "Abhi koi AI employee nahi", hindi: "अभी कोई AI कर्मचारी नहीं" },
});

/**
 * Move chooser (chat brain v3, P13). The owner screen is a P10 touch-up; these are the words for the
 * API fields it shows (settings, groups of alternatives, report, verdicts). Every key starts with
 * `webMoveChooser.`. The verdict sentences take {winner}, {bucket}, {a}, {n}, {b}, {m}.
 */
import { m } from './m';

export const MESSAGES = m({
  // Settings
  'webMoveChooser.title': { english: "Which approach works better", hinglish: "Kaunsa tareeka behtar kaam karta hai", hindi: "कौन-सा तरीक़ा बेहतर काम करता है" },
  'webMoveChooser.help': { english: "When you mark two or more approved playbook items as alternatives, the AI uses one of them in each chat and keeps count of which one leads to replies, visits, quotes and sales. It only chooses among items you approved. It never writes a new one or retires one by itself.", hinglish: "Jab aap do ya zyada approved playbook items ko alternatives mark karte hain, AI har chat mein unme se ek use karta hai aur ginta hai ki kaunsa reply, visit, quote aur sale tak le jaata hai. Woh sirf aapke approve kiye items mein se chunta hai. Woh khud kabhi naya item nahi likhta aur na hi kisi ko hatata hai.", hindi: "जब आप दो या ज़्यादा स्वीकृत प्लेबुक आइटम को विकल्प चिह्नित करते हैं, AI हर चैट में उनमें से एक इस्तेमाल करता है और गिनता है कि कौन-सा जवाब, विज़िट, कोटेशन और बिक्री तक ले जाता है। वह सिर्फ़ आपके स्वीकृत आइटम में से चुनता है। वह ख़ुद कभी नया आइटम नहीं लिखता और न ही किसी को हटाता है।" },
  'webMoveChooser.enabled': { english: "Let the AI test alternatives", hinglish: "AI ko alternatives test karne dein", hindi: "AI को विकल्प परखने दें" },
  'webMoveChooser.needsTraining': { english: "Works only while AI training is on.", hinglish: "Sirf tab kaam karta hai jab AI training chalu ho.", hindi: "सिर्फ़ तब काम करता है जब AI प्रशिक्षण चालू हो।" },
  'webMoveChooser.explorationCap': { english: "Most chats that may try a different approach (%)", hinglish: "Zyada se zyada kitni chats doosra tareeka try karein (%)", hindi: "अधिकतम कितनी चैट दूसरा तरीक़ा आज़माएँ (%)" },
  'webMoveChooser.explorationCapHelp': { english: "The rest get the approach that is doing best so far. A customer keeps the same approach for the whole chat.", hinglish: "Baaki chats ko ab tak sabse achha chal raha tareeka milta hai. Ek customer ko poori chat mein ek hi tareeka milta hai.", hindi: "बाक़ी चैट को अब तक सबसे अच्छा चल रहा तरीक़ा मिलता है। एक ग्राहक को पूरी चैट में एक ही तरीक़ा मिलता है।" },
  'webMoveChooser.halfLifeDays': { english: "Old results count half after (days)", hinglish: "Purane nateeje itne din baad aadhe gine jaate hain", hindi: "पुराने नतीजे इतने दिन बाद आधे गिने जाते हैं" },
  'webMoveChooser.minPerArm': { english: "Chats each approach needs before a verdict", hinglish: "Faisle se pehle har tareeke ko kitni chats chahiye", hindi: "फ़ैसले से पहले हर तरीक़े को कितनी चैट चाहिए" },
  'webMoveChooser.pauseAfterHarms': { english: "Pause an approach after this many hard-limit breaks or hand-overs (30 days)", hinglish: "Itni hard limit galtiyon ya hand-over ke baad tareeka rok dein (30 din)", hindi: "इतनी कड़ी सीमा की चूक या हैंड-ओवर के बाद तरीक़ा रोकें (30 दिन)" },
  'webMoveChooser.fastWindowHours': { english: "Quick result window (hours)", hinglish: "Jaldi nateeje ka samay (ghante)", hindi: "जल्दी नतीजे की अवधि (घंटे)" },
  'webMoveChooser.slowWindowDays': { english: "Final result window (days)", hinglish: "Aakhri nateeje ka samay (din)", hindi: "अंतिम नतीजे की अवधि (दिन)" },
  // Groups
  'webMoveChooser.groups': { english: "Alternatives", hinglish: "Alternatives", hindi: "विकल्प" },
  'webMoveChooser.newGroup': { english: "Mark items as alternatives", hinglish: "Items ko alternatives mark karein", hindi: "आइटम को विकल्प चिह्नित करें" },
  'webMoveChooser.groupName': { english: "Name", hinglish: "Naam", hindi: "नाम" },
  'webMoveChooser.groupItemsHelp': { english: "Pick 2 to 6 approved items of the same kind for the same situation.", hinglish: "Ek hi situation ke liye ek hi tarah ke 2 se 6 approved items chunein.", hindi: "एक ही स्थिति के लिए एक ही तरह के 2 से 6 स्वीकृत आइटम चुनें।" },
  'webMoveChooser.default': { english: "Default", hinglish: "Default", hindi: "डिफ़ॉल्ट" },
  'webMoveChooser.paused': { english: "Paused for review", hinglish: "Review ke liye roka gaya", hindi: "समीक्षा के लिए रोका गया" },
  'webMoveChooser.resume': { english: "Use again", hinglish: "Phir se use karein", hindi: "फिर से इस्तेमाल करें" },
  'webMoveChooser.archive': { english: "Stop testing", hinglish: "Testing band karein", hindi: "परखना बंद करें" },
  'webMoveChooser.promote': { english: "Keep this one, retire the others", hinglish: "Ise rakhein, baaki hata dein", hindi: "इसे रखें, बाक़ी हटाएँ" },
  'webMoveChooser.promoteHelp': { english: "The other alternatives leave the playbook. This makes a new AI version you can roll back.", hinglish: "Baaki alternatives playbook se hat jaayenge. Isse naya AI version banta hai jise aap wapas le sakte hain.", hindi: "बाक़ी विकल्प प्लेबुक से हट जाएँगे। इससे नया AI संस्करण बनता है जिसे आप वापस ले सकते हैं।" },
  'webMoveChooser.statusActive': { english: "Testing", hinglish: "Testing chal rahi hai", hindi: "परखा जा रहा है" },
  'webMoveChooser.statusArchived': { english: "Stopped", hinglish: "Band", hindi: "बंद" },
  'webMoveChooser.statusPromoted': { english: "Winner kept", hinglish: "Jeetne wala rakha gaya", hindi: "विजेता रखा गया" },
  // Report
  'webMoveChooser.report': { english: "Results", hinglish: "Nateeje", hindi: "नतीजे" },
  'webMoveChooser.chats': { english: "Chats", hinglish: "Chats", hindi: "चैट" },
  'webMoveChooser.fastRate': { english: "Replied or took a next step", hinglish: "Reply kiya ya agla kadam liya", hindi: "जवाब दिया या अगला क़दम उठाया" },
  'webMoveChooser.slowRate': { english: "Reached a visit, quote or sale", hinglish: "Visit, quote ya sale tak pahunche", hindi: "विज़िट, कोटेशन या बिक्री तक पहुँचे" },
  'webMoveChooser.value': { english: "Sales value", hinglish: "Sale ki value", hindi: "बिक्री का मूल्य" },
  'webMoveChooser.harms': { english: "Hard-limit breaks or hand-overs", hinglish: "Hard limit galtiyan ya hand-over", hindi: "कड़ी सीमा की चूक या हैंड-ओवर" },
  'webMoveChooser.interval': { english: "Likely range", hinglish: "Sambhavit range", hindi: "संभावित दायरा" },
  'webMoveChooser.explored': { english: "Tried a different approach", hinglish: "Doosra tareeka try kiya", hindi: "दूसरा तरीक़ा आज़माया" },
  'webMoveChooser.allChats': { english: "all chats", hinglish: "sabhi chats", hindi: "सभी चैट" },
  'webMoveChooser.notEnoughData': { english: "Not enough data yet for {bucket}.", hinglish: "{bucket} ke liye abhi kaafi data nahi hai.", hindi: "{bucket} के लिए अभी पर्याप्त डेटा नहीं है।" },
  'webMoveChooser.betterSlowFor': { english: "{winner} is doing better for {bucket}: {a} of {n} vs {b} of {m} reached a visit, quote or sale.", hinglish: "{bucket} ke liye {winner} behtar chal raha hai: {n} mein se {a} vs {m} mein se {b} visit, quote ya sale tak pahunche.", hindi: "{bucket} के लिए {winner} बेहतर चल रहा है: {n} में से {a} बनाम {m} में से {b} विज़िट, कोटेशन या बिक्री तक पहुँचे।" },
  'webMoveChooser.betterSlowOverall': { english: "{winner} is doing better overall: {a} of {n} vs {b} of {m} reached a visit, quote or sale.", hinglish: "Kul milakar {winner} behtar chal raha hai: {n} mein se {a} vs {m} mein se {b} visit, quote ya sale tak pahunche.", hindi: "कुल मिलाकर {winner} बेहतर चल रहा है: {n} में से {a} बनाम {m} में से {b} विज़िट, कोटेशन या बिक्री तक पहुँचे।" },
  'webMoveChooser.betterFastFor': { english: "{winner} is doing better for {bucket}: {a} of {n} vs {b} of {m} replied or took a next step.", hinglish: "{bucket} ke liye {winner} behtar chal raha hai: {n} mein se {a} vs {m} mein se {b} ne reply kiya ya agla kadam liya.", hindi: "{bucket} के लिए {winner} बेहतर चल रहा है: {n} में से {a} बनाम {m} में से {b} ने जवाब दिया या अगला क़दम उठाया।" },
  'webMoveChooser.betterFastOverall': { english: "{winner} is doing better overall: {a} of {n} vs {b} of {m} replied or took a next step.", hinglish: "Kul milakar {winner} behtar chal raha hai: {n} mein se {a} vs {m} mein se {b} ne reply kiya ya agla kadam liya.", hindi: "कुल मिलाकर {winner} बेहतर चल रहा है: {n} में से {a} बनाम {m} में से {b} ने जवाब दिया या अगला क़दम उठाया।" },
  'webMoveChooser.correlationNote': { english: "A measured difference, not proof of why one works better.", hinglish: "Yeh napa hua farq hai, is baat ka saboot nahi ki ek kyun behtar hai.", hindi: "यह मापा गया अंतर है, इस बात का सबूत नहीं कि एक क्यों बेहतर है।" },
  'webMoveChooser.recompute': { english: "Update results now", hinglish: "Nateeje abhi update karein", hindi: "नतीजे अभी अपडेट करें" },
});

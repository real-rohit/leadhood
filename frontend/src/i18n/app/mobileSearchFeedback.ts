/**
 * App text for teaching product search on the phone (chat brain v3 D5): the feedback row under AI
 * product suggestions in the chat, the product picker, and the compact corrections list in Train
 * your AI. Every key starts with `mobileSearchFeedback.`.
 */
import { m } from './m';

export const MESSAGES = m({
  'mobileSearchFeedback.ask': { english: "Products right?", hinglish: "Products sahi hain?", hindi: "उत्पाद सही हैं?" },
  'mobileSearchFeedback.right': { english: "Right", hinglish: "Sahi", hindi: "सही" },
  'mobileSearchFeedback.wrong': { english: "Wrong, it is this one", hinglish: "Galat, ye wala hai", hindi: "गलत, यह वाला है" },
  'mobileSearchFeedback.notHave': { english: "We do not have this", hinglish: "Ye humare paas nahi hai", hindi: "यह हमारे पास नहीं है" },
  'mobileSearchFeedback.notRequest': { english: "Not a product request", hinglish: "Product ki maang nahi thi", hindi: "उत्पाद की माँग नहीं थी" },
  'mobileSearchFeedback.more': { english: "More", hinglish: "Aur", hindi: "और" },
  'mobileSearchFeedback.withNote': { english: "{verdict}, with a note", hinglish: "{verdict}, note ke saath", hindi: "{verdict}, नोट के साथ" },
  'mobileSearchFeedback.youMarked': { english: "You marked:", hinglish: "Aapne mark kiya:", hindi: "आपने चिह्नित किया:" },
  'mobileSearchFeedback.markedBy': { english: "Marked:", hinglish: "Mark kiya gaya:", hindi: "चिह्नित:" },
  'mobileSearchFeedback.waiting': { english: "waiting for approval", hinglish: "approval ka intezaar", hindi: "मंज़ूरी का इंतज़ार" },
  'mobileSearchFeedback.undo': { english: "Undo ({s}s)", hinglish: "Undo ({s}s)", hindi: "पूर्ववत करें ({s}s)" },
  'mobileSearchFeedback.undone': { english: "Undone", hinglish: "Wapas le liya", hindi: "पूर्ववत किया गया" },
  'mobileSearchFeedback.savedApplied': { english: "Saved. Product search uses this from the next message.", hinglish: "Save ho gaya. Product search agle message se iska use karega.", hindi: "सहेजा गया। उत्पाद खोज अगले संदेश से इसका इस्तेमाल करेगी।" },
  'mobileSearchFeedback.savedPending': { english: "Saved. It waits for the owner or an admin to approve.", hinglish: "Save ho gaya. Ye owner ya admin ke approval ka intezaar karega.", hindi: "सहेजा गया। यह मालिक या एडमिन की मंज़ूरी का इंतज़ार करेगा।" },
  'mobileSearchFeedback.pickTitle': { english: "Which product is right for \"{asked}\"?", hinglish: "\"{asked}\" ke liye kaunsa product sahi hai?", hindi: "\"{asked}\" के लिए कौन सा उत्पाद सही है?" },
  'mobileSearchFeedback.noteTitle': { english: "Add a note", hinglish: "Note jodein", hindi: "नोट जोड़ें" },
  'mobileSearchFeedback.search': { english: "Search products by name", hinglish: "Naam se products dhoondhein", hindi: "नाम से उत्पाद खोजें" },
  'mobileSearchFeedback.noProducts': { english: "No product found. Try another name.", hinglish: "Koi product nahi mila. Doosra naam try karein.", hindi: "कोई उत्पाद नहीं मिला। दूसरा नाम आज़माएँ।" },
  'mobileSearchFeedback.note': { english: "Note (optional)", hinglish: "Note (zaroori nahi)", hindi: "नोट (वैकल्पिक)" },
  'mobileSearchFeedback.cancel': { english: "Cancel", hinglish: "Cancel", hindi: "रद्द करें" },
  'mobileSearchFeedback.save': { english: "Save", hinglish: "Save karein", hindi: "सहेजें" },
  'mobileSearchFeedback.wrongProduct': { english: "The product was wrong", hinglish: "Product galat tha", hindi: "उत्पाद गलत था" },
  'mobileSearchFeedback.wrongProductSub': { english: "Pick the right one; product search learns from it", hinglish: "Sahi wala chunein; product search isse seekhega", hindi: "सही वाला चुनें; उत्पाद खोज इससे सीखेगी" },
  'mobileSearchFeedback.wrongText': { english: "The reply text was wrong", hinglish: "Reply ka text galat tha", hindi: "जवाब का टेक्स्ट गलत था" },
  'mobileSearchFeedback.queueTitle': { english: "Product search corrections", hinglish: "Product search corrections", hindi: "उत्पाद खोज सुधार" },
  'mobileSearchFeedback.queueSub': { english: "Approve what the team and the chats taught product search", hinglish: "Jo team aur chats ne product search ko sikhaya, use approve karein", hindi: "जो टीम और चैट ने उत्पाद खोज को सिखाया, उसे मंज़ूर करें" },
  'mobileSearchFeedback.approveN': { english: "Approve {n}", hinglish: "{n} approve karein", hindi: "{n} मंज़ूर करें" },
  'mobileSearchFeedback.weekTitle': { english: "This week", hinglish: "Is hafte", hindi: "इस हफ़्ते" },
  'mobileSearchFeedback.weekLine': { english: "{learned} learned · {changed} searches changed · {cases} new tests", hinglish: "{learned} seekha · {changed} searches badli · {cases} naye tests", hindi: "{learned} सीखा · {changed} खोजें बदलीं · {cases} नए टेस्ट" },
  'mobileSearchFeedback.queueEmpty': { english: "Nothing waits for approval.", hinglish: "Approval ke liye kuch pending nahi.", hindi: "मंज़ूरी के लिए कुछ बाकी नहीं।" },
  'mobileSearchFeedback.approve': { english: "Approve", hinglish: "Approve", hindi: "मंज़ूर करें" },
  'mobileSearchFeedback.reject': { english: "Reject", hinglish: "Reject", hindi: "अस्वीकार करें" },
});

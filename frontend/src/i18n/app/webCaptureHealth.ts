/** Screen text for the Leadhood Capture health card on the Web capture page. Every key starts with `webCaptureHealth.`. */
import { m } from './m';

export const MESSAGES = m({
  'webCaptureHealth.title': { english: "Extension health", hinglish: "Extension ki sehat", hindi: "एक्सटेंशन की सेहत" },
  'webCaptureHealth.intro': { english: "What Leadhood Capture reads and saves, whether each site still reads correctly, and which version each person runs.", hinglish: "Leadhood Capture kya padhta aur save karta hai, har site abhi sahi padhi ja rahi hai ya nahi, aur har vyakti kaunsa version chalata hai.", hindi: "Leadhood Capture क्या पढ़ता और सेव करता है, हर साइट अभी ठीक पढ़ी जा रही है या नहीं, और हर व्यक्ति कौन सा वर्ज़न चलाता है।" },
  'webCaptureHealth.brokenTitle': { english: "{site} stopped reading correctly", hinglish: "{site} ab sahi nahi padh raha", hindi: "{site} अब सही नहीं पढ़ रहा" },
  'webCaptureHealth.brokenBody': { english: "The site probably changed its page, so capture from it may save nothing. Leadhood has been told; the reader needs a fix.", hinglish: "Site ne shayad apna page badal diya, isliye isse capture kuch save nahi kar sakta. Leadhood ko bata diya gaya; reader ko fix chahiye.", hindi: "साइट ने शायद अपना पेज बदल दिया, इसलिए इससे कैप्चर कुछ सेव नहीं कर सकता। Leadhood को बता दिया गया; रीडर को सुधार चाहिए।" },
  'webCaptureHealth.updateTitle': { english: "Update the extension to {v}", hinglish: "Extension ko {v} par update karo", hindi: "एक्सटेंशन को {v} पर अपडेट करें" },
  'webCaptureHealth.blockedNote': { english: "versions below {min} cannot capture", hinglish: "{min} se purane versions capture nahi kar sakte", hindi: "{min} से पुराने वर्ज़न कैप्चर नहीं कर सकते" },
  'webCaptureHealth.noRuns': { english: "No capture sessions reported yet. They appear after someone saves from a directory or checks BuyLeads with the extension.", hinglish: "Abhi koi capture session report nahi hua. Extension se directory se save karne ya BuyLeads check karne ke baad dikhenge.", hindi: "अभी कोई कैप्चर सत्र रिपोर्ट नहीं हुआ। एक्सटेंशन से डायरेक्टरी से सेव करने या BuyLeads जाँचने के बाद दिखेंगे।" },
  'webCaptureHealth.ok': { english: "Reading", hinglish: "Padh raha", hindi: "पढ़ रहा है" },
  'webCaptureHealth.broken': { english: "Broken", hinglish: "Kharab", hindi: "खराब" },
  'webCaptureHealth.unknown': { english: "No data", hinglish: "Data nahi", hindi: "डेटा नहीं" },
  'webCaptureHealth.siteLine': { english: "{read} read, {saved} saved, last {last}", hinglish: "{read} padhe, {saved} save, aakhri {last}", hindi: "{read} पढ़े, {saved} सेव, आखिरी {last}" },
  'webCaptureHealth.recent': { english: "Recent sessions", hinglish: "Haal ke sessions", hindi: "हाल के सत्र" },
  'webCaptureHealth.runLine': { english: "{read} read, {saved} saved, {failed} failed", hinglish: "{read} padhe, {saved} save, {failed} fail", hindi: "{read} पढ़े, {saved} सेव, {failed} विफल" },
});

/** Screen text for Form data health (form page card + after a form save). Keys start with `webFormHealth.`. */
import { m } from './m';

export const MESSAGES = m({
  'webFormHealth.title': { english: "Data health", hinglish: "Data health", hindi: "डेटा की सेहत" },
  'webFormHealth.healthy': { english: "All {n} entries match today's questions.", hinglish: "Saari {n} entries aaj ke sawalon se match karti hain.", hindi: "सभी {n} एंट्री आज के सवालों से मेल खाती हैं।" },
  'webFormHealth.intro': { english: "After the form changed, some saved entries need a fix. Fix puts them right in one go; each entry keeps its old answers as a version.", hinglish: "Form badalne ke baad kuch purani entries ko theek karna hai. Fix ek baar mein sab sahi kar deta hai; har entry ke purane jawab version mein rehte hain.", hindi: "फ़ॉर्म बदलने के बाद कुछ पुरानी एंट्री ठीक करनी हैं। Fix एक बार में सब सही कर देता है; हर एंट्री के पुराने जवाब वर्ज़न में रहते हैं।" },
  'webFormHealth.oldVersion': { english: "{n} entries are on an older version of the questions (new questions don't show on them)", hinglish: "{n} entries sawalon ke purane version par hain (naye sawal unme nahi dikhte)", hindi: "{n} एंट्री सवालों के पुराने वर्ज़न पर हैं (नए सवाल उनमें नहीं दिखते)" },
  'webFormHealth.textNumbers': { english: "{n} number answers are saved as text", hinglish: "{n} number wale jawab text mein save hain", hindi: "{n} नंबर वाले जवाब टेक्स्ट में सेव हैं" },
  'webFormHealth.missingUnits': { english: "{n} numbers have no unit", hinglish: "{n} numbers ki unit nahi hai", hindi: "{n} नंबरों की यूनिट नहीं है" },
  'webFormHealth.notNumbers': { english: "{n} answers are text that is not a number — fix these by hand", hinglish: "{n} jawab aisa text hain jo number nahi hai — inhe haath se theek karo", hindi: "{n} जवाब ऐसा टेक्स्ट हैं जो नंबर नहीं है — इन्हें हाथ से ठीक करें" },
  'webFormHealth.orphans': { english: "Answers under questions the form no longer has", hinglish: "Un sawalon ke jawab jo ab form mein nahi hain", hindi: "उन सवालों के जवाब जो अब फ़ॉर्म में नहीं हैं" },
  'webFormHealth.orphanLine': { english: "{key}: {n} entries", hinglish: "{key}: {n} entries", hindi: "{key}: {n} एंट्री" },
  'webFormHealth.dropRemoved': { english: "Let these answers go and move those entries too", hinglish: "Ye jawab hata do aur un entries ko bhi naye form par le jao", hindi: "ये जवाब हटा दें और उन एंट्री को भी नए फ़ॉर्म पर ले जाएँ" },
  'webFormHealth.outliers': { english: "Numbers far off the usual — maybe the wrong unit", hinglish: "Aam se bahut alag numbers — shayad galat unit", hindi: "आम से बहुत अलग नंबर — शायद गलत यूनिट" },
  'webFormHealth.outlierLine': { english: "{label} · {question}: {value} {unit} (usual {usual}) → {fixed}", hinglish: "{label} · {question}: {value} {unit} (aam {usual}) → {fixed}", hindi: "{label} · {question}: {value} {unit} (आम {usual}) → {fixed}" },
  'webFormHealth.outlierHint': { english: "Tick the ones to divide; Fix changes only the ticked ones.", hinglish: "Jinhe divide karna hai unpe tick karo; Fix sirf tick wale badlega.", hindi: "जिन्हें भाग करना है उन पर टिक करें; Fix सिर्फ़ टिक वाले बदलेगा।" },
  'webFormHealth.fix': { english: "Fix {n} entries", hinglish: "{n} entries theek karo", hindi: "{n} एंट्री ठीक करें" },
  'webFormHealth.fixConfirm': { english: "This saves {n} entries again on today's questions. Their old answers stay as a version. Go ahead?", hinglish: "Ye {n} entries ko aaj ke sawalon par dobara save karega. Purane jawab version mein rahenge. Karein?", hindi: "यह {n} एंट्री को आज के सवालों पर फिर से सेव करेगा। पुराने जवाब वर्ज़न में रहेंगे। करें?" },
  'webFormHealth.fixed': { english: "{n} entries fixed", hinglish: "{n} entries theek ho gayi", hindi: "{n} एंट्री ठीक हो गईं" },
  'webFormHealth.skipped': { english: "{n} entries left for a hand fix", hinglish: "{n} entries haath se theek karni hongi", hindi: "{n} एंट्री हाथ से ठीक करनी होंगी" },
  'webFormHealth.afterSave': { english: "Form saved. {n} old entries are still on the earlier questions — check Data health on the form page to move them.", hinglish: "Form save ho gaya. {n} purani entries abhi purane sawalon par hain — unhe naye par le jaane ke liye form page par Data health dekho.", hindi: "फ़ॉर्म सेव हो गया। {n} पुरानी एंट्री अभी पुराने सवालों पर हैं — उन्हें नए पर ले जाने के लिए फ़ॉर्म पेज पर डेटा की सेहत देखें।" },
});

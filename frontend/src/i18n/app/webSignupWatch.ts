/**
 * System Console → Sales funnel → Sign-up onboarding card (app/admin/sales-funnel/page.tsx).
 * Every key starts with `webSignupWatch.`.
 */
import { m } from './m';

export const MESSAGES = m({
  "webSignupWatch.title": { english: "Sign-up onboarding", hinglish: "Sign-up onboarding", hindi: "साइन-अप ऑनबोर्डिंग" },
  "webSignupWatch.intro": { english: "Every sign-up lead shows the customer's setup progress (Onboarding card on the lead, checked every 15 minutes for sign-ups of the last 30 days). These rules tell the lead's agent when to call and what to say.", hinglish: "Har sign-up lead par customer ka setup progress dikhta hai (lead par Onboarding card, pichhle 30 din ke sign-ups ke liye har 15 minute check hota hai). Ye rules lead ke agent ko batate hain kab call karna hai aur kya bolna hai.", hindi: "हर साइन-अप लीड पर ग्राहक का सेटअप प्रोग्रेस दिखता है (लीड पर Onboarding कार्ड, पिछले 30 दिन के साइन-अप के लिए हर 15 मिनट जाँचा जाता है)। ये नियम लीड के एजेंट को बताते हैं कब कॉल करना है और क्या बोलना है।" },
  "webSignupWatch.taskSwitch": { english: "Open a follow-up task when a sign-up is stuck", hinglish: "Sign-up atak jaye to follow-up task kholo", hindi: "साइन-अप अटक जाए तो फ़ॉलो-अप टास्क खोलें" },
  "webSignupWatch.taskSwitchHelp": { english: "One open task per sign-up, for the lead's agent (else the default telecaller, else the workspace owner). Only while the trial runs and no plan is paid. When the owner moves to the next step, the old task closes and the next one opens.", hinglish: "Har sign-up ka ek hi khula task, lead ke agent ke liye (nahi to default telecaller, nahi to workspace owner). Sirf jab tak trial chal raha hai aur plan paid nahi hai. Owner agle step par jaaye to purana task band hota hai aur agla khulta hai.", hindi: "हर साइन-अप का एक ही खुला टास्क, लीड के एजेंट के लिए (नहीं तो डिफ़ॉल्ट टेलीकॉलर, नहीं तो वर्कस्पेस ओनर)। सिर्फ़ जब तक ट्रायल चल रहा है और प्लान नहीं लिया। ओनर अगले स्टेप पर जाए तो पुराना टास्क बंद होता है और अगला खुलता है।" },
  "webSignupWatch.stepsTitle": { english: "Where the owner is stuck (hours after sign-up)", hinglish: "Owner kahan atka hai (sign-up ke kitne ghante baad)", hindi: "ओनर कहाँ अटका है (साइन-अप के कितने घंटे बाद)" },
  "webSignupWatch.popupHours": { english: "Pop-up not finished", hinglish: "Pop-up adhoora", hindi: "पॉप-अप अधूरा" },
  "webSignupWatch.whatsappHours": { english: "WhatsApp not connected", hinglish: "WhatsApp connect nahi", hindi: "WhatsApp कनेक्ट नहीं" },
  "webSignupWatch.productsHours": { english: "No products", hinglish: "Products nahi", hindi: "प्रोडक्ट नहीं" },
  "webSignupWatch.trialEndHours": { english: "Trial ends within (hours), not paid", hinglish: "Trial itne ghante mein khatam, paid nahi", hindi: "ट्रायल इतने घंटे में खत्म, प्लान नहीं लिया" },
  "webSignupWatch.olderTitle": { english: "Sign-ups from before these step rules", hinglish: "In step rules se pehle ke sign-ups", hindi: "इन स्टेप नियमों से पहले के साइन-अप" },
  "webSignupWatch.stuckHours": { english: "Stuck after (hours without a new setup step)", hinglish: "Itne ghante naya setup step nahi to atka hua", hindi: "इतने घंटे नया सेटअप स्टेप नहीं तो अटका हुआ" },
  "webSignupWatch.trialEndingHours": { english: "Trial ending (hours left, not paid)", hinglish: "Trial khatam hone wala (bache ghante, paid nahi)", hindi: "ट्रायल खत्म होने वाला (बचे घंटे, प्लान नहीं लिया)" },
  "webSignupWatch.telecaller": { english: "Default telecaller", hinglish: "Default telecaller", hindi: "डिफ़ॉल्ट टेलीकॉलर" },
  "webSignupWatch.telecallerHelp": { english: "Gets the task when the sign-up lead has no agent. Empty = the workspace owner.", hinglish: "Jab sign-up lead ka koi agent nahi ho, task isko jaata hai. Khaali = workspace owner.", hindi: "जब साइन-अप लीड का कोई एजेंट न हो, टास्क इसे जाता है। खाली = वर्कस्पेस ओनर।" },
  "webSignupWatch.notesSwitch": { english: "Add a lead note on milestones", hinglish: "Milestones par lead note jodo", hindi: "माइलस्टोन पर लीड नोट जोड़ें" },
  "webSignupWatch.notesHelp": { english: "First setup step, WhatsApp connected, all required steps done, trial ending. One note each, never on every change.", hinglish: "Pehla setup step, WhatsApp connect, saare zaroori steps poore, trial khatam hone wala. Har ek ka ek note, har badlav par nahi.", hindi: "पहला सेटअप स्टेप, WhatsApp कनेक्ट, सारे ज़रूरी स्टेप पूरे, ट्रायल खत्म होने वाला। हर एक का एक नोट, हर बदलाव पर नहीं।" },
  "webSignupWatch.summarySwitch": { english: "Daily WhatsApp summary to the Leadhood owner", hinglish: "Leadhood owner ko roz WhatsApp summary", hindi: "Leadhood ओनर को रोज़ WhatsApp सारांश" },
  "webSignupWatch.summaryHelp": { english: "Yesterday's new sign-ups, how many finished the pop-up, connected WhatsApp and added products, and how many are stuck on each step. Sent from the Leadhood workspace's operations number to its owner's WhatsApp.", hinglish: "Kal ke naye sign-ups, kitno ne pop-up poora kiya, WhatsApp connect kiya aur products daale, aur kitne kis step par atke hain. Leadhood workspace ke operations number se owner ke WhatsApp par jaata hai.", hindi: "कल के नए साइन-अप, कितनों ने पॉप-अप पूरा किया, WhatsApp कनेक्ट किया और प्रोडक्ट डाले, और कितने किस स्टेप पर अटके हैं। Leadhood वर्कस्पेस के ऑपरेशंस नंबर से ओनर के WhatsApp पर जाता है।" },
  "webSignupWatch.summaryHour": { english: "Send at (hour, India time)", hinglish: "Kab bhejein (ghanta, India time)", hindi: "कब भेजें (घंटा, भारत समय)" },
  "webSignupWatch.save": { english: "Save", hinglish: "Save karo", hindi: "सेव करें" },
  "webSignupWatch.saved": { english: "Sign-up onboarding watch saved.", hinglish: "Sign-up onboarding watch save ho gaya.", hindi: "साइन-अप ऑनबोर्डिंग वॉच सेव हो गया।" },
});

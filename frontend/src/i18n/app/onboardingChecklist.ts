/**
 * Setup checklist v2 (new workspaces, round 3 onboarding): group names, owner-friendly step titles,
 * one "why it matters" line per step and the screen text. Step keys follow the backend
 * (`onboardingChecklist.steps.<id>.title` / `.why`, backend/src/modules/onboarding/checklist-v2.util.ts).
 * Every key starts with `onboardingChecklist.`.
 */
import { m } from './m';

export const MESSAGES = m({
  // ---- groups
  'onboardingChecklist.stage.basics': { english: "From your answers", hinglish: "Aapke jawabon se", hindi: "आपके जवाबों से" },
  'onboardingChecklist.stage.today': { english: "Today", hinglish: "Aaj", hindi: "आज" },
  'onboardingChecklist.stage.this_week': { english: "This week", hinglish: "Is hafte", hindi: "इस हफ़्ते" },
  'onboardingChecklist.stage.later': { english: "Later", hinglish: "Baad mein", hindi: "बाद में" },

  // ---- steps
  'onboardingChecklist.steps.business_questions.title': { english: "Finish your business questions", hinglish: "Business ke baaki sawaal poore karein", hindi: "बिज़नेस के बाक़ी सवाल पूरे करें" },
  'onboardingChecklist.steps.business_questions.why': { english: "A few sign-up questions are still open. Veda asks them in the setup chat, one at a time.", hinglish: "Sign-up ke kuch sawaal abhi baaki hain. Veda setup chat mein ek-ek karke poochhegi.", hindi: "साइन-अप के कुछ सवाल अभी बाक़ी हैं। Veda सेटअप चैट में एक-एक करके पूछेगी।" },
  'onboardingChecklist.steps.company_profile.title': { english: "Business name and time zone", hinglish: "Business ka naam aur time zone", hindi: "बिज़नेस का नाम और टाइम ज़ोन" },
  'onboardingChecklist.steps.company_profile.why': { english: "Customers and your team see this name, and reminders follow your clock.", hinglish: "Customers aur team yahi naam dekhte hain, aur reminders aapki ghadi ke hisaab se aate hain.", hindi: "ग्राहक और टीम यही नाम देखते हैं, और रिमाइंडर आपकी घड़ी के हिसाब से आते हैं।" },
  'onboardingChecklist.steps.business_identity.title': { english: "What you sell and to whom", hinglish: "Aap kya bechte ho aur kisko", hindi: "आप क्या बेचते हैं और किसे" },
  'onboardingChecklist.steps.business_identity.why': { english: "The AI salesperson talks about your business the right way.", hinglish: "AI salesperson aapke business ke baare mein sahi baat karta hai.", hindi: "AI सेल्सपर्सन आपके बिज़नेस के बारे में सही बात करता है।" },
  'onboardingChecklist.steps.ai_salesperson.title': { english: "How your AI salesperson replies", hinglish: "Aapka AI salesperson kaise reply kare", hindi: "आपका AI सेल्सपर्सन कैसे जवाब दे" },
  'onboardingChecklist.steps.ai_salesperson.why': { english: "It replies the way you would: your rules, your prices, your limits.", hinglish: "Woh waise hi reply karta hai jaise aap karte: aapke rules, aapke rate, aapki limit.", hindi: "वह वैसे ही जवाब देता है जैसे आप देते: आपके नियम, आपके रेट, आपकी सीमा।" },
  'onboardingChecklist.steps.pipeline.title': { english: "Steps a customer goes through", hinglish: "Customer kin steps se guzarta hai", hindi: "ग्राहक किन चरणों से गुज़रता है" },
  'onboardingChecklist.steps.pipeline.why': { english: "See at a glance who is new, who got a price and who bought.", hinglish: "Ek nazar mein dikhe kaun naya hai, kisko rate gaya aur kisne kharida.", hindi: "एक नज़र में दिखे कौन नया है, किसे रेट गया और किसने ख़रीदा।" },
  'onboardingChecklist.steps.whatsapp_connected.title': { english: "Connect your WhatsApp", hinglish: "Apna WhatsApp jodo", hindi: "अपना WhatsApp जोड़ें" },
  'onboardingChecklist.steps.whatsapp_connected.why': { english: "Customer chats come in here and the AI starts replying.", hinglish: "Customers ki chats yahan aati hain aur AI reply karna shuru kar deta hai.", hindi: "ग्राहकों की चैट यहाँ आती हैं और AI जवाब देना शुरू कर देता है।" },
  'onboardingChecklist.steps.products.title': { english: "Add your products", hinglish: "Apne products daalo", hindi: "अपने प्रोडक्ट डालें" },
  'onboardingChecklist.steps.products.why': { english: "The AI can send the right item, photo and price on chat.", hinglish: "AI chat par sahi item, photo aur rate bhej sakta hai.", hindi: "AI चैट पर सही आइटम, फ़ोटो और रेट भेज सकता है।" },
  'onboardingChecklist.steps.invite_team.title': { english: "Add your team", hinglish: "Apni team jodo", hindi: "अपनी टीम जोड़ें" },
  'onboardingChecklist.steps.invite_team.why': { english: "Each person gets their own customers and reminders.", hinglish: "Har insaan ko apne customers aur reminders milte hain.", hindi: "हर व्यक्ति को अपने ग्राहक और रिमाइंडर मिलते हैं।" },
  'onboardingChecklist.steps.lead_sources.title': { english: "Get enquiries in by themselves", hinglish: "Enquiries apne aap aayein", hindi: "पूछताछ अपने आप आएँ" },
  'onboardingChecklist.steps.lead_sources.why': { english: "IndiaMART and Facebook enquiries reach you without copy-paste.", hinglish: "IndiaMART aur Facebook ki enquiries bina copy-paste ke aap tak pahunchti hain.", hindi: "IndiaMART और Facebook की पूछताछ बिना कॉपी-पेस्ट के आप तक पहुँचती है।" },
  'onboardingChecklist.steps.import_leads.title': { english: "Bring in your old customers", hinglish: "Apne purane customers laao", hindi: "अपने पुराने ग्राहक लाएँ" },
  'onboardingChecklist.steps.import_leads.why': { english: "Customers from Excel or your phone get reminders and offers too.", hinglish: "Excel ya phone wale customers ko bhi reminders aur offers milte hain.", hindi: "Excel या फ़ोन वाले ग्राहकों को भी रिमाइंडर और ऑफ़र मिलते हैं।" },
  'onboardingChecklist.steps.followups.title': { english: "Follow-up reminders", hinglish: "Follow-up reminders", hindi: "फ़ॉलो-अप रिमाइंडर" },
  'onboardingChecklist.steps.followups.why': { english: "No customer is forgotten: messages and reminders go out on time.", hinglish: "Koi customer bhoola nahi jaata: messages aur reminders time par jaate hain.", hindi: "कोई ग्राहक भुलाया नहीं जाता: मैसेज और रिमाइंडर समय पर जाते हैं।" },
  'onboardingChecklist.steps.escalations.title': { english: "When your team should step in", hinglish: "Team ko kab beech mein aana hai", hindi: "टीम को कब बीच में आना है" },
  'onboardingChecklist.steps.escalations.why': { english: "Big or tricky chats reach the right person quickly.", hinglish: "Badi ya mushkil chats jaldi sahi insaan tak pahunchti hain.", hindi: "बड़ी या मुश्किल चैट जल्दी सही व्यक्ति तक पहुँचती हैं।" },
  'onboardingChecklist.steps.ai_training.title': { english: "Teach the AI your selling points", hinglish: "AI ko apni khoobiyan sikhao", hindi: "AI को अपनी ख़ूबियाँ सिखाएँ" },
  'onboardingChecklist.steps.ai_training.why': { english: "Happy-customer stories, offers and brochures help the AI close sales.", hinglish: "Khush customers ki baatein, offers aur brochures se AI sale pakki karta hai.", hindi: "ख़ुश ग्राहकों की बातें, ऑफ़र और ब्रोशर से AI बिक्री पक्की करता है।" },
  'onboardingChecklist.steps.operations.title': { english: "Track work and orders", hinglish: "Kaam aur orders ka hisaab rakho", hindi: "काम और ऑर्डर का हिसाब रखें" },
  'onboardingChecklist.steps.operations.why': { english: "See where each order or job is stuck, without phone calls.", hinglish: "Bina phone kiye dekho kaunsa order ya kaam kahan atka hai.", hindi: "बिना फ़ोन किए देखें कौन सा ऑर्डर या काम कहाँ अटका है।" },
  'onboardingChecklist.steps.social_media.title': { english: "Connect social media", hinglish: "Social media jodo", hindi: "सोशल मीडिया जोड़ें" },
  'onboardingChecklist.steps.social_media.why': { english: "Plan and post on Facebook, Instagram and YouTube from one place.", hinglish: "Facebook, Instagram aur YouTube par ek hi jagah se post banao aur daalo.", hindi: "Facebook, Instagram और YouTube पर एक ही जगह से पोस्ट बनाएँ और डालें।" },
  'onboardingChecklist.steps.mcp_connected.title': { english: "Connect your own AI helper (optional)", hinglish: "Apna AI helper jodo (zaroori nahi)", hindi: "अपना AI सहायक जोड़ें (ज़रूरी नहीं)" },
  'onboardingChecklist.steps.mcp_connected.why': { english: "Claude or ChatGPT can finish the rest of the setup with you in a chat.", hinglish: "Claude ya ChatGPT chat mein aapke saath baaki setup poora kar sakta hai.", hindi: "Claude या ChatGPT चैट में आपके साथ बाकी सेटअप पूरा कर सकता है।" },
  'onboardingChecklist.steps.ai_key.title': { english: "Use your own AI key (optional)", hinglish: "Apni AI key lagao (zaroori nahi)", hindi: "अपनी AI key लगाएँ (ज़रूरी नहीं)" },
  'onboardingChecklist.steps.ai_key.why': { english: "Only if you want to pay the AI company yourself.", hinglish: "Sirf tab, jab aap AI company ko khud paise dena chahte ho.", hindi: "सिर्फ़ तब, जब आप AI कंपनी को ख़ुद पैसे देना चाहते हों।" },

  // ---- screen
  'onboardingChecklist.title': { english: "Set up Leadhood step by step", hinglish: "Leadhood ko step by step set karo", hindi: "Leadhood को कदम दर कदम सेट करें" },
  'onboardingChecklist.subtitle': { english: "Ticks appear by themselves as things get done. Start with Today.", hinglish: "Kaam hote hi tick apne aap lag jaata hai. Aaj wale se shuru karo.", hindi: "काम होते ही टिक अपने आप लग जाता है। आज वाले से शुरू करें।" },
  'onboardingChecklist.minutes': { english: "About {n} min", hinglish: "Lagbhag {n} min", hindi: "लगभग {n} मिनट" },
  'onboardingChecklist.minutesLeft': { english: "{n} min left", hinglish: "{n} min baaki", hindi: "{n} मिनट बाकी" },
  'onboardingChecklist.groupProgress': { english: "{n} of {total} done", hinglish: "{total} mein se {n} ho gaye", hindi: "{total} में से {n} हो गए" },
  'onboardingChecklist.groupDone': { english: "All done here", hinglish: "Yahan sab ho gaya", hindi: "यहाँ सब हो गया" },
  'onboardingChecklist.doIt': { english: "Do it", hinglish: "Abhi karo", hindi: "अभी करें" },
  'onboardingChecklist.change': { english: "Change", hinglish: "Badlo", hindi: "बदलें" },
  'onboardingChecklist.notNeeded': { english: "Not needed", hinglish: "Zaroorat nahi", hindi: "ज़रूरत नहीं" },
  'onboardingChecklist.trial.waiting': { english: "Your free trial starts when you connect WhatsApp or Instagram.", hinglish: "Aapka free trial WhatsApp ya Instagram jodne par shuru hoga.", hindi: "आपका फ़्री ट्रायल WhatsApp या Instagram जोड़ने पर शुरू होगा।" },
  'onboardingChecklist.trial.waitingDays': { english: "Your {n}-day free trial starts when you connect WhatsApp or Instagram.", hinglish: "Aapka {n} din ka free trial WhatsApp ya Instagram jodne par shuru hoga.", hindi: "आपका {n} दिन का फ़्री ट्रायल WhatsApp या Instagram जोड़ने पर शुरू होगा।" },
  'onboardingChecklist.trial.running': { english: "Free trial: {n} days left.", hinglish: "Free trial: {n} din baaki.", hindi: "फ़्री ट्रायल: {n} दिन बाकी।" },
  'onboardingChecklist.trial.lastDay': { english: "Free trial: today is the last day.", hinglish: "Free trial: aaj aakhri din hai.", hindi: "फ़्री ट्रायल: आज आख़िरी दिन है।" },
  'onboardingChecklist.trial.ended': { english: "Your free trial has ended. Pick a plan to keep going.", hinglish: "Aapka free trial khatam ho gaya. Aage chalane ke liye plan chuno.", hindi: "आपका फ़्री ट्रायल ख़त्म हो गया। आगे चलाने के लिए प्लान चुनें।" },
  'onboardingChecklist.aiCredits': { english: "AI replies run on Leadhood AI credits. Nothing to set up.", hinglish: "AI replies Leadhood ke AI credits se chalte hain. Kuch set nahi karna.", hindi: "AI जवाब Leadhood के AI क्रेडिट से चलते हैं। कुछ सेट नहीं करना।" },
});

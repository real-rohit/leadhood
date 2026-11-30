/**
 * Video Studio credits (PRD v2.1): the header meter and its breakdown, the run line in the preview
 * (place in the queue, real % of the render) and the studio chat's "log in again" card.
 * Every key starts with `webStudioCredits.`.
 */
import { m } from './m';

export const MESSAGES = m({
  // ---- header meter (FR-08) ----
  'webStudioCredits.meter.aria': { english: "Credits for this video", hinglish: "Is video ke credits", hindi: "इस वीडियो के क्रेडिट" },
  'webStudioCredits.meter.label': { english: "This video: ~{est} cr · Balance {balance}", hinglish: "Ye video: ~{est} cr · Balance {balance}", hindi: "यह वीडियो: ~{est} cr · बैलेंस {balance}" },
  'webStudioCredits.cr': { english: "{n} cr", hinglish: "{n} cr", hindi: "{n} cr" },
  'webStudioCredits.breakdown.title': { english: "What this video costs", hinglish: "Is video ka kharcha", hindi: "इस वीडियो का खर्च" },
  'webStudioCredits.line.ai_video': { english: "AI video clips ({n})", hinglish: "AI video clips ({n})", hindi: "AI वीडियो क्लिप ({n})" },
  'webStudioCredits.line.ai_image': { english: "AI pictures ({n})", hinglish: "AI pictures ({n})", hindi: "AI तस्वीरें ({n})" },
  'webStudioCredits.line.voice': { english: "AI voice ({n} letters)", hinglish: "AI awaaz ({n} akshar)", hindi: "AI आवाज़ ({n} अक्षर)" },
  'webStudioCredits.breakdown.free': { english: "Nothing paid is planned: this edit is free.", hinglish: "Koi paid cheez nahi hai: ye edit free hai.", hindi: "कुछ भी पैसे वाला नहीं है: यह एडिट मुफ़्त है।" },
  'webStudioCredits.breakdown.total': { english: "Total", hinglish: "Total", hindi: "कुल" },
  'webStudioCredits.breakdown.onlyAfterYes': { english: "Credits are taken only after you confirm. If a step fails, they come back by themselves.", hinglish: "Credits tabhi katenge jab aap haan bolenge. Koi step fail hua to credits apne aap wapas aa jayenge.", hindi: "क्रेडिट तभी कटेंगे जब आप हाँ कहेंगे। कोई स्टेप फ़ेल हुआ तो क्रेडिट अपने आप वापस आ जाएँगे।" },
  'webStudioCredits.breakdown.balance': { english: "Your balance", hinglish: "Aapka balance", hindi: "आपका बैलेंस" },
  'webStudioCredits.expiring': { english: "{n} credits expire on {date}", hinglish: "{n} credits {date} ko khatam ho jayenge", hindi: "{n} क्रेडिट {date} को ख़त्म हो जाएँगे" },
  'webStudioCredits.runs.title': { english: "Runs of this video", hinglish: "Is video ke runs", hindi: "इस वीडियो के रन" },
  'webStudioCredits.runs.estimate': { english: "~{n} cr", hinglish: "~{n} cr", hindi: "~{n} cr" },
  'webStudioCredits.runs.actual': { english: "~{est} shown · {n} used", hinglish: "~{est} bataya · {n} laga", hindi: "~{est} बताया · {n} लगा" },
  'webStudioCredits.runs.refunded': { english: "{n} credits given back", hinglish: "{n} credits wapas mil gaye", hindi: "{n} क्रेडिट वापस मिल गए" },
  'webStudioCredits.kind.process': { english: "AI edit", hinglish: "AI edit", hindi: "AI एडिट" },
  'webStudioCredits.kind.render': { english: "Render", hinglish: "Render", hindi: "रेंडर" },
  'webStudioCredits.kind.clip': { english: "Scene clip", hinglish: "Scene clip", hindi: "सीन क्लिप" },
  'webStudioCredits.kind.translation': { english: "Translation", hinglish: "Translation", hindi: "अनुवाद" },
  'webStudioCredits.status.queued': { english: "In line", hinglish: "Line mein", hindi: "लाइन में" },
  'webStudioCredits.status.running': { english: "Running", hinglish: "Chal raha hai", hindi: "चल रहा है" },
  'webStudioCredits.status.done': { english: "Done", hinglish: "Ho gaya", hindi: "हो गया" },
  'webStudioCredits.status.failed': { english: "Failed", hinglish: "Fail hua", hindi: "फ़ेल हुआ" },
  'webStudioCredits.status.cancelled': { english: "Cancelled", hinglish: "Cancel kiya", hindi: "रद्द किया" },
  // ---- queue (FR-27) ----
  'webStudioCredits.queue.position': { english: "In line: #{n}", hinglish: "Line mein: #{n}", hindi: "लाइन में: #{n}" },
  'webStudioCredits.queue.waiting': { english: "Waiting in line", hinglish: "Line mein wait kar raha hai", hindi: "लाइन में इंतज़ार" },
  'webStudioCredits.queue.note': { english: "Other videos are being made first. Nothing failed: it starts by itself.", hinglish: "Pehle doosre videos ban rahe hain. Kuch fail nahi hua: apne aap shuru hoga.", hindi: "पहले दूसरे वीडियो बन रहे हैं। कुछ फ़ेल नहीं हुआ: अपने आप शुरू होगा।" },
  'webStudioCredits.queue.cancel': { english: "Cancel (credits back)", hinglish: "Cancel karo (credits wapas)", hindi: "रद्द करें (क्रेडिट वापस)" },
  'webStudioCredits.queue.cancelled': { english: "Cancelled. Your credits are back.", hinglish: "Cancel ho gaya. Aapke credits wapas aa gaye.", hindi: "रद्द हो गया। आपके क्रेडिट वापस आ गए।" },
  // ---- real progress (FR-02) ----
  'webStudioCredits.progress.render': { english: "Making your video: {n}%", hinglish: "Video ban raha hai: {n}%", hindi: "वीडियो बन रहा है: {n}%" },
  'webStudioCredits.progress.edit': { english: "AI edit: {n}%", hinglish: "AI edit: {n}%", hindi: "AI एडिट: {n}%" },
  'webStudioCredits.stage.preparing': { english: "Getting the clips ready", hinglish: "Clips taiyaar ho rahe hain", hindi: "क्लिप तैयार हो रहे हैं" },
  'webStudioCredits.stage.rendering': { english: "Putting the video together", hinglish: "Video jod rahe hain", hindi: "वीडियो जोड़ रहे हैं" },
  'webStudioCredits.stage.saving': { english: "Saving the video", hinglish: "Video save ho raha hai", hindi: "वीडियो सेव हो रहा है" },
  // ---- studio chat session (FR-01) ----
  'webStudioCredits.agent.failed': { english: "The message did not go through. Try again.", hinglish: "Message nahi gaya. Dobara try karo.", hindi: "संदेश नहीं गया। फिर से कोशिश करें।" },
  'webStudioCredits.agent.loginTitle': { english: "Please log in again", hinglish: "Dobara login karo", hindi: "फिर से लॉग इन करें" },
  'webStudioCredits.agent.loginBody': { english: "Your session ended. Log in again and the chat continues where it stopped.", hinglish: "Aapka session khatam ho gaya. Dobara login karo, chat wahin se chalegi.", hindi: "आपका सेशन ख़त्म हो गया। फिर से लॉग इन करें, चैट वहीं से चलेगी।" },
  'webStudioCredits.agent.loginButton': { english: "Log in again", hinglish: "Dobara login karo", hindi: "फिर से लॉग इन करें" },
});

/**
 * Customer file (chat brain v3 P5): the lead page card, the inbox side panel and the phone chat card.
 * Every key starts with `webCustomerFile.`.
 */
import { m } from './m';

export const MESSAGES = m({
  'webCustomerFile.title': { english: "Customer file", hinglish: "Customer file", hindi: "ग्राहक फ़ाइल" },
  'webCustomerFile.unavailable': { english: "The customer file could not be loaded.", hinglish: "Customer file load nahi ho payi.", hindi: "ग्राहक फ़ाइल लोड नहीं हो सकी।" },
  'webCustomerFile.offNote': { english: "The AI does not read this file yet. Turn it on in Settings → AI memory.", hinglish: "AI abhi yeh file nahi padhta. Settings → AI memory mein on karo.", hindi: "AI अभी यह फ़ाइल नहीं पढ़ता। सेटिंग → AI मेमोरी में चालू करें।" },
  'webCustomerFile.lastState': { english: "Buyer's mind", hinglish: "Customer ka mann", hindi: "ग्राहक का मन" },
  'webCustomerFile.mindEmpty': { english: "Not read yet. It is filled in after the chat goes quiet.", hinglish: "Abhi padha nahi gaya. Chat shaant hone ke baad bharta hai.", hindi: "अभी पढ़ा नहीं गया। चैट शांत होने के बाद भरता है।" },
  'webCustomerFile.refresh': { english: "Read the chat again", hinglish: "Chat dobara padho", hindi: "चैट दोबारा पढ़ें" },
  'webCustomerFile.refreshHelp': { english: "Read the chat again now (one small AI call)", hinglish: "Abhi chat dobara padho (ek chhota AI call)", hindi: "अभी चैट दोबारा पढ़ें (एक छोटा AI कॉल)" },
  'webCustomerFile.refreshFailed': { english: "Could not read the chat", hinglish: "Chat padh nahi paya", hindi: "चैट नहीं पढ़ सके" },
  'webCustomerFile.dealSoFar': { english: "Deal so far", hinglish: "Ab tak ki deal", hindi: "अब तक की डील" },
  'webCustomerFile.factsEmpty': { english: "Nothing saved about this customer yet.", hinglish: "Is customer ke baare mein abhi kuch save nahi hai.", hindi: "इस ग्राहक के बारे में अभी कुछ सहेजा नहीं गया।" },
  'webCustomerFile.addFact': { english: "Add a note", hinglish: "Note jodo", hindi: "नोट जोड़ें" },
  'webCustomerFile.addPlaceholder': { english: "For example: Architect is Mr Rao", hinglish: "Jaise: Architect Mr Rao hain", hindi: "जैसे: आर्किटेक्ट श्री राव हैं" },
  'webCustomerFile.edit': { english: "Edit", hinglish: "Edit karo", hindi: "बदलें" },
  'webCustomerFile.confirm': { english: "Mark as checked", hinglish: "Sahi hai, check kiya", hindi: "जाँचा हुआ मानें" },
  'webCustomerFile.markWrong': { english: "Mark wrong", hinglish: "Galat hai", hindi: "गलत बताएँ" },
  'webCustomerFile.cancel': { english: "Cancel", hinglish: "Cancel", hindi: "रद्द करें" },
  'webCustomerFile.factActions': { english: "Fact actions", hinglish: "Fact ke options", hindi: "जानकारी के विकल्प" },
  'webCustomerFile.saveFailed': { english: "Could not save", hinglish: "Save nahi hua", hindi: "सहेजा नहीं जा सका" },
  'webCustomerFile.usedTimes': { english: "used in {n} replies", hinglish: "{n} replies mein use hua", hindi: "{n} जवाबों में इस्तेमाल" },
  'webCustomerFile.whatAiReads': { english: "What the AI reads (about {n} tokens)", hinglish: "AI kya padhta hai (lagbhag {n} tokens)", hindi: "AI क्या पढ़ता है (लगभग {n} टोकन)" },

  // ---- how sure a line is
  'webCustomerFile.class.verified': { english: "Checked", hinglish: "Check kiya hua", hindi: "जाँचा हुआ" },
  'webCustomerFile.class.stated': { english: "Customer said", hinglish: "Customer ne kaha", hindi: "ग्राहक ने कहा" },
  'webCustomerFile.class.inferred': { english: "AI guess", hinglish: "AI ka andaaza", hindi: "AI का अनुमान" },
  'webCustomerFile.class.statistical': { english: "Pattern", hinglish: "Pattern", hindi: "पैटर्न" },
  'webCustomerFile.standing.stated': { english: "Customer said", hinglish: "Customer ne kaha", hindi: "ग्राहक ने कहा" },
  'webCustomerFile.standing.inferred': { english: "AI guess", hinglish: "AI ka andaaza", hindi: "AI का अनुमान" },
  'webCustomerFile.standing.confirmed': { english: "Checked by team", hinglish: "Team ne check kiya", hindi: "टीम ने जाँचा" },

  // ---- where it came from
  'webCustomerFile.source.customer': { english: "From the customer", hinglish: "Customer se", hindi: "ग्राहक से" },
  'webCustomerFile.source.owner': { english: "Added by owner", hinglish: "Owner ne joda", hindi: "मालिक ने जोड़ा" },
  'webCustomerFile.source.staff': { english: "Added by team", hinglish: "Team ne joda", hindi: "टीम ने जोड़ा" },
  'webCustomerFile.source.system': { english: "From a record", hinglish: "Record se", hindi: "रिकॉर्ड से" },
  'webCustomerFile.source.vendor': { english: "From the vendor", hinglish: "Vendor se", hindi: "विक्रेता से" },
  'webCustomerFile.source.self': { english: "Worked out by AI", hinglish: "AI ne nikala", hindi: "AI ने निकाला" },

  // ---- sections
  'webCustomerFile.topic.identity': { english: "Who they are", hinglish: "Kaun hain", hindi: "कौन हैं" },
  'webCustomerFile.topic.project': { english: "Project", hinglish: "Project", hindi: "प्रोजेक्ट" },
  'webCustomerFile.topic.taste': { english: "Taste", hinglish: "Pasand", hindi: "पसंद" },
  'webCustomerFile.topic.shown': { english: "Shown and liked", hinglish: "Dikhaya aur pasand aaya", hindi: "दिखाया और पसंद आया" },
  'webCustomerFile.topic.objection': { english: "Open objections", hinglish: "Baaki aapattiyan", hindi: "बाकी आपत्तियाँ" },
  'webCustomerFile.topic.promise': { english: "Promises we made", hinglish: "Humare vaade", hindi: "हमारे वादे" },
  'webCustomerFile.topic.relationship': { english: "Personal", hinglish: "Personal baatein", hindi: "निजी बातें" },
  'webCustomerFile.topic.state': { english: "Last state", hinglish: "Aakhri haalat", hindi: "आखिरी स्थिति" },
  'webCustomerFile.topic.other': { english: "Other notes", hinglish: "Baaki notes", hindi: "अन्य नोट" },

  // ---- buyer-mind fields
  'webCustomerFile.mind.need': { english: "Need", hinglish: "Zaroorat", hindi: "ज़रूरत" },
  'webCustomerFile.mind.taste': { english: "Taste", hinglish: "Pasand", hindi: "पसंद" },
  'webCustomerFile.mind.budgetSignal': { english: "Budget signal", hinglish: "Budget ka ishaara", hindi: "बजट का संकेत" },
  'webCustomerFile.mind.decisionMaker': { english: "Who decides", hinglish: "Faisla kaun karega", hindi: "फ़ैसला कौन करेगा" },
  'webCustomerFile.mind.timeline': { english: "Timeline", hinglish: "Kab tak", hindi: "कब तक" },
  'webCustomerFile.mind.liveObjections': { english: "Live objections", hinglish: "Abhi ki aapattiyan", hindi: "अभी की आपत्तियाँ" },
  'webCustomerFile.mind.hiddenConcern': { english: "Hidden worry", hinglish: "Chhupi chinta", hindi: "छुपी चिंता" },
  'webCustomerFile.mind.temperature': { english: "How keen", hinglish: "Kitna interested", hindi: "कितनी रुचि" },
  'webCustomerFile.mind.trust': { english: "Trust", hinglish: "Bharosa", hindi: "भरोसा" },
  'webCustomerFile.mind.nextSmallYes': { english: "Next small yes", hinglish: "Agla chhota haan", hindi: "अगली छोटी हाँ" },
});

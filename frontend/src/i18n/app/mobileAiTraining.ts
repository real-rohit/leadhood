/**
 * Phone screens for teaching and governing the sales AI (chat brain v3 P11): "This reply was wrong"
 * in the chat, Tell your AI something, the hand-over alert, the morning list call button and the
 * roll-back button. Most words come from webAiTraining.ts (same as the web page). Every key starts
 * with `mobileAiTraining.`.
 */
import { m } from './m';

export const MESSAGES = m({
  'mobileAiTraining.wrongReply': { english: "This reply was wrong", hinglish: "Yeh reply galat tha", hindi: "यह जवाब गलत था" },
  'mobileAiTraining.wrongReplySub': { english: "Tell the AI what it should have said", hinglish: "AI ko batao kya bolna chahiye tha", hindi: "AI को बताएँ कि उसे क्या कहना चाहिए था" },
  'mobileAiTraining.fixTitle': { english: "Fix this AI reply", hinglish: "Is AI reply ko theek karo", hindi: "इस AI जवाब को ठीक करें" },
  'mobileAiTraining.shouldHaveSaid': { english: "What should it have said?", hinglish: "Use kya bolna chahiye tha?", hindi: "उसे क्या कहना चाहिए था?" },
  'mobileAiTraining.shouldHaveSaidHint': { english: "Write or dictate the better reply", hinglish: "Behtar reply likho ya bolo", hindi: "बेहतर जवाब लिखें या बोलें" },
  'mobileAiTraining.why': { english: "Why? What was wrong (optional)", hinglish: "Kyun? Kya galat tha (optional)", hindi: "क्यों? क्या गलत था (वैकल्पिक)" },
  'mobileAiTraining.dictate': { english: "Speak instead of typing", hinglish: "Type karne ki jagah bolo", hindi: "टाइप करने की जगह बोलें" },
  'mobileAiTraining.stopDictate': { english: "Stop listening", hinglish: "Sunna band karo", hindi: "सुनना बंद करें" },
  'mobileAiTraining.noMic': { english: "Voice typing is not available on this phone. Use the keyboard's mic or type.", hinglish: "Is phone par voice typing nahi hai. Keyboard ka mic use karo ya type karo.", hindi: "इस फ़ोन पर वॉइस टाइपिंग उपलब्ध नहीं है। कीबोर्ड का माइक इस्तेमाल करें या टाइप करें।" },
  'mobileAiTraining.needWords': { english: "Write something first.", hinglish: "Pehle kuch likho.", hindi: "पहले कुछ लिखें।" },
  'mobileAiTraining.agentNote': { english: "You suggest it; the AI uses it only after it is approved.", hinglish: "Aap suggest karte ho; approve hone ke baad hi AI ise use karega.", hindi: "आप सुझाव देते हैं; मंज़ूरी के बाद ही AI इसे इस्तेमाल करेगा।" },
  'mobileAiTraining.tellTitle': { english: "Tell your AI something", hinglish: "Apne AI ko kuch batao", hindi: "अपने AI को कुछ बताएँ" },
  'mobileAiTraining.tellSub': { english: "A fact, how to talk, or a mistake to avoid. Type or speak.", hinglish: "Koi fact, kaise baat kare, ya kaunsi galti na kare. Likho ya bolo.", hindi: "कोई तथ्य, कैसे बात करे, या कौन सी गलती न करे। लिखें या बोलें।" },
  'mobileAiTraining.evidenceCount': { english: "{n} pieces of evidence", hinglish: "{n} saboot", hindi: "{n} सबूत" },
  'mobileAiTraining.noEvidence': { english: "No evidence attached", hinglish: "Koi saboot nahi juda", hindi: "कोई सबूत नहीं जुड़ा" },
  'mobileAiTraining.rollbackPrevious': { english: "Roll back to the previous version ({n})", hinglish: "Pichle version ({n}) par wapas jao", hindi: "पिछले संस्करण ({n}) पर वापस जाएँ" },
  'mobileAiTraining.noPrevious': { english: "There is no earlier version to go back to.", hinglish: "Wapas jaane ke liye koi purana version nahi hai.", hindi: "वापस जाने के लिए कोई पुराना संस्करण नहीं है।" },
  'mobileAiTraining.rolledBack': { english: "Done. Version {n} answers every chat now.", hinglish: "Ho gaya. Ab version {n} har chat ka jawab deta hai.", hindi: "हो गया। अब संस्करण {n} हर चैट का जवाब देता है।" },
  'mobileAiTraining.call': { english: "Call", hinglish: "Call karo", hindi: "कॉल करें" },
  'mobileAiTraining.handover.title': { english: "The AI handed this chat to you", hinglish: "AI ne yeh chat aapko di hai", hindi: "AI ने यह चैट आपको सौंपी है" },
  'mobileAiTraining.handover.offeredNone': { english: "Offered: list price {list}, no discount given.", hinglish: "Offer: list price {list}, koi discount nahi diya.", hindi: "ऑफ़र: सूची मूल्य {list}, कोई छूट नहीं दी।" },
  'mobileAiTraining.handover.offered': { english: "Offered: list {list}, then {offers} ({pct}% off).", hinglish: "Offer: list {list}, phir {offers} ({pct}% off).", hindi: "ऑफ़र: सूची {list}, फिर {offers} ({pct}% छूट)।" },
  'mobileAiTraining.handover.wants': { english: "Customer wants: {price} ({pct}% off).", hinglish: "Customer chahta hai: {price} ({pct}% off).", hindi: "ग्राहक चाहता है: {price} ({pct}% छूट)।" },
  'mobileAiTraining.handover.wantsNone': { english: "Customer wants: a bigger discount, no number given.", hinglish: "Customer chahta hai: zyada discount, koi number nahi bataya.", hindi: "ग्राहक चाहता है: ज़्यादा छूट, कोई संख्या नहीं बताई।" },
  'mobileAiTraining.handover.gap': { english: "Gap: {gap} below our last price; the AI may go down to {lowest}.", hinglish: "Gap: hamare last price se {gap} kam; AI {lowest} tak ja sakta hai.", hindi: "अंतर: हमारी आखिरी कीमत से {gap} कम; AI {lowest} तक जा सकता है।" },
  'mobileAiTraining.handover.gapNoLimit': { english: "Gap: {gap} below our last price.", hinglish: "Gap: hamare last price se {gap} kam.", hindi: "अंतर: हमारी आखिरी कीमत से {gap} कम।" },
  'mobileAiTraining.handover.gapUnknown': { english: "Gap: unknown; the AI may go down to {lowest}.", hinglish: "Gap: pata nahi; AI {lowest} tak ja sakta hai.", hindi: "अंतर: पता नहीं; AI {lowest} तक जा सकता है।" },
  'mobileAiTraining.handover.gapUnknownNoLimit': { english: "Gap: unknown.", hinglish: "Gap: pata nahi.", hindi: "अंतर: पता नहीं।" },
  'mobileAiTraining.handover.noPriceTalk': { english: "No price talk is recorded for this customer.", hinglish: "Is customer ke saath price ki baat record nahi hai.", hindi: "इस ग्राहक के साथ कीमत की बात दर्ज नहीं है।" },
  'mobileAiTraining.handover.dontReask': { english: "Read this before you reply, so the customer is not asked again.", hinglish: "Reply se pehle yeh padho, taaki customer se dobara na poochna pade.", hindi: "जवाब देने से पहले यह पढ़ें, ताकि ग्राहक से दोबारा न पूछना पड़े।" },
});

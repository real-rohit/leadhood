/** Screen text for the chat-first Video Studio and its agent Chitra (web). Every key starts with `webStudioAgent.`. `{name}` is the agent's name. */
import { m } from './m';

export const MESSAGES = m({
  // ---------------- Start box ----------------
  'webStudioAgent.start.subtitle': { english: "Tell {name}, your video director, what you want. {name} writes the script, plans the scenes and makes the video; change anything later just by asking.", hinglish: "Apne video director {name} ko batayein kya chahiye. {name} script likhega, scenes plan karega aur video banayega; baad mein kuch bhi badalna ho to bas bol dijiye.", hindi: "अपने वीडियो डायरेक्टर {name} को बताएँ क्या चाहिए। {name} स्क्रिप्ट लिखेगा, सीन तय करेगा और वीडियो बनाएगा; बाद में कुछ भी बदलना हो तो बस कह दीजिए।" },
  'webStudioAgent.start.submit': { english: "Start with {name}", hinglish: "{name} ke saath shuru karein", hindi: "{name} के साथ शुरू करें" },

  // ---------------- Character states ----------------
  'webStudioAgent.state.idle': { english: "Your video director. Ask for any change.", hinglish: "Aapka video director. Koi bhi badlav maangiye.", hindi: "आपका वीडियो डायरेक्टर। कोई भी बदलाव माँगिए।" },
  'webStudioAgent.state.thinking': { english: "Thinking…", hinglish: "Soch raha hai…", hindi: "सोच रहा है…" },
  'webStudioAgent.state.rendering': { english: "Working on your video…", hinglish: "Aapke video par kaam chal raha hai…", hindi: "आपके वीडियो पर काम चल रहा है…" },
  'webStudioAgent.state.done': { english: "Done. What next?", hinglish: "Ho gaya. Ab kya?", hindi: "हो गया। अब क्या?" },

  // ---------------- Empty chat ----------------
  'webStudioAgent.empty.title': { english: "Hi, I'm {name}.", hinglish: "Namaste, main {name} hoon.", hindi: "नमस्ते, मैं {name} हूँ।" },
  'webStudioAgent.empty.body': { english: "Tell me what to change in this video: the language, the length, the hook, a scene, the voice. I show you the plan and the cost before I spend anything.", hinglish: "Batayein is video mein kya badalna hai: language, length, hook, koi scene, awaaz. Kuch bhi kharch karne se pehle main plan aur cost dikhaunga.", hindi: "बताएँ इस वीडियो में क्या बदलना है: भाषा, लंबाई, हुक, कोई सीन, आवाज़। कुछ भी ख़र्च करने से पहले मैं योजना और लागत दिखाऊँगा।" },

  // ---------------- Suggestions ----------------
  'webStudioAgent.suggest.language': { english: "Change the language of the whole video to Hindi", hinglish: "Poore video ki language Hindi kar do", hindi: "पूरे वीडियो की भाषा हिंदी कर दो" },
  'webStudioAgent.suggest.languageShort': { english: "Change language", hinglish: "Language badlo", hindi: "भाषा बदलें" },
  'webStudioAgent.suggest.shorter': { english: "Make it shorter, about 30 seconds", hinglish: "Ise chhota karo, lagbhag 30 second", hindi: "इसे छोटा करो, लगभग 30 सेकंड" },
  'webStudioAgent.suggest.shorterShort': { english: "Make it shorter", hinglish: "Chhota karo", hindi: "छोटा करें" },
  'webStudioAgent.suggest.hook': { english: "Write a stronger hook for the first 3 seconds", hinglish: "Pehle 3 second ke liye zyada strong hook likho", hindi: "पहले 3 सेकंड के लिए ज़्यादा दमदार हुक लिखो" },
  'webStudioAgent.suggest.hookShort': { english: "Stronger hook", hinglish: "Strong hook", hindi: "दमदार हुक" },
  'webStudioAgent.suggest.scene': { english: "Change scene 2 to show our product up close", hinglish: "Scene 2 mein hamara product close-up dikhao", hindi: "सीन 2 में हमारा प्रोडक्ट पास से दिखाओ" },
  'webStudioAgent.suggest.sceneShort': { english: "Change a scene", hinglish: "Scene badlo", hindi: "सीन बदलें" },
  'webStudioAgent.suggest.final': { english: "Make the final video", hinglish: "Final video bana do", hindi: "फ़ाइनल वीडियो बना दो" },
  'webStudioAgent.suggest.finalShort': { english: "Make the video", hinglish: "Video banao", hindi: "वीडियो बनाएँ" },

  // ---------------- Composer ----------------
  'webStudioAgent.composer.label': { english: "Message to {name}", hinglish: "{name} ko message", hindi: "{name} को संदेश" },
  'webStudioAgent.composer.placeholder': { english: "Ask {name} to change anything…", hinglish: "{name} se kuch bhi badalne ko kahiye…", hindi: "{name} से कुछ भी बदलने को कहिए…" },
  'webStudioAgent.composer.send': { english: "Send", hinglish: "Bhejein", hindi: "भेजें" },
  'webStudioAgent.composer.stop': { english: "Stop", hinglish: "Rokein", hindi: "रोकें" },
  'webStudioAgent.composer.about': { english: "About: {what}", hinglish: "Iske baare mein: {what}", hindi: "इसके बारे में: {what}" },
  'webStudioAgent.composer.unpin': { english: "Remove", hinglish: "Hatayein", hindi: "हटाएँ" },

  // ---------------- Confirm cards ----------------
  'webStudioAgent.confirm.credits': { english: "{n} credits", hinglish: "{n} credits", hindi: "{n} क्रेडिट" },
  'webStudioAgent.confirm.yes': { english: "Yes, go ahead", hinglish: "Haan, karo", hindi: "हाँ, करो" },
  'webStudioAgent.confirm.yesSpend': { english: "Yes, spend it", hinglish: "Haan, kharch karo", hindi: "हाँ, ख़र्च करो" },
  'webStudioAgent.confirm.no': { english: "Not now", hinglish: "Abhi nahi", hindi: "अभी नहीं" },

  'webStudioAgent.confirm.free': { english: "No credits", hinglish: "Koi credit nahi", hindi: "कोई क्रेडिट नहीं" },
  'webStudioAgent.confirm.costly': { english: "uses credits", hinglish: "credits lagenge", hindi: "क्रेडिट लगेंगे" },
  'webStudioAgent.confirm.dryRun': { english: "Test mode: nothing is charged and no AI clips are made.", hinglish: "Test mode: kuch charge nahi hoga aur koi AI clip nahi banegi.", hindi: "टेस्ट मोड: कुछ चार्ज नहीं होगा और कोई AI क्लिप नहीं बनेगी।" },
  'webStudioAgent.confirm.status.pending': { english: "Waiting for your answer.", hinglish: "Aapke jawab ka intezaar hai.", hindi: "आपके जवाब का इंतज़ार है।" },
  'webStudioAgent.confirm.status.confirmed': { english: "You said yes.", hinglish: "Aapne haan kaha.", hindi: "आपने हाँ कहा।" },
  'webStudioAgent.confirm.status.cancelled': { english: "You said not now.", hinglish: "Aapne abhi nahi kaha.", hindi: "आपने अभी नहीं कहा।" },
  'webStudioAgent.confirm.status.expired': { english: "This plan ran out. Ask again if you still want it.", hinglish: "Yeh plan purana ho gaya. Abhi bhi chahiye to dobara kahiye.", hindi: "यह योजना पुरानी हो गई। अब भी चाहिए तो दोबारा कहिए।" },
  'webStudioAgent.change.version': { english: "Version {n}", hinglish: "Version {n}", hindi: "संस्करण {n}" },


  // ---------------- Changes ----------------
  'webStudioAgent.change.undo': { english: "Undo", hinglish: "Wapas karein", hindi: "पहले जैसा करें" },
  'webStudioAgent.change.undone': { english: "Undone", hinglish: "Wapas kiya", hindi: "पहले जैसा किया" },

  // ---------------- Errors and modes ----------------
  'webStudioAgent.error.loadTitle': { english: "Could not open the chat with {name}", hinglish: "{name} ke saath chat nahi khul payi", hindi: "{name} के साथ चैट नहीं खुल पाई" },
  'webStudioAgent.error.turnTitle': { english: "{name} could not finish", hinglish: "{name} poora nahi kar paya", hindi: "{name} पूरा नहीं कर पाया" },
  'webStudioAgent.off.body': { english: "{name} is not switched on for your studio yet. Until then, use the Steps tab to make changes by hand.", hinglish: "{name} abhi aapke studio ke liye chalu nahi hai. Tab tak badlav Steps tab se haath se karein.", hindi: "{name} अभी आपके स्टूडियो के लिए चालू नहीं है। तब तक बदलाव Steps टैब से हाथ से करें।" },
  'webStudioAgent.mock.badge': { english: "Preview", hinglish: "Preview", hindi: "पूर्वावलोकन" },
  'webStudioAgent.choices.recommended': { english: "Recommended", hinglish: "Suggested", hindi: "सुझाया गया" },
  'webStudioAgent.choices.why': { english: "I suggest {option}: {why}", hinglish: "Mera suggestion {option}: {why}", hindi: "मेरा सुझाव {option}: {why}" },
  'webStudioAgent.choices.hint': { english: "Tap one to choose it, or type what you want.", hinglish: "Chunne ke liye ek pe tap kijiye, ya jo chahiye likhiye.", hindi: "चुनने के लिए एक पर टैप कीजिए, या जो चाहिए लिखिए।" },
  'webStudioAgent.mock.note': { english: "Practice answers for testing. Nothing on this video is changed.", hinglish: "Testing ke liye practice jawab. Is video mein kuch nahi badla jaata.", hindi: "टेस्टिंग के लिए अभ्यास जवाब। इस वीडियो में कुछ नहीं बदला जाता।" },

  // ---------------- Ask affordance ----------------
  'webStudioAgent.ask.change': { english: "Ask {name} to change this", hinglish: "{name} se ise badalwayein", hindi: "{name} से इसे बदलवाएँ" },

  // ---------------- Inline chat on the clicked element ----------------
  'webStudioAgent.inline.about': { english: "About: {what}", hinglish: "Iske baare mein: {what}", hindi: "इसके बारे में: {what}" },
  'webStudioAgent.inline.placeholder': { english: "What should change in {what}?", hinglish: "{what} mein kya badalna hai?", hindi: "{what} में क्या बदलना है?" },
  'webStudioAgent.inline.hint': { english: "Say it in your own words. Enter sends.", hinglish: "Apne shabdon mein boliye. Enter se jaata hai.", hindi: "अपने शब्दों में कहिए। Enter से भेजें।" },
  'webStudioAgent.inline.busy': { english: "{name} is finishing another change…", hinglish: "{name} doosra badlav poora kar raha hai…", hindi: "{name} दूसरा बदलाव पूरा कर रहा है…" },
  'webStudioAgent.inline.openChat': { english: "Open in chat", hinglish: "Chat mein kholein", hindi: "चैट में खोलें" },
  'webStudioAgent.inline.close': { english: "Close", hinglish: "Band karein", hindi: "बंद करें" },
  'webStudioAgent.inline.tell': { english: "Tell {name}", hinglish: "{name} ko batayein", hindi: "{name} को बताएँ" },
  'webStudioAgent.inline.thisField': { english: "This field", hinglish: "Yeh field", hindi: "यह फ़ील्ड" },

  // ---------------- Workspace tabs ----------------
  'webStudioAgent.tab.label': { english: "Studio panels", hinglish: "Studio panels", hindi: "स्टूडियो पैनल" },
  'webStudioAgent.tab.script': { english: "Script", hinglish: "Script", hindi: "स्क्रिप्ट" },
  'webStudioAgent.tab.scenes': { english: "Scenes", hinglish: "Scenes", hindi: "सीन" },
  'webStudioAgent.tab.preview': { english: "Preview", hinglish: "Preview", hindi: "प्रीव्यू" },
  'webStudioAgent.tab.steps': { english: "Steps", hinglish: "Steps", hindi: "चरण" },
  'webStudioAgent.side.wide': { english: "Make the panel wider", hinglish: "Panel chauda karein", hindi: "पैनल चौड़ा करें" },
  'webStudioAgent.side.narrow': { english: "Make the chat wider", hinglish: "Chat chaudi karein", hindi: "चैट चौड़ी करें" },
  'webStudioAgent.side.full': { english: "Full width", hinglish: "Poori chaudai", hindi: "पूरी चौड़ाई" },
  'webStudioAgent.side.showChat': { english: "Show the chat", hinglish: "Chat dikhayein", hindi: "चैट दिखाएँ" },

  // ---------------- Script panel ----------------
  'webStudioAgent.script.title': { english: "Script", hinglish: "Script", hindi: "स्क्रिप्ट" },
  'webStudioAgent.script.hook': { english: "Hook", hinglish: "Hook", hindi: "हुक" },
  'webStudioAgent.script.cta': { english: "Call to action", hinglish: "Call to action", hindi: "कॉल टू एक्शन" },
  'webStudioAgent.script.line': { english: "Line {n}", hinglish: "Line {n}", hindi: "पंक्ति {n}" },
  'webStudioAgent.script.edited': { english: "Edited by hand", hinglish: "Haath se badla", hindi: "हाथ से बदला" },
  'webStudioAgent.script.none': { english: "No script yet. Ask {name} to write one.", hinglish: "Abhi script nahi hai. {name} se likhwayein.", hindi: "अभी स्क्रिप्ट नहीं है। {name} से लिखवाएँ।" },
  'webStudioAgent.manual.editByHand': { english: "Edit by hand", hinglish: "Haath se badlein", hindi: "हाथ से बदलें" },
  'webStudioAgent.manual.note': { english: "These are the manual steps. You can still change things by hand, but {name} can do all of it: press \"Ask {name} to change this\" or just type in the chat.", hinglish: "Yeh manual steps hain. Aap ab bhi haath se badal sakte hain, par {name} yeh sab kar sakta hai: \"{name} se ise badalwayein\" dabayein ya chat mein likhein.", hindi: "ये मैनुअल चरण हैं। आप अब भी हाथ से बदल सकते हैं, पर {name} यह सब कर सकता है: \"{name} से इसे बदलवाएँ\" दबाएँ या चैट में लिखें।" },

  // ---------------- Scenes panel ----------------
  'webStudioAgent.scenes.title': { english: "Scenes", hinglish: "Scenes", hindi: "सीन" },
  'webStudioAgent.scenes.scene': { english: "Scene {n}", hinglish: "Scene {n}", hindi: "सीन {n}" },
  'webStudioAgent.scenes.none': { english: "No scenes planned yet. {name} plans them with the script.", hinglish: "Abhi scenes plan nahi hue. {name} script ke saath plan karta hai.", hindi: "अभी सीन तय नहीं हुए। {name} स्क्रिप्ट के साथ तय करता है।" },
  'webStudioAgent.kind.product_photo': { english: "Product photo", hinglish: "Product photo", hindi: "प्रोडक्ट फ़ोटो" },
  'webStudioAgent.kind.product_video': { english: "Product video", hinglish: "Product video", hindi: "प्रोडक्ट वीडियो" },
  'webStudioAgent.kind.ai_video': { english: "AI clip", hinglish: "AI clip", hindi: "AI क्लिप" },
  'webStudioAgent.kind.ai_image': { english: "AI picture", hinglish: "AI picture", hindi: "AI तस्वीर" },
  'webStudioAgent.kind.stock': { english: "Stock", hinglish: "Stock", hindi: "स्टॉक" },
  'webStudioAgent.kind.showcase': { english: "Showcase", hinglish: "Showcase", hindi: "शोकेस" },
  'webStudioAgent.kind.none': { english: "No picture", hinglish: "Koi picture nahi", hindi: "कोई तस्वीर नहीं" },
  'webStudioAgent.asset.planned': { english: "Planned", hinglish: "Plan hua", hindi: "तय" },
  'webStudioAgent.asset.generating': { english: "Making", hinglish: "Ban raha hai", hindi: "बन रहा है" },
  'webStudioAgent.asset.ready': { english: "Ready", hinglish: "Taiyaar", hindi: "तैयार" },
  'webStudioAgent.asset.failed': { english: "Failed", hinglish: "Fail hua", hindi: "विफल" },
  'webStudioAgent.asset.skipped': { english: "Skipped", hinglish: "Chhoda", hindi: "छोड़ा" },

  // ---------------- Preview panel ----------------
  'webStudioAgent.preview.title': { english: "Preview", hinglish: "Preview", hindi: "प्रीव्यू" },
  'webStudioAgent.preview.none': { english: "No video yet. Ask {name} to make a preview.", hinglish: "Abhi video nahi hai. {name} se preview banwayein.", hindi: "अभी वीडियो नहीं है। {name} से प्रीव्यू बनवाएँ।" },
  'webStudioAgent.preview.making': { english: "Making your video… {pct}%", hinglish: "Aapka video ban raha hai… {pct}%", hindi: "आपका वीडियो बन रहा है… {pct}%" },

  // ---------------- Text put in the chat box (the person can edit it before sending) ----------------
  'webStudioAgent.prefill.script': { english: "Change the script: ", hinglish: "Script badlo: ", hindi: "स्क्रिप्ट बदलो: " },
  'webStudioAgent.prefill.writeScript': { english: "Write the script for this video", hinglish: "Is video ki script likho", hindi: "इस वीडियो की स्क्रिप्ट लिखो" },
  'webStudioAgent.prefill.line': { english: "Change the {what} (\"{text}\"): ", hinglish: "{what} badlo (\"{text}\"): ", hindi: "{what} बदलो (\"{text}\"): " },
  'webStudioAgent.prefill.cta': { english: "Change the call to action: ", hinglish: "Call to action badlo: ", hindi: "कॉल टू एक्शन बदलो: " },
  'webStudioAgent.prefill.scene': { english: "Change scene {n}: ", hinglish: "Scene {n} badlo: ", hindi: "सीन {n} बदलो: " },
  'webStudioAgent.prefill.planScenes': { english: "Plan the scenes for this script", hinglish: "Is script ke scenes plan karo", hindi: "इस स्क्रिप्ट के सीन तय करो" },
  'webStudioAgent.prefill.makePreview': { english: "Make a preview of the video", hinglish: "Video ka preview banao", hindi: "वीडियो का प्रीव्यू बनाओ" },
  'webStudioAgent.prefill.afterPreview': { english: "In the video, change: ", hinglish: "Video mein badlo: ", hindi: "वीडियो में बदलो: " },
  'webStudioAgent.prefill.step': { english: "In {step}, change: ", hinglish: "{step} mein badlo: ", hindi: "{step} में बदलो: " },

  // ---------------- Old projects ----------------
  'webStudioAgent.legacy.body': { english: "This video was made in the old studio. Recreate it in the new studio to change everything by chatting with {name}. This one stays as it is.", hinglish: "Yeh video purane studio mein bana tha. Naye studio mein dobara banayein taaki {name} se chat karke sab badal sakein. Yeh wala waisa hi rahega.", hindi: "यह वीडियो पुराने स्टूडियो में बना था। नए स्टूडियो में दोबारा बनाएँ ताकि {name} से चैट करके सब बदल सकें। यह वाला वैसा ही रहेगा।" },
  'webStudioAgent.legacy.recreate': { english: "Recreate with the new studio", hinglish: "Naye studio mein dobara banayein", hindi: "नए स्टूडियो में दोबारा बनाएँ" },
});

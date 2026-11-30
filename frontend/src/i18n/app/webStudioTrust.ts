/**
 * Screen text of the Video Studio trust features (PRD v2.1): consent records (FR-29), "Mine" and
 * "Take it in my name" for avatars (FR-23), "Send on WhatsApp / Status" (FR-33), the caption word
 * fix and the brand words (FR-32). Every key starts with `webStudioTrust.`.
 */
import { m } from './m';

export const MESSAGES = m({
  // ---- consent (FR-29) ----
  'webStudioTrust.consent.title': { english: "Consent of the person", hinglish: "Vyakti ki sehmati", hindi: "व्यक्ति की सहमति" },
  'webStudioTrust.consent.help': {
    english: "The law needs the person's OK before an avatar of them is made. Write their name, what it is for, and add a photo of the signed form or a short video or voice note of them saying yes.",
    hinglish: "Kisi ka avatar banane se pehle unki manzoori kanoon se zaroori hai. Unka naam, kis kaam ke liye hai, likhiye aur sign kiye form ki photo ya unka haan bolte hue chhota video / voice note jodiye.",
    hindi: "किसी का अवतार बनाने से पहले उनकी मंज़ूरी क़ानून से ज़रूरी है। उनका नाम, किस काम के लिए है, लिखिए और साइन किए फ़ॉर्म की फ़ोटो या उनका हाँ बोलते हुए छोटा वीडियो / वॉइस नोट जोड़िए।",
  },
  'webStudioTrust.consent.personName': { english: "Name of the person", hinglish: "Vyakti ka naam", hindi: "व्यक्ति का नाम" },
  'webStudioTrust.consent.purpose': { english: "What it will be used for", hinglish: "Kis kaam mein use hoga", hindi: "किस काम में इस्तेमाल होगा" },
  'webStudioTrust.consent.purposePlaceholder': { english: "Sales and product videos for our business", hinglish: "Hamare business ke sales aur product videos", hindi: "हमारे बिज़नेस के सेल्स और प्रोडक्ट वीडियो" },
  'webStudioTrust.consent.pickFile': { english: "Add photo, PDF or video", hinglish: "Photo, PDF ya video jodiye", hindi: "फ़ोटो, PDF या वीडियो जोड़ें" },
  'webStudioTrust.consent.record': { english: "Record a voice note", hinglish: "Voice note record karein", hindi: "वॉइस नोट रिकॉर्ड करें" },
  'webStudioTrust.consent.stop': { english: "Stop recording", hinglish: "Recording band karein", hindi: "रिकॉर्डिंग बंद करें" },
  'webStudioTrust.consent.recordingSay': {
    english: "Recording. Ask the person to say: \"I, {name}, agree that my avatar is used for {purpose}.\"",
    hinglish: "Recording chal rahi hai. Vyakti se boliye: \"Main, {name}, sehmat hoon ki mera avatar {purpose} ke liye use ho.\"",
    hindi: "रिकॉर्डिंग चल रही है। व्यक्ति से कहिए: \"मैं, {name}, सहमत हूँ कि मेरा अवतार {purpose} के लिए इस्तेमाल हो।\"",
  },
  'webStudioTrust.consent.fileChosen': { english: "File: {name}", hinglish: "File: {name}", hindi: "फ़ाइल: {name}" },
  'webStudioTrust.consent.voiceNote': { english: "Voice note ({sec} s)", hinglish: "Voice note ({sec} sec)", hindi: "वॉइस नोट ({sec} सेकंड)" },
  'webStudioTrust.consent.save': { english: "Save consent", hinglish: "Sehmati save karein", hindi: "सहमति सेव करें" },
  'webStudioTrust.consent.saved': { english: "Consent saved for {name}", hinglish: "{name} ki sehmati save ho gayi", hindi: "{name} की सहमति सेव हो गई" },
  'webStudioTrust.consent.change': { english: "Change", hinglish: "Badlein", hindi: "बदलें" },
  'webStudioTrust.consent.needSave': { english: "Save the consent of the person first.", hinglish: "Pehle vyakti ki sehmati save karein.", hindi: "पहले व्यक्ति की सहमति सेव करें।" },
  'webStudioTrust.consent.needFile': { english: "Add a photo, PDF, video or voice note of the consent.", hinglish: "Sehmati ki photo, PDF, video ya voice note jodiye.", hindi: "सहमति की फ़ोटो, PDF, वीडियो या वॉइस नोट जोड़ें।" },
  'webStudioTrust.consent.needName': { english: "Write the name and what it is for.", hinglish: "Naam aur kis kaam ke liye hai, likhiye.", hindi: "नाम और किस काम के लिए है, लिखिए।" },
  'webStudioTrust.consent.micDenied': { english: "The microphone is off. Allow it, or add a file instead.", hinglish: "Mic band hai. Allow kijiye, ya file jodiye.", hindi: "माइक बंद है। अनुमति दें, या फ़ाइल जोड़ें।" },
  'webStudioTrust.consent.failed': { english: "The consent could not be saved", hinglish: "Sehmati save nahi ho payi", hindi: "सहमति सेव नहीं हो पाई" },

  // ---- avatars: Mine + take it in my name (FR-23) ----
  'webStudioTrust.avatars.filterAll': { english: "All", hinglish: "Sab", hindi: "सभी" },
  'webStudioTrust.avatars.filterMine': { english: "Mine", hinglish: "Mere", hindi: "मेरे" },
  'webStudioTrust.avatars.filterLabel': { english: "Show avatars", hinglish: "Avatar dikhayein", hindi: "अवतार दिखाएँ" },
  'webStudioTrust.avatars.takeMine': { english: "Take it in my name", hinglish: "Mere naam pe lo", hindi: "मेरे नाम पर लें" },
  'webStudioTrust.avatars.takeTitle': { english: "Take this avatar in your name?", hinglish: "Ye avatar apne naam pe lein?", hindi: "यह अवतार अपने नाम पर लें?" },
  'webStudioTrust.avatars.takeBody': {
    english: "{name} becomes your avatar. Its consent record goes with it.",
    hinglish: "{name} aapka avatar ban jayega. Iski sehmati ka record bhi saath jayega.",
    hindi: "{name} आपका अवतार बन जाएगा। इसकी सहमति का रिकॉर्ड भी साथ जाएगा।",
  },
  'webStudioTrust.avatars.taken': { english: "The avatar is in your name now.", hinglish: "Avatar ab aapke naam pe hai.", hindi: "अवतार अब आपके नाम पर है।" },
  'webStudioTrust.avatars.hasConsent': { english: "Consent recorded", hinglish: "Sehmati record hai", hindi: "सहमति दर्ज है" },
  'webStudioTrust.avatars.noMine': { english: "You have no avatars of your own yet.", hinglish: "Aapka apna koi avatar abhi nahi hai.", hindi: "आपका अपना कोई अवतार अभी नहीं है।" },

  // ---- WhatsApp / Status (FR-33) ----
  'webStudioTrust.wa.title': { english: "Send on WhatsApp / Status", hinglish: "WhatsApp / Status pe bhejo", hindi: "WhatsApp / Status पर भेजें" },
  'webStudioTrust.wa.help': {
    english: "A vertical video under 16 MB, ready for a chat or your Status. You send it from your phone.",
    hinglish: "16 MB se chhota khada video, chat ya Status ke liye taiyar. Aap apne phone se bhejte hain.",
    hindi: "16 MB से छोटा खड़ा वीडियो, चैट या Status के लिए तैयार। आप अपने फ़ोन से भेजते हैं।",
  },
  'webStudioTrust.wa.button': { english: "Send on WhatsApp", hinglish: "WhatsApp pe bhejo", hindi: "WhatsApp पर भेजें" },
  'webStudioTrust.wa.preparing': { english: "Making the WhatsApp copy…", hinglish: "WhatsApp wala video ban raha hai…", hindi: "WhatsApp वाला वीडियो बन रहा है…" },
  'webStudioTrust.wa.download': { english: "Download for WhatsApp", hinglish: "WhatsApp ke liye download karein", hindi: "WhatsApp के लिए डाउनलोड करें" },
  'webStudioTrust.wa.openLink': { english: "Open WhatsApp with the link", hinglish: "Link ke saath WhatsApp kholein", hindi: "लिंक के साथ WhatsApp खोलें" },
  'webStudioTrust.wa.fallback': {
    english: "This device cannot share the file, so WhatsApp opens with the video link.",
    hinglish: "Ye device file share nahi kar sakta, isliye WhatsApp video link ke saath khulega.",
    hindi: "यह डिवाइस फ़ाइल शेयर नहीं कर सकता, इसलिए WhatsApp वीडियो लिंक के साथ खुलेगा।",
  },
  'webStudioTrust.wa.size': { english: "{size} MB, ready for WhatsApp", hinglish: "{size} MB, WhatsApp ke liye taiyar", hindi: "{size} MB, WhatsApp के लिए तैयार" },
  'webStudioTrust.wa.noVideo': { english: "Make the final video first.", hinglish: "Pehle final video banaiye.", hindi: "पहले फ़ाइनल वीडियो बनाइए।" },
  'webStudioTrust.wa.failed': { english: "The WhatsApp copy could not be made", hinglish: "WhatsApp wala video nahi ban paya", hindi: "WhatsApp वाला वीडियो नहीं बन पाया" },

  // ---- caption word fix (FR-32) ----
  'webStudioTrust.fix.title': { english: "Fix a caption word", hinglish: "Shabd sudharo", hindi: "शब्द सुधारें" },
  'webStudioTrust.fix.help': {
    english: "Tap a wrong word and write it right. The next render shows it.",
    hinglish: "Galat shabd pe tap karein aur sahi likhein. Agle render mein dikhega.",
    hindi: "गलत शब्द पर टैप करें और सही लिखें। अगले रेंडर में दिखेगा।",
  },
  'webStudioTrust.fix.from': { english: "Word in the captions", hinglish: "Captions mein shabd", hindi: "कैप्शन में शब्द" },
  'webStudioTrust.fix.to': { english: "Write it as", hinglish: "Aise likhein", hindi: "ऐसे लिखें" },
  'webStudioTrust.fix.apply': { english: "Fix the word", hinglish: "Shabd theek karein", hindi: "शब्द ठीक करें" },
  'webStudioTrust.fix.done': { english: "{n} fixed. Render again to see it.", hinglish: "{n} theek ho gaye. Dekhne ke liye dobara render karein.", hindi: "{n} ठीक हो गए। देखने के लिए दोबारा रेंडर करें।" },
  'webStudioTrust.fix.remembered': {
    english: "Saved in your brand words for the next videos too.",
    hinglish: "Agle videos ke liye bhi brand words mein save ho gaya.",
    hindi: "अगले वीडियो के लिए भी ब्रांड शब्दों में सेव हो गया।",
  },
  'webStudioTrust.fix.noCaptions': { english: "The caption words show here after the AI edit.", hinglish: "AI edit ke baad caption ke shabd yahan dikhenge.", hindi: "AI एडिट के बाद कैप्शन के शब्द यहाँ दिखेंगे।" },
  'webStudioTrust.fix.failed': { english: "The word could not be fixed", hinglish: "Shabd theek nahi ho paya", hindi: "शब्द ठीक नहीं हो पाया" },

  // ---- brand words (FR-32) ----
  'webStudioTrust.dict.title': { english: "Brand words and pronunciation", hinglish: "Brand words aur uchcharan", hindi: "ब्रांड शब्द और उच्चारण" },
  'webStudioTrust.dict.help': {
    english: "How your brand and product names are written in captions and said by the AI voice.",
    hinglish: "Aapke brand aur product ke naam captions mein kaise likhe jayein aur AI voice unhe kaise bole.",
    hindi: "आपके ब्रांड और प्रोडक्ट के नाम कैप्शन में कैसे लिखे जाएँ और AI आवाज़ उन्हें कैसे बोले।",
  },
  'webStudioTrust.dict.word': { english: "Written as", hinglish: "Aise likha jaye", hindi: "ऐसे लिखा जाए" },
  'webStudioTrust.dict.say': { english: "Said as", hinglish: "Aise bola jaye", hindi: "ऐसे बोला जाए" },
  'webStudioTrust.dict.heard': { english: "Wrong spellings, comma separated", hinglish: "Galat spellings, comma se alag", hindi: "गलत स्पेलिंग, कॉमा से अलग" },
  'webStudioTrust.dict.add': { english: "Add a word", hinglish: "Shabd jodiye", hindi: "शब्द जोड़ें" },
  'webStudioTrust.dict.save': { english: "Save words", hinglish: "Shabd save karein", hindi: "शब्द सेव करें" },
  'webStudioTrust.dict.saved': { english: "Brand words saved", hinglish: "Brand words save ho gaye", hindi: "ब्रांड शब्द सेव हो गए" },
  'webStudioTrust.dict.empty': { english: "No brand words yet.", hinglish: "Abhi koi brand word nahi hai.", hindi: "अभी कोई ब्रांड शब्द नहीं है।" },
  'webStudioTrust.dict.platform': { english: "Leadhood words used for every business: {n}", hinglish: "Har business ke liye Leadhood ke shabd: {n}", hindi: "हर बिज़नेस के लिए Leadhood के शब्द: {n}" },
  'webStudioTrust.dict.remove': { english: "Remove", hinglish: "Hatao", hindi: "हटाएँ" },
  'webStudioTrust.dict.onlyAdmin': { english: "Only an owner or an admin can change these.", hinglish: "Sirf owner ya admin inhe badal sakte hain.", hindi: "सिर्फ़ ओनर या एडमिन इन्हें बदल सकते हैं।" },
});

/** Screen text for the Video Studio new-background picker. Every key starts with `mobileStudioBackground.`. */
import { m } from './m';

export const MESSAGES = m({
  // Card on the video screen
  'mobileStudioBackground.cardTitle': { english: "Background", hinglish: "Background", hindi: "बैकग्राउंड" },
  'mobileStudioBackground.cardIntro': { english: "Change the background behind you: green screen, AI portrait mode or a soft blur.", hinglish: "Aapke peeche ka background badlein: green screen, AI portrait mode ya soft blur.", hindi: "आपके पीछे का बैकग्राउंड बदलें: ग्रीन स्क्रीन, AI पोर्ट्रेट मोड या हल्का ब्लर।" },
  'mobileStudioBackground.cardOpen': { english: "Change background", hinglish: "Background badlein", hindi: "बैकग्राउंड बदलें" },
  'mobileStudioBackground.lockedBusy': { english: "Wait until the video is done before changing the background.", hinglish: "Background badalne se pehle video ka kaam poora hone dein.", hindi: "बैकग्राउंड बदलने से पहले वीडियो का काम पूरा होने दें।" },
  'mobileStudioBackground.done': { english: "Background saved. Render the video again to see it.", hinglish: "Background save ho gaya. Dekhne ke liye video dobara banayein.", hindi: "बैकग्राउंड सेव हो गया। देखने के लिए वीडियो दोबारा बनाएँ।" },
  'mobileStudioBackground.started': { english: "The new background is being made. Render the video again once it is ready.", hinglish: "Naya background ban raha hai. Taiyaar hone par video dobara banayein.", hindi: "नया बैकग्राउंड बन रहा है। तैयार होने पर वीडियो दोबारा बनाएँ।" },
  'mobileStudioBackground.removed': { english: "Background removed. Render the video again to see it.", hinglish: "Background hata diya. Dekhne ke liye video dobara banayein.", hindi: "बैकग्राउंड हटा दिया। देखने के लिए वीडियो दोबारा बनाएँ।" },

  // Sheet
  'mobileStudioBackground.sheetTitle': { english: "New background", hinglish: "Naya background", hindi: "नया बैकग्राउंड" },
  'mobileStudioBackground.sheetSubtitle': { english: "Every price is shown before you pick. Prices are for this {seconds} sec video.", hinglish: "Chunne se pehle har daam dikhta hai. Daam is {seconds} sec ke video ke hain.", hindi: "चुनने से पहले हर दाम दिखता है। दाम इस {seconds} सेकंड के वीडियो के हैं।" },
  'mobileStudioBackground.dryRun': { english: "Test mode: nothing is charged.", hinglish: "Test mode: koi kharcha nahi hota.", hindi: "टेस्ट मोड: कोई खर्च नहीं होता।" },
  'mobileStudioBackground.noTimeline': { english: "Run the AI edit first, then change the background.", hinglish: "Pehle AI edit chalayein, phir background badlein.", hindi: "पहले AI एडिट चलाएँ, फिर बैकग्राउंड बदलें।" },
  'mobileStudioBackground.free': { english: "Free", hinglish: "Free", hindi: "मुफ़्त" },
  'mobileStudioBackground.credits': { english: "about {n} credits", hinglish: "lagbhag {n} credits", hindi: "लगभग {n} क्रेडिट" },
  'mobileStudioBackground.creditsFor': { english: "about {n} credits for {seconds} sec", hinglish: "{seconds} sec ke lagbhag {n} credits", hindi: "{seconds} सेकंड के लगभग {n} क्रेडिट" },

  // Fully AI
  'mobileStudioBackground.autoTitle': { english: "Let AI do it all", hinglish: "Sab AI ko karne dein", hindi: "सब AI को करने दें" },
  'mobileStudioBackground.autoBody': { english: "AI cuts you out, makes a matching picture behind you and fine-tunes the edges.", hinglish: "AI aapko alag karta hai, peeche ek matching picture banata hai aur edges theek karta hai.", hindi: "AI आपको अलग करता है, पीछे एक मिलती-जुलती तस्वीर बनाता है और किनारे ठीक करता है।" },
  'mobileStudioBackground.autoPromptLabel': { english: "Your idea (optional)", hinglish: "Aapka idea (zaroori nahi)", hindi: "आपका आइडिया (ज़रूरी नहीं)" },
  'mobileStudioBackground.autoOn': { english: "AI picks everything. Turn this off to choose yourself.", hinglish: "Sab kuch AI chunega. Khud chunne ke liye ise band karein.", hindi: "सब कुछ AI चुनेगा। खुद चुनने के लिए इसे बंद करें।" },

  // Remove the background
  'mobileStudioBackground.removalTitle': { english: "Remove the background", hinglish: "Background hatayein", hindi: "बैकग्राउंड हटाएँ" },
  'mobileStudioBackground.removal.chroma': { english: "Green screen", hinglish: "Green screen", hindi: "ग्रीन स्क्रीन" },
  'mobileStudioBackground.removal.chromaBody': { english: "You filmed in front of a green or blue cloth.", hinglish: "Aapne green ya blue kapde ke saamne shoot kiya hai.", hindi: "आपने हरे या नीले कपड़े के सामने शूट किया है।" },
  'mobileStudioBackground.removal.portrait': { english: "Portrait mode (AI, no green screen)", hinglish: "Portrait mode (AI, bina green screen)", hindi: "पोर्ट्रेट मोड (AI, बिना ग्रीन स्क्रीन)" },
  'mobileStudioBackground.removal.portraitBody': { english: "AI finds you in any room and cuts you out.", hinglish: "AI aapko kisi bhi kamre mein dhoondh kar alag karta hai.", hindi: "AI आपको किसी भी कमरे में ढूँढकर अलग करता है।" },
  'mobileStudioBackground.removal.soft': { english: "Soft blur", hinglish: "Soft blur", hindi: "हल्का ब्लर" },
  'mobileStudioBackground.removal.softBody': { english: "Keeps your room and softly blurs it around you.", hinglish: "Aapka kamra wahi rehta hai, bas aapke aas-paas halka blur hota hai.", hindi: "आपका कमरा वही रहता है, बस आपके आसपास हल्का ब्लर होता है।" },

  // Green screen settings
  'mobileStudioBackground.chroma.color': { english: "Screen colour", hinglish: "Screen ka rang", hindi: "स्क्रीन का रंग" },
  'mobileStudioBackground.chroma.green': { english: "Green", hinglish: "Green", hindi: "हरा" },
  'mobileStudioBackground.chroma.blue': { english: "Blue", hinglish: "Blue", hindi: "नीला" },
  'mobileStudioBackground.chroma.detected': { english: "Found in your video", hinglish: "Aapke video mein mila", hindi: "आपके वीडियो में मिला" },
  'mobileStudioBackground.chroma.screenFound': { english: "A screen was found in your video. Its colour is picked for you.", hinglish: "Aapke video mein screen mili. Uska rang aapke liye chun liya gaya hai.", hindi: "आपके वीडियो में स्क्रीन मिली। उसका रंग आपके लिए चुन लिया गया है।" },
  'mobileStudioBackground.chroma.strength': { english: "Strength", hinglish: "Strength", hindi: "ताक़त" },
  'mobileStudioBackground.chroma.spill': { english: "Spill", hinglish: "Spill", hindi: "रंग का फैलाव" },
  'mobileStudioBackground.chroma.hint': { english: "Raise Strength if bits of the screen stay. Raise Spill if your edges look green.", hinglish: "Screen ke tukde bache rahein to Strength badhayein. Edges hare dikhein to Spill badhayein.", hindi: "स्क्रीन के टुकड़े बचे रहें तो ताक़त बढ़ाएँ। किनारे हरे दिखें तो फैलाव बढ़ाएँ।" },

  // New background
  'mobileStudioBackground.fillTitle': { english: "New background", hinglish: "Naya background", hindi: "नया बैकग्राउंड" },
  'mobileStudioBackground.fill.blur': { english: "Blur", hinglish: "Blur", hindi: "ब्लर" },
  'mobileStudioBackground.fill.color': { english: "Colour", hinglish: "Rang", hindi: "रंग" },
  'mobileStudioBackground.fill.brand': { english: "Brand colour", hinglish: "Brand ka rang", hindi: "ब्रांड का रंग" },
  'mobileStudioBackground.fill.upload': { english: "Your picture or clip", hinglish: "Aapki photo ya clip", hindi: "आपकी तस्वीर या क्लिप" },
  'mobileStudioBackground.fill.library': { english: "Studio backdrops", hinglish: "Studio backdrops", hindi: "स्टूडियो बैकड्रॉप" },
  'mobileStudioBackground.fill.ai': { english: "AI background from a prompt", hinglish: "Prompt se AI background", hindi: "प्रॉम्प्ट से AI बैकग्राउंड" },
  'mobileStudioBackground.fill.notWithSoft': { english: "Soft blur can only blur your own room.", hinglish: "Soft blur sirf aapke kamre ko blur kar sakta hai.", hindi: "हल्का ब्लर सिर्फ़ आपके कमरे को ब्लर कर सकता है।" },
  'mobileStudioBackground.fill.notWithChroma': { english: "A green screen cannot be blurred.", hinglish: "Green screen ko blur nahi kar sakte.", hindi: "ग्रीन स्क्रीन को ब्लर नहीं कर सकते।" },
  'mobileStudioBackground.blurAmount': { english: "Blur amount", hinglish: "Kitna blur", hindi: "कितना ब्लर" },
  'mobileStudioBackground.brandNone': { english: "No brand colour is set yet, so a dark grey is used.", hinglish: "Abhi koi brand ka rang set nahi hai, isliye dark grey lagega.", hindi: "अभी कोई ब्रांड का रंग सेट नहीं है, इसलिए गहरा स्लेटी लगेगा।" },
  'mobileStudioBackground.pickPicture': { english: "Pick a picture", hinglish: "Photo chunein", hindi: "तस्वीर चुनें" },
  'mobileStudioBackground.pickClip': { english: "Pick a clip", hinglish: "Clip chunein", hindi: "क्लिप चुनें" },
  'mobileStudioBackground.uploading': { english: "Uploading… {percent}%", hinglish: "Upload ho raha hai… {percent}%", hindi: "अपलोड हो रहा है… {percent}%" },
  'mobileStudioBackground.pictureReady': { english: "Picture ready", hinglish: "Photo taiyaar", hindi: "तस्वीर तैयार" },
  'mobileStudioBackground.clipReady': { english: "Clip ready", hinglish: "Clip taiyaar", hindi: "क्लिप तैयार" },
  'mobileStudioBackground.uploadWrongType': { english: "Use a JPG, PNG or WebP picture, or an MP4, MOV or WebM clip.", hinglish: "JPG, PNG ya WebP photo, ya MP4, MOV ya WebM clip lagayein.", hindi: "JPG, PNG या WebP तस्वीर, या MP4, MOV या WebM क्लिप लगाएँ।" },
  'mobileStudioBackground.uploadTooBig': { english: "This file is too big ({mb} MB). Pictures can be up to 15 MB and clips up to 140 MB.", hinglish: "Yeh file bahut badi hai ({mb} MB). Photo 15 MB tak aur clip 140 MB tak ho sakti hai.", hindi: "यह फ़ाइल बहुत बड़ी है ({mb} MB)। तस्वीर 15 MB तक और क्लिप 140 MB तक हो सकती है।" },
  'mobileStudioBackground.uploadNeeded': { english: "Pick a picture or a clip first.", hinglish: "Pehle ek photo ya clip chunein.", hindi: "पहले एक तस्वीर या क्लिप चुनें।" },
  'mobileStudioBackground.libraryNeeded': { english: "Pick one of the Studio backdrops.", hinglish: "Studio backdrops mein se ek chunein.", hindi: "स्टूडियो बैकड्रॉप में से एक चुनें।" },
  'mobileStudioBackground.library.studio_grey': { english: "Studio grey", hinglish: "Studio grey", hindi: "स्टूडियो स्लेटी" },
  'mobileStudioBackground.library.warm_office': { english: "Warm office", hinglish: "Warm office", hindi: "गर्म रंग का ऑफ़िस" },
  'mobileStudioBackground.library.ocean': { english: "Ocean", hinglish: "Samundar", hindi: "समुद्र" },
  'mobileStudioBackground.library.mint': { english: "Mint", hinglish: "Mint", hindi: "पुदीना हरा" },
  'mobileStudioBackground.library.sunset': { english: "Sunset", hinglish: "Sunset", hindi: "सूर्यास्त" },
  'mobileStudioBackground.library.night': { english: "Night", hinglish: "Raat", hindi: "रात" },
  'mobileStudioBackground.library.paper': { english: "Paper", hinglish: "Kagaz", hindi: "काग़ज़" },
  'mobileStudioBackground.aiPromptLabel': { english: "Describe the background", hinglish: "Background ke baare mein likhein", hindi: "बैकग्राउंड के बारे में लिखें" },
  'mobileStudioBackground.aiPromptHint': { english: "For example: a bright showroom with marble floors", hinglish: "Jaise: marble floor wala ek roshan showroom", hindi: "जैसे: मार्बल फ़र्श वाला एक रोशन शोरूम" },
  'mobileStudioBackground.aiPromptNeeded': { english: "Describe the AI background in a few words.", hinglish: "AI background ke baare mein kuch shabd likhein.", hindi: "AI बैकग्राउंड के बारे में कुछ शब्द लिखें।" },

  // AI fine-tune
  'mobileStudioBackground.polishTitle': { english: "AI fine-tune", hinglish: "AI fine-tune", hindi: "AI फ़ाइन-ट्यून" },
  'mobileStudioBackground.polishBody': { english: "Cleaner edges and hair, and light that matches the new background.", hinglish: "Saaf edges aur baal, aur naye background se milti roshni.", hindi: "साफ़ किनारे और बाल, और नए बैकग्राउंड से मिलती रोशनी।" },
  'mobileStudioBackground.polishNotWithSoft': { english: "Not needed with soft blur.", hinglish: "Soft blur ke saath iski zaroorat nahi.", hindi: "हल्के ब्लर के साथ इसकी ज़रूरत नहीं।" },

  // Preview + apply
  'mobileStudioBackground.preview': { english: "Preview", hinglish: "Preview", hindi: "प्रीव्यू" },
  'mobileStudioBackground.previewLoading': { english: "Making a preview. This takes a few seconds.", hinglish: "Preview ban raha hai. Kuch second lagenge.", hindi: "प्रीव्यू बन रहा है। कुछ सेकंड लगेंगे।" },
  'mobileStudioBackground.previewBefore': { english: "As filmed", hinglish: "Jaisa shoot hua", hindi: "जैसा शूट हुआ" },
  'mobileStudioBackground.previewAfter': { english: "With the new background", hinglish: "Naye background ke saath", hindi: "नए बैकग्राउंड के साथ" },
  'mobileStudioBackground.previewNone': { english: "No preview could be made for this choice.", hinglish: "Is choice ka preview nahi ban saka.", hindi: "इस चुनाव का प्रीव्यू नहीं बन सका।" },
  'mobileStudioBackground.previewFree': { english: "The preview is free.", hinglish: "Preview free hai.", hindi: "प्रीव्यू मुफ़्त है।" },
  'mobileStudioBackground.apply': { english: "Apply", hinglish: "Lagayein", hindi: "लगाएँ" },
  'mobileStudioBackground.confirmTitle': { english: "Use AI credits?", hinglish: "AI credits use karein?", hindi: "AI क्रेडिट इस्तेमाल करें?" },
  'mobileStudioBackground.confirmBody': { english: "This background takes about {n} credits.", hinglish: "Is background mein lagbhag {n} credits lagenge.", hindi: "इस बैकग्राउंड में लगभग {n} क्रेडिट लगेंगे।" },
  'mobileStudioBackground.confirmYes': { english: "Use {n} credits", hinglish: "{n} credits use karein", hindi: "{n} क्रेडिट इस्तेमाल करें" },
  'mobileStudioBackground.line.matting': { english: "Portrait cut-out", hinglish: "Portrait cut-out", hindi: "पोर्ट्रेट कट-आउट" },
  'mobileStudioBackground.line.ai_background': { english: "AI background picture", hinglish: "AI background photo", hindi: "AI बैकग्राउंड तस्वीर" },
  'mobileStudioBackground.line.polish': { english: "AI fine-tune", hinglish: "AI fine-tune", hindi: "AI फ़ाइन-ट्यून" },
  'mobileStudioBackground.line.auto_pick': { english: "AI picks the look", hinglish: "AI look chunta hai", hindi: "AI लुक चुनता है" },

  // Current background
  'mobileStudioBackground.currentTitle': { english: "On this video now", hinglish: "Abhi is video par", hindi: "अभी इस वीडियो पर" },
  'mobileStudioBackground.currentReady': { english: "Ready", hinglish: "Taiyaar", hindi: "तैयार" },
  'mobileStudioBackground.currentWorking': { english: "Being made…", hinglish: "Ban raha hai…", hindi: "बन रहा है…" },
  'mobileStudioBackground.currentFailed': { english: "Failed", hinglish: "Fail ho gaya", hindi: "विफल" },
  'mobileStudioBackground.currentAuto': { english: "Fully AI", hinglish: "Poora AI", hindi: "पूरा AI" },
  'mobileStudioBackground.remove': { english: "Remove background", hinglish: "Background hatayein", hindi: "बैकग्राउंड हटाएँ" },
  'mobileStudioBackground.removeTitle': { english: "Remove the new background?", hinglish: "Naya background hatayein?", hindi: "नया बैकग्राउंड हटाएँ?" },
  'mobileStudioBackground.removeBody': { english: "Your video goes back to how it was filmed.", hinglish: "Aapka video waisa hi ho jayega jaisa shoot hua tha.", hindi: "आपका वीडियो वैसा ही हो जाएगा जैसा शूट हुआ था।" },
  'mobileStudioBackground.removeYes': { english: "Remove", hinglish: "Hatayein", hindi: "हटाएँ" },
});

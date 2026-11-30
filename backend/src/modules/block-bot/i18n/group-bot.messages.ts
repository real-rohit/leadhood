/**
 * WhatsApp group bot replies (form fill, product post, tasks, call recordings, packing)
 * in English / Hinglish / Hindi. `{name}` is filled from params; names and text people
 * typed go in as params and are never translated.
 */
export const GROUP_BOT_MESSAGES = {
  'gb.em.reportTitle': {
    english: "📋 Morning EM · {day}",
    hinglish: "📋 Morning EM · {day}",
    hindi: "📋 मॉर्निंग EM · {day}",
  },
  'gb.em.reportEmpty': {
    english: "Nobody has opened the Morning EM yet.",
    hinglish: "Abhi tak kisi ne Morning EM nahi khola.",
    hindi: "अभी तक किसी ने मॉर्निंग EM नहीं खोला।",
  },
  'gb.em.reportCount': {
    english: "Done: {done} of {total}",
    hinglish: "Poora kiya: {total} mein se {done}",
    hindi: "पूरा किया: {total} में से {done}",
  },
  'gb.em.lineFlagged': {
    english: "⚠️ {name} kept a low calls plan: {calls} (minimum {min})",
    hinglish: "⚠️ {name} ne kam call ka plan rakha: {calls} (kam se kam {min})",
    hindi: "⚠️ {name} ने कम कॉल का प्लान रखा: {calls} (कम से कम {min})",
  },
  'gb.em.linePending': {
    english: "⏳ {name}: has not opened the EM",
    hinglish: "⏳ {name}: EM khola hi nahi",
    hindi: "⏳ {name}: EM खोला ही नहीं",
  },
  'gb.em.lineOpen': {
    english: "⏳ {name}: started, not finished",
    hinglish: "⏳ {name}: shuru kiya, poora nahi kiya",
    hindi: "⏳ {name}: शुरू किया, पूरा नहीं किया",
  },
  'gb.em.lineSkipped': {
    english: "➖ {name}: let in without the EM today",
    hinglish: "➖ {name}: aaj bina EM ke chhoot di gayi",
    hindi: "➖ {name}: आज बिना EM के छूट दी गई",
  },
  'gb.em.lineDone': {
    english: "✅ {name}: score {score}/100 · plan {calls} calls, {tasks} tasks, {visits} visits · yesterday talked to {connected} of {dialed} dialed",
    hinglish: "✅ {name}: score {score}/100 · plan {calls} call, {tasks} kaam, {visits} visit · kal {dialed} dial, {connected} se baat",
    hindi: "✅ {name}: स्कोर {score}/100 · प्लान {calls} कॉल, {tasks} काम, {visits} विज़िट · कल {dialed} डायल, {connected} से बात",
  },
  'gb.em.lineMistake': {
    english: "   ↳ Yesterday's mistake: {text}",
    hinglish: "   ↳ Kal ki galti: {text}",
    hindi: "   ↳ कल की गलती: {text}",
  },
  'gb.em.reportHint': {
    english: "Write here to see more or change something. Write \"help\" for the list.",
    hinglish: "Aur dekhna ya kuch badalna ho to yahin likho. List ke liye \"help\" likho.",
    hindi: "और देखना या कुछ बदलना हो तो यहीं लिखो। लिस्ट के लिए \"help\" लिखो।",
  },
  'gb.em.memberTitle': {
    english: "👤 {name} · Morning EM · {day}",
    hinglish: "👤 {name} · Morning EM · {day}",
    hindi: "👤 {name} · मॉर्निंग EM · {day}",
  },
  'gb.em.memberCalls': {
    english: "Yesterday: plan {planned} calls · dialed {dialed} · talked to {connected} · {unique} different numbers · {long} calls over a minute",
    hinglish: "Kal: plan {planned} call · dial {dialed} · baat {connected} · {unique} alag number · {long} call 1 minute se upar",
    hindi: "कल: प्लान {planned} कॉल · डायल {dialed} · बात {connected} · {unique} अलग नंबर · {long} कॉल 1 मिनट से ऊपर",
  },
  'gb.em.memberPlan': {
    english: "Today: {calls} calls, {tasks} tasks, {visits} visits · score {score}/100",
    hinglish: "Aaj: {calls} call, {tasks} kaam, {visits} visit · score {score}/100",
    hindi: "आज: {calls} कॉल, {tasks} काम, {visits} विज़िट · स्कोर {score}/100",
  },
  'gb.em.memberMistake': {
    english: "❌ {customer}: said \"{said}\" → should say: {better}",
    hinglish: "❌ {customer}: bola \"{said}\" → bolna tha: {better}",
    hindi: "❌ {customer}: बोला \"{said}\" → बोलना था: {better}",
  },
  'gb.em.memberAnswer': {
    english: "• {question}\n   → {answer}",
    hinglish: "• {question}\n   → {answer}",
    hindi: "• {question}\n   → {answer}",
  },
  'gb.em.memberNone': {
    english: "{name} has no Morning EM on {day}.",
    hinglish: "{name} ka {day} ka koi Morning EM nahi hai.",
    hindi: "{name} का {day} का कोई मॉर्निंग EM नहीं है।",
  },
  'gb.em.everyone': {
    english: "every calling member",
    hinglish: "sabhi calling member",
    hindi: "सभी कॉलिंग मेंबर",
  },
  'gb.em.setOn': {
    english: "Morning EM is ON.",
    hinglish: "Morning EM CHALU hai.",
    hindi: "मॉर्निंग EM चालू है।",
  },
  'gb.em.setOff': {
    english: "Morning EM is OFF.",
    hinglish: "Morning EM BAND hai.",
    hindi: "मॉर्निंग EM बंद है।",
  },
  'gb.em.setWho': {
    english: "For: {who}",
    hinglish: "Kis ke liye: {who}",
    hindi: "किसके लिए: {who}",
  },
  'gb.em.setNumbers': {
    english: "Minimum calls {calls} · minimum visits {visits} · late tasks a day {late} · warnings {warnings}",
    hinglish: "Kam se kam call {calls} · kam se kam visit {visits} · roz late kaam {late} · warning {warnings}",
    hindi: "कम से कम कॉल {calls} · कम से कम विज़िट {visits} · रोज़ लेट काम {late} · चेतावनी {warnings}",
  },
  'gb.em.setTimes': {
    english: "Office {start} to {end} · report at {report}",
    hinglish: "Office {start} se {end} · report {report} baje",
    hindi: "ऑफिस {start} से {end} · रिपोर्ट {report} बजे",
  },
  'gb.em.setStepsOff': {
    english: "Parts switched off: {steps}",
    hinglish: "Band hisse: {steps}",
    hindi: "बंद हिस्से: {steps}",
  },
  'gb.em.setQuestion': {
    english: "Question {n}: {text}",
    hinglish: "Sawaal {n}: {text}",
    hindi: "सवाल {n}: {text}",
  },
  'gb.em.setTraining': {
    english: "Practice {n}: {text}",
    hinglish: "Training {n}: {text}",
    hindi: "ट्रेनिंग {n}: {text}",
  },
  'gb.em.setPlanQuestion': {
    english: "Plan question {n}: {text}",
    hinglish: "Plan ka sawaal {n}: {text}",
    hindi: "प्लान का सवाल {n}: {text}",
  },
  'gb.em.setLeadReason': {
    english: "Lead reason {n}: {text}",
    hinglish: "Lead ki wajah {n}: {text}",
    hindi: "लीड की वजह {n}: {text}",
  },
  'gb.em.setRules': {
    english: "Call rules: {text}",
    hinglish: "Call ke niyam: {text}",
    hindi: "कॉल के नियम: {text}",
  },
  'gb.em.setMember': {
    english: "{name} has their own: {rules}",
    hinglish: "{name} ke liye alag: {rules}",
    hindi: "{name} के लिए अलग: {rules}",
  },
  'gb.em.saved': {
    english: "✅ Saved.",
    hinglish: "✅ Save ho gaya.",
    hindi: "✅ सेव हो गया।",
  },
  'gb.em.savedFor': {
    english: "✅ Saved for {name}.",
    hinglish: "✅ {name} ke liye save ho gaya.",
    hindi: "✅ {name} के लिए सेव हो गया।",
  },
  'gb.em.nothing': {
    english: "Nothing to change: it is already that way.",
    hinglish: "Badalne ko kuch nahi: ye pehle se aisa hi hai.",
    hindi: "बदलने को कुछ नहीं: ये पहले से ऐसा ही है।",
  },
  'gb.em.offNeedsList': {
    english: "The EM is on for everyone. To switch it off for one person, first switch it on person by person.",
    hinglish: "EM sabke liye chalu hai. Ek bande ke liye band karne ko pehle ise ek ek bande ke liye chalu karo.",
    hindi: "EM सबके लिए चालू है। एक व्यक्ति के लिए बंद करने को पहले इसे एक-एक व्यक्ति के लिए चालू करो।",
  },
  'gb.em.ownerOnly': {
    english: "Only an owner or admin can change the Morning EM.",
    hinglish: "Morning EM sirf owner ya admin badal sakte hain.",
    hindi: "मॉर्निंग EM सिर्फ़ मालिक या एडमिन बदल सकते हैं।",
  },
  'gb.em.skipped': {
    english: "✅ {name} can open the app today without the EM.",
    hinglish: "✅ {name} aaj bina EM ke app khol sakte hain.",
    hindi: "✅ {name} आज बिना EM के ऐप खोल सकते हैं।",
  },
  'gb.em.notValid': {
    english: "That value does not fit. Nothing was changed.",
    hinglish: "Ye value sahi nahi baithti. Kuch nahi badla.",
    hindi: "ये मान सही नहीं बैठता। कुछ नहीं बदला।",
  },
  'gb.em.failed': {
    english: "Could not do that right now. Try again in a little while.",
    hinglish: "Abhi ye nahi ho paya. Thodi der mein dobara likho.",
    hindi: "अभी ये नहीं हो पाया। थोड़ी देर में दोबारा लिखो।",
  },
  'gb.em.help1': {
    english: "You can write here, in your own words:",
    hinglish: "Yahan apne shabdon mein likh sakte ho:",
    hindi: "यहाँ अपने शब्दों में लिख सकते हो:",
  },
  'gb.em.help2': {
    english: "• \"report\" or \"show Meenu's EM\"",
    hinglish: "• \"report\" ya \"Meenu ka EM dikhao\"",
    hindi: "• \"report\" या \"Meenu का EM दिखाओ\"",
  },
  'gb.em.help3': {
    english: "• \"set minimum calls to 80\" or \"for Meenu minimum calls 80\"",
    hinglish: "• \"kam se kam call 80 karo\" ya \"Meenu ke liye kam se kam call 80\"",
    hindi: "• \"कम से कम कॉल 80 करो\" या \"Meenu के लिए कम से कम कॉल 80\"",
  },
  'gb.em.help4': {
    english: "• \"add question: how many old customers will you call today?\"",
    hinglish: "• \"sawaal jodo: aaj kitne purane customer ko call karoge?\"",
    hindi: "• \"सवाल जोड़ो: आज कितने पुराने ग्राहक को कॉल करोगे?\"",
  },
  'gb.em.help5': {
    english: "• \"add practice: customer says rate is high → answer: ...\"",
    hinglish: "• \"training jodo: customer bole rate zyada hai → jawab: ...\"",
    hindi: "• \"ट्रेनिंग जोड़ो: ग्राहक बोले रेट ज़्यादा है → जवाब: ...\"",
  },
  'gb.em.help6': {
    english: "• \"switch training off for Shifa\" · \"turn the EM on for Shifa\" · \"let Chotu skip today\"",
    hinglish: "• \"Shifa ke liye training band karo\" · \"Shifa ke liye EM chalu karo\" · \"Chotu ko aaj chhoot do\"",
    hindi: "• \"Shifa के लिए ट्रेनिंग बंद करो\" · \"Shifa के लिए EM चालू करो\" · \"Chotu को आज छूट दो\"",
  },
  'gb.em.help8': {
    english: "• \"add plan question: how many quotes will you send today? minimum 5\" · \"add lead reason: wrong city → advice: ...\"",
    hinglish: "• \"plan ka sawaal jodo: aaj kitne quote bhejoge? kam se kam 5\" · \"lead ki wajah jodo: galat sheher → salah: ...\"",
    hindi: "• \"प्लान का सवाल जोड़ो: आज कितने कोट भेजोगे? कम से कम 5\" · \"लीड की वजह जोड़ो: गलत शहर → सलाह: ...\"",
  },
  'gb.em.help7': {
    english: "• \"show settings\"",
    hinglish: "• \"setting dikhao\"",
    hindi: "• \"सेटिंग दिखाओ\"",
  },
  'gb.ask.failed': {
    english: 'Couldn\'t fetch this entry\'s details right now; ask again in a little while.',
    hinglish: 'Abhi is entry ki details nahi nikal paaya, thodi der me poochho.',
    hindi: 'अभी इस एंट्री की जानकारी नहीं निकाल पाया, थोड़ी देर में पूछें।',
  },
  'gb.ask.notRecorded': {
    english: 'This detail is not in this entry.',
    hinglish: 'Is entry me ye detail nahi mili.',
    hindi: 'इस एंट्री में यह जानकारी नहीं मिली।',
  },
  'gb.call.alreadySaved': {
    english: 'This recording is already saved; change the number in Leadhood.',
    hinglish: 'Ye recording pehle hi save ho chuki hai; number Leadhood me badlo.',
    hindi: 'यह रिकॉर्डिंग पहले ही सेव हो चुकी है; नंबर Leadhood में बदलें।',
  },
  'gb.call.askNumber': {
    english: '📞 Send this recording\'s customer number (reply to this message).',
    hinglish: '📞 Is recording ka customer number bhejo (is message pe reply karke).',
    hindi: '📞 इस रिकॉर्डिंग का ग्राहक नंबर भेजें (इस मैसेज पर रिप्लाई करके)।',
  },
  'gb.call.downloadFailed': {
    english: 'The recording did not download, please send it again.',
    hinglish: 'Recording download nahi ho payi, please dobara bhejo.',
    hindi: 'रिकॉर्डिंग डाउनलोड नहीं हो पाई, कृपया दोबारा भेजें।',
  },
  'gb.call.savedLead': {
    english: '✅ Recording saved — {lead} ({phone})',
    hinglish: '✅ Recording save — {lead} ({phone})',
    hindi: '✅ रिकॉर्डिंग सेव — {lead} ({phone})',
  },
  'gb.call.savedNoLead': {
    english: '✅ Recording saved — {phone} (no lead with this number in Leadhood)',
    hinglish: '✅ Recording save — {phone} (Leadhood me is number ki lead nahi hai)',
    hindi: '✅ रिकॉर्डिंग सेव — {phone} (Leadhood में इस नंबर की लीड नहीं है)',
  },
  'gb.change.header': {
    english: '✏️ *{title}* — this will change:',
    hinglish: '✏️ *{title}* — ye badlega:',
    hindi: '✏️ *{title}* — यह बदलेगा:',
  },
  'gb.change.inactive': {
    english: 'Inactive (hidden from the catalog)',
    hinglish: 'Inactive (catalog se chhup jayega)',
    hindi: 'Inactive (कैटलॉग से छिप जाएगा)',
  },
  'gb.change.kept': {
    english: '👍 OK, nothing changed.',
    hinglish: '👍 Theek hai, kuch nahi badla.',
    hindi: '👍 ठीक है, कुछ नहीं बदला।',
  },
  'gb.change.removed': {
    english: 'removed',
    hinglish: 'hata diya',
    hindi: 'हटा दिया',
  },
  'gb.change.sold': {
    english: 'Sold (leaves the catalog)',
    hinglish: 'Sold (catalog se hat jayega)',
    hindi: 'Sold (कैटलॉग से हट जाएगा)',
  },
  'gb.check.invalid': {
    english: '{label}: send a valid {type} value.',
    hinglish: '{label}: valid {type} value batao.',
    hindi: '{label}: सही {type} मान बताएँ।',
  },
  'gb.check.notInList': {
    english: '{label}: "{value}" is not in the list ({options}). Correct value?',
    hinglish: '{label}: "{value}" list me nahi mila ({options}). Sahi value?',
    hindi: '{label}: "{value}" सूची में नहीं मिला ({options})। सही मान?',
  },
  'gb.check.phone10': {
    english: '{label}: "{value}" doesn\'t look like a valid number — send a 10-digit number.',
    hinglish: '{label}: "{value}" sahi number nahi lag raha — sahi 10 digit number bhejo.',
    hindi: '{label}: "{value}" सही नंबर नहीं लग रहा — सही 10 अंकों का नंबर भेजें।',
  },
  'gb.check.phoneCountry': {
    english: '{label}: "{value}" doesn\'t look like a valid number — send the number with country code.',
    hinglish: '{label}: "{value}" sahi number nahi lag raha — sahi number (country code ke saath) bhejo.',
    hindi: '{label}: "{value}" सही नंबर नहीं लग रहा — सही नंबर (कंट्री कोड के साथ) भेजें।',
  },
  'gb.draft.cancelled': {
    english: '❌ OK, cancelled the {what}.',
    hinglish: '❌ Theek hai, {what} cancel kar diya.',
    hindi: '❌ ठीक है, {what} रद्द कर दी।',
  },
  'gb.draft.paused': {
    english: 'Paused the unfinished {what} (no reply for 30 min); a manager can resume it from the Actions panel. Reading the new message now.',
    hinglish: 'Pichli adhuri {what} (30 min se jawab nahi aaya) pause ki hai; manager Actions panel se resume kar sakte hain. Ab naya message padh raha hu.',
    hindi: 'अधूरी {what} (30 मिनट से जवाब नहीं आया) रोक दी है; मैनेजर Actions पैनल से फिर शुरू कर सकते हैं। अब नया मैसेज पढ़ रहा हूँ।',
  },
  'gb.draft.pausedShort': {
    english: 'Paused the unfinished {what} (no reply for 30 min)',
    hinglish: 'Pichli adhuri {what} pause kar di (30 min se jawab nahi aaya)',
    hindi: 'अधूरी {what} रोक दी (30 मिनट से जवाब नहीं आया)',
  },
  'gb.edit.alreadyRemoved': {
    english: 'This entry was already removed.',
    hinglish: 'Ye entry pehle hi hata di gayi thi.',
    hindi: 'यह एंट्री पहले ही हटा दी गई थी।',
  },
  'gb.edit.changedSince': {
    english: 'This entry has changed since then. Look at the new details and send the edit again.',
    hinglish: 'Is entry me tab se badlav hua hai. Nayi details dekh kar edit dobara bolo.',
    hindi: 'इस एंट्री में तब से बदलाव हुआ है। नई जानकारी देखकर बदलाव दोबारा बोलें।',
  },
  'gb.edit.confirmDeleteForm': {
    english: '🗑️ Remove this *{form}* entry?\n{label}\n\n✅ remove · ❌ keep',
    hinglish: '🗑️ *{form}* ki ye entry hata du?\n{label}\n\n✅ hatao · ❌ rehne do',
    hindi: '🗑️ *{form}* की यह एंट्री हटा दूँ?\n{label}\n\n✅ हटाओ · ❌ रहने दो',
  },
  'gb.edit.confirmDeleteLot': {
    english: '🗑️ Delete *{title}* from EasyStone?\n\n✅ delete · ❌ keep',
    hinglish: '🗑️ *{title}* EasyStone se delete kar du?\n\n✅ delete · ❌ rehne do',
    hindi: '🗑️ *{title}* EasyStone से हटा दूँ?\n\n✅ delete · ❌ रहने दो',
  },
  'gb.edit.confirmDeleteProduct': {
    english: '🗑️ Remove *{title}* from the Leadhood catalog?\n\n✅ remove · ❌ keep',
    hinglish: '🗑️ *{title}* Leadhood catalog se hata du?\n\n✅ hatao · ❌ rehne do',
    hindi: '🗑️ *{title}* Leadhood कैटलॉग से हटा दूँ?\n\n✅ हटाओ · ❌ रहने दो',
  },
  'gb.edit.failed': {
    english: 'Couldn\'t change this entry right now: {error}',
    hinglish: 'Ye entry abhi badal nahi paaya: {error}',
    hindi: 'यह एंट्री अभी नहीं बदल पाया: {error}',
  },
  'gb.edit.formDeleted': {
    english: '🗑️ Removed the {title} entry. (A manager can bring it back in Leadhood.)',
    hinglish: '🗑️ {title} ki entry hata di. (Leadhood me manager wapas la sakta hai.)',
    hindi: '🗑️ {title} की एंट्री हटा दी। (Leadhood में मैनेजर वापस ला सकते हैं।)',
  },
  'gb.edit.formUpdated': {
    english: '✅ The {title} entry is updated.',
    hinglish: '✅ {title} ki entry update ho gayi.',
    hindi: '✅ {title} की एंट्री अपडेट हो गई।',
  },
  'gb.edit.gone': {
    english: 'This entry is no longer there (it may already have been removed).',
    hinglish: 'Ye entry ab nahi mili (shayad pehle hi hata di gayi).',
    hindi: 'यह एंट्री अब नहीं मिली (शायद पहले ही हटा दी गई)।',
  },
  'gb.edit.lotDeleted': {
    english: '🗑️ {title} deleted from Leadhood.',
    hinglish: '🗑️ {title} Leadhood se delete ho gaya.',
    hindi: '🗑️ {title} Leadhood से हटा दिया गया।',
  },
  'gb.edit.lotStatus': {
    english: '🔖 {title} status updated.',
    hinglish: '🔖 {title} ka status update ho gaya.',
    hindi: '🔖 {title} का स्टेटस अपडेट हो गया।',
  },
  'gb.edit.lotUpdated': {
    english: '✅ {title} updated on Leadhood.',
    hinglish: '✅ {title} Leadhood pe update ho gaya.',
    hindi: '✅ {title} Leadhood पर अपडेट हो गया।',
  },
  'gb.edit.noCatalog': {
    english: '⚠️ The catalog connection is not set up (Settings → Integrations).',
    hinglish: '⚠️ Catalog connection abhi set nahi hai (Settings → Integrations).',
    hindi: '⚠️ कैटलॉग कनेक्शन अभी सेट नहीं है (Settings → Integrations)।',
  },
  'gb.edit.noCatalogId': {
    english: 'This lot\'s catalog id was not found — change it in Leadhood itself.',
    hinglish: 'Is lot ka catalog id nahi mila — isko Leadhood me hi badlo.',
    hindi: 'इस लॉट का कैटलॉग id नहीं मिला — इसे Leadhood में ही बदलें।',
  },
  'gb.edit.noPermission': {
    english: 'You no longer have permission to edit this entry.',
    hinglish: 'Ab is entry ko edit karne ki permission nahi hai.',
    hindi: 'अब इस एंट्री को बदलने की अनुमति नहीं है।',
  },
  'gb.edit.notAnOption': {
    english: '"{value}" is not an option for {label}. Use one of: {options}',
    hinglish: '"{value}" {label} me nahi hai. Inme se likho: {options}',
    hindi: '"{value}" {label} में नहीं है। इनमें से लिखें: {options}',
  },
  'gb.edit.productDeleted': {
    english: '🗑️ {title} removed from Leadhood.',
    hinglish: '🗑️ {title} Leadhood se hata diya.',
    hindi: '🗑️ {title} Leadhood से हटा दिया।',
  },
  'gb.edit.productUpdated': {
    english: '✅ {title} updated.',
    hinglish: '✅ {title} update ho gaya.',
    hindi: '✅ {title} अपडेट हो गया।',
  },
  'gb.edit.saveFailed': {
    english: '⚠️ The change was not saved: {error}',
    hinglish: '⚠️ Badlav save nahi hua: {error}',
    hindi: '⚠️ बदलाव सेव नहीं हुआ: {error}',
  },
  'gb.edit.notYours': {
    english: '{name} made this entry — only they or a manager can change it.',
    hinglish: 'Ye entry {name} ne bhari thi — wahi ya manager isko badal sakte hain.',
    hindi: 'ये एंट्री {name} ने भरी थी — वही या मैनेजर इसे बदल सकते हैं।',
  },
  'gb.edit.unclearForm': {
    english: 'Couldn\'t understand what to change. Write e.g. "set city to Ajmer" — or "delete".',
    hinglish: 'Kya badalna hai samajh nahi aaya. Jaise likho: "city Ajmer kar do" — ya "delete".',
    hindi: 'क्या बदलना है समझ नहीं आया। ऐसे लिखें: "city Ajmer कर दो" — या "delete"।',
  },
  'gb.edit.unclearLot': {
    english: 'Couldn\'t understand what to change. Write e.g. "set price 470", "sold", "hold", "hide" — or "delete".',
    hinglish: 'Kya badalna hai samajh nahi aaya. Jaise likho: "price 470 kar do", "sold", "hold", "hide" — ya "delete".',
    hindi: 'क्या बदलना है समझ नहीं आया। ऐसे लिखें: "price 470 कर दो", "sold", "hold", "hide" — या "delete"।',
  },
  'gb.edit.unclearProduct': {
    english: 'Couldn\'t understand what to change. Write e.g. "set price 470" — or "delete".',
    hinglish: 'Kya badalna hai samajh nahi aaya. Jaise likho: "price 470 kar do" — ya "delete".',
    hindi: 'क्या बदलना है समझ नहीं आया। ऐसे लिखें: "price 470 कर दो" — या "delete"।',
  },
  'gb.hint.change': {
    english: 'Send ✅ to change it, ❌ to keep it.',
    hinglish: '✅ likho badalne ke liye, ❌ rehne do.',
    hindi: 'बदलने के लिए ✅ लिखें, ❌ रहने दो।',
  },
  'gb.hint.confirm': {
    english: 'Send ✅ to save; if something is wrong, write the correct value; ❌ to cancel.',
    hinglish: '✅ likho save karne ke liye, galti ho to sahi value likho, ❌ cancel.',
    hindi: 'सेव करने के लिए ✅ लिखें, गलती हो तो सही मान लिखें, ❌ रद्द।',
  },
  'gb.list.askFirst': {
    english: 'First ask for the list of forms, then use a number from that list (e.g. "in the 3rd one set city to Ajmer"). The list is valid for 30 minutes.',
    hinglish: 'Pehle forms ki list maango, phir usi list ka number bolo (jaise: 3rd wale me city Ajmer karo). List 30 minute tak valid hai.',
    hindi: 'पहले फ़ॉर्म की सूची माँगें, फिर उसी सूची का नंबर बोलें (जैसे: तीसरे वाले में city Ajmer करो)। सूची 30 मिनट तक मान्य है।',
  },
  'gb.list.dateUnclear': {
    english: 'The date range is not clear. Send the start and end date as DD/MM/YYYY.',
    hinglish: 'Date range clear nahi hai. Start aur end date DD/MM/YYYY me batao.',
    hindi: 'तारीख़ की सीमा साफ़ नहीं है। शुरू और आख़िरी तारीख़ DD/MM/YYYY में बताएँ।',
  },
  'gb.list.entryDeleted': {
    english: 'This entry has been deleted; ask for a new list.',
    hinglish: 'Ye entry delete ho chuki hai; nayi list maango.',
    hindi: 'यह एंट्री हटाई जा चुकी है; नई सूची माँगें।',
  },
  'gb.list.entryGone': {
    english: 'This entry is no longer there; ask for a new list.',
    hinglish: 'Ye entry ab nahi mili; nayi list maango.',
    hindi: 'यह एंट्री अब नहीं मिली; नई सूची माँगें।',
  },
  'gb.list.failed': {
    english: 'Couldn\'t fetch the saved forms right now; ask again in a little while. No entry was changed.',
    hinglish: 'Abhi saved forms nahi nikal paaya; thodi der me dobara poochho. Koi entry change nahi ki.',
    hindi: 'अभी सेव फ़ॉर्म नहीं निकाल पाया; थोड़ी देर में दोबारा पूछें। कोई एंट्री नहीं बदली।',
  },
  'gb.list.header': {
    english: '📋 Submitted forms in this group: {total} total{more}\n{items}\n\nAsk by number or say an edit: "in the 3rd one set city to Ajmer". You will be asked to confirm before an edit. The list is valid for 30 minutes.',
    hinglish: '📋 Is group ke submitted forms: {total} total{more}\n{items}\n\nNumber se poochho ya edit bolo: "3rd wale me city Ajmer karo". Edit se pehle confirmation aayega. List 30 minute valid hai.',
    hindi: '📋 इस ग्रुप के भरे गए फ़ॉर्म: कुल {total}{more}\n{items}\n\nनंबर से पूछें या बदलाव बोलें: "तीसरे वाले में city Ajmer करो"। बदलाव से पहले पुष्टि माँगी जाएगी। सूची 30 मिनट तक मान्य है।',
  },
  'gb.list.latestShown': {
    english: ' (latest {n} shown; narrow by date/name)',
    hinglish: ' (latest {n} shown; date/name se narrow karo)',
    hindi: ' (आख़िरी {n} दिखाए; तारीख़/नाम से छाँटें)',
  },
  'gb.help.form': {
    english: '📋 This group fills the *{form}* form. Send a photo (register, slip, bill) or type the details:\nNeeded: {required}{optional}\nI read the photo myself and ask only for what is missing.',
    hinglish: '📋 Yeh group *{form}* form bharta hai. Photo bhejo (register, parchi, bill) ya details likh do:\nZaroori: {required}{optional}\nPhoto main khud padh leta hu, sirf jo kami hai wahi poochunga.',
    hindi: '📋 यह ग्रुप *{form}* फ़ॉर्म भरता है। फ़ोटो भेजें (रजिस्टर, पर्ची, बिल) या जानकारी लिखें:\nज़रूरी: {required}{optional}\nफ़ोटो मैं खुद पढ़ लेता हूँ, सिर्फ़ जो कमी है वही पूछूँगा।',
  },
  'gb.help.optional': {
    english: '\nOptional: {fields}',
    hinglish: '\nOptional: {fields}',
    hindi: '\nवैकल्पिक: {fields}',
  },
  'gb.help.noForm': {
    english: 'This group has no form set up yet. Ask the owner to pick one in Leadhood → WhatsApp Groups → Actions.',
    hinglish: 'Is group me abhi koi form set nahi hai. Owner se Leadhood → WhatsApp Groups → Actions me form chunwa lo.',
    hindi: 'इस ग्रुप में अभी कोई फ़ॉर्म सेट नहीं है। मालिक से Leadhood → WhatsApp Groups → Actions में फ़ॉर्म चुनवाएँ।',
  },
  'gb.list.none': {
    english: 'No saved form entry in this group matches this filter.',
    hinglish: 'Is group ke saved forms me is filter se koi entry nahi mili.',
    hindi: 'इस ग्रुप के सेव फ़ॉर्म में इस फ़िल्टर से कोई एंट्री नहीं मिली।',
  },
  'gb.media.downloadFailed': {
    english: 'The attachment did not download. Please send it again or type its details.',
    hinglish: 'Attachment download nahi hui. Please dobara bhejo ya uski details text me likho.',
    hindi: 'अटैचमेंट डाउनलोड नहीं हुआ। कृपया दोबारा भेजें या उसकी जानकारी लिखकर भेजें।',
  },
  'gb.media.latestOnlyWarn': {
    english: 'Only the latest 6 photos/PDFs were read; check the entry and confirm.',
    hinglish: 'Sirf latest 6 photos/PDFs read hui; entry check karke confirm karo.',
    hindi: 'सिर्फ़ आख़िरी 6 फ़ोटो/PDF पढ़ी गईं; एंट्री जाँचकर पुष्टि करें।',
  },
  'gb.media.limitWarn': {
    english: 'The draft\'s media limit is full; check the entry.',
    hinglish: 'Draft ki media limit poori ho gayi; entry check karo.',
    hindi: 'ड्राफ़्ट की मीडिया सीमा पूरी हो गई; एंट्री जाँच लें।',
  },
  'gb.media.oneFailedWarn': {
    english: 'One attachment did not download; check the entry before saving.',
    hinglish: 'Ek attachment download nahi hui; save se pehle entry verify karo.',
    hindi: 'एक अटैचमेंट डाउनलोड नहीं हुआ; सेव से पहले एंट्री जाँच लें।',
  },
  'gb.media.readFailedWarn': {
    english: 'The photo/PDF could not be read; check the entry made from the text and confirm.',
    hinglish: 'Photo/PDF read nahi hui; text se bani entry ko check karke confirm karo.',
    hindi: 'फ़ोटो/PDF पढ़ी नहीं गई; टेक्स्ट से बनी एंट्री जाँचकर पुष्टि करें।',
  },
  'gb.media.someFailedWarn': {
    english: 'Some photos/PDFs could not be read; check the entry and confirm.',
    hinglish: 'Kuch photos/PDFs read nahi hui; entry check karke confirm karo.',
    hindi: 'कुछ फ़ोटो/PDF पढ़ी नहीं गईं; एंट्री जाँचकर पुष्टि करें।',
  },
  'gb.pack.added': {
    english: '✅ Added {added} rows to the packing list{forPi}. Now {rows} rows, {total}.',
    hinglish: '✅ Packing list{forPi} me {added} rows jodi. Ab {rows} rows, {total}.',
    hindi: '✅ पैकिंग लिस्ट{forPi} में {added} पंक्तियाँ जोड़ीं। अब {rows} पंक्तियाँ, {total}।',
  },
  'gb.pack.andMore': {
    english: ' and {n} more',
    hinglish: ' aur {n} aur',
    hindi: ' और {n} और',
  },
  'gb.pack.askPi': {
    english: 'Read {n} rows. Which PI is this packing list for? Reply with the PI number (e.g. 0012).',
    hinglish: '{n} rows padhi. Ye packing list kis PI ki hai? PI number reply karo (jaise 0012).',
    hindi: '{n} पंक्तियाँ पढ़ीं। यह पैकिंग लिस्ट किस PI की है? PI नंबर रिप्लाई करें (जैसे 0012)।',
  },
  'gb.pack.done': {
    english: '✅ Packing list {number}{forPi}: {rows} rows, {total}{note}.',
    hinglish: '✅ Packing list {number}{forPi}: {rows} rows, {total}{note}.',
    hindi: '✅ पैकिंग लिस्ट {number}{forPi}: {rows} पंक्तियाँ, {total}{note}।',
  },
  'gb.pack.draft': {
    english: '✅ Packing list draft{forPi}: {rows} rows, {total}{note}. Check and generate it in Leadhood.',
    hinglish: '✅ Packing list draft{forPi}: {rows} rows, {total}{note}. Leadhood me check karke generate karo.',
    hindi: '✅ पैकिंग लिस्ट ड्राफ़्ट{forPi}: {rows} पंक्तियाँ, {total}{note}। Leadhood में जाँचकर बनाएँ।',
  },
  'gb.pack.forCustomer': {
    english: ' for {name}',
    hinglish: ' ({name})',
    hindi: ' ({name})',
  },
  'gb.pack.forPi': {
    english: ' for PI {pi}',
    hinglish: ' (PI {pi})',
    hindi: ' (PI {pi})',
  },
  'gb.pack.makeFailed': {
    english: 'Could not make the packing list: {error}',
    hinglish: 'Packing list nahi ban paayi: {error}',
    hindi: 'पैकिंग लिस्ट नहीं बन पाई: {error}',
  },
  'gb.pack.noFormat': {
    english: 'No packing list format is set up. Ask the owner to add one in Settings → Proforma invoice.',
    hinglish: 'Packing list ka koi format set nahi hai. Owner se Settings → Proforma invoice me add karwao.',
    hindi: 'पैकिंग लिस्ट का कोई फ़ॉर्मेट सेट नहीं है। मालिक से Settings → Proforma invoice में जुड़वाएँ।',
  },
  'gb.pack.noLead': {
    english: ' (no lead with {phone} yet — link it on the Packing lists page)',
    hinglish: ' ({phone} ki koi lead abhi nahi — Packing lists page par link karo)',
    hindi: ' ({phone} की कोई लीड अभी नहीं — Packing lists पेज पर जोड़ें)',
  },
  'gb.pack.noPi': {
    english: 'No PI found with number "{pi}". Reply with the right PI number.',
    hinglish: '"{pi}" number ki koi PI nahi mili. Sahi PI number reply karo.',
    hindi: '"{pi}" नंबर की कोई PI नहीं मिली। सही PI नंबर रिप्लाई करें।',
  },
  'gb.pack.noRows': {
    english: 'No packing rows found in this. Please send a clearer photo or type the rows (L x W x pieces).',
    hinglish: 'Isme packing rows nahi mili. Saaf photo bhejo ya rows likh do (L x W x pieces).',
    hindi: 'इसमें पैकिंग पंक्तियाँ नहीं मिलीं। साफ़ फ़ोटो भेजें या पंक्तियाँ लिखें (L x W x pieces)।',
  },
  'gb.pack.pdfFailed': {
    english: '✅ Packing list draft{forPi}: {rows} rows, {total}{note}. The PDF could not be made: {error}. Fix it in Leadhood → Packing lists.',
    hinglish: '✅ Packing list draft{forPi}: {rows} rows, {total}{note}. PDF nahi ban paaya: {error}. Leadhood → Packing lists me theek karo.',
    hindi: '✅ पैकिंग लिस्ट ड्राफ़्ट{forPi}: {rows} पंक्तियाँ, {total}{note}। PDF नहीं बन पाई: {error}। Leadhood → Packing lists में ठीक करें।',
  },
  'gb.pack.pdfNotSent': {
    english: '{caption} The PDF could not be sent here; download it from Leadhood → Packing lists.',
    hinglish: '{caption} PDF yahan nahi bhej paaya; Leadhood → Packing lists se download karo.',
    hindi: '{caption} PDF यहाँ नहीं भेज पाया; Leadhood → Packing lists से डाउनलोड करें।',
  },
  'gb.pack.readFailed': {
    english: 'Could not read this packing list. Please send a clearer photo or type the rows.',
    hinglish: 'Ye packing list padh nahi paaya. Saaf photo bhejo ya rows likh do.',
    hindi: 'यह पैकिंग लिस्ट पढ़ नहीं पाया। साफ़ फ़ोटो भेजें या पंक्तियाँ लिखें।',
  },
  'gb.pack.reading': {
    english: '⏳ Reading the packing list…',
    hinglish: '⏳ Packing list padh raha hoon…',
    hindi: '⏳ पैकिंग लिस्ट पढ़ रहा हूँ…',
  },
  'gb.pack.readingPdf': {
    english: '⏳ Reading the packing list… the PDF comes here in about a minute.',
    hinglish: '⏳ Packing list padh raha hoon… PDF lagbhag ek minute me yahan aayega.',
    hindi: '⏳ पैकिंग लिस्ट पढ़ रहा हूँ… PDF लगभग एक मिनट में यहाँ आएगी।',
  },
  'gb.pack.rowsOff': {
    english: 'Check row(s) {rows}{more}: the size read doesn\'t give the area written on that line',
    hinglish: 'Row {rows}{more} check karo: padhe gaye size se us line ka likha area nahi aata',
    hindi: 'पंक्ति {rows}{more} जाँचें: पढ़े गए साइज़ से उस लाइन का लिखा क्षेत्रफल नहीं आता',
  },
  'gb.pack.totalOff': {
    english: 'The sheet says {total} {unit} — please check the rows',
    hinglish: 'Sheet me {total} {unit} likha hai — rows check karo',
    hindi: 'शीट में {total} {unit} लिखा है — पंक्तियाँ जाँचें',
  },
  'gb.product.missingFields': {
    english: 'These details are missing: {fields}. Check Settings → Product fields',
    hinglish: 'Ye details nahi mili: {fields}. Settings → Product fields check karo',
    hindi: 'ये जानकारी नहीं मिली: {fields}। Settings → Product fields देखें',
  },
  'gb.product.saved': {
    english: '✅ {title} saved on Leadhood. To change it, reply to this message (e.g. "set price 470" or "delete").',
    hinglish: '✅ {title} Leadhood pe save ho gaya. Badalna ho to is message pe reply karke likho (jaise "price 470 kar do" ya "delete").',
    hindi: '✅ {title} Leadhood पर सेव हो गया। बदलना हो तो इस मैसेज पर रिप्लाई करके लिखें (जैसे "price 470 कर दो" या "delete")।',
  },
  'gb.product.savedLot': {
    english: '✅ {title} saved on Leadhood. It will show in the catalog in a little while.\nTo change it, reply to this message: "set price 470", "sold", "hold", "hide" or "delete".',
    hinglish: '✅ {title} Leadhood pe save ho gaya. Catalog me thodi der me dikhega.\nBadalna ho to is message pe reply karo: "price 470 kar do", "sold", "hold", "hide" ya "delete".',
    hindi: '✅ {title} Leadhood पर सेव हो गया। कैटलॉग में थोड़ी देर में दिखेगा।\nबदलना हो तो इस मैसेज पर रिप्लाई करें: "price 470 कर दो", "sold", "hold", "hide" या "delete"।',
  },
  'gb.product.savedShort': {
    english: '✅ {title} saved on Leadhood',
    hinglish: '✅ {title} Leadhood pe save ho gaya',
    hindi: '✅ {title} Leadhood पर सेव हो गया',
  },
  'gb.product.saving': {
    english: '⏳ Saving the lot on Leadhood…',
    hinglish: '⏳ Leadhood pe lot save ho raha hai…',
    hindi: '⏳ Leadhood पर लॉट सेव हो रहा है…',
  },
  'gb.product.unsure': {
    english: 'No answer after the upload and {title} is not in the catalog yet. Check Leadhood before sending it again',
    hinglish: 'Upload ke baad jawab nahi aaya aur {title} abhi tak catalog me nahi dikha. Dobara bhejne se pehle Leadhood me check kar lo',
    hindi: 'अपलोड के बाद जवाब नहीं आया और {title} अभी तक कैटलॉग में नहीं दिखा। दोबारा भेजने से पहले Leadhood में देख लें',
  },
  'gb.progress.uploaded': {
    english: '✅ Upload 100% done. Leadhood is saving the lot…{wait}',
    hinglish: '✅ Upload 100% ho gaya. Leadhood lot save kar raha hai…{wait}',
    hindi: '✅ अपलोड 100% हो गया। Leadhood लॉट सेव कर रहा है…{wait}',
  },
  'gb.progress.uploading': {
    english: '⏳ Uploading to Leadhood: {bar} {pct}%\n{count} photo/video · {sent} / {total} MB',
    hinglish: '⏳ Leadhood pe upload: {bar} {pct}%\n{count} photo/video · {sent} / {total} MB',
    hindi: '⏳ Leadhood पर अपलोड: {bar} {pct}%\n{count} फ़ोटो/वीडियो · {sent} / {total} MB',
  },
  'gb.q.and': {
    english: 'and',
    hinglish: 'aur',
    hindi: 'और',
  },
  'gb.q.ask': {
    english: '{who}please send the {fields}{subj}',
    hinglish: '{who}{subj}{fields} bata do',
    hindi: '{who}{subj}{fields} बताएँ',
  },
  'gb.q.askMedia': {
    english: '{who}please send the {fields} and photo/video{subj}',
    hinglish: '{who}{subj}{fields} bata do aur photo/video bhej do',
    hindi: '{who}{subj}{fields} बताएँ और फ़ोटो/वीडियो भेजें',
  },
  'gb.q.eg': {
    english: ' (e.g. {options})',
    hinglish: ' (jaise {options})',
    hindi: ' (जैसे {options})',
  },
  'gb.q.header': {
    english: '{who}please tell me:',
    hinglish: '{who}ye bata do please:',
    hindi: '{who}कृपया यह बताएँ:',
  },
  'gb.q.notInList': {
    english: '• {label}: "{value}" is not in the list — write the correct name{eg}',
    hinglish: '• {label}: "{value}" list me nahi mila — sahi naam likho{eg}',
    hindi: '• {label}: "{value}" सूची में नहीं मिला — सही नाम लिखें{eg}',
  },
  'gb.q.notInListShort': {
    english: '{who}{label} "{value}"{subj} is not in the list, send the correct one',
    hinglish: '{who}{subj}{label} "{value}" list me nahi mili, sahi likh do',
    hindi: '{who}{subj}{label} "{value}" सूची में नहीं मिली, सही लिखें',
  },
  'gb.q.or': {
    english: 'or',
    hinglish: 'ya',
    hindi: 'या',
  },
  'gb.q.sendDetails': {
    english: '{who}please send the details{subj}',
    hinglish: '{who}{subj}details bhej do',
    hindi: '{who}{subj}जानकारी भेजें',
  },
  'gb.q.sendDetailsMedia': {
    english: '{who}please send the details and photo/video{subj}',
    hinglish: '{who}{subj}details aur photo/video bhej do',
    hindi: '{who}{subj}जानकारी और फ़ोटो/वीडियो भेजें',
  },
  'gb.q.sendMedia': {
    english: '{who}please send the photo/video{subj}',
    hinglish: '{who}{subj}photo/video bhej do',
    hindi: '{who}{subj}फ़ोटो/वीडियो भेजें',
  },
  'gb.q.subject': {
    english: ' for {subject}',
    hinglish: '{subject} ki ',
    hindi: '{subject} की ',
  },
  'gb.q.who': {
    english: '{name}, ',
    hinglish: '{name} ji, ',
    hindi: '{name} जी, ',
  },
  'gb.read.failed': {
    english: 'The AI couldn\'t read it right now. The draft is safe; send the details again or a manager can resume it from the Actions panel.',
    hinglish: 'Abhi AI read nahi ho paaya. Draft safe hai; dobara details bhejo ya manager Actions panel se resume karein.',
    hindi: 'अभी AI पढ़ नहीं पाया। ड्राफ़्ट सुरक्षित है; जानकारी दोबारा भेजें या मैनेजर Actions पैनल से फिर शुरू करें।',
  },
  'gb.read.failedShort': {
    english: '❌ Couldn\'t read {label}, send the details again',
    hinglish: '❌ {label} read nahi hua, details dobara bhejo',
    hindi: '❌ {label} पढ़ा नहीं गया, जानकारी दोबारा भेजें',
  },
  'gb.read.noDetails': {
    english: '{name}, found no {form} details in this. Type the details or send a clear photo.',
    hinglish: '{name} ji, isme {form} ki koi detail nahi mili. Details likh do, ya saaf photo bhejo.',
    hindi: '{name} जी, इसमें {form} की कोई जानकारी नहीं मिली। जानकारी लिखें या साफ़ फ़ोटो भेजें।',
  },
  'gb.read.photoFailed': {
    english: '⚠️ {name} ji, the photo could not be read (AI service problem), so this entry is NOT saved. Type the details here, or send the photo again a little later.',
    hinglish: '⚠️ {name} ji, photo padh nahi paaya (AI service me dikkat), isliye yeh entry save NAHI hui. Details yahin likh do, ya thodi der baad photo dobara bhejo.',
    hindi: '⚠️ {name} जी, फ़ोटो पढ़ नहीं पाया (AI सेवा में दिक्कत), इसलिए यह एंट्री सेव नहीं हुई। जानकारी यहीं लिख दें, या थोड़ी देर बाद फ़ोटो दोबारा भेजें।',
  },
  'gb.read.photoFailed.credits': {
    english: '⚠️ {name} ji, the photo could not be read: the AI credits have run out. This entry is NOT saved. The owner has been told; send the photo again once the credits are topped up, or type the details here.',
    hinglish: '⚠️ {name} ji, photo padh nahi paaya: AI credits khatam ho gaye hain. Yeh entry save NAHI hui. Owner ko bata diya hai; credits top-up hote hi photo dobara bhejo, ya details yahin likh do.',
    hindi: '⚠️ {name} जी, फ़ोटो पढ़ नहीं पाया: AI क्रेडिट खत्म हो गए हैं। यह एंट्री सेव नहीं हुई। मालिक को बता दिया है; क्रेडिट टॉप-अप होते ही फ़ोटो दोबारा भेजें, या जानकारी यहीं लिख दें।',
  },
  'gb.read.photoFailed.busy': {
    english: '⚠️ {name} ji, the photo could not be read: the AI service is busy right now. This entry is NOT saved. Send the photo again in a few minutes, or type the details here.',
    hinglish: '⚠️ {name} ji, photo padh nahi paaya: AI service abhi busy hai. Yeh entry save NAHI hui. Kuch minute baad photo dobara bhejo, ya details yahin likh do.',
    hindi: '⚠️ {name} जी, फ़ोटो पढ़ नहीं पाया: AI सेवा अभी व्यस्त है। यह एंट्री सेव नहीं हुई। कुछ मिनट बाद फ़ोटो दोबारा भेजें, या जानकारी यहीं लिख दें।',
  },
  'gb.read.photoFailed.file': {
    english: '⚠️ {name} ji, this file could not be opened (damaged, or not a photo / PDF). This entry is NOT saved. Send a clear photo again.',
    hinglish: '⚠️ {name} ji, yeh file khul nahi paayi (kharab hai, ya photo / PDF nahi hai). Yeh entry save NAHI hui. Saaf photo dobara bhejo.',
    hindi: '⚠️ {name} जी, यह फ़ाइल खुल नहीं पाई (खराब है, या फ़ोटो / PDF नहीं है)। यह एंट्री सेव नहीं हुई। साफ़ फ़ोटो दोबारा भेजें।',
  },
  'gb.read.unclear': {
    english: '{name}, I couldn\'t fully understand the {what}. The draft is safe — a manager can add a correction and resume it from the Actions panel. 🙏',
    hinglish: '{name} ji, main {what} poora samajh nahi paaya. Draft safe hai — manager Actions panel se correction dekar resume kar sakte hain. 🙏',
    hindi: '{name} जी, मैं {what} पूरी तरह समझ नहीं पाया। ड्राफ़्ट सुरक्षित है — मैनेजर Actions पैनल से सुधार देकर फिर शुरू कर सकते हैं। 🙏',
  },
  'gb.read.unclearShort': {
    english: '{name}, couldn\'t understand {label}; a manager will check it',
    hinglish: '{name} ji, {label} samajh nahi aaya, manager dekh lenge',
    hindi: '{name} जी, {label} समझ नहीं आया, मैनेजर देख लेंगे',
  },
  'gb.recovery.checkFirst': {
    english: 'First check in Leadhood whether the entry was saved. Automatic retry is off.',
    hinglish: 'Pehle Leadhood me check karo ki entry save hui thi ya nahi. Automatic retry band hai.',
    hindi: 'पहले Leadhood में देखें कि एंट्री सेव हुई थी या नहीं। अपने-आप दोबारा कोशिश बंद है।',
  },
  'gb.recovery.verifyFirst': {
    english: 'First check in Leadhood whether the entry was saved; saving again is off.',
    hinglish: 'Pehle Leadhood me verify karo ki entry save hui thi ya nahi; repeat save band hai.',
    hindi: 'पहले Leadhood में देखें कि एंट्री सेव हुई थी या नहीं; दोबारा सेव बंद है।',
  },
  'gb.review.clearThese': {
    english: '{name}, please just clear these up:\n{items}',
    hinglish: '{name} ji, sirf ye clear kar do:\n{items}',
    hindi: '{name} जी, बस यह साफ़ कर दें:\n{items}',
  },
  'gb.review.isRight': {
    english: '{label}: is "{value}" right?',
    hinglish: '{label}: "{value}" sahi hai?',
    hindi: '{label}: "{value}" सही है?',
  },
  'gb.review.max': {
    english: '{label}: got {n}; the maximum is {max}. Correct value?',
    hinglish: '{label}: {n} mila; maximum {max} hai. Sahi value?',
    hindi: '{label}: {n} मिला; अधिकतम {max} है। सही मान?',
  },
  'gb.review.min': {
    english: '{label}: got {n}; it must be at least {min}. Correct value?',
    hinglish: '{label}: {n} mila; kam se kam {min} hona chahiye. Sahi value?',
    hindi: '{label}: {n} मिला; कम से कम {min} होना चाहिए। सही मान?',
  },
  'gb.review.number': {
    english: '{label}: send a valid number.',
    hinglish: '{label}: valid number batao.',
    hindi: '{label}: सही संख्या बताएँ।',
  },
  'gb.review.rateUnit': {
    english: '{label}: the rate is per which unit (per kg / piece / sqft …)?',
    hinglish: '{label}: kis unit ka rate hai (per kg / piece / sqft …)?',
    hindi: '{label}: यह रेट किस यूनिट का है (प्रति kg / piece / sqft …)?',
  },
  'gb.review.rowCount': {
    english: '{label}: the total says {count}, found {rows} rows. Send the missing rows or correct the total.',
    hinglish: '{label}: total {count} likha hai, {rows} rows mili. Missing rows bhejo ya total correct karo.',
    hindi: '{label}: कुल {count} लिखा है, {rows} पंक्तियाँ मिलीं। बाकी पंक्तियाँ भेजें या कुल सही करें।',
  },
  'gb.review.rows': {
    english: '{label}: send the row details.',
    hinglish: '{label}: rows ki details bhejo.',
    hindi: '{label}: पंक्तियों की जानकारी भेजें।',
  },
  'gb.review.wholeNumber': {
    english: '{label}: send a valid whole number.',
    hinglish: '{label}: valid whole number batao.',
    hindi: '{label}: सही पूर्ण संख्या बताएँ।',
  },
  'gb.remind.footer': {
    english: 'Send the missing details with the block / entry number (or reply to the question of the bot). Anyone in the team can answer.',
    hinglish: 'Baaki details block / entry number ke saath bhejo (ya bot ke sawaal pe reply karo). Team ka koi bhi jawab de sakta hai.',
    hindi: 'बाकी जानकारी ब्लॉक / एंट्री नंबर के साथ भेजें (या बॉट के सवाल पर रिप्लाई करें)। टीम का कोई भी जवाब दे सकता है।',
  },
  'gb.remind.header': {
    english: '⏰ Reminder: these entries are still incomplete',
    hinglish: '⏰ Reminder: ye entries abhi adhoori hain',
    hindi: '⏰ याद दिलाना: ये एंट्री अभी अधूरी हैं',
  },
  'gb.remind.more': {
    english: '…and {count} more',
    hinglish: '…aur {count} entries',
    hindi: '…और {count} एंट्री',
  },
  'gb.remind.waiting': {
    english: 'The entry of {name} waits for an answer: {question}',
    hinglish: '{name} ki entry jawab ka intezaar kar rahi hai: {question}',
    hindi: '{name} की एंट्री जवाब का इंतज़ार कर रही है: {question}',
  },
  'gb.sale.askChoice': {
    english: '{who}which customer is this sale for? Reply with the number, or send the customer\'s phone ("new" for a new customer):',
    hinglish: '{who}ye sale kis customer ki hai? Number se reply karo, ya customer ka phone bhejo (naya ho to "new"):',
    hindi: '{who}यह बिक्री किस ग्राहक की है? नंबर से जवाब दें, या ग्राहक का फ़ोन भेजें (नया हो तो "new"):',
  },
  'gb.sale.askPhone': {
    english: '{who}which customer is this sale for? Send the customer\'s phone number ("new" for a new customer).',
    hinglish: '{who}ye sale kis customer ki hai? Customer ka phone number bhejo (naya ho to "new").',
    hindi: '{who}यह बिक्री किस ग्राहक की है? ग्राहक का फ़ोन नंबर भेजें (नया हो तो "new")।',
  },
  'gb.sale.linkFailed': {
    english: 'Could not link this sale to the customer; link it in Leadhood (Sales → Unlinked).',
    hinglish: 'Ye sale customer se link nahi ho paayi; Leadhood me link karo (Sales → Unlinked).',
    hindi: 'यह बिक्री ग्राहक से नहीं जुड़ पाई; Leadhood में जोड़ें (Sales → Unlinked)।',
  },
  'gb.sale.linked': {
    english: 'Sale linked to customer {name}.',
    hinglish: 'Sale customer {name} se link ho gayi.',
    hindi: 'बिक्री ग्राहक {name} से जुड़ गई।',
  },
  'gb.sale.linkedNew': {
    english: 'New customer {name} added and the sale linked.',
    hinglish: 'Naya customer {name} add ho gaya, sale link ho gayi.',
    hindi: 'नया ग्राहक {name} जोड़ा गया, बिक्री जुड़ गई।',
  },
  'gb.save.editHint': {
    english: '✏️ To change anything, reply to this message.',
    hinglish: '✏️ Kuch badalna ho to is message pe reply karo.',
    hindi: '✏️ कुछ बदलना हो तो इस मैसेज पर रिप्लाई करें।',
  },
  'gb.save.editHintKey': {
    english: '✏️ To change anything, reply to this message or send {key} {value} with the new value.',
    hinglish: '✏️ Kuch badalna ho to is message pe reply karo, ya {key} {value} likh ke naya value bhejo.',
    hindi: '✏️ कुछ बदलना हो तो इस मैसेज पर रिप्लाई करें, या {key} {value} लिखकर नई वैल्यू भेजें।',
  },
  'gb.save.failedFix': {
    english: '{name}, it was not saved: {error}\nPlease send the correct value.',
    hinglish: '{name} ji, save nahi hua: {error}\nSahi value likh do please.',
    hindi: '{name} जी, सेव नहीं हुआ: {error}\nकृपया सही मान लिखें।',
  },
  'gb.save.failedFixShort': {
    english: '❌ {label} not saved: {error}. Send the correct value',
    hinglish: '❌ {label} save nahi hua: {error}. Sahi value likh do',
    hindi: '❌ {label} सेव नहीं हुआ: {error}। सही मान लिखें',
  },
  'gb.save.failedRetry': {
    english: '⚠️ The {what} was not saved ({error}). Send ✅ to try again — a new post will drop this one.',
    hinglish: '⚠️ {what} save nahi hua ({error}). ✅ likho dobara try karne ke liye — naya post bhejoge to ye chhod dunga.',
    hindi: '⚠️ {what} सेव नहीं हुई ({error})। दोबारा कोशिश के लिए ✅ लिखें — नई पोस्ट भेजेंगे तो इसे छोड़ दूँगा।',
  },
  'gb.save.failedShort': {
    english: '❌ {label} not saved: {error}',
    hinglish: '❌ {label} save nahi hua: {error}',
    hindi: '❌ {label} सेव नहीं हुआ: {error}',
  },
  'gb.item.defaultLabel': {
    english: 'Item',
    hinglish: 'Item',
    hindi: 'आइटम',
  },
  'gb.item.alreadyDone': {
    english: '{label} {ref} is already completed. Nothing saved.',
    hinglish: '{label} {ref} pehle hi poora ho chuka hai. Kuch save nahi kiya.',
    hindi: '{label} {ref} पहले ही पूरा हो चुका है। कुछ सेव नहीं किया।',
  },
  'gb.item.which': {
    english: 'Which {label}? Your open ones: {list}',
    hinglish: 'Kaun sa {label}? Aapke khule: {list}',
    hindi: 'कौन सा {label}? आपके खुले: {list}',
  },
  'gb.item.onlyUpdate': {
    english: 'You can update items here, not start new ones. Please write the {label} number.',
    hinglish: 'Yahan aap item update kar sakte ho, naya shuru nahi. {label} number likho.',
    hindi: 'यहाँ आप आइटम अपडेट कर सकते हैं, नया शुरू नहीं। {label} नंबर लिखें।',
  },
  'gb.item.cannotUpdate': {
    english: "{label} {ref}: you can't update items in this group.",
    hinglish: '{label} {ref}: aap is group mein item update nahi kar sakte.',
    hindi: '{label} {ref}: आप इस ग्रुप में आइटम अपडेट नहीं कर सकते।',
  },
  'gb.item.noOpenStep': {
    english: '{label} {ref} has no open step right now.',
    hinglish: '{label} {ref} ka abhi koi step khula nahi hai.',
    hindi: '{label} {ref} का अभी कोई स्टेप खुला नहीं है।',
  },
  'gb.item.severalSteps': {
    english: '{label} {ref} has more than one open step ({list}). Please close it in the app.',
    hinglish: '{label} {ref} ke ek se zyada step khule hain ({list}). App mein band karo.',
    hindi: '{label} {ref} के एक से ज़्यादा स्टेप खुले हैं ({list})। ऐप में बंद करें।',
  },
  'gb.item.notYours': {
    english: "{label} {ref} is at {step}; this is {person}'s step.",
    hinglish: '{label} {ref} abhi {step} pe hai; yeh {person} ka step hai.',
    hindi: '{label} {ref} अभी {step} पर है; यह {person} का स्टेप है।',
  },
  'gb.item.nobody': {
    english: 'nobody yet',
    hinglish: 'abhi kisi ka nahi',
    hindi: 'अभी किसी का नहीं',
  },
  'gb.item.helpRaised': {
    english: '🆘 {label} {ref}: help slip raised for {step} — {problem}',
    hinglish: '🆘 {label} {ref}: {step} ke liye help slip bani — {problem}',
    hindi: '🆘 {label} {ref}: {step} के लिए हेल्प स्लिप बनी — {problem}',
  },
  'gb.item.helpFailed': {
    english: '{label} {ref}: help slip not raised ({error})',
    hinglish: '{label} {ref}: help slip nahi bani ({error})',
    hindi: '{label} {ref}: हेल्प स्लिप नहीं बनी ({error})',
  },
  'gb.item.noForm': {
    english: "{label} {ref}: step {step} can't be filled from the group. Please close it in the app.",
    hinglish: '{label} {ref}: {step} step group se nahi bhar sakte. App mein band karo.',
    hindi: '{label} {ref}: {step} स्टेप ग्रुप से नहीं भर सकते। ऐप में बंद करें।',
  },
  'gb.item.completed': {
    english: '✅ {label} {ref}: completed',
    hinglish: '✅ {label} {ref}: poora ho gaya',
    hindi: '✅ {label} {ref}: पूरा हो गया',
  },
  'gb.item.doneNoNext': {
    english: '✅ {label} {ref}: {step} done',
    hinglish: '✅ {label} {ref}: {step} ho gaya',
    hindi: '✅ {label} {ref}: {step} हो गया',
  },
  'gb.item.doneNext': {
    english: '✅ {label} {ref}: {step} done → next: {next}',
    hinglish: '✅ {label} {ref}: {step} ho gaya → agla: {next}',
    hindi: '✅ {label} {ref}: {step} हो गया → अगला: {next}',
  },
  'gb.item.doneNextPerson': {
    english: '✅ {label} {ref}: {step} done → next: {next} ({person})',
    hinglish: '✅ {label} {ref}: {step} ho gaya → agla: {next} ({person})',
    hindi: '✅ {label} {ref}: {step} हो गया → अगला: {next} ({person})',
  },
  'gb.item.onBehalf': {
    english: ' · by {by} for {for}',
    hinglish: ' · {by} ne {for} ki jagah',
    hindi: ' · {by} ने {for} की जगह',
  },
  'gb.save.formDone': {
    english: '✅ {form} filled ({name}). To change it, reply to this message (e.g. "set city to Ajmer" or "delete").',
    hinglish: '✅ {form} bhar diya ({name}). Badalna ho to is message pe reply karke likho (jaise "city Ajmer kar do" ya "delete").',
    hindi: '✅ {form} भर दिया ({name})। बदलना हो तो इस मैसेज पर रिप्लाई करके लिखें (जैसे "city Ajmer कर दो" या "delete")।',
  },
  'gb.save.formDoneShort': {
    english: '✅ {form} filled{label}',
    hinglish: '✅ {form} bhar diya{label}',
    hindi: '✅ {form} भर दिया{label}',
  },
  'gb.save.formMerged': {
    english: '✅ {form}{label}: added to the earlier entry — {changes}',
    hinglish: '✅ {form}{label}: pehle wali entry me jod diya — {changes}',
    hindi: '✅ {form}{label}: पहले वाली एंट्री में जोड़ दिया — {changes}',
  },
  'gb.save.alreadyInStock': {
    english: '⚠️ {form}{label} is already in stock. Saved details:',
    hinglish: '⚠️ {form}{label} pehle se stock mein hai. Save hui jaankari:',
    hindi: '⚠️ {form}{label} पहले से स्टॉक में है। सेव हुई जानकारी:',
  },
  'gb.save.repostDiffers': {
    english: 'Your message is different here (saved → yours):\n{fields}',
    hinglish: 'Aapke message mein ye alag hai (saved → aapka):\n{fields}',
    hindi: 'आपके मैसेज में ये अलग है (सेव → आपका):\n{fields}',
  },
  'gb.save.formMergedSame': {
    english: '✅ {form}{label}: already saved, nothing new in this message',
    hinglish: '✅ {form}{label}: pehle se save hai, is message me kuch naya nahi',
    hindi: '✅ {form}{label}: पहले से सेव है, इस मैसेज में कुछ नया नहीं',
  },
  'gb.save.mergeChanged': {
    english: 'changed: {fields}',
    hinglish: 'badla: {fields}',
    hindi: 'बदला: {fields}',
  },
  'gb.save.mergeFilled': {
    english: 'filled: {fields}',
    hinglish: 'bhara: {fields}',
    hindi: 'भरा: {fields}',
  },
  'gb.save.stillMissing': {
    english: '📝 Still missing: {fields}. Send them when you have them.',
    hinglish: '📝 Abhi baaki: {fields}. Jab pata chale tab bhej dena.',
    hindi: '📝 अभी बाकी: {fields}। जब पता चले तब भेज दें।',
  },
  'gb.save.stillMissingKey': {
    english: '📝 Still missing: {fields}. Send them later with {key} {value}; they go into this same entry.',
    hinglish: '📝 Abhi baaki: {fields}. Baad me {key} {value} ke saath bhej dena; isi entry me jud jayega.',
    hindi: '📝 अभी बाकी: {fields}। बाद में {key} {value} के साथ भेज दें; इसी एंट्री में जुड़ जाएगा।',
  },
  'gb.save.interrupted': {
    english: '⚠️ The server restarted while saving {what}. Check in Leadhood whether it was saved; if not, send it again.',
    hinglish: '⚠️ {what} save hote waqt server restart ho gaya. Leadhood me check karo save hua ya nahi; nahi hua to dobara bhejo.',
    hindi: '⚠️ {what} सेव होते समय सर्वर रीस्टार्ट हो गया। Leadhood में देख लें सेव हुआ या नहीं; नहीं हुआ तो दोबारा भेजें।',
  },
  'gb.save.unsure': {
    english: '⚠️ {error}. Check in Leadhood; automatic retry is off.',
    hinglish: '⚠️ {error}. Leadhood me verify karo; automatic retry band hai.',
    hindi: '⚠️ {error}। Leadhood में जाँच लें; अपने-आप दोबारा कोशिश बंद है।',
  },
  'gb.subject.entry': {
    english: 'this entry',
    hinglish: 'is entry',
    hindi: 'इस एंट्री',
  },
  'gb.subject.file': {
    english: 'this file',
    hinglish: 'is file',
    hindi: 'इस फ़ाइल',
  },
  'gb.subject.photo': {
    english: 'this photo',
    hinglish: 'is photo',
    hindi: 'इस फ़ोटो',
  },
  'gb.subject.post': {
    english: 'this post',
    hinglish: 'is post',
    hindi: 'इस पोस्ट',
  },
  'gb.summary.formHeader': {
    english: '📝 *{form}* — this will be saved:',
    hinglish: '📝 *{form}* — ye save hoga:',
    hindi: '📝 *{form}* — यह सेव होगा:',
  },
  'gb.summary.lotExists': {
    english: '⚠️ {label} {lot} is already in the catalog — send ✅ only if you still want a new one.',
    hinglish: '⚠️ {label} {lot} pehle se catalog me hai — phir bhi naya banana ho to hi ✅ karo.',
    hindi: '⚠️ {label} {lot} पहले से कैटलॉग में है — फिर भी नया बनाना हो तभी ✅ करें।',
  },
  'gb.summary.productHeader': {
    english: '📦 *{title}* — this will be saved in {target}:',
    hinglish: '📦 *{title}* — {target} me ye save hoga:',
    hindi: '📦 *{title}* — {target} में यह सेव होगा:',
  },
  'gb.summary.understoodUnclear': {
    english: '🧾 Understood this (unclear values are not confirmed yet):',
    hinglish: '🧾 Ye samjha (unclear values abhi confirm nahi hain):',
    hindi: '🧾 यह समझा (अस्पष्ट मान अभी पक्के नहीं हैं):',
  },
  'gb.task.createdMany': {
    english: '✅ {n} tasks created:',
    hinglish: '✅ {n} task bane:',
    hindi: '✅ {n} टास्क बने:',
  },
  'gb.task.createdOne': {
    english: '✅ Task created:',
    hinglish: '✅ Task ban gaya:',
    hindi: '✅ टास्क बन गया:',
  },
  'gb.task.failed': {
    english: 'Couldn\'t make the task; send it again in a little while.',
    hinglish: 'Task nahi ban paaya, thodi der me dobara bhejo.',
    hindi: 'टास्क नहीं बन पाया, थोड़ी देर में दोबारा भेजें।',
  },
  'gb.task.slipFailed': {
    english: 'Couldn\'t make the Help Slip; raise it from the app.',
    hinglish: 'Help Slip nahi ban paayi, app se raise karo.',
    hindi: 'Help Slip नहीं बन पाई, ऐप से बनाएँ।',
  },
  'gb.task.slipMade': {
    english: '🆘 Help Slip raised: "{title}"{to}',
    hinglish: '🆘 Help Slip ban gayi: "{title}"{to}',
    hindi: '🆘 Help Slip बन गई: "{title}"{to}',
  },
  'gb.task.slipOpen': {
    english: 'A Help Slip for "{title}" is already open.',
    hinglish: '"{title}" ki Help Slip pehle se khuli hai.',
    hindi: '"{title}" की Help Slip पहले से खुली है।',
  },
  'gb.task.undoFailed': {
    english: 'Undo failed.',
    hinglish: 'Undo nahi ho paaya.',
    hindi: 'Undo नहीं हो पाया।',
  },
  'gb.task.undoHint': {
    english: 'If it\'s wrong, send "undo" within {minutes} min.',
    hinglish: 'Galti ho to {minutes} min me "undo" likho.',
    hindi: 'गलती हो तो {minutes} मिनट में "undo" लिखें।',
  },
  'gb.task.undone': {
    english: '↩️ Removed {n} task(s).',
    hinglish: '↩️ {n} task hata diye.',
    hindi: '↩️ {n} टास्क हटा दिए।',
  },
  'gb.task.unknownNames': {
    english: '⚠️ {names} not found in the team list, so no task was made for them. Send it again with the right name.',
    hinglish: '⚠️ {names} team list me nahi mila, unka task nahi bana. Sahi naam ke saath dobara bhejo.',
    hindi: '⚠️ {names} टीम सूची में नहीं मिले, उनका टास्क नहीं बना। सही नाम के साथ दोबारा भेजें।',
  },
  'gb.task.whichTask': {
    english: 'Which task is this about? Reply to the bot\'s message for that task and a Help Slip will be made.',
    hinglish: 'Kis task ke baare me hai? Bot ke us task wale message ko reply karke likho, Help Slip ban jayegi.',
    hindi: 'यह किस टास्क के बारे में है? बॉट के उस टास्क वाले मैसेज पर रिप्लाई करके लिखें, Help Slip बन जाएगी।',
  },
  'gb.undo.failed': {
    english: 'Undo failed: {error}',
    hinglish: 'Undo nahi ho paaya: {error}',
    hindi: 'Undo नहीं हो पाया: {error}',
  },
  'gb.undo.form': {
    english: '↩️ Removed the last form entry.',
    hinglish: '↩️ Last form entry hata di.',
    hindi: '↩️ आख़िरी फ़ॉर्म एंट्री हटा दी।',
  },
  'gb.undo.lot': {
    english: '↩️ Deleted the last lot from Leadhood.',
    hinglish: '↩️ Last lot Leadhood se delete kar diya.',
    hindi: '↩️ आख़िरी लॉट Leadhood से हटा दिया।',
  },
  'gb.undo.noCatalog': {
    english: 'The catalog connection is not set up',
    hinglish: 'Catalog connection set nahi hai',
    hindi: 'कैटलॉग कनेक्शन सेट नहीं है',
  },
  'gb.undo.product': {
    english: '↩️ Removed the last product from the Leadhood catalog.',
    hinglish: '↩️ Last product Leadhood catalog se hata diya.',
    hindi: '↩️ आख़िरी प्रोडक्ट Leadhood कैटलॉग से हटा दिया।',
  },
  'gb.voice.unclear': {
    english: 'Couldn\'t understand the voice note. Please send it again or type it.',
    hinglish: 'Voice note samajh nahi aaya. Please dobara bhejo ya text mein likh do.',
    hindi: 'वॉइस नोट समझ नहीं आया। कृपया दोबारा भेजें या लिखकर भेजें।',
  },
  'gb.what.form': {
    english: 'form entry',
    hinglish: 'form entry',
    hindi: 'फ़ॉर्म एंट्री',
  },
  'gb.what.product': {
    english: 'product',
    hinglish: 'product',
    hindi: 'प्रोडक्ट',
  },
  'gb.what.vendor': {
    english: 'vendor entry',
    hinglish: 'vendor entry',
    hindi: 'वेंडर एंट्री',
  },
  'gb.hint.confirmVendor': {
    english: 'Reply ✅ to save, ❌ to cancel, or send the correct details.',
    hinglish: 'Save karne ke liye ✅, cancel ke liye ❌, ya sahi details bhej do.',
    hindi: 'सेव करने के लिए ✅, रद्द करने के लिए ❌, या सही जानकारी भेजें।',
  },
  'sd.ack': {
    english: '👀 Got it, looking into it now.',
    hinglish: '👀 Mil gaya, abhi dekh raha hu.',
    hindi: '👀 मिल गया, अभी देख रहा हूँ।',
  },
  'sd.noQuestion': {
    english: "I couldn't find a question or problem in this message. Tell me what you need help with and I'll check it.",
    hinglish: 'Is message me mujhe koi sawal ya problem nahi dikhi. Batayein kya madad chahiye, main check kar dunga.',
    hindi: 'इस संदेश में मुझे कोई सवाल या समस्या नहीं दिखी। बताइए क्या मदद चाहिए, मैं देख लूँगा।',
  },
  'sd.failed': {
    english: "Sorry, I couldn't finish checking this right now. The Leadhood team has been told and will reply here.",
    hinglish: 'Sorry, abhi ye check poora nahi kar paaya. Leadhood team ko bata diya hai, wo yahin reply karenge.',
    hindi: 'माफ़ कीजिए, अभी यह जाँच पूरी नहीं कर पाया। Leadhood टीम को बता दिया है, वे यहीं जवाब देंगे।',
  },
  'sd.newEscalation': {
    english: '🆕 New request from {org} ({priority}): {title}\nReported by {reporter}. FixBot is researching it; the full report and the YES / NO question come next.',
    hinglish: '🆕 {org} se naya request ({priority}): {title}\n{reporter} ne bataya. FixBot research kar raha hai; poori report aur YES / NO ka sawaal agle message me aayega.',
    hindi: '🆕 {org} से नया अनुरोध ({priority}): {title}\n{reporter} ने बताया। FixBot जाँच कर रहा है; पूरी रिपोर्ट और YES / NO का सवाल अगले संदेश में आएगा।',
  },
  'sd.approvedBy': {
    english: '✅ Approved by {name}: {title}. FixBot will start the fix.',
    hinglish: '✅ {name} ne approve kiya: {title}. FixBot fix shuru karega.',
    hindi: '✅ {name} ने मंज़ूरी दी: {title}। FixBot सुधार शुरू करेगा।',
  },
  'sd.rejectedBy': {
    english: '❌ Rejected by {name}: {title}.',
    hinglish: '❌ {name} ne reject kiya: {title}.',
    hindi: '❌ {name} ने अस्वीकार किया: {title}।',
  },
  'sd.doneBy': {
    english: '✔️ Marked done by {name}: {title}. Handled outside FixBot, so FixBot will not work on it.',
    hinglish: '✔️ {name} ne done mark kiya: {title}. Ye FixBot ke bina handle ho gaya, FixBot ispe kaam nahi karega.',
    hindi: '✔️ {name} ने पूरा मार्क किया: {title}। यह FixBot के बिना संभाल लिया गया, FixBot इस पर काम नहीं करेगा।',
  },
  'sd.tenantDone': {
    english: '✅ The Leadhood team has taken care of this request. No need to raise it again.',
    hinglish: '✅ Leadhood team ne is request ko sambhal liya hai. Dobara batane ki zarurat nahi.',
    hindi: '✅ Leadhood टीम ने इस अनुरोध को संभाल लिया है। दोबारा बताने की ज़रूरत नहीं।',
  },
  'sd.tenantApproved': {
    english: '✅ The Leadhood team approved a fix for this. We will update you here when it is live.',
    hinglish: '✅ Leadhood team ne iska fix approve kar diya hai. Live hote hi yahin bata denge.',
    hindi: '✅ Leadhood टीम ने इसका सुधार मंज़ूर कर दिया है। लाइव होते ही यहीं बता देंगे।',
  },
  'sd.tenantRejected': {
    english: 'The Leadhood team reviewed this request and will not change the product for it right now.',
    hinglish: 'Leadhood team ne ye request dekhi, abhi iske liye product me badlav nahi karenge.',
    hindi: 'Leadhood टीम ने यह अनुरोध देखा, अभी इसके लिए प्रोडक्ट में बदलाव नहीं करेंगे।',
  },
  'sd.questionFromDesk': {
    english: '❓ {name} asks from the desk: {question}',
    hinglish: '❓ {name} ne desk se poocha: {question}',
    hindi: '❓ {name} ने डेस्क से पूछा: {question}',
  },
  'sd.questionFromDm': {
    english: '❓ {name} asks (personal chat): {question}',
    hinglish: '❓ {name} ne personal chat se poocha: {question}',
    hindi: '❓ {name} ने निजी चैट से पूछा: {question}',
  },
  'sd.dmMediaInGroup': {
    english: '📎 A {type} came with this; see it in the approval group.',
    hinglish: '📎 Iske saath ek {type} hai; approval group mein dekhiye.',
    hindi: '📎 इसके साथ एक {type} है; अनुमोदन ग्रुप में देखिए।',
  },
  'sd.dmNotARequest': {
    english: 'That message is not a request post. Reply to the request message (the 🆕 notice or the FixBot report) with YES, NO, done or your question.',
    hinglish: 'Yeh message request wala nahi hai. Request ke message (🆕 notice ya FixBot report) par reply karke YES, NO, done ya apna sawaal likhiye.',
    hindi: 'यह संदेश अनुरोध वाला नहीं है। अनुरोध के संदेश (🆕 सूचना या FixBot रिपोर्ट) पर जवाब देकर YES, NO, done या अपना सवाल लिखिए।',
  },
  'sd.questionNoted': {
    english: '👀 Question sent to FixBot; the answer comes here.',
    hinglish: '👀 Sawaal FixBot ko de diya; jawab yahin aayega.',
    hindi: '👀 सवाल FixBot को दे दिया; जवाब यहीं आएगा।',
  },
  'sd.quoteToDecide': {
    english: 'Reply (quote) the request message you mean, then write YES, NO or your question.',
    hinglish: 'Jis request ki baat hai uske message pe reply (quote) karke YES, NO ya apna sawaal likho.',
    hindi: 'जिस अनुरोध की बात है उसके संदेश पर रिप्लाई (कोट) करके YES, NO या अपना सवाल लिखें।',
  },
  'sd.whichOne': {
    english: 'More than one request is waiting. Reply (quote) the report of the one you mean:\n{list}',
    hinglish: 'Ek se zyada request pending hain. Jis request ki baat hai uski report pe reply (quote) karo:\n{list}',
    hindi: 'एक से ज़्यादा अनुरोध बाकी हैं। जिस अनुरोध की बात है उसकी रिपोर्ट पर रिप्लाई (कोट) करें:\n{list}',
  },
  'sd.nothingWaiting': {
    english: 'Nothing is waiting for approval right now.',
    hinglish: 'Abhi koi request approval ke liye pending nahi hai.',
    hindi: 'अभी कोई अनुरोध मंज़ूरी के लिए बाकी नहीं है।',
  },
  'sd.alreadyDecided': {
    english: 'This request is already {status}.',
    hinglish: 'Ye request pehle se {status} hai.',
    hindi: 'यह अनुरोध पहले से {status} है।',
  },
  'sd.review.card': {
    english: '🤖 Bot review · {customer}{why}{chat}\n👤 Customer: {customerText}\n🤖 Bot: {reply}{photos}\n↩️ Wrong? Reply to this message with the right answer. The bot changes its rules only after an owner says yes.',
    hinglish: '🤖 Bot review · {customer}{why}{chat}\n👤 Customer: {customerText}\n🤖 Bot: {reply}{photos}\n↩️ Galat hai? Is message pe reply karke sahi jawab likho. Bot apne rules tabhi badlega jab owner haan bolega.',
    hindi: '🤖 बॉट रिव्यू · {customer}{why}{chat}\n👤 ग्राहक: {customerText}\n🤖 बॉट: {reply}{photos}\n↩️ गलत है? इस संदेश पर रिप्लाई करके सही जवाब लिखें। बॉट अपने नियम तभी बदलेगा जब मालिक हाँ कहेंगे।',
  },
  'sd.review.cardOwn': {
    english: '🤖 Bot review · {customer}{why}{chat}\n👤 Customer: {customerText}\n🤖 Bot: {reply}{photos}{actions}',
    hinglish: '🤖 Bot review · {customer}{why}{chat}\n👤 Customer: {customerText}\n🤖 Bot: {reply}{photos}{actions}',
    hindi: '🤖 बॉट रिव्यू · {customer}{why}{chat}\n👤 ग्राहक: {customerText}\n🤖 बॉट: {reply}{photos}{actions}',
  },
  'sd.review.ack.notApprover': {
    english: 'Only the people this group lists as approvers can approve or undo a lesson here.',
    hinglish: 'Is group me lesson sirf wahi approve ya undo kar sakte hain jo approver list me hain.',
    hindi: 'इस ग्रुप में सबक सिर्फ वही मंज़ूर या वापस कर सकते हैं जो मंज़ूरी देने वालों की सूची में हैं।',
  },
  'sd.review.chat': {
    english: '\n💬 Open chat: {link}',
    hinglish: '\n💬 Chat kholo: {link}',
    hindi: '\n💬 चैट खोलें: {link}',
  },
  'sd.review.wa': {
    english: '\n📱 WhatsApp: {link}',
    hinglish: '\n📱 WhatsApp: {link}',
    hindi: '\n📱 WhatsApp: {link}',
  },
  'sd.review.photos': {
    english: '\n🖼️ Photos sent: {names}',
    hinglish: '\n🖼️ Bheji photo: {names}',
    hindi: '\n🖼️ भेजी गई फ़ोटो: {names}',
  },
  'sd.review.botPhoto': {
    english: '🤖 The bot sent this photo: {names}',
    hinglish: '🤖 Bot ne ye photo bheji: {names}',
    hindi: '🤖 बॉट ने यह फ़ोटो भेजी: {names}',
  },
  'sd.review.videoMissing': {
    english: '⚠️ The customer sent a video that Leadhood could not save (for example an Instagram reel), so it is not attached.',
    hinglish: '⚠️ Customer ne video bheja tha jo Leadhood save nahi kar paaya (jaise Instagram reel), isliye yahan nahi laga.',
    hindi: '⚠️ ग्राहक ने वीडियो भेजा था जो Leadhood सेव नहीं कर पाया (जैसे Instagram रील), इसलिए यहाँ नहीं लगा।',
  },
  'sd.review.photoMissing': {
    english: '⚠️ The customer sent a photo that Leadhood could not save, so it is not attached.',
    hinglish: '⚠️ Customer ne photo bheji thi jo Leadhood save nahi kar paaya, isliye yahan nahi lagi.',
    hindi: '⚠️ ग्राहक ने फ़ोटो भेजी थी जो Leadhood सेव नहीं कर पाया, इसलिए यहाँ नहीं लगी।',
  },
  'sd.review.why.complaint': {
    english: 'customer said it is wrong',
    hinglish: 'customer ne galat bola',
    hindi: 'ग्राहक ने गलत कहा',
  },
  'sd.review.why.new_chat': {
    english: 'new customer',
    hinglish: 'naya customer',
    hindi: 'नया ग्राहक',
  },
  'sd.review.why.photos': {
    english: 'photos sent',
    hinglish: 'photo bheji',
    hindi: 'फ़ोटो भेजी',
  },
  'sd.review.why.rate': {
    english: 'rate given',
    hinglish: 'rate bataya',
    hindi: 'रेट बताया',
  },
  // Bot review v2 (F3): cards for the new AI (chat brain v3), card actions, daily summary.
  'sd.review.why.gate_blocked': {
    english: 'checks held the reply',
    hinglish: 'checks ne reply rok diya',
    hindi: 'जाँच ने जवाब रोक दिया',
  },
  'sd.review.why.safe_form': {
    english: 'safe reply sent',
    hinglish: 'safe reply gaya',
    hindi: 'सुरक्षित जवाब गया',
  },
  'sd.review.why.handover': {
    english: 'handed to a person',
    hinglish: 'team ko diya',
    hindi: 'टीम को सौंपा',
  },
  'sd.review.why.fallback': {
    english: 'new AI failed, old AI answered',
    hinglish: 'naya AI fail hua, purane AI ne jawab diya',
    hindi: 'नया AI विफल हुआ, पुराने AI ने जवाब दिया',
  },
  'sd.review.cardV3': {
    english: '🤖 Bot review · new AI · {customer}{why}{chat}\n👤 Customer: {customerText}\n🤖 AI: {reply}{photos}{lines}{actions}',
    hinglish: '🤖 Bot review · naya AI · {customer}{why}{chat}\n👤 Customer: {customerText}\n🤖 AI: {reply}{photos}{lines}{actions}',
    hindi: '🤖 बॉट रिव्यू · नया AI · {customer}{why}{chat}\n👤 ग्राहक: {customerText}\n🤖 AI: {reply}{photos}{lines}{actions}',
  },
  'sd.review.engineOld': {
    english: '🧩 Old AI path',
    hinglish: '🧩 Purana AI path',
    hindi: '🧩 पुराना AI रास्ता',
  },
  'sd.review.engineFallback': {
    english: '🧩 Old AI path (the new AI failed on this message)',
    hinglish: '🧩 Purana AI path (is message pe naya AI fail hua)',
    hindi: '🧩 पुराना AI रास्ता (इस संदेश पर नया AI विफल हुआ)',
  },
  'sd.review.test': {
    english: '🧪 Test card, sent from Leadhood settings',
    hinglish: '🧪 Test card, Leadhood settings se bheja',
    hindi: '🧪 टेस्ट कार्ड, Leadhood सेटिंग्स से भेजा',
  },
  'sd.review.v3.noReply': {
    english: '(nothing sent: the checks held the reply)',
    hinglish: '(kuch nahi gaya: checks ne reply rok diya)',
    hindi: '(कुछ नहीं गया: जाँच ने जवाब रोक दिया)',
  },
  'sd.review.v3.move': {
    english: '🧭 Move: {move}{stage}',
    hinglish: '🧭 Chaal: {move}{stage}',
    hindi: '🧭 कदम: {move}{stage}',
  },
  'sd.review.v3.stage': {
    english: ' · stage {stage}',
    hinglish: ' · stage {stage}',
    hindi: ' · चरण {stage}',
  },
  'sd.review.v3.used': {
    english: '📚 Used: {used}',
    hinglish: '📚 Use kiya: {used}',
    hindi: '📚 इस्तेमाल किया: {used}',
  },
  'sd.review.v3.topics': {
    english: 'handbook {names}',
    hinglish: 'handbook {names}',
    hindi: 'हैंडबुक {names}',
  },
  'sd.review.v3.products': {
    english: 'products found {names}',
    hinglish: 'mile products {names}',
    hindi: 'मिले प्रोडक्ट {names}',
  },
  'sd.review.v3.notStocked': {
    english: 'not stocked {names}',
    hinglish: 'stock me nahi {names}',
    hindi: 'स्टॉक में नहीं {names}',
  },
  'sd.review.v3.nothingUsed': {
    english: 'no handbook topic, no product search',
    hinglish: 'na handbook topic, na product search',
    hindi: 'न हैंडबुक विषय, न प्रोडक्ट खोज',
  },
  'sd.review.v3.gate.passed': {
    english: '🛡️ Checks: passed',
    hinglish: '🛡️ Checks: pass',
    hindi: '🛡️ जाँच: पास',
  },
  'sd.review.v3.gate.fixed': {
    english: '🛡️ Checks: first draft blocked ({checks}), fixed by the retry',
    hinglish: '🛡️ Checks: pehla draft ruka ({checks}), dobara likhne pe theek hua',
    hindi: '🛡️ जाँच: पहला ड्राफ्ट रुका ({checks}), दोबारा लिखने पर ठीक हुआ',
  },
  'sd.review.v3.gate.safe': {
    english: '🛡️ Checks: still blocked ({checks}); the safe reply was sent and the chat handed over',
    hinglish: '🛡️ Checks: phir bhi ruka ({checks}); safe reply gaya aur chat team ko di',
    hindi: '🛡️ जाँच: फिर भी रुका ({checks}); सुरक्षित जवाब गया और चैट टीम को सौंपी',
  },
  'sd.review.v3.gate.blocked': {
    english: '🛡️ Checks: blocked ({checks}); nothing was sent',
    hinglish: '🛡️ Checks: ruka ({checks}); kuch nahi gaya',
    hindi: '🛡️ जाँच: रुका ({checks}); कुछ नहीं गया',
  },
  'sd.review.v3.handover': {
    english: '🙋 Handed over: {reason}',
    hinglish: '🙋 Team ko diya: {reason}',
    hindi: '🙋 टीम को सौंपा: {reason}',
  },
  'sd.review.check.ungrounded_money': {
    english: 'price not in the data',
    hinglish: 'price data me nahi',
    hindi: 'दाम डेटा में नहीं',
  },
  'sd.review.check.chat_price_conflict': {
    english: 'price differs from the chat',
    hinglish: 'price chat se alag',
    hindi: 'दाम चैट से अलग',
  },
  'sd.review.check.delivery_promise': {
    english: 'delivery time promise',
    hinglish: 'delivery time ka vaada',
    hindi: 'डिलीवरी समय का वादा',
  },
  'sd.review.check.stock_claim': {
    english: 'stock claim',
    hinglish: 'stock ka daava',
    hindi: 'स्टॉक का दावा',
  },
  'sd.review.check.private_contact': {
    english: 'outside phone number',
    hinglish: 'bahar ka phone number',
    hindi: 'बाहर का फ़ोन नंबर',
  },
  'sd.review.check.empty_reply': {
    english: 'empty reply',
    hinglish: 'khaali reply',
    hindi: 'खाली जवाब',
  },
  'sd.review.check.leak': {
    english: 'internal text',
    hinglish: 'andar ka text',
    hindi: 'अंदर का टेक्स्ट',
  },
  'sd.review.check.identity': {
    english: 'said it is an AI',
    hinglish: 'AI hone ki baat',
    hindi: 'AI होने की बात',
  },
  'sd.review.check.repeat': {
    english: 'repeated sentence',
    hinglish: 'dohraya hua line',
    hindi: 'दोहराई गई पंक्ति',
  },
  'sd.review.actions': {
    english: '\n↩️ Reply to this card: 1 = correct · 2 = wrong (then write the right answer) · 3 = give to a person',
    hinglish: '\n↩️ Is card pe reply karo: 1 = sahi · 2 = galat (phir sahi jawab likho) · 3 = team ko do',
    hindi: '\n↩️ इस कार्ड पर रिप्लाई करें: 1 = सही · 2 = गलत (फिर सही जवाब लिखें) · 3 = टीम को दें',
  },
  'sd.review.actionsPoll': {
    english: '\n↩️ Vote in the poll below, or reply 1 / 2 / 3 to this card. After "wrong", write the right answer.',
    hinglish: '\n↩️ Neeche poll me vote karo, ya is card pe 1 / 2 / 3 reply karo. "Galat" ke baad sahi jawab likho.',
    hindi: '\n↩️ नीचे पोल में वोट करें, या इस कार्ड पर 1 / 2 / 3 रिप्लाई करें। "गलत" के बाद सही जवाब लिखें।',
  },
  'sd.review.poll.question': {
    english: 'Was the AI right? {customer}',
    hinglish: 'AI sahi tha? {customer}',
    hindi: 'क्या AI सही था? {customer}',
  },
  'sd.review.opt.correct': {
    english: '✅ 1 Correct',
    hinglish: '✅ 1 Sahi',
    hindi: '✅ 1 सही',
  },
  'sd.review.opt.wrong': {
    english: '❌ 2 Wrong',
    hinglish: '❌ 2 Galat',
    hindi: '❌ 2 गलत',
  },
  'sd.review.opt.person': {
    english: '🙋 3 Give to a person',
    hinglish: '🙋 3 Team ko do',
    hindi: '🙋 3 टीम को दें',
  },
  'sd.review.ack.correct': {
    english: '✅ Marked correct. Thanks!',
    hinglish: '✅ Sahi mark kar diya. Shukriya!',
    hindi: '✅ सही मार्क कर दिया। धन्यवाद!',
  },
  'sd.review.ack.correctExample': {
    english: '✅ Marked correct, and saved as a good example. The owner can approve it in AI Training → Needs your approval.',
    hinglish: '✅ Sahi mark kiya, aur achhe example ki tarah save kiya. Owner ise AI Training → Needs your approval me approve kar sakte hain.',
    hindi: '✅ सही मार्क किया, और अच्छे उदाहरण की तरह सेव किया। मालिक इसे AI Training → Needs your approval में मंज़ूर कर सकते हैं।',
  },
  'sd.review.ask.rightAnswer': {
    english: '✍️ What should the AI have said? Reply to this message with the right answer.',
    hinglish: '✍️ AI ko kya bolna chahiye tha? Is message pe reply karke sahi jawab likho.',
    hindi: '✍️ AI को क्या कहना चाहिए था? इस संदेश पर रिप्लाई करके सही जवाब लिखें।',
  },
  'sd.review.ack.candidate': {
    english: '📝 Saved as a lesson for the new AI: {lesson}\nWho approves: {who}. Reply "yes" to this message to make it live (or "no"), or approve it in AI Training → Needs your approval.',
    hinglish: '📝 Naye AI ke liye lesson save kiya: {lesson}\nApprove kaun karega: {who}. Live karne ke liye is message pe "haan" reply karo (ya "nahi"), ya AI Training → Needs your approval me approve karo.',
    hindi: '📝 नए AI के लिए सबक सेव किया: {lesson}\nमंज़ूरी कौन देगा: {who}। लाइव करने के लिए इस संदेश पर "हाँ" रिप्लाई करें (या "नहीं"), या AI Training → Needs your approval में मंज़ूर करें।',
  },
  'sd.review.who.owner': {
    english: 'the owner',
    hinglish: 'owner',
    hindi: 'मालिक',
  },
  'sd.review.who.ownerAdmin': {
    english: 'the owner or an admin',
    hinglish: 'owner ya admin',
    hindi: 'मालिक या एडमिन',
  },
  'sd.review.ack.candidateKnown': {
    english: 'ℹ️ The new AI already has this lesson: {lesson}',
    hinglish: 'ℹ️ Naye AI ke paas ye lesson pehle se hai: {lesson}',
    hindi: 'ℹ️ नए AI के पास यह सबक पहले से है: {lesson}',
  },
  'sd.review.ack.candidatePending': {
    english: 'ℹ️ This lesson is already waiting for approval in AI Training → Needs your approval.',
    hinglish: 'ℹ️ Ye lesson pehle se AI Training → Needs your approval me approval ka wait kar raha hai.',
    hindi: 'ℹ️ यह सबक पहले से AI Training → Needs your approval में मंज़ूरी का इंतज़ार कर रहा है।',
  },
  'sd.review.ack.candidateRejected': {
    english: 'ℹ️ This lesson was turned down before. Write what is new about it to send it again.',
    hinglish: 'ℹ️ Ye lesson pehle mana ho chuka hai. Dobara bhejne ke liye likho isme naya kya hai.',
    hindi: 'ℹ️ यह सबक पहले मना हो चुका है। दोबारा भेजने के लिए लिखें इसमें नया क्या है।',
  },
  'sd.review.ack.candidateBlocked': {
    english: '⚠️ Saved for the owner: only the owner can set prices and promises. {lesson}',
    hinglish: '⚠️ Owner ke liye save kiya: price aur vaade sirf owner tay kar sakte hain. {lesson}',
    hindi: '⚠️ मालिक के लिए सेव किया: दाम और वादे सिर्फ मालिक तय कर सकते हैं। {lesson}',
  },
  'sd.review.ack.learningOff': {
    english: '📝 Saved. AI training is not switched on for this workspace yet, so this is not a lesson yet. A Leadhood admin can switch it on.',
    hinglish: '📝 Save kiya. Is workspace me AI training abhi on nahi hai, isliye ye abhi lesson nahi bana. Leadhood admin ise on kar sakte hain.',
    hindi: '📝 सेव किया। इस वर्कस्पेस में AI ट्रेनिंग अभी चालू नहीं है, इसलिए यह अभी सबक नहीं बना। Leadhood एडमिन इसे चालू कर सकते हैं।',
  },
  'sd.review.ack.person': {
    english: '🙋 The AI is paused on this chat and a task was made for the team.',
    hinglish: '🙋 Is chat pe AI ruk gaya aur team ke liye task ban gaya.',
    hindi: '🙋 इस चैट पर AI रुक गया और टीम के लिए टास्क बन गया।',
  },
  'sd.review.ack.oldEngine': {
    english: 'This engine is currently not in use. Only replies from the new AI are reviewed.',
    hinglish: 'Yeh engine abhi use me nahi hai. Sirf naye AI ke reply review hote hain.',
    hindi: 'यह इंजन अभी इस्तेमाल में नहीं है। सिर्फ नए AI के जवाब रिव्यू होते हैं।',
  },
  'sd.review.ack.notMember': {
    english: 'Only members of this workspace in Leadhood can mark the bot\'s replies.',
    hinglish: 'Bot ke reply sirf is workspace ke Leadhood members mark kar sakte hain.',
    hindi: 'बॉट के जवाब सिर्फ इस वर्कस्पेस के Leadhood सदस्य मार्क कर सकते हैं।',
  },
  'sd.review.ack.approved': {
    english: '✅ Live now as AI version {version}. Reply "undo" to this message to go back.',
    hinglish: '✅ Ab AI version {version} me live hai. Wapas jaane ke liye is message pe "undo" reply karo.',
    hindi: '✅ अब AI वर्ज़न {version} में लाइव है। वापस जाने के लिए इस संदेश पर "undo" रिप्लाई करें।',
  },
  'sd.review.ack.conflict': {
    english: '⚖️ This clashes with an earlier owner instruction. Open AI Training → Needs your approval to choose.',
    hinglish: '⚖️ Ye owner ki pehli instruction se takrata hai. Chunne ke liye AI Training → Needs your approval kholo.',
    hindi: '⚖️ यह मालिक के पहले निर्देश से टकराता है। चुनने के लिए AI Training → Needs your approval खोलें।',
  },
  'sd.review.ack.rejected': {
    english: '🗑️ Dropped. The AI will not learn this.',
    hinglish: '🗑️ Hata diya. AI ye nahi seekhega.',
    hindi: '🗑️ हटा दिया। AI यह नहीं सीखेगा।',
  },
  'sd.review.ack.undone': {
    english: '↩️ Back to AI version {version}.',
    hinglish: '↩️ Wapas AI version {version} pe.',
    hindi: '↩️ वापस AI वर्ज़न {version} पर।',
  },
  'sd.review.ack.failed': {
    english: '⚠️ That did not work: {reason}',
    hinglish: '⚠️ Ye nahi hua: {reason}',
    hindi: '⚠️ यह नहीं हुआ: {reason}',
  },
  'sd.review.daily': {
    english: '📊 New AI yesterday ({day}) · {workspace}\nReplies: {replies} · Handed over: {handovers} · Checks held: {blocks} (safe reply {safe}) · Old AI answered instead: {fallbacks}\nTeam marks: ✅ {correct} correct · ❌ {wrong} wrong · 🙋 {person} to a person{reasons}\nAI cost: ${cost}',
    hinglish: '📊 Naya AI kal ({day}) · {workspace}\nReplies: {replies} · Team ko diye: {handovers} · Checks ne roke: {blocks} (safe reply {safe}) · Purane AI ne jawab diya: {fallbacks}\nTeam ke mark: ✅ {correct} sahi · ❌ {wrong} galat · 🙋 {person} team ko{reasons}\nAI kharcha: ${cost}',
    hindi: '📊 नया AI कल ({day}) · {workspace}\nजवाब: {replies} · टीम को सौंपे: {handovers} · जाँच ने रोके: {blocks} (सुरक्षित जवाब {safe}) · पुराने AI ने जवाब दिया: {fallbacks}\nटीम के मार्क: ✅ {correct} सही · ❌ {wrong} गलत · 🙋 {person} टीम को{reasons}\nAI खर्च: ${cost}',
  },
  'sd.review.dailyReasons': {
    english: '\nTop reasons for wrong: {list}',
    hinglish: '\nGalat ke sabse bade kaaran: {list}',
    hindi: '\nगलत के सबसे बड़े कारण: {list}',
  },
  // Bot review v2 (F3): the picture of the chat on every card.
  'sd.review.img.customer': {
    english: 'Customer',
    hinglish: 'Customer',
    hindi: 'ग्राहक',
  },
  'sd.review.img.newAi': {
    english: 'New AI',
    hinglish: 'Naya AI',
    hindi: 'नया AI',
  },
  'sd.review.img.oldAi': {
    english: 'Old AI',
    hinglish: 'Purana AI',
    hindi: 'पुराना AI',
  },
  'sd.review.img.staff': {
    english: 'Team',
    hinglish: 'Team',
    hindi: 'टीम',
  },
  'sd.review.img.business': {
    english: 'Business',
    hinglish: 'Business',
    hindi: 'व्यवसाय',
  },
  'sd.review.img.photo': {
    english: '📷 Photo',
    hinglish: '📷 Photo',
    hindi: '📷 फ़ोटो',
  },
  'sd.review.img.video': {
    english: '🎬 Video',
    hinglish: '🎬 Video',
    hindi: '🎬 वीडियो',
  },
  'sd.review.img.voice': {
    english: '🎤 Voice note',
    hinglish: '🎤 Voice note',
    hindi: '🎤 वॉइस नोट',
  },
  'sd.review.img.document': {
    english: '📄 Document',
    hinglish: '📄 Document',
    hindi: '📄 दस्तावेज़',
  },
  'sd.review.img.sticker': {
    english: '🙂 Sticker',
    hinglish: '🙂 Sticker',
    hindi: '🙂 स्टिकर',
  },
  'sd.review.img.file': {
    english: '📎 File',
    hinglish: '📎 File',
    hindi: '📎 फ़ाइल',
  },
  'sd.review.img.via': {
    english: 'on {number}',
    hinglish: '{number} pe',
    hindi: '{number} पर',
  },
  'sd.review.img.part': {
    english: 'part {n} of {total}',
    hinglish: '{total} me se {n}',
    hindi: '{total} में से {n}',
  },
  'sd.review.img.earlier': {
    english: '{n} earlier messages not shown',
    hinglish: 'Pehle ke {n} message nahi dikhaye',
    hindi: 'पहले के {n} संदेश नहीं दिखाए',
  },
  'sd.review.img.knew': {
    english: 'What the AI knew',
    hinglish: 'AI ko kya pata tha',
    hindi: 'AI को क्या पता था',
  },
  'sd.review.img.reviewed': {
    english: 'Reviewed reply',
    hinglish: 'Ye reply review ho raha hai',
    hindi: 'यह जवाब रिव्यू हो रहा है',
  },
  'sd.review.customerMedia': {
    english: '👤 The customer sent this',
    hinglish: '👤 Customer ne ye bheja',
    hindi: '👤 ग्राहक ने यह भेजा',
  },
  // Sales ledger, package S3: the one question for a sale entry without rate or total.
  'gb.saleValue.ask': {
    english: '💰 {name}, what was the rate or the total for {label}? Reply to this message, e.g. "210 rate" or "3.5 lakh".',
    hinglish: '💰 {name}, {label} ka rate ya total kitna tha? Is message pe reply karo, jaise "210 rate" ya "3.5 lakh".',
    hindi: '💰 {name}, {label} का रेट या कुल कितना था? इस मैसेज पर रिप्लाई करें, जैसे "210 rate" या "3.5 lakh"।',
  },
  'gb.saleValue.saved': {
    english: '✅ Sale value saved: {value}{how}',
    hinglish: '✅ Sale value save kar di: {value}{how}',
    hindi: '✅ बिक्री की रकम सेव कर दी: {value}{how}',
  },
  'gb.saleValue.rateNoQuantity': {
    english: '✅ Rate {rate} saved. The quantity is missing, so the total is not worked out yet.',
    hinglish: '✅ Rate {rate} save kar diya. Quantity nahi hai, isliye total abhi nahi bana.',
    hindi: '✅ रेट {rate} सेव कर दिया। मात्रा नहीं है, इसलिए कुल अभी नहीं बना।',
  },
  'gb.saleValue.unclear': {
    english: 'I could not read an amount. Reply like "210 rate" or "3.5 lakh".',
    hinglish: 'Amount samajh nahi aaya. Aise reply karo: "210 rate" ya "3.5 lakh".',
    hindi: 'रकम समझ नहीं आई। ऐसे रिप्लाई करें: "210 rate" या "3.5 lakh"।',
  },
  'gb.saleValue.alreadySet': {
    english: 'This sale already has its value ({value}); change it in Leadhood.',
    hinglish: 'Is sale ki value pehle se hai ({value}); Leadhood me badlo.',
    hindi: 'इस बिक्री की रकम पहले से है ({value}); Leadhood में बदलें।',
  },
} as const;

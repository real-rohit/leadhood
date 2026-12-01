/**
 * Task Engine screen text in English (default), Hinglish and Hindi.
 * `{name}` is filled from params. Names and text people typed are never
 * translated — they go in as params.
 */
type Entry = { english: string; hinglish: string; hindi: string };

const m = <T extends Record<string, Entry>>(t: T) => t;

export const TE_MESSAGES = m({

  // --- common ----------------------------------------------------------------
  'common.language': {
    english: "Language",
    hinglish: "Bhasha",
    hindi: "भाषा",
  },
  'common.tryAgain': {
    english: "Please try again",
    hinglish: "Dobara try karo",
    hindi: "दोबारा कोशिश करें",
  },
  'common.loadFailed': {
    english: "Could not load",
    hinglish: "Load nahi hua",
    hindi: "लोड नहीं हुआ",
  },
  'common.save': {
    english: "Save",
    hinglish: "Save",
    hindi: "सेव करें",
  },
  'common.cancel': {
    english: "Cancel",
    hinglish: "Cancel",
    hindi: "रद्द करें",
  },
  'common.saved': {
    english: "Saved",
    hinglish: "Save ho gaya",
    hindi: "सेव हो गया",
  },
  'common.notSaved': {
    english: "Not saved",
    hinglish: "Save nahi hua",
    hindi: "सेव नहीं हुआ",
  },
  'common.failed': {
    english: "Didn't work",
    hinglish: "Nahi hua",
    hindi: "नहीं हुआ",
  },
  'common.delete': {
    english: "Delete",
    hinglish: "Hatao",
    hindi: "हटाएँ",
  },
  'common.edit': {
    english: "Edit",
    hinglish: "Badlo",
    hindi: "बदलें",
  },
  'common.close': {
    english: "Close",
    hinglish: "Band karo",
    hindi: "बंद करें",
  },
  'common.back': {
    english: "Back",
    hinglish: "Wapas",
    hindi: "वापस",
  },
  'common.none': {
    english: "None",
    hinglish: "Koi nahi",
    hindi: "कोई नहीं",
  },
  'common.everyone': {
    english: "Open to everyone",
    hinglish: "Sabko dikhe",
    hindi: "सबको दिखे",
  },

  // --- checklist labels ------------------------------------------------------
  'common.and': {
    english: "and",
    hinglish: "aur",
    hindi: "और",
  },
  'checklist.freq.daily': {
    english: "Daily",
    hinglish: "Roz",
    hindi: "रोज़",
  },
  'checklist.freq.weekly': {
    english: "Weekly",
    hinglish: "Weekly",
    hindi: "साप्ताहिक",
  },
  'checklist.freq.fortnightly': {
    english: "Fortnightly",
    hinglish: "15 din",
    hindi: "15 दिन",
  },
  'checklist.freq.monthly': {
    english: "Monthly",
    hinglish: "Monthly",
    hindi: "मासिक",
  },
  'checklist.freq.quarterly': {
    english: "Quarterly",
    hinglish: "Quarterly",
    hindi: "तिमाही",
  },
  'checklist.freq.yearly': {
    english: "Yearly",
    hinglish: "Yearly",
    hindi: "सालाना",
  },
  'checklist.freqOption.daily': {
    english: "Every day",
    hinglish: "Roz",
    hindi: "रोज़",
  },
  'checklist.freqOption.weekly': {
    english: "Once a week",
    hinglish: "Hafte mein 1",
    hindi: "हफ़्ते में 1",
  },
  'checklist.freqOption.fortnightly': {
    english: "Once in 15 days",
    hinglish: "15 din mein 1",
    hindi: "15 दिन में 1",
  },
  'checklist.freqOption.monthly': {
    english: "Once a month",
    hinglish: "Mahine mein 1",
    hindi: "महीने में 1",
  },
  'checklist.freqOption.quarterly': {
    english: "Once in 3 months",
    hinglish: "3 mahine mein 1",
    hindi: "3 महीने में 1",
  },
  'checklist.freqOption.yearly': {
    english: "Once a year",
    hinglish: "Saal mein 1",
    hindi: "साल में 1",
  },
  'checklist.holiday.next_working_day': {
    english: "Move to the next working day",
    hinglish: "Agle working din pe khiskao",
    hindi: "अगले कामकाजी दिन पर खिसकाएँ",
  },
  'checklist.holiday.previous_working_day': {
    english: "Do it on the previous working day",
    hinglish: "Pichle working din pe karo",
    hindi: "पिछले कामकाजी दिन पर करें",
  },
  'checklist.holiday.skip': {
    english: "Skip that time",
    hinglish: "Us baar chhod do",
    hindi: "उस बार छोड़ दें",
  },
  'weekday.0': {
    english: "Sun",
    hinglish: "Ravi",
    hindi: "रवि",
  },
  'weekday.1': {
    english: "Mon",
    hinglish: "Som",
    hindi: "सोम",
  },
  'weekday.2': {
    english: "Tue",
    hinglish: "Mangal",
    hindi: "मंगल",
  },
  'weekday.3': {
    english: "Wed",
    hinglish: "Budh",
    hindi: "बुध",
  },
  'weekday.4': {
    english: "Thu",
    hinglish: "Guru",
    hindi: "गुरु",
  },
  'weekday.5': {
    english: "Fri",
    hinglish: "Shukra",
    hindi: "शुक्र",
  },
  'weekday.6': {
    english: "Sat",
    hinglish: "Shani",
    hindi: "शनि",
  },
  'checklist.when.daily': {
    english: "Daily {time}",
    hinglish: "Roz {time}",
    hindi: "रोज़ {time}",
  },
  'checklist.when.weekly': {
    english: "Every {days} {time}",
    hinglish: "Har {days} {time}",
    hindi: "हर {days} {time}",
  },
  'checklist.when.monthly': {
    english: "Every {days} of the month · {time}",
    hinglish: "Har {days} tareekh · {time}",
    hindi: "हर {days} तारीख़ · {time}",
  },

  // --- work card -------------------------------------------------------------
  'kind.fms': {
    english: "Process step",
    hinglish: "FMS",
    hindi: "प्रक्रिया चरण",
  },
  'kind.checklist': {
    english: "Checklist",
    hinglish: "Checklist",
    hindi: "चेकलिस्ट",
  },
  'kind.delegation': {
    english: "Delegation",
    hinglish: "Delegation",
    hindi: "सौंपा गया काम",
  },
  'kind.material': {
    english: "Material",
    hinglish: "Material",
    hindi: "सामान",
  },
  'kind.lead': {
    english: "Lead",
    hinglish: "Lead",
    hindi: "लीड",
  },
  'colour.green': {
    english: "Green",
    hinglish: "Green",
    hindi: "हरा",
  },
  'colour.yellow': {
    english: "Yellow",
    hinglish: "Yellow",
    hindi: "पीला",
  },
  'colour.red': {
    english: "Red",
    hinglish: "Red",
    hindi: "लाल",
  },
  'work.noDeadline': {
    english: "No deadline",
    hinglish: "Koi deadline nahi",
    hindi: "कोई समय सीमा नहीं",
  },
  'work.lateBy': {
    english: "{late} late",
    hinglish: "{late} late",
    hindi: "{late} देर",
  },
  'work.givenBy': {
    english: "Given by {name}",
    hinglish: "{name} ne diya",
    hindi: "{name} ने दिया",
  },
  'work.dueToday': {
    english: "Due today {time}",
    hinglish: "Aaj {time} tak",
    hindi: "आज {time} तक",
  },
  'work.dueOn': {
    english: "Due {when}",
    hinglish: "{when} tak",
    hindi: "{when} तक",
  },
  'work.nextUp': {
    english: "Next: {list}",
    hinglish: "Iske baad: {list}",
    hindi: "इसके बाद: {list}",
  },
  'work.viaMcp': {
    english: "From MCP",
    hinglish: "MCP se aaya",
    hindi: "MCP से आया",
  },
  'work.viaWhatsapp': {
    english: "From WhatsApp",
    hinglish: "WhatsApp se aaya",
    hindi: "WhatsApp से आया",
  },
  'work.lastStep': {
    english: "Last step",
    hinglish: "Pichla step",
    hindi: "पिछला चरण",
  },
  'work.skipped': {
    english: "skipped",
    hinglish: "skip",
    hindi: "छोड़ा",
  },
  'work.proofPhoto': {
    english: "Proof: photo needed",
    hinglish: "Proof: photo chahiye",
    hindi: "प्रमाण: फ़ोटो चाहिए",
  },
  'work.proofNumber': {
    english: "Proof: number needed",
    hinglish: "Proof: number chahiye",
    hindi: "प्रमाण: नंबर चाहिए",
  },
  'work.dateChanged': {
    english: "Date changed {n} times",
    hinglish: "{n} baar date badli",
    hindi: "{n} बार तारीख़ बदली",
  },
  'work.fallbackSent': {
    english: "Missed — DoubleTick follow-up sent",
    hinglish: "Miss hua — DoubleTick se follow-up gaya",
    hindi: "छूटा — DoubleTick से फ़ॉलो-अप गया",
  },
  'work.nrWaiting': {
    english: "Not required — waiting for the PC's OK",
    hinglish: "Not required — PC ke OK ka intezaar",
    hindi: "ज़रूरी नहीं — PC की मंज़ूरी का इंतज़ार",
  },
  'work.pcSaidRequired': {
    english: "PC says required",
    hinglish: "PC ne zaroori kaha",
    hindi: "PC ने ज़रूरी कहा",
  },
  'work.blocked': {
    english: "Blocked",
    hinglish: "Atka hai",
    hindi: "रुका है",
  },
  'work.slipWaiting': {
    english: "Help slip sent — waiting for an answer",
    hinglish: "Help slip bheji — jawab ka intezaar",
    hindi: "हेल्प स्लिप भेजी — जवाब का इंतज़ार",
  },
  'work.slipAnswer': {
    english: "Answer: {answer}",
    hinglish: "Jawab aaya: {answer}",
    hindi: "जवाब आया: {answer}",
  },
  'work.slipAnswerChosen': {
    english: "Answer: Sol. {n} — {answer}",
    hinglish: "Jawab aaya: Sol. {n} — {answer}",
    hindi: "जवाब आया: उपाय {n} — {answer}",
  },
  'work.doneFillForm': {
    english: "Done — fill the form",
    hinglish: "Done — form bharo",
    hindi: "पूरा — फ़ॉर्म भरें",
  },
  'work.notRequired': {
    english: "Not required",
    hinglish: "Not required",
    hindi: "ज़रूरी नहीं",
  },
  'work.helpSlip': {
    english: "Help Slip",
    hinglish: "Help Slip",
    hindi: "हेल्प स्लिप",
  },
  'work.newDate': {
    english: "New date",
    hinglish: "Nayi date",
    hindi: "नई तारीख़",
  },
  'work.newDateTitle': {
    english: "Ask for a new date",
    hinglish: "Nayi date maango",
    hindi: "नई तारीख़ माँगें",
  },
  'work.openLead': {
    english: "Open lead",
    hinglish: "Lead kholo",
    hindi: "लीड खोलें",
  },
  'work.doneToast': {
    english: "Done",
    hinglish: "Ho gaya",
    hindi: "हो गया",
  },
  'work.doneFailed': {
    english: "Could not mark done",
    hinglish: "Done nahi hua",
    hindi: "पूरा नहीं हुआ",
  },
  'work.photoFailed': {
    english: "Photo not sent",
    hinglish: "Photo nahi gayi",
    hindi: "फ़ोटो नहीं गई",
  },
  'work.photoDone': {
    english: "Photo + Done",
    hinglish: "Photo + Done",
    hindi: "फ़ोटो + पूरा",
  },
  'work.numberDone': {
    english: "Number + Done",
    hinglish: "Number + Done",
    hindi: "नंबर + पूरा",
  },
  'work.enterNumber': {
    english: "Enter the number",
    hinglish: "Number likho",
    hindi: "नंबर लिखें",
  },
  'work.done': {
    english: "Done",
    hinglish: "Done",
    hindi: "पूरा",
  },
  'nr.approvedToast': {
    english: "Approved",
    hinglish: "OK kar diya",
    hindi: "मंज़ूर किया",
  },
  'nr.sentBackToast': {
    english: "Sent back",
    hinglish: "Wapas bhej diya",
    hindi: "वापस भेज दिया",
  },
  'nr.overdue': {
    english: "Overdue",
    hinglish: "Der ho gayi",
    hindi: "देर हो गई",
  },
  'nr.nextRunning': {
    english: "the next step is running",
    hinglish: "agla step chal raha hai",
    hindi: "अगला चरण चल रहा है",
  },
  'nr.chainWaiting': {
    english: "the process is waiting for the OK",
    hinglish: "chain OK ka intezaar kar rahi hai",
    hindi: "प्रक्रिया मंज़ूरी का इंतज़ार कर रही है",
  },
  'nr.ok': {
    english: "OK",
    hinglish: "OK",
    hindi: "ठीक है",
  },
  'nr.required': {
    english: "It's required",
    hinglish: "Zaroori hai",
    hindi: "ज़रूरी है",
  },
  'nr.requiredTitle': {
    english: "This task is required",
    hinglish: "Yeh kaam zaroori hai",
    hindi: "यह काम ज़रूरी है",
  },
  'nr.backMovedOn': {
    english: "The task goes back to the same person. The next step that is running keeps running.",
    hinglish: "Kaam wapas usi bande ko jayega. Jo agla step chal raha hai woh chalta rahega.",
    hindi: "काम वापस उसी व्यक्ति को जाएगा। जो अगला चरण चल रहा है वह चलता रहेगा।",
  },
  'nr.backStays': {
    english: "The task stays with the same person.",
    hinglish: "Kaam usi bande ke paas rahega.",
    hindi: "काम उसी व्यक्ति के पास रहेगा।",
  },
  'nr.noteLabel': {
    english: "Anything to tell them? (optional)",
    hinglish: "Bande ko kya batana hai? (optional)",
    hindi: "उन्हें क्या बताना है? (वैकल्पिक)",
  },
  'nr.sendBack': {
    english: "Send back",
    hinglish: "Wapas bhejo",
    hindi: "वापस भेजें",
  },

  // --- my work ---------------------------------------------------------------
  'myWork.thisWeek': {
    english: "this week",
    hinglish: "is hafte",
    hindi: "इस हफ़्ते",
  },
  'myWork.answerPending': {
    english: "Answer pending",
    hinglish: "Jawab baaki",
    hindi: "जवाब बाक़ी",
  },
  'myWork.team': {
    english: "Team",
    hinglish: "Team",
    hindi: "टीम",
  },
  'myWork.resolved': {
    english: "Resolved",
    hinglish: "Hal ho gaya",
    hindi: "हल हो गया",
  },
  'myWork.task': {
    english: "Task",
    hinglish: "Kaam",
    hindi: "काम",
  },
  'myWork.tabWork': {
    english: "Work",
    hinglish: "Kaam",
    hindi: "काम",
  },
  'myWork.tabScore': {
    english: "Score",
    hinglish: "Score",
    hindi: "स्कोर",
  },
  'myWork.hello': {
    english: "Hello",
    hinglish: "Namaste",
    hindi: "नमस्ते",
  },
  'myWork.helloName': {
    english: "Hello, {name}",
    hinglish: "Namaste, {name}",
    hindi: "नमस्ते, {name}",
  },
  'myWork.doneToday': {
    english: "done today",
    hinglish: "aaj ho gaye",
    hindi: "आज हो गए",
  },
  'myWork.overdue': {
    english: "overdue",
    hinglish: "overdue",
    hindi: "देर से",
  },
  'myWork.slipsOpen': {
    english: "help slips open",
    hinglish: "help slip khula",
    hindi: "हेल्प स्लिप खुली",
  },
  'myWork.nrForYou': {
    english: "Not required — waiting for your OK",
    hinglish: "Not required — aapka OK baaki",
    hindi: "ज़रूरी नहीं — आपकी मंज़ूरी बाक़ी",
  },
  'myWork.nrHint': {
    english: "A team member said these steps are not needed. OK accepts the skip. It's required sends the step back to them.",
    hinglish: "Team member ne kaha ye steps zaroori nahi hain. OK se skip maan liya jayega. Zaroori hai se step wapas unke paas jayega.",
    hindi: "टीम के सदस्य ने कहा कि ये चरण ज़रूरी नहीं हैं। ठीक है दबाने पर छोड़ना मान लिया जाएगा। ज़रूरी है दबाने पर चरण वापस उनके पास जाएगा।",
  },
  'myWork.slipsSection': {
    english: "Help slips (blocked work)",
    hinglish: "Help slips (atke kaam)",
    hindi: "हेल्प स्लिप (रुके काम)",
  },
  'myWork.emptyTitle': {
    english: "You have no work right now",
    hinglish: "Abhi aapke paas koi kaam nahi hai",
    hindi: "अभी आपके पास कोई काम नहीं है",
  },
  'myWork.emptyText': {
    english: "New work shows up here as soon as it arrives.",
    hinglish: "Naya kaam aate hi yahan dikhega.",
    hindi: "नया काम आते ही यहाँ दिखेगा।",
  },
  'myWork.today': {
    english: "Today",
    hinglish: "Aaj",
    hindi: "आज",
  },
  'myWork.overdueTab': {
    english: "Overdue",
    hinglish: "Overdue",
    hindi: "देर से",
  },
  'myWork.upcoming': {
    english: "Upcoming",
    hinglish: "Aane wale",
    hindi: "आने वाले",
  },
  'myWork.all': {
    english: "All",
    hinglish: "Sab",
    hindi: "सब",
  },
  'myWork.nothingOverdue': {
    english: "Nothing overdue — great!",
    hinglish: "Kuch overdue nahi — badhiya!",
    hindi: "कुछ देर से नहीं — बढ़िया!",
  },
  'myWork.nothingHere': {
    english: "Nothing in this tab.",
    hinglish: "Is tab mein kuch nahi.",
    hindi: "इस टैब में कुछ नहीं।",
  },

  // --- tasks page (one list for every kind of work) --------------------------
  'tasks.afterToday': {
    english: "After today",
    hinglish: "Aaj ke baad",
    hindi: "आज के बाद",
  },
  'tasks.nothingUpcoming': {
    english: "Nothing coming up.",
    hinglish: "Aage koi kaam nahi.",
    hindi: "आगे कोई काम नहीं।",
  },
  'tasks.allSteps': {
    english: "All steps",
    hinglish: "Sab steps",
    hindi: "सभी स्टेप",
  },

  // --- checklist master ------------------------------------------------------
  'proof.none': {
    english: "None",
    hinglish: "Kuch nahi",
    hindi: "कुछ नहीं",
  },
  'proof.photo': {
    english: "Photo",
    hinglish: "Photo",
    hindi: "फ़ोटो",
  },
  'proof.number': {
    english: "Number",
    hinglish: "Number",
    hindi: "नंबर",
  },
  'checklist.changed': {
    english: "Updated",
    hinglish: "Badal diya",
    hindi: "बदल दिया",
  },
  'checklist.added': {
    english: "{title} — added",
    hinglish: "{title} — jud gaya",
    hindi: "{title} — जुड़ गया",
  },
  'checklist.status.active': {
    english: "Running",
    hinglish: "Chalu",
    hindi: "चालू",
  },
  'checklist.status.paused': {
    english: "Paused",
    hinglish: "Ruka",
    hindi: "रुका",
  },
  'checklist.status.stopped': {
    english: "Stopped",
    hinglish: "Band",
    hindi: "बंद",
  },
  'checklist.colStatus': {
    english: "Status",
    hinglish: "Status",
    hindi: "स्थिति",
  },
  'checklist.colNext': {
    english: "Next",
    hinglish: "Agli baar",
    hindi: "अगली बार",
  },
  'checklist.pausedTill': {
    english: "till {date}",
    hinglish: "{date} tak",
    hindi: "{date} तक",
  },
  'checklist.endsOnShort': {
    english: "ends {date}",
    hinglish: "{date} ko khatam",
    hindi: "{date} को खत्म",
  },
  'checklist.menu.details': {
    english: "Details",
    hinglish: "Poora haal",
    hindi: "पूरा हाल",
  },
  'checklist.menu.edit': {
    english: "Edit",
    hinglish: "Badlo",
    hindi: "बदलें",
  },
  'checklist.menu.pause': {
    english: "Pause",
    hinglish: "Roko",
    hindi: "रोकें",
  },
  'checklist.menu.resume': {
    english: "Resume",
    hinglish: "Phir chalu karo",
    hindi: "फिर चालू करें",
  },
  'checklist.menu.stop': {
    english: "Stop (end date)",
    hinglish: "Band karo (aakhri din)",
    hindi: "बंद करें (आखिरी दिन)",
  },
  'checklist.menu.skip': {
    english: "Skip a day",
    hinglish: "Ek din chhodo",
    hindi: "एक दिन छोड़ें",
  },
  'checklist.menu.handover': {
    english: "Change doer",
    hinglish: "Doer badlo",
    hindi: "करने वाला बदलें",
  },
  'checklist.menu.duplicate': {
    english: "Duplicate",
    hinglish: "Copy banao",
    hindi: "कॉपी बनाएँ",
  },
  'checklist.menu.delete': {
    english: "Delete",
    hinglish: "Delete karo",
    hindi: "हटाएँ",
  },
  'checklist.menu.groups': {
    english: "Change groups",
    hinglish: "Group badlo",
    hindi: "ग्रुप बदलें",
  },
  'checklist.pauseUntil': {
    english: "Paused through (empty = until resumed)",
    hinglish: "Kis din tak ruka rahe (khali = jab tak phir chalu na karo)",
    hindi: "किस दिन तक रुका रहे (खाली = जब तक फिर चालू न करें)",
  },
  'checklist.lastDay': {
    english: "Last day (empty = today)",
    hinglish: "Aakhri din (khali = aaj)",
    hindi: "आखिरी दिन (खाली = आज)",
  },
  'checklist.skipDay': {
    english: "Day to skip (empty = the next one)",
    hinglish: "Kaunsa din chhodna (khali = agla)",
    hindi: "कौन सा दिन छोड़ना (खाली = अगला)",
  },
  'checklist.handoverTo': {
    english: "New doer",
    hinglish: "Naya doer",
    hindi: "नया करने वाला",
  },
  'checklist.handoverFrom': {
    english: "From (empty = today)",
    hinglish: "Kis din se (khali = aaj)",
    hindi: "किस दिन से (खाली = आज)",
  },
  'checklist.apply': {
    english: "Apply",
    hinglish: "Lagao",
    hindi: "लागू करें",
  },
  'checklist.doneToast': {
    english: "Done",
    hinglish: "Ho gaya",
    hindi: "हो गया",
  },
  'checklist.bulkDone': {
    english: "{done} done, {failed} not",
    hinglish: "{done} ho gaye, {failed} nahi",
    hindi: "{done} हो गए, {failed} नहीं",
  },
  'checklist.selected': {
    english: "{n} selected",
    hinglish: "{n} chune",
    hindi: "{n} चुने",
  },
  'checklist.search': {
    english: "Search task, doer, department",
    hinglish: "Task, doer, department dhoondo",
    hindi: "काम, करने वाला, विभाग खोजें",
  },
  'checklist.anyDoer': {
    english: "Any doer",
    hinglish: "Koi bhi doer",
    hindi: "कोई भी",
  },
  'checklist.anyStatus': {
    english: "Any status",
    hinglish: "Koi bhi status",
    hindi: "कोई भी स्थिति",
  },
  'checklist.anyProof': {
    english: "Any proof",
    hinglish: "Koi bhi proof",
    hindi: "कोई भी प्रमाण",
  },
  'checklist.lowScore': {
    english: "Missing often (over 20%)",
    hinglish: "Aksar chhoot-ti (20% se zyada)",
    hindi: "अक्सर छूटती (20% से ज़्यादा)",
  },
  'checklist.exportCsv': {
    english: "Export CSV",
    hinglish: "CSV nikalo",
    hindi: "CSV निकालें",
  },
  'checklist.deleteConfirmN': {
    english: "Delete {n} checklists? Old record stays.",
    hinglish: "{n} checklist delete karni hain? Purana record rahega.",
    hindi: "{n} चेकलिस्ट हटानी हैं? पुराना रिकॉर्ड रहेगा।",
  },
  'checklist.next10': {
    english: "Next dates",
    hinglish: "Agli tareekhein",
    hindi: "अगली तारीखें",
  },
  'checklist.shifted': {
    english: "moved from {date} (holiday)",
    hinglish: "{date} se khiski (chhutti)",
    hindi: "{date} से खिसकी (छुट्टी)",
  },
  'checklist.history': {
    english: "History",
    hinglish: "History",
    hindi: "इतिहास",
  },
  'checklist.weeks': {
    english: "Done on time per week",
    hinglish: "Har hafte time par",
    hindi: "हर हफ्ते समय पर",
  },
  'checklist.changes': {
    english: "Changes",
    hinglish: "Badlav",
    hindi: "बदलाव",
  },
  'checklist.noHistory': {
    english: "Nothing yet",
    hinglish: "Abhi kuch nahi",
    hindi: "अभी कुछ नहीं",
  },
  'checklist.outcome.on_time': {
    english: "On time",
    hinglish: "Time par",
    hindi: "समय पर",
  },
  'checklist.outcome.late': {
    english: "Late",
    hinglish: "Late",
    hindi: "देर से",
  },
  'checklist.outcome.missed': {
    english: "Missed",
    hinglish: "Chhoot gaya",
    hindi: "छूट गया",
  },
  'checklist.outcome.skipped': {
    english: "Skipped",
    hinglish: "Chhoda",
    hindi: "छोड़ा",
  },
  'checklist.outcome.overdue': {
    english: "Overdue",
    hinglish: "Time nikal gaya",
    hindi: "समय निकल गया",
  },
  'checklist.outcome.upcoming': {
    english: "Upcoming",
    hinglish: "Aane wala",
    hindi: "आने वाला",
  },
  'checklist.endsOn': {
    english: "Last day (optional)",
    hinglish: "Aakhri din (zaroori nahi)",
    hindi: "आखिरी दिन (ज़रूरी नहीं)",
  },
  'checklist.escalateTo': {
    english: "Tell when missed",
    hinglish: "Chhootne par kisko batana",
    hindi: "छूटने पर किसे बताना",
  },
  'checklist.remindBefore': {
    english: "Remind doer before (minutes)",
    hinglish: "Doer ko pehle yaad dilao (minute)",
    hindi: "करने वाले को पहले याद दिलाएँ (मिनट)",
  },
  'checklist.rulesTitle': {
    english: "More rules",
    hinglish: "Aur rules",
    hindi: "और नियम",
  },
  'checklist.photoProof': {
    english: "Photo",
    hinglish: "Photo",
    hindi: "फ़ोटो",
  },
  'checklist.skippedDays': {
    english: "Skipped days",
    hinglish: "Chhode gaye din",
    hindi: "छोड़े गए दिन",
  },
  'checklist.via': {
    english: "via {via}",
    hinglish: "{via} se",
    hindi: "{via} से",
  },
  'checklist.stopConfirm': {
    english: "Stop this checklist? No new tasks will be made; the old record stays.",
    hinglish: "Yeh checklist band karni hai? Aage ke kaam nahi banenge; purana record rahega.",
    hindi: "यह चेकलिस्ट बंद करनी है? आगे के काम नहीं बनेंगे; पुराना रिकॉर्ड रहेगा।",
  },
  'checklist.stopped': {
    english: "Checklist stopped",
    hinglish: "Checklist band ho gayi",
    hindi: "चेकलिस्ट बंद हो गई",
  },
  'checklist.subtitle': {
    english: "Repeating work · write it once, the system creates each task",
    hinglish: "Baar-baar hone wale kaam · ek baar likho, system khud bana dega",
    hindi: "बार-बार होने वाले काम · एक बार लिखें, सिस्टम ख़ुद बना देगा",
  },
  'checklist.add': {
    english: "Add a task",
    hinglish: "Naya kaam jodo",
    hindi: "नया काम जोड़ें",
  },
  'checklist.empty': {
    english: "No checklists yet. Start with \"Add a task\".",
    hinglish: "Abhi koi checklist nahi. \"Naya kaam jodo\" se shuru karo.",
    hindi: "अभी कोई चेकलिस्ट नहीं। \"नया काम जोड़ें\" से शुरू करें।",
  },
  'checklist.colTask': {
    english: "Task",
    hinglish: "Kaam",
    hindi: "काम",
  },
  'checklist.colDoer': {
    english: "Doer",
    hinglish: "Doer",
    hindi: "करने वाला",
  },
  'checklist.colWhen': {
    english: "When",
    hinglish: "Kab",
    hindi: "कब",
  },
  'checklist.colProof': {
    english: "Proof",
    hinglish: "Proof",
    hindi: "प्रमाण",
  },
  'checklist.colLast4': {
    english: "Last 4 weeks",
    hinglish: "Pichle 4 hafte",
    hindi: "पिछले 4 हफ़्ते",
  },
  'checklist.off': {
    english: "Off",
    hinglish: "Band",
    hindi: "बंद",
  },
  'checklist.editTitle': {
    english: "Edit task",
    hinglish: "Kaam badlo",
    hindi: "काम बदलें",
  },
  'checklist.started': {
    english: "Started",
    hinglish: "Shuru ho chuka",
    hindi: "शुरू हो चुका",
  },
  'checklist.titlePlaceholder': {
    english: "e.g. Weighbridge calibration check",
    hinglish: "jaise Weighbridge calibration check",
    hindi: "जैसे वेब्रिज कैलिब्रेशन जाँच",
  },
  'checklist.department': {
    english: "Department",
    hinglish: "Department",
    hindi: "विभाग",
  },
  'checklist.howOften': {
    english: "How often",
    hinglish: "Kitni baar",
    hindi: "कितनी बार",
  },
  'checklist.time': {
    english: "Time",
    hinglish: "Time",
    hindi: "समय",
  },
  'checklist.whichDaysDaily': {
    english: "Which days (empty = every day)",
    hinglish: "Kin dinon (khaali = har din)",
    hindi: "किन दिनों (ख़ाली = हर दिन)",
  },
  'checklist.whichDay': {
    english: "Which day",
    hinglish: "Kis din",
    hindi: "किस दिन",
  },
  'checklist.everyDay': {
    english: "Every day",
    hinglish: "Har din",
    hindi: "हर दिन",
  },
  'checklist.whichMonths': {
    english: "Which months",
    hinglish: "Kaunse mahine",
    hindi: "कौन-से महीने",
  },
  'checklist.whichDate': {
    english: "Which date",
    hinglish: "Kis tareekh",
    hindi: "किस तारीख़",
  },
  'checklist.lastDayHint': {
    english: "31 = last day of the month",
    hinglish: "31 = mahine ka aakhri din",
    hindi: "31 = महीने का आख़िरी दिन",
  },
  'checklist.onHoliday': {
    english: "On a holiday?",
    hinglish: "Chhutti pe kya ho?",
    hindi: "छुट्टी पर क्या हो?",
  },
  'checklist.startsOn': {
    english: "Starts on",
    hinglish: "Shuru kab",
    hindi: "शुरू कब",
  },
  'checklist.grace': {
    english: "Grace (minutes)",
    hinglish: "Grace (minute)",
    hindi: "छूट (मिनट)",
  },
  'checklist.default': {
    english: "Default",
    hinglish: "Default",
    hindi: "डिफ़ॉल्ट",
  },
  'checklist.saveStarts': {
    english: "Save — starts {date}",
    hinglish: "Save — {date} se shuru",
    hindi: "सेव करें — {date} से शुरू",
  },
  'checklist.stop': {
    english: "Stop",
    hinglish: "Band karo",
    hindi: "बंद करें",
  },
  'checklist.lockedNote': {
    english: "Changes apply from the next task. It has started — only the owner or a PC can change it now.",
    hinglish: "Badlav agle kaam se lagu hoga. Shuru ho chuka hai — ab sirf owner ya PC badal sakte hain.",
    hindi: "बदलाव अगले काम से लागू होगा। शुरू हो चुका है — अब सिर्फ़ मालिक या PC बदल सकते हैं।",
  },
  'checklist.saveNote': {
    english: "After saving it shows in the doer's \"Upcoming\" tab. Once it starts, only the owner or a PC can change it.",
    hinglish: "Save ke baad doer ke \"Aane wale\" tab mein dikhega. Ek baar shuru hone ke baad sirf owner ya PC badal sakte hain.",
    hindi: "सेव के बाद करने वाले के \"आने वाले\" टैब में दिखेगा। एक बार शुरू होने के बाद सिर्फ़ मालिक या PC बदल सकते हैं।",
  },

  // --- PC follow-up ----------------------------------------------------------
  'followUp.title': {
    english: "Today's follow-up",
    hinglish: "Aaj ka follow-up",
    hindi: "आज का फ़ॉलो-अप",
  },
  'followUp.lastUpdate': {
    english: "Last update {time}",
    hinglish: "Last update {time}",
    hindi: "पिछला अपडेट {time}",
  },
  'followUp.board': {
    english: "Production board",
    hinglish: "Production board",
    hindi: "प्रोडक्शन बोर्ड",
  },
  'followUp.statOverdue': {
    english: "tasks overdue",
    hinglish: "kaam overdue",
    hindi: "काम देर से",
  },
  'followUp.statRed': {
    english: "delegations Red",
    hinglish: "delegation Red",
    hindi: "लाल सौंपे गए काम",
  },
  'followUp.statSlips': {
    english: "help slips pending",
    hinglish: "help slip pending",
    hindi: "हेल्प स्लिप बाक़ी",
  },
  'followUp.statNr': {
    english: "Not required — waiting for OK",
    hinglish: "Not required — OK baaki",
    hindi: "ज़रूरी नहीं — मंज़ूरी बाक़ी",
  },
  'followUp.perStep': {
    english: "how many stand at each step",
    hinglish: "har step pe kitne khade hain",
    hindi: "हर चरण पर कितने खड़े हैं",
  },
  'followUp.nLate': {
    english: "{n} late",
    hinglish: "{n} late",
    hindi: "{n} देर से",
  },
  'followUp.overdueTitle': {
    english: "Overdue — call them",
    hinglish: "Overdue — phone karo",
    hindi: "देर वाले — फ़ोन करें",
  },
  'followUp.noneOverdue': {
    english: "Nothing overdue.",
    hinglish: "Kuch overdue nahi.",
    hindi: "कुछ देर से नहीं।",
  },
  'followUp.colLate': {
    english: "Late",
    hinglish: "Late",
    hindi: "देरी",
  },
  'followUp.noNumber': {
    english: "Number not available",
    hinglish: "Number nahi hai",
    hindi: "नंबर उपलब्ध नहीं",
  },
  'followUp.call': {
    english: "Call",
    hinglish: "Call",
    hindi: "कॉल",
  },
  'followUp.newDate': {
    english: "New date",
    hinglish: "Nayi date",
    hindi: "नई तारीख़",
  },
  'followUp.newDateHint': {
    english: "After the call, set the \"New date\" — it updates in the doer's app, and every date change is counted.",
    hinglish: "Call ke baad \"Nayi date\" likho — doer ke app mein update ho jayega, aur date badalna gina jata hai.",
    hindi: "कॉल के बाद \"नई तारीख़\" लिखें — करने वाले के ऐप में अपडेट हो जाएगा, और तारीख़ बदलना गिना जाता है।",
  },
  'followUp.sheet': {
    english: "Delegation sheet",
    hinglish: "Delegation sheet",
    hindi: "सौंपे गए काम",
  },
  'followUp.noDelegations': {
    english: "No delegations yet.",
    hinglish: "Abhi koi delegation nahi.",
    hindi: "अभी कोई सौंपा गया काम नहीं।",
  },
  'followUp.doneOn': {
    english: "done {date}",
    hinglish: "ho gaya {date}",
    hindi: "हो गया {date}",
  },
  'followUp.dueBy': {
    english: "by {date}",
    hinglish: "{date} tak",
    hindi: "{date} तक",
  },
  'followUp.dateSet': {
    english: "New date set",
    hinglish: "Nayi date lag gayi",
    hindi: "नई तारीख़ लग गई",
  },
  'followUp.modalTitle': {
    english: "New committed date",
    hinglish: "Nayi commitment date",
    hindi: "नई वादा तारीख़",
  },
  'followUp.newDueLabel': {
    english: "New due date",
    hinglish: "Ab kab tak",
    hindi: "अब कब तक",
  },
  'followUp.noteLabel': {
    english: "What was said? (the doer sees this)",
    hinglish: "Kya baat hui? (doer ko dikhega)",
    hindi: "क्या बात हुई? (करने वाले को दिखेगा)",
  },

  // --- scoreboard and Ek nazar -----------------------------------------------
  'nav.ekNazar': {
    english: "At a glance",
    hinglish: "Ek nazar",
    hindi: "एक नज़र",
  },
  'score.lastWeek': {
    english: "Last week",
    hinglish: "Pichla hafta",
    hindi: "पिछला हफ़्ता",
  },
  'score.title': {
    english: "My scoreboard",
    hinglish: "Mera scoreboard",
    hindi: "मेरा स्कोरबोर्ड",
  },
  'score.pctNotDoneLong': {
    english: "% not done",
    hinglish: "% kaam nahi hua",
    hindi: "% काम नहीं हुआ",
  },
  'score.pctLateLong': {
    english: "% done late",
    hinglish: "% late hua",
    hindi: "% देर से हुआ",
  },
  'score.doneOfPlan': {
    english: "{done} of {plan} done",
    hinglish: "{plan} mein se {done} hue",
    hindi: "{plan} में से {done} हुए",
  },
  'score.lateOfDone': {
    english: "{late} of {done} late",
    hinglish: "{done} mein se {late} late",
    hindi: "{done} में से {late} देर से",
  },
  'score.byKind': {
    english: "By type of work",
    hinglish: "Kaam ke hisab se",
    hindi: "काम के हिसाब से",
  },
  'score.colType': {
    english: "Type",
    hinglish: "Type",
    hindi: "प्रकार",
  },
  'score.colPlan': {
    english: "Planned",
    hinglish: "Plan",
    hindi: "योजना",
  },
  'score.colDone': {
    english: "Done",
    hinglish: "Hue",
    hindi: "हुए",
  },
  'score.pctNotDone': {
    english: "% not done",
    hinglish: "% nahi hua",
    hindi: "% नहीं हुआ",
  },
  'score.pctLate': {
    english: "% late",
    hinglish: "% late",
    hindi: "% देर से",
  },
  'score.kind.checklist': {
    english: "Checklist",
    hinglish: "Checklist",
    hindi: "चेकलिस्ट",
  },
  'score.kind.fms': {
    english: "Process steps",
    hinglish: "FMS steps",
    hindi: "प्रक्रिया चरण",
  },
  'score.kind.delegation': {
    english: "Delegation",
    hinglish: "Delegation",
    hindi: "सौंपा गया काम",
  },
  'score.kind.material': {
    english: "Material",
    hinglish: "Material",
    hindi: "सामान",
  },
  'score.kind.decision': {
    english: "Decision (next step)",
    hinglish: "Faisla (agla step)",
    hindi: "फ़ैसला (अगला चरण)",
  },
  'score.kind.lead': {
    english: "Lead (follow-up)",
    hinglish: "Lead (follow-up)",
    hindi: "लीड (फ़ॉलो-अप)",
  },
  'score.trendTitle': {
    english: "Last 4 weeks · % not done",
    hinglish: "Pichle 4 hafte · % nahi hua",
    hindi: "पिछले 4 हफ़्ते · % नहीं हुआ",
  },
  'score.monday': {
    english: "Monday meeting",
    hinglish: "Monday meeting",
    hindi: "सोमवार की बैठक",
  },
  'score.promisedNotDoneKept': {
    english: "Last week you aimed for {v} not done — you made it.",
    hinglish: "Pichle hafte aapne bola tha {v} nahi hua — aapne kar dikhaya.",
    hindi: "पिछले हफ़्ते आपने {v} नहीं हुआ का लक्ष्य रखा था — आपने कर दिखाया।",
  },
  'score.promisedNotDoneMissed': {
    english: "Last week you aimed for {v} not done — it didn't happen.",
    hinglish: "Pichle hafte aapne bola tha {v} nahi hua — nahi ho paaya.",
    hindi: "पिछले हफ़्ते आपने {v} नहीं हुआ का लक्ष्य रखा था — नहीं हो पाया।",
  },
  'score.promisedLateKept': {
    english: "Your late target was {v} — met.",
    hinglish: "Late ka vaada {v} tha — poora hua.",
    hindi: "देरी का लक्ष्य {v} था — पूरा हुआ।",
  },
  'score.promisedLateMissed': {
    english: "Your late target was {v} — not met.",
    hinglish: "Late ka vaada {v} tha — nahi hua.",
    hindi: "देरी का लक्ष्य {v} था — पूरा नहीं हुआ।",
  },
  'score.lateNow': {
    english: "Late is {v} now.",
    hinglish: "Late abhi {v} hai.",
    hindi: "देरी अभी {v} है।",
  },
  'score.thisWeekTarget': {
    english: "This week's target:",
    hinglish: "Is hafte ka vaada:",
    hindi: "इस हफ़्ते का लक्ष्य:",
  },
  'score.lateValue': {
    english: "{v} late",
    hinglish: "{v} late",
    hindi: "{v} देर से",
  },
  'score.notDoneValue': {
    english: "{v} not done",
    hinglish: "{v} nahi hua",
    hindi: "{v} नहीं हुआ",
  },
  'score.signed': {
    english: "signed",
    hinglish: "signed",
    hindi: "साइन किया",
  },
  'score.lockedNote': {
    english: "owner / PC can change it",
    hinglish: "badalne ke liye owner / PC",
    hindi: "बदलने के लिए मालिक / PC",
  },
  'score.askLate': {
    english: "How much late will you allow next week?",
    hinglish: "Agle hafte late kitna rakhoge?",
    hindi: "अगले हफ़्ते देरी कितनी रखेंगे?",
  },
  'score.commit': {
    english: "Commit",
    hinglish: "Commit karo",
    hindi: "वादा करें",
  },
  'score.signedToast': {
    english: "Target signed",
    hinglish: "Vaada sign ho gaya",
    hindi: "लक्ष्य साइन हो गया",
  },
  'score.signFailed': {
    english: "Not signed",
    hinglish: "Sign nahi hua",
    hindi: "साइन नहीं हुआ",
  },
  'score.pending': {
    english: "Pending",
    hinglish: "Abhi baaki",
    hindi: "अभी बाक़ी",
  },
  'glance.teamNotDone': {
    english: "team: not done",
    hinglish: "team: kaam nahi hua",
    hindi: "टीम: काम नहीं हुआ",
  },
  'glance.teamLate': {
    english: "team: done late",
    hinglish: "team: late hua",
    hindi: "टीम: देर से हुआ",
  },
  'glance.chainFinished': {
    english: "finished in the process",
    hinglish: "chain mein poore hue",
    hindi: "प्रक्रिया में पूरे हुए",
  },
  'glance.slipsForMe': {
    english: "help slips for you",
    hinglish: "help slip aapke liye",
    hindi: "हेल्प स्लिप आपके लिए",
  },
  'glance.teamScoreboard': {
    english: "Team scoreboard",
    hinglish: "Team scoreboard",
    hindi: "टीम स्कोरबोर्ड",
  },
  'glance.thresholds': {
    english: "Green: up to {green} · Yellow: {green} to {yellow} · Red: below {yellow}",
    hinglish: "Green: {green} tak · Yellow: {green} se {yellow} · Red: {yellow} se neeche",
    hindi: "हरा: {green} तक · पीला: {green} से {yellow} · लाल: {yellow} से नीचे",
  },
  'glance.noWork': {
    english: "No work found for last week.",
    hinglish: "Pichle hafte ka koi kaam nahi mila.",
    hindi: "पिछले हफ़्ते का कोई काम नहीं मिला।",
  },
  'glance.colPerson': {
    english: "Person",
    hinglish: "Banda",
    hindi: "व्यक्ति",
  },
  'glance.colTarget': {
    english: "Next week's target",
    hinglish: "Agle hafte ka vaada",
    hindi: "अगले हफ़्ते का लक्ष्य",
  },
  'glance.write': {
    english: "Set",
    hinglish: "Likho",
    hindi: "लिखें",
  },
  'glance.footer': {
    english: "Worst first. In the Monday meeting, 2–3 minutes per person: \"this much this week — how much next week?\"",
    hinglish: "Sabse kharab upar. Monday meeting mein har bande se 2–3 min: \"is hafte itna, agle hafte kitna?\"",
    hindi: "सबसे ख़राब ऊपर। सोमवार की बैठक में हर व्यक्ति से 2–3 मिनट: \"इस हफ़्ते इतना, अगले हफ़्ते कितना?\"",
  },
  'glance.slipsTitle': {
    english: "Help slips — waiting for your answer",
    hinglish: "Help slips — aapke jawab ka intezaar",
    hindi: "हेल्प स्लिप — आपके जवाब का इंतज़ार",
  },
  'glance.slipsHint': {
    english: "tick one solution — the doer gets it on WhatsApp",
    hinglish: "ek solution pe tick karo, doer ko WhatsApp chala jayega",
    hindi: "एक समाधान पर टिक करें, करने वाले को WhatsApp चला जाएगा",
  },
  'glance.noSlips': {
    english: "No slips pending.",
    hinglish: "Koi slip baaki nahi.",
    hindi: "कोई स्लिप बाक़ी नहीं।",
  },
  'glance.targetSaved': {
    english: "{name}'s target saved",
    hinglish: "{name} ka vaada save hua",
    hindi: "{name} का लक्ष्य सेव हुआ",
  },
  'glance.targetTitle': {
    english: "{name} — this week's target",
    hinglish: "{name} — is hafte ka vaada",
    hindi: "{name} — इस हफ़्ते का लक्ष्य",
  },
  'glance.notDoneInput': {
    english: "% not done (e.g. 10)",
    hinglish: "% nahi hua (jaise 10)",
    hindi: "% नहीं हुआ (जैसे 10)",
  },
  'glance.lateInput': {
    english: "% late (e.g. 5)",
    hinglish: "% late (jaise 5)",
    hindi: "% देर से (जैसे 5)",
  },
  'glance.reasonLabel': {
    english: "Reason for the change (shown in the log)",
    hinglish: "Badalne ki wajah (log mein dikhegi)",
    hindi: "बदलने की वजह (लॉग में दिखेगी)",
  },

  // --- Kaam do (assign work) and voice ---------------------------------------
  'nav.kaamDo': {
    english: "Assign work",
    hinglish: "Kaam do",
    hindi: "काम दो",
  },
  'nav.forms': {
    english: "Forms",
    hinglish: "Forms",
    hindi: "फ़ॉर्म",
  },
  'hold.status': {
    english: "On hold",
    hinglish: "Hold par",
    hindi: "होल्ड पर",
  },
  'hold.bannerTitle': {
    english: "On hold: {reason}",
    hinglish: "Hold par: {reason}",
    hindi: "होल्ड पर: {reason}",
  },
  'hold.days': {
    english: "{n}d",
    hinglish: "{n} din",
    hindi: "{n} दिन",
  },
  'hold.untilShort': {
    english: "look again {date}",
    hinglish: "{date} ko dekhna",
    hindi: "{date} को देखना",
  },
  'hold.clockStopped': {
    english: "The deadline is stopped while on hold.",
    hinglish: "Hold ke dauraan deadline ruki hai.",
    hindi: "होल्ड के दौरान डेडलाइन रुकी है।",
  },
  'hold.clockRuns': {
    english: "The deadline keeps running (this reason counts).",
    hinglish: "Deadline chal rahi hai (yeh wajah ginti hai).",
    hindi: "डेडलाइन चल रही है (यह वजह गिनी जाती है)।",
  },
  'hold.button': {
    english: "Hold",
    hinglish: "Hold karo",
    hindi: "होल्ड करें",
  },
  'hold.reason': {
    english: "Reason",
    hinglish: "Wajah",
    hindi: "वजह",
  },
  'hold.pickReason': {
    english: "Pick a reason",
    hinglish: "Wajah chuno",
    hindi: "वजह चुनें",
  },
  'hold.willStopClock': {
    english: "The deadline stops until it is released (work already late stays late).",
    hinglish: "Release tak deadline rukegi (pehle se late kaam late hi rahega).",
    hindi: "रिलीज़ तक डेडलाइन रुकेगी (पहले से लेट काम लेट ही रहेगा)।",
  },
  'hold.willKeepClock': {
    english: "The deadline keeps running — this reason still counts in the score.",
    hinglish: "Deadline chalti rahegi — yeh wajah score mein ginti hai.",
    hindi: "डेडलाइन चलती रहेगी — यह वजह स्कोर में गिनी जाती है।",
  },
  'hold.note': {
    english: "Note",
    hinglish: "Note",
    hindi: "नोट",
  },
  'hold.until': {
    english: "Look at it again on (optional)",
    hinglish: "Is din dobara dekhna (optional)",
    hindi: "इस दिन दोबारा देखें (वैकल्पिक)",
  },
  'hold.done': {
    english: "Put on hold",
    hinglish: "Hold ho gaya",
    hindi: "होल्ड हो गया",
  },
  'hold.release': {
    english: "Release",
    hinglish: "Release karo",
    hindi: "रिलीज़ करें",
  },
  'hold.releasedToast': {
    english: "Back on the list",
    hinglish: "Wapas list mein",
    hindi: "वापस सूची में",
  },
  'hold.listTitle': {
    english: "On hold · {n}",
    hinglish: "Hold par · {n}",
    hindi: "होल्ड पर · {n}",
  },
  'hold.role.owner': {
    english: "Owner",
    hinglish: "Owner",
    hindi: "मालिक",
  },
  'hold.role.admin': {
    english: "Admin",
    hinglish: "Admin",
    hindi: "एडमिन",
  },
  'hold.role.manager': {
    english: "Manager",
    hinglish: "Manager",
    hindi: "मैनेजर",
  },
  'hold.role.pc': {
    english: "PC",
    hinglish: "PC",
    hindi: "PC",
  },
  'hold.alsoPeople': {
    english: "Also these people (optional)",
    hinglish: "Ye log bhi (optional)",
    hindi: "ये लोग भी (वैकल्पिक)",
  },
  'hold.reasonName': {
    english: "Every hold reason needs a name",
    hinglish: "Har hold wajah ka naam chahiye",
    hindi: "हर होल्ड वजह का नाम चाहिए",
  },
  'hold.settingsTitle': {
    english: "Hold reasons",
    hinglish: "Hold ki wajahein",
    hindi: "होल्ड की वजहें",
  },
  'hold.settingsHint': {
    english: "Why a block may be parked at its step, who may hold and release, and whether the deadline stops. The owner can always hold and release.",
    hinglish: "Block kis wajah se apne step pe roka ja sakta hai, kaun hold aur release kar sakta hai, aur deadline rukegi ya nahi. Owner hamesha kar sakta hai.",
    hindi: "ब्लॉक किस वजह से अपने स्टेप पर रोका जा सकता है, कौन होल्ड और रिलीज़ कर सकता है, और डेडलाइन रुकेगी या नहीं। मालिक हमेशा कर सकता है।",
  },
  'hold.group': {
    english: "Group",
    hinglish: "Group",
    hindi: "समूह",
  },
  'hold.group.customer': {
    english: "Customer",
    hinglish: "Customer",
    hindi: "ग्राहक",
  },
  'hold.group.material': {
    english: "Material",
    hinglish: "Material",
    hindi: "सामग्री",
  },
  'hold.group.machine': {
    english: "Machine",
    hinglish: "Machine",
    hindi: "मशीन",
  },
  'hold.group.owner': {
    english: "Owner's decision",
    hinglish: "Owner ka faisla",
    hindi: "मालिक का फ़ैसला",
  },
  'hold.group.other': {
    english: "Other",
    hinglish: "Other",
    hindi: "अन्य",
  },
  'hold.whoHolds': {
    english: "Who may hold",
    hinglish: "Kaun hold kare",
    hindi: "कौन होल्ड करे",
  },
  'hold.whoReleases': {
    english: "Who may release",
    hinglish: "Kaun release kare",
    hindi: "कौन रिलीज़ करे",
  },
  'hold.pausesClock': {
    english: "Stop the deadline",
    hinglish: "Deadline roko",
    hindi: "डेडलाइन रोकें",
  },
  'hold.remindAfter': {
    english: "Remind after (days)",
    hinglish: "Kitne din baad yaad",
    hindi: "कितने दिन बाद याद",
  },
  'hold.noteRequiredLabel': {
    english: "Note required",
    hinglish: "Note zaroori",
    hindi: "नोट ज़रूरी",
  },
  'hold.active': {
    english: "In use",
    hinglish: "Chalu",
    hindi: "चालू",
  },
  'hold.addReason': {
    english: "Add a reason",
    hinglish: "Wajah jodo",
    hindi: "वजह जोड़ें",
  },
  'history.held': {
    english: "Put on hold",
    hinglish: "Hold kiya",
    hindi: "होल्ड किया",
  },
  'history.released': {
    english: "Released from hold",
    hinglish: "Hold se release",
    hindi: "होल्ड से रिलीज़",
  },
  'history.hold_reminded': {
    english: "Hold reminder sent",
    hinglish: "Hold ki yaad bheji",
    hindi: "होल्ड की याद भेजी",
  },
  'nav.tasks': {
    english: "Tasks",
    hinglish: "Tasks",
    hindi: "काम",
  },
  'assign.subtitle': {
    english: "Give work to your team and see, live, who is on time and who is behind.",
    hinglish: "Team ko kaam do aur live dekho kaun time pe hai, kaun peeche.",
    hindi: "टीम को काम दो और लाइव देखो कौन समय पर है, कौन पीछे।",
  },
  'assign.newWork': {
    english: "New work",
    hinglish: "Naya kaam",
    hindi: "नया काम",
  },
  'assign.addAnother': {
    english: "Add another",
    hinglish: "Ek aur jodo",
    hindi: "एक और जोड़ो",
  },
  'assign.dueToday': {
    english: "Today 6 PM",
    hinglish: "Aaj 6 baje",
    hindi: "आज 6 बजे",
  },
  'assign.dueTomorrow': {
    english: "Tomorrow",
    hinglish: "Kal",
    hindi: "कल",
  },
  'assign.due3Days': {
    english: "In 3 days",
    hinglish: "3 din mein",
    hindi: "3 दिन में",
  },
  'assign.dueWeek': {
    english: "In a week",
    hinglish: "1 hafte mein",
    hindi: "1 हफ़्ते में",
  },
  'assign.repeatHint': {
    english: "Same work every day or week? Make it a checklist.",
    hinglish: "Roz ya har hafte ka kaam? Checklist bana do.",
    hindi: "रोज़ या हर हफ़्ते का काम? चेकलिस्ट बना दो।",
  },
  'assign.live': {
    english: "Work given · last 30 days",
    hinglish: "Diya hua kaam · pichhle 30 din",
    hindi: "दिया हुआ काम · पिछले 30 दिन",
  },
  'assign.overdue': {
    english: "Overdue",
    hinglish: "Late chal raha",
    hindi: "देर से",
  },
  'assign.byPerson': {
    english: "By person",
    hinglish: "Har insaan ka",
    hindi: "हर व्यक्ति का",
  },
  'assign.colPerson': {
    english: "Person",
    hinglish: "Kaun",
    hindi: "कौन",
  },
  'assign.colOpen': {
    english: "Open",
    hinglish: "Baaki",
    hindi: "बाकी",
  },
  'assign.colOverdue': {
    english: "Overdue",
    hinglish: "Late",
    hindi: "देर",
  },
  'assign.colDone': {
    english: "Done",
    hinglish: "Ho gaya",
    hindi: "हो गया",
  },
  'assign.colOnTime': {
    english: "On time",
    hinglish: "Time pe",
    hindi: "समय पर",
  },
  'assign.recent': {
    english: "Recently given",
    hinglish: "Abhi diye gaye",
    hindi: "हाल में दिए",
  },
  'assign.nothingYet': {
    english: "No work given in the last 30 days. Add the first one above.",
    hinglish: "Pichhle 30 din mein koi kaam nahi diya. Upar se pehla kaam do.",
    hindi: "पिछले 30 दिन में कोई काम नहीं दिया। ऊपर से पहला काम दो।",
  },
  'assign.sent': {
    english: "Sent",
    hinglish: "Bhej diya",
    hindi: "भेज दिया",
  },
  'assign.sentCount': {
    english: "{n} tasks assigned",
    hinglish: "{n} kaam diye",
    hindi: "{n} काम दिए",
  },
  'assign.notSent': {
    english: "Not sent",
    hinglish: "Nahi gaya",
    hindi: "नहीं गया",
  },
  'assign.owner': {
    english: "Owner",
    hinglish: "Owner",
    hindi: "मालिक",
  },
  'assign.addManually': {
    english: "Add manually",
    hinglish: "Khud jodo",
    hindi: "ख़ुद जोड़ें",
  },
  'assign.whatToDo': {
    english: "What needs to be done",
    hinglish: "Kya karna hai",
    hindi: "क्या करना है",
  },
  'assign.who': {
    english: "Who",
    hinglish: "Kisko",
    hindi: "किसे",
  },
  'assign.pickPerson': {
    english: "Choose a person",
    hinglish: "Banda chuno",
    hindi: "व्यक्ति चुनें",
  },
  'assign.byWhen': {
    english: "By when",
    hinglish: "Kab tak",
    hindi: "कब तक",
  },
  'assign.needsPhoto': {
    english: "Photo needed (proof)",
    hinglish: "Photo chahiye (proof)",
    hindi: "फ़ोटो चाहिए (प्रमाण)",
  },
  'assign.alsoWhatsapp': {
    english: "Also send to the doer on WhatsApp",
    hinglish: "Doer ko WhatsApp pe bhi bhejo",
    hindi: "करने वाले को WhatsApp पर भी भेजें",
  },
  'assign.sendN': {
    english: "Send {n} tasks",
    hinglish: "{n} kaam bhejo",
    hindi: "{n} काम भेजें",
  },
  'assign.makeFirst': {
    english: "Create the tasks first",
    hinglish: "Pehle kaam banao",
    hindi: "पहले काम बनाएँ",
  },

  // --- help slip screens -----------------------------------------------------
  'slip.sent': {
    english: "Slip sent",
    hinglish: "Slip bhej di",
    hindi: "स्लिप भेज दी",
  },
  'slip.subtitle': {
    english: "The problem + your {n} solutions",
    hinglish: "Sawaal + aapke {n} solution",
    hindi: "समस्या + आपके {n} समाधान",
  },
  'slip.task': {
    english: "Task",
    hinglish: "Kaam",
    hindi: "काम",
  },
  'slip.whatProblem': {
    english: "What is the problem?",
    hinglish: "Kya problem hai?",
    hindi: "क्या समस्या है?",
  },
  'slip.about': {
    english: "About",
    hinglish: "Kis baare mein",
    hindi: "किस बारे में",
  },
  'slip.pickCategory': {
    english: "Choose a category",
    hinglish: "Category chuno",
    hindi: "श्रेणी चुनें",
  },
  'slip.yourSolutions': {
    english: "Your {n} solutions",
    hinglish: "Aapke {n} solution",
    hindi: "आपके {n} समाधान",
  },
  'slip.required': {
    english: "required",
    hinglish: "zaroori",
    hindi: "ज़रूरी",
  },
  'slip.noIdea': {
    english: "I don't know any solution",
    hinglish: "Mujhe koi solution nahi pata",
    hindi: "मुझे कोई समाधान नहीं पता",
  },
  'slip.sendTo': {
    english: "Send to",
    hinglish: "Kisko jaaye",
    hindi: "किसे भेजें",
  },
  'slip.byCategory': {
    english: "As per the category",
    hinglish: "Category ke hisaab se",
    hindi: "श्रेणी के हिसाब से",
  },
  'slip.byRules': {
    english: "As per Rules setup",
    hinglish: "Rules setup ke hisaab se",
    hindi: "Rules setup के हिसाब से",
  },
  'slip.myLast': {
    english: "My recent slips",
    hinglish: "Meri pichli slips",
    hindi: "मेरी पिछली स्लिप",
  },
  'slip.answeredN': {
    english: "Answer: Solution {n}",
    hinglish: "Jawab: Sol. {n}",
    hindi: "जवाब: समाधान {n}",
  },
  'slip.answered': {
    english: "Answered",
    hinglish: "Jawab aaya",
    hindi: "जवाब आया",
  },
  'slip.inDigest': {
    english: "in the {at} digest",
    hinglish: "{at} digest mein",
    hindi: "{at} सारांश में",
  },
  'slip.inDigestTomorrow': {
    english: "in tomorrow's {at} digest",
    hinglish: "kal {at} digest mein",
    hindi: "कल {at} सारांश में",
  },
  'slip.sentStatus': {
    english: "sent",
    hinglish: "bheji gayi",
    hindi: "भेजी गई",
  },
  'slip.send': {
    english: "Send slip",
    hinglish: "Slip bhejo",
    hindi: "स्लिप भेजें",
  },
  'slip.digestNote': {
    english: "The solver gets slips together {n} times a day ({times}) and ticks one solution.",
    hinglish: "Solver ko din mein {n} baar ({times}) ek saath milti hain. Woh ek solution pe tick karenge.",
    hindi: "हल करने वाले को दिन में {n} बार ({times}) एक साथ मिलती हैं। वे एक समाधान पर टिक करेंगे।",
  },
  'slip.answerSent': {
    english: "Answer sent",
    hinglish: "Jawab chala gaya",
    hindi: "जवाब चला गया",
  },
  'slip.doerNoIdea': {
    english: "The doer has no solution — write your answer.",
    hinglish: "Doer ko solution nahi pata — apna jawab likho.",
    hindi: "करने वाले को समाधान नहीं पता — अपना जवाब लिखें।",
  },
  'slip.anythingElse': {
    english: "Anything else to add? (optional)",
    hinglish: "Kuch aur batana hai? (optional)",
    hindi: "कुछ और बताना है? (वैकल्पिक)",
  },
  'slip.orWriteOwn': {
    english: "Or write your own answer",
    hinglish: "Ya apna jawab likho",
    hindi: "या अपना जवाब लिखें",
  },
  'slip.yourAnswer': {
    english: "Your answer",
    hinglish: "Aapka jawab",
    hindi: "आपका जवाब",
  },
  'slip.sendAnswer': {
    english: "Send answer",
    hinglish: "Jawab bhejo",
    hindi: "जवाब भेजें",
  },
  'slip.mySlips': {
    english: "My help slips",
    hinglish: "Meri help slips",
    hindi: "मेरी हेल्प स्लिप",
  },
  'slip.mySlipsHint': {
    english: "Send a new slip with \"Help Slip\" on any task card.",
    hinglish: "Nayi slip kisi bhi kaam ke card pe \"Help Slip\" se bhejo.",
    hindi: "नई स्लिप किसी भी काम के कार्ड पर \"हेल्प स्लिप\" से भेजें।",
  },
  'slip.none': {
    english: "No slips yet.",
    hinglish: "Abhi tak koi slip nahi.",
    hindi: "अभी तक कोई स्लिप नहीं।",
  },
  'slip.resolvedToast': {
    english: "The task is open again; the person was told",
    hinglish: "Kaam phir khul gaya, bande ko bata diya",
    hindi: "काम फिर खुल गया, व्यक्ति को बता दिया",
  },
  'slip.resolveTitle': {
    english: "Resolve help slip",
    hinglish: "Help slip ka hal",
    hindi: "हेल्प स्लिप का हल",
  },
  'slip.resolveLabel': {
    english: "What was done? (e.g. material arrives tomorrow morning)",
    hinglish: "Kya kiya? (jaise: maal kal subah aa jayega)",
    hindi: "क्या किया? (जैसे: सामान कल सुबह आ जाएगा)",
  },
  'slip.resolveButton': {
    english: "Resolved — reopen the task",
    hinglish: "Hal ho gaya — kaam phir kholo",
    hindi: "हल हो गया — काम फिर खोलें",
  },

  // --- task drawer -----------------------------------------------------------
  'drawer.nextEnd': {
    english: "After Done: the work is complete (process ends).",
    hinglish: "Done ke baad: kaam poora (chain band).",
    hindi: "पूरा होने के बाद: काम पूरा (प्रक्रिया बंद)।",
  },
  'drawer.nextStop': {
    english: "After Done: it stops here.",
    hinglish: "Done ke baad: yahin ruk jayega.",
    hindi: "पूरा होने के बाद: यहीं रुक जाएगा।",
  },
  'drawer.nobodySet': {
    english: "nobody set",
    hinglish: "kisi ko set nahi",
    hindi: "किसी को सेट नहीं",
  },
  'drawer.within': {
    english: "within {time}",
    hinglish: "{time} mein",
    hindi: "{time} में",
  },
  'drawer.nextTask': {
    english: "Next task:",
    hinglish: "Agla kaam:",
    hindi: "अगला काम:",
  },
  'drawer.nextDepends': {
    english: "Depends on the form's answers — usually:",
    hinglish: "Form ke jawab se tay hoga — aam taur par:",
    hindi: "फ़ॉर्म के जवाब से तय होगा — आम तौर पर:",
  },
  'drawer.nextAuto': {
    english: "After Done, automatically:",
    hinglish: "Done ke baad apne aap:",
    hindi: "पूरा होने के बाद अपने आप:",
  },
  'drawer.formSent': {
    english: "Form sent",
    hinglish: "Form bhej diya",
    hindi: "फ़ॉर्म भेज दिया",
  },
  'drawer.formFailed': {
    english: "Form not sent",
    hinglish: "Form nahi gaya",
    hindi: "फ़ॉर्म नहीं गया",
  },
  'drawer.openFailed': {
    english: "Could not open the task",
    hinglish: "Kaam nahi khula",
    hindi: "काम नहीं खुला",
  },
  'drawer.isDue': {
    english: "Due {date}",
    hinglish: "{date} tak hai",
    hindi: "{date} तक है",
  },
  'drawer.wasDue': {
    english: "Was due {date}",
    hinglish: "{date} tak tha",
    hindi: "{date} तक था",
  },
  'drawer.blockedTitle': {
    english: "Blocked",
    hinglish: "Atka hua hai",
    hindi: "रुका हुआ है",
  },
  'drawer.blockedText': {
    english: "The help slip is with the PC; if you fill the form, the work moves on.",
    hinglish: "Help slip PC ke paas hai; form bhar doge to kaam aage badh jayega.",
    hindi: "हेल्प स्लिप PC के पास है; फ़ॉर्म भर देंगे तो काम आगे बढ़ जाएगा।",
  },
  'drawer.nrWaitingText': {
    english: "The next step opens as soon as it is approved; you can still fill the form meanwhile.",
    hinglish: "OK aate hi agla step khul jayega; tab tak form bhi bhar sakte ho.",
    hindi: "मंज़ूरी आते ही अगला चरण खुल जाएगा; तब तक फ़ॉर्म भी भर सकते हैं।",
  },
  'drawer.sideTitle': {
    english: "The PC says this is required",
    hinglish: "PC ne kaha: yeh zaroori hai",
    hindi: "PC ने कहा: यह ज़रूरी है",
  },
  'drawer.sideText': {
    english: "Fill the form. The next step is already running and won't stop.",
    hinglish: "Form bharo. Agla step pehle se chal raha hai, woh nahi rukega.",
    hindi: "फ़ॉर्म भरें। अगला चरण पहले से चल रहा है, वह नहीं रुकेगा।",
  },
  'drawer.autoFilled': {
    english: "filled in automatically",
    hinglish: "apne aap bhari jaankari",
    hindi: "अपने आप भरी जानकारी",
  },
  'drawer.started': {
    english: "Started",
    hinglish: "Shuru hua",
    hindi: "शुरू हुआ",
  },
  'drawer.fullJourney': {
    english: "See the full journey",
    hinglish: "Poora safar dekho",
    hindi: "पूरा सफ़र देखें",
  },
  'drawer.kitting': {
    english: "Preparation",
    hinglish: "Taiyari",
    hindi: "तैयारी",
  },
  'drawer.kittingReady': {
    english: "all ready",
    hinglish: "sab ready",
    hindi: "सब तैयार",
  },
  'drawer.kittingCheck': {
    english: "check these first",
    hinglish: "pehle yeh check karo",
    hindi: "पहले यह जाँचें",
  },
  'drawer.noFormTitle': {
    english: "No form is set for this step",
    hinglish: "Is step ka form set nahi hai",
    hindi: "इस चरण का फ़ॉर्म सेट नहीं है",
  },
  'drawer.noFormText': {
    english: "The owner should link a form to this step in Settings. Until then, use \"Not required\" or \"Help Slip\".",
    hinglish: "Owner Settings mein is step ke saath form jodein. Tab tak \"Not required\" ya \"Help Slip\" use karo.",
    hindi: "मालिक Settings में इस चरण के साथ फ़ॉर्म जोड़ें। तब तक \"ज़रूरी नहीं\" या \"हेल्प स्लिप\" इस्तेमाल करें।",
  },
  'drawer.formOf': {
    english: "{name} form",
    hinglish: "{name} ka form",
    hindi: "{name} का फ़ॉर्म",
  },
  'drawer.photoRequired': {
    english: "photo required",
    hinglish: "photo zaroori",
    hindi: "फ़ोटो ज़रूरी",
  },
  'drawer.reassigned': {
    english: "Task given to the new person",
    hinglish: "Kaam naye bande ko de diya",
    hindi: "काम नए व्यक्ति को दे दिया",
  },
  'drawer.stepOf': {
    english: "Step {n} / {total}",
    hinglish: "Step {n} / {total}",
    hindi: "चरण {n} / {total}",
  },
  'drawer.sharedNote': {
    english: "Anyone can take this",
    hinglish: "Koi bhi le sakta hai",
    hindi: "कोई भी ले सकता है",
  },
  'assign.doneForm': {
    english: "Done needs a form",
    hinglish: "Done ke liye form",
    hindi: "पूरा करने के लिए फ़ॉर्म",
  },
  'assign.doneFormHint': {
    english: "Optional. The person fills this form to finish the work.",
    hinglish: "Zaroori nahi. Kaam poora karne ke liye ye form bharna hoga.",
    hindi: "ज़रूरी नहीं। काम पूरा करने के लिए यह फ़ॉर्म भरना होगा।",
  },
  'assign.noForm': {
    english: "No form",
    hinglish: "Koi form nahi",
    hindi: "कोई फ़ॉर्म नहीं",
  },
  'drawer.fillThese': {
    english: "Fill these ({filled} of {total})",
    hinglish: "Ye bharo ({filled}/{total})",
    hindi: "ये भरें ({filled}/{total})",
  },
  'drawer.fillMore': {
    english: "Fill {n} more",
    hinglish: "Abhi {n} aur bharo",
    hindi: "अभी {n} और भरें",
  },
  'drawer.problem': {
    english: "Problem?",
    hinglish: "Koi dikkat?",
    hindi: "कोई दिक्कत?",
  },
  'drawer.problemTitle': {
    english: "What is the problem?",
    hinglish: "Kya dikkat hai?",
    hindi: "क्या दिक्कत है?",
  },
  'drawer.moreDetails': {
    english: "More details",
    hinglish: "Aur details",
    hindi: "और जानकारी",
  },
  'drawer.lessDetails': {
    english: "Less",
    hinglish: "Kam dikhao",
    hindi: "कम दिखाएँ",
  },
  'drawer.whatToDo': {
    english: "What to do",
    hinglish: "Kya karna hai",
    hindi: "क्या करना है",
  },
  'drawer.submit': {
    english: "Done — send the form",
    hinglish: "Ho gaya — form bhejo",
    hindi: "हो गया — फ़ॉर्म भेजें",
  },
  'drawer.finishKitting': {
    english: "Finish the preparation first",
    hinglish: "Pehle taiyari poori karo",
    hindi: "पहले तैयारी पूरी करें",
  },
  'drawer.slipOpen': {
    english: "Help slip is open",
    hinglish: "Help slip khuli hai",
    hindi: "हेल्प स्लिप खुली है",
  },
  'drawer.skipWaiting': {
    english: "Sent to the PC for OK — the task stays here until then",
    hinglish: "PC ke OK ke liye bhej diya — tab tak kaam yahin hai",
    hindi: "PC की मंज़ूरी के लिए भेज दिया — तब तक काम यहीं है",
  },
  'drawer.skipPending': {
    english: "{step} skipped — the next task is created, the PC will approve",
    hinglish: "{step} skip — agla kaam ban gaya, PC OK karega",
    hindi: "{step} छोड़ा — अगला काम बन गया, PC मंज़ूरी देंगे",
  },
  'drawer.skipDone': {
    english: "{step} skipped — the next task is created",
    hinglish: "{step} skip — agla kaam ban gaya",
    hindi: "{step} छोड़ा — अगला काम बन गया",
  },
  'drawer.giveSomeoneElse': {
    english: "Give to someone else",
    hinglish: "Kisi aur ko do",
    hindi: "किसी और को दें",
  },
  'drawer.give': {
    english: "Give",
    hinglish: "Do",
    hindi: "दें",
  },
  'drawer.reassignNote': {
    english: "The deadline stays the same; the new person gets a notification.",
    hinglish: "Deadline wahi rahegi; naye bande ko bell jayegi.",
    hindi: "समय सीमा वही रहेगी; नए व्यक्ति को सूचना जाएगी।",
  },
  'drawer.skipFailed': {
    english: "Not skipped",
    hinglish: "Skip nahi hua",
    hindi: "छोड़ा नहीं गया",
  },
  'drawer.skipTitle': {
    english: "This task isn't needed?",
    hinglish: "Is kaam ki zarurat nahi?",
    hindi: "इस काम की ज़रूरत नहीं?",
  },
  'drawer.skipNote': {
    english: "Anything else to add? (you can dictate too)",
    hinglish: "Kuch aur batana hai? (bolkar bhi likh sakte ho)",
    hindi: "कुछ और बताना है? (बोलकर भी लिख सकते हैं)",
  },
  'drawer.skipWaits': {
    english: "The task waits here until the PC approves. The next step opens once approved.",
    hinglish: "PC ke OK tak kaam yahin rukega. OK aate hi agla step khulega.",
    hindi: "PC की मंज़ूरी तक काम यहीं रुकेगा। मंज़ूरी आते ही अगला चरण खुलेगा।",
  },
  'drawer.skipNeedsOk': {
    english: "The step is skipped and the next task is created now. The PC approves later — if rejected, this task comes back.",
    hinglish: "Step skip hoga aur agla kaam turant banega. PC baad mein OK karega — mana kiya to yeh kaam wapas aayega.",
    hindi: "चरण छूटेगा और अगला काम तुरंत बनेगा। PC बाद में मंज़ूरी देंगे — मना किया तो यह काम वापस आएगा।",
  },
  'drawer.skipPlain': {
    english: "The step is skipped, shows grey in the journey, and the next task is created now.",
    hinglish: "Step skip ho jayega, safar mein grey dikhega, aur agla kaam turant ban jayega.",
    hindi: "चरण छूट जाएगा, सफ़र में धूसर दिखेगा, और अगला काम तुरंत बन जाएगा।",
  },
  'drawer.sendForOk': {
    english: "Send to the PC for OK",
    hinglish: "PC ko OK ke liye bhejo",
    hindi: "PC को मंज़ूरी के लिए भेजें",
  },
  'drawer.skipSend': {
    english: "Not required — move on",
    hinglish: "Not required — aage bhejo",
    hindi: "ज़रूरी नहीं — आगे भेजें",
  },

  // --- production board ------------------------------------------------------
  'assign.photoShort': {
    english: "photo needed",
    hinglish: "photo chahiye",
    hindi: "फ़ोटो चाहिए",
  },
  'board.unassigned': {
    english: "Not assigned",
    hinglish: "Kisi ko nahi diya",
    hindi: "किसी को नहीं दिया",
  },
  'board.item': {
    english: "Item",
    hinglish: "Item",
    hindi: "आइटम",
  },
  'board.subtitle': {
    english: "How many of each {item} stand at every stage — red means one is over time.",
    hinglish: "Har stage mein kitne {item} hain — laal matlab koi time se zyada.",
    hindi: "हर चरण में कितने {item} हैं — लाल मतलब कोई समय से ज़्यादा।",
  },
  'board.find': {
    english: "Find {item}",
    hinglish: "{item} dhundo",
    hindi: "{item} खोजें",
  },
  'board.settings': {
    english: "Settings",
    hinglish: "Settings",
    hindi: "सेटिंग्स",
  },
  'board.noChainTitle': {
    english: "No process yet",
    hinglish: "Abhi koi chain nahi bani",
    hindi: "अभी कोई प्रक्रिया नहीं बनी",
  },
  'board.noChainText': {
    english: "Create the production process in Settings, then run go-live. Each stage shows here after that.",
    hinglish: "Settings mein Production chain banao, phir go-live chalao. Uske baad yahan har stage dikhega.",
    hindi: "Settings में प्रोडक्शन प्रक्रिया बनाएँ, फिर go-live चलाएँ। उसके बाद यहाँ हर चरण दिखेगा।",
  },
  'board.chainOffTitle': {
    english: "The process is off",
    hinglish: "Chain abhi band hai",
    hindi: "प्रक्रिया अभी बंद है",
  },
  'board.chainOffText': {
    english: "New forms are not creating tasks. Turn the process on after Settings → Go-live.",
    hinglish: "Naye forms se task nahi ban rahe. Settings → Go-live ke baad chain chalu karo.",
    hindi: "नए फ़ॉर्म से काम नहीं बन रहे। Settings → Go-live के बाद प्रक्रिया चालू करें।",
  },
  'board.running': {
    english: "{item} in progress",
    hinglish: "Chal rahe {item}",
    hindi: "चल रहे {item}",
  },
  'board.openTasks': {
    english: "Open tasks",
    hinglish: "Khule kaam",
    hindi: "खुले काम",
  },
  'board.blocked': {
    english: "Blocked",
    hinglish: "Atke hue",
    hindi: "रुके हुए",
  },
  'board.helpSlips': {
    english: "Help slips",
    hinglish: "Help slips",
    hindi: "हेल्प स्लिप",
  },
  'board.doneThisWeek': {
    english: "Done this week",
    hinglish: "Is hafte hue",
    hindi: "इस हफ़्ते हुए",
  },
  'board.nBlocked': {
    english: "{n} blocked",
    hinglish: "{n} atke",
    hindi: "{n} रुके",
  },
  'board.more': {
    english: "+{n} more",
    hinglish: "+{n} aur",
    hindi: "+{n} और",
  },
  'board.empty': {
    english: "Empty",
    hinglish: "Khaali",
    hindi: "ख़ाली",
  },
  'board.stuckTitle': {
    english: "Stuck work · oldest first",
    hinglish: "Atke hue kaam · sabse purana upar",
    hindi: "रुके हुए काम · सबसे पुराना ऊपर",
  },
  'board.noneStuck': {
    english: "Nothing is late or blocked.",
    hinglish: "Koi kaam late ya atka nahi hai.",
    hindi: "कोई काम देर से या रुका नहीं है।",
  },
  'board.colStep': {
    english: "Step",
    hinglish: "Step",
    hindi: "चरण",
  },
  'board.colHowLate': {
    english: "How late",
    hinglish: "Kitna late",
    hindi: "कितनी देर",
  },
  'board.colWhose': {
    english: "Whose",
    hinglish: "Kiska",
    hindi: "किसका",
  },
  'board.teamTitle': {
    english: "Team · now and this week",
    hinglish: "Team · abhi aur is hafte",
    hindi: "टीम · अभी और इस हफ़्ते",
  },
  'board.noTeamWork': {
    english: "Nobody has process work right now.",
    hinglish: "Abhi kisi ke paas FMS ka kaam nahi.",
    hindi: "अभी किसी के पास प्रक्रिया का काम नहीं।",
  },
  'board.colOpen': {
    english: "Open",
    hinglish: "Khule",
    hindi: "खुले",
  },
  'board.colWeekDone': {
    english: "Done this week",
    hinglish: "Hafte hue",
    hindi: "हफ़्ते में हुए",
  },
  'board.colWeekLatePct': {
    english: "% late (week)",
    hinglish: "% late (hafta)",
    hindi: "% देर (हफ़्ता)",
  },
  'board.colSkipped': {
    english: "Skipped",
    hinglish: "Skip",
    hindi: "छोड़े",
  },

  // --- item search and journey -----------------------------------------------
  'blocks.placeholder': {
    english: "Search by item number",
    hinglish: "Item number se dhoondo",
    hindi: "आइटम नंबर से खोजें",
  },
  'blocks.notFound': {
    english: "Nothing found with this number (only items after the app went live).",
    hinglish: "Is number ka kuch nahi mila (sirf app shuru hone ke baad ke).",
    hindi: "इस नंबर का कुछ नहीं मिला (सिर्फ़ ऐप शुरू होने के बाद के)।",
  },
  'blocks.status.running': {
    english: "In progress",
    hinglish: "Chal raha",
    hindi: "चल रहा",
  },
  'blocks.status.done': {
    english: "Completed",
    hinglish: "Poora hua",
    hindi: "पूरा हुआ",
  },
  'blocks.status.split': {
    english: "Split into parts",
    hinglish: "Hisse bane",
    hindi: "हिस्से बने",
  },
  'blocks.status.stopped': {
    english: "Moved out",
    hinglish: "Bahar gaya",
    hindi: "बाहर गया",
  },
  'blocks.arrived': {
    english: "Arrived {date}",
    hinglish: "Aaya {date}",
    hindi: "आया {date}",
  },
  'blocks.strip': {
    english: "Find a {item} by its number",
    hinglish: "{item} number se dhundo",
    hindi: "{item} नंबर से खोजें",
  },
  'blocks.numberPlaceholder': {
    english: "Type {item} number",
    hinglish: "{item} number likho",
    hindi: "{item} नंबर लिखें",
  },
  'blocks.searchHint': {
    english: "Type a number to see where it is now and who has it.",
    hinglish: "Number likho — dikhega abhi kahan hai aur kiske paas hai.",
    hindi: "नंबर लिखें — दिखेगा अभी कहाँ है और किसके पास है।",
  },
  'blocks.now.waiting': {
    english: "Waiting to be planned",
    hinglish: "Plan hone ka intezaar",
    hindi: "योजना बनने का इंतज़ार",
  },
  'blocks.now.planned': {
    english: "Planned for {date}",
    hinglish: "{date} ke liye plan hua",
    hindi: "{date} के लिए योजना बनी",
  },
  'blocks.now.plannedNoDate': {
    english: "Planned",
    hinglish: "Plan ho gaya",
    hindi: "योजना बनी",
  },
  'blocks.now.held': {
    english: "On hold",
    hinglish: "Roka hua hai",
    hindi: "रोका गया है",
  },
  'blocks.now.todo': {
    english: "Not started yet",
    hinglish: "Abhi shuru nahi hua",
    hindi: "अभी शुरू नहीं हुआ",
  },
  'blocks.now.in_progress': {
    english: "In progress",
    hinglish: "Kaam chal raha hai",
    hindi: "काम चल रहा है",
  },
  'blocks.now.blocked': {
    english: "Stuck",
    hinglish: "Atka hua hai",
    hindi: "अटका हुआ है",
  },
  'blocks.now.since': {
    english: "Here since {date}",
    hinglish: "{date} se yahan",
    hindi: "{date} से यहाँ",
  },
  'blocks.now.noOpenTask': {
    english: "No open task right now",
    hinglish: "Abhi koi kaam khula nahi",
    hindi: "अभी कोई काम खुला नहीं",
  },
  'pickUp.button': {
    english: "Pick for {step} from {from}",
    hinglish: "{from} se {step} ke liye uthao",
    hindi: "{from} से {step} के लिए उठाएँ",
  },
  'pickUp.title': {
    english: "Pick an item for {step}",
    hinglish: "{step} ke liye item uthao",
    hindi: "{step} के लिए आइटम उठाएँ",
  },
  'pickUp.help': {
    english: "Items waiting at {from}. The one you pick moves to {step} and the task is yours.",
    hinglish: "{from} par pade items. Jo aap uthaoge wo {step} par aayega aur kaam aapka hoga.",
    hindi: "{from} पर पड़े आइटम। जो आप उठाएँगे वह {step} पर आएगा और काम आपका होगा।",
  },
  'pickUp.search': {
    english: "Search number",
    hinglish: "Number dhundo",
    hindi: "नंबर खोजें",
  },
  'pickUp.empty': {
    english: "Nothing waiting right now",
    hinglish: "Abhi kuch nahi pada",
    hindi: "अभी कुछ नहीं पड़ा",
  },
  'pickUp.since': {
    english: "since {date}",
    hinglish: "{date} se",
    hindi: "{date} से",
  },
  'pickUp.pick': {
    english: "Pick",
    hinglish: "Uthao",
    hindi: "उठाएँ",
  },
  'pickUp.done': {
    english: "Picked for {step}. Its task is yours.",
    hinglish: "{step} ke liye utha liya. Kaam aapka hai.",
    hindi: "{step} के लिए उठा लिया। काम आपका है।",
  },
  'pickUp.failed': {
    english: "Could not pick it",
    hinglish: "Utha nahi paye",
    hindi: "उठा नहीं पाए",
  },
  'stepData.title': {
    english: "Step data",
    hinglish: "Step ka data",
    hindi: "चरण का डेटा",
  },
  'stepData.missing': {
    english: "Not filled",
    hinglish: "Nahi bhara",
    hindi: "नहीं भरा",
  },
  'stepData.fill': {
    english: "Fill info",
    hinglish: "Info bharo",
    hindi: "जानकारी भरें",
  },
  'stepData.edit': {
    english: "Edit",
    hinglish: "Badlo",
    hindi: "बदलें",
  },
  'stepData.edited': {
    english: "edited {n}×",
    hinglish: "{n} baar badla",
    hindi: "{n} बार बदला",
  },
  'stepData.changes': {
    english: "Changes",
    hinglish: "Badlav",
    hindi: "बदलाव",
  },
  'stepData.noChanges': {
    english: "No changes yet",
    hinglish: "Abhi koi badlav nahi",
    hindi: "अभी कोई बदलाव नहीं",
  },
  'stepData.changeLine': {
    english: "{question}: {from} → {to}",
    hinglish: "{question}: {from} → {to}",
    hindi: "{question}: {from} → {to}",
  },
  'stepData.editHelp': {
    english: "The old answers stay in the history.",
    hinglish: "Purane jawab history mein rahenge.",
    hindi: "पुराने जवाब इतिहास में रहेंगे।",
  },
  'stepData.save': {
    english: "Save",
    hinglish: "Save karo",
    hindi: "सेव करें",
  },
  'stepData.cancel': {
    english: "Cancel",
    hinglish: "Cancel",
    hindi: "रद्द करें",
  },
  'stepData.saved': {
    english: "Saved",
    hinglish: "Save ho gaya",
    hindi: "सेव हो गया",
  },
  'stepData.saveFailed': {
    english: "Could not save",
    hinglish: "Save nahi hua",
    hindi: "सेव नहीं हुआ",
  },
  'stepData.loadFailed': {
    english: "Could not open the form",
    hinglish: "Form nahi khula",
    hindi: "फ़ॉर्म नहीं खुला",
  },
  'who.onlyOwner': {
    english: "Only the owner",
    hinglish: "Sirf owner",
    hindi: "सिर्फ़ मालिक",
  },
  'who.chosen': {
    english: "Chosen people",
    hinglish: "Chune hue log",
    hindi: "चुने हुए लोग",
  },
  'who.everyone': {
    english: "Everyone",
    hinglish: "Sab log",
    hindi: "सभी",
  },
  'rules.stepDataTitle': {
    english: "Fill or fix a step's data",
    hinglish: "Step ka data bharna ya sudharna",
    hindi: "चरण का डेटा भरना या सुधारना",
  },
  'rules.stepDataHint': {
    english: "From an item's journey: fill a step whose form was never filled, or fix a filled one. Every change keeps the old answer and who changed it.",
    hinglish: "Item ke safar se: jis step ka form nahi bhara use bharo, ya bhara hua sudharo. Har badlav mein purana jawab aur kisne badla, dono rehte hain.",
    hindi: "आइटम के सफ़र से: जिस चरण का फ़ॉर्म नहीं भरा उसे भरें, या भरा हुआ सुधारें। हर बदलाव में पुराना जवाब और किसने बदला, दोनों रहते हैं।",
  },
  'rules.stepDataWho': {
    english: "Who may, on any step",
    hinglish: "Kisi bhi step par kaun kar sakta hai",
    hindi: "किसी भी चरण पर कौन कर सकता है",
  },
  'rules.stepDataDoers': {
    english: "Each step's own people may too",
    hinglish: "Har step ke apne log bhi kar sakte hain",
    hindi: "हर चरण के अपने लोग भी कर सकते हैं",
  },
  'records.pickUpStep': {
    english: "Pick-up step",
    hinglish: "Uthane wala step",
    hindi: "उठाने वाला चरण",
  },
  'records.pickUpStepHint': {
    english: "This step's people take a waiting item themselves (e.g. Dressing picks a block lying at Gantry). Items nobody picks stay where they are.",
    hinglish: "Is step ke log pada hua item khud uthate hain (jaise Dressing, Gantry par pada block uthata hai). Jo koi nahi uthata, wo wahin rehta hai.",
    hindi: "इस चरण के लोग पड़ा हुआ आइटम ख़ुद उठाते हैं (जैसे Dressing, Gantry पर पड़ा ब्लॉक उठाता है)। जो कोई नहीं उठाता, वह वहीं रहता है।",
  },
  'records.pickUpFrom': {
    english: "Pick from these steps",
    hinglish: "In steps se uthao",
    hindi: "इन चरणों से उठाएँ",
  },
  'records.pickUpPeople': {
    english: "Who may pick",
    hinglish: "Kaun utha sakta hai",
    hindi: "कौन उठा सकता है",
  },
  'records.pickUpPeopleHint': {
    english: "None chosen = this step's own people",
    hinglish: "Koi nahi chuna = is step ke apne log",
    hindi: "कोई नहीं चुना = इस चरण के अपने लोग",
  },
  'journey.notNeeded': {
    english: "Not needed",
    hinglish: "Zarurat nahi",
    hindi: "ज़रूरत नहीं",
  },
  'journey.hereNow': {
    english: "Here now",
    hinglish: "Abhi yahan",
    hindi: "अभी यहाँ",
  },
  'journey.remaining': {
    english: "Remaining",
    hinglish: "Baaki",
    hindi: "बाक़ी",
  },
  'journey.routeDepends': {
    english: "The route depends on the previous form's answers",
    hinglish: "Raasta pichle form ke jawab se tay hoga",
    hindi: "रास्ता पिछले फ़ॉर्म के जवाब से तय होगा",
  },
  'journey.skippedBy': {
    english: "skipped by {name}",
    hinglish: "{name} ne skip kiya",
    hindi: "{name} ने छोड़ा",
  },
  'journey.skipped': {
    english: "Skipped",
    hinglish: "Skip hua",
    hindi: "छोड़ा गया",
  },
  'journey.noFormYet': {
    english: "no form yet",
    hinglish: "abhi tak form nahi",
    hindi: "अभी तक फ़ॉर्म नहीं",
  },
  'journey.onParent': {
    english: "Done on the original item (before it was split)",
    hinglish: "Asli pe hua (hissa banne se pehle)",
    hindi: "मूल पर हुआ (हिस्सा बनने से पहले)",
  },
  'journey.notFound': {
    english: "Not found",
    hinglish: "Nahi mila",
    hindi: "नहीं मिला",
  },
  'fmsSearch.placeholder': {
    english: "🔍 Number, any answer, name…",
    hinglish: "🔍 Number, koi bhi jawab, naam…",
    hindi: "🔍 नंबर, कोई भी जवाब, नाम…",
  },
  'fmsSearch.placeholderFor': {
    english: "🔍 {item} no, {fields}, name…",
    hinglish: "🔍 {item} no, {fields}, naam…",
    hindi: "🔍 {item} नंबर, {fields}, नाम…",
  },
  'fmsSearch.item': {
    english: "item",
    hinglish: "item",
    hindi: "आइटम",
  },
  'fmsSearch.mine': {
    english: "With you",
    hinglish: "Aapke paas",
    hindi: "आपके पास",
  },
  'fmsSearch.others': {
    english: "With others",
    hinglish: "Doosron ke paas",
    hindi: "दूसरों के पास",
  },
  'fmsSearch.finished': {
    english: "Old / finished",
    hinglish: "Purane / poore ho chuke",
    hindi: "पुराने / पूरे हो चुके",
  },
  'fmsSearch.none': {
    english: "No {item} found for this",
    hinglish: "Is number ka koi {item} nahi mila",
    hindi: "इस नंबर का कोई {item} नहीं मिला",
  },
  'fmsSearch.splitNotYet': {
    english: "{piece} is not cut yet. Its block {block} is still whole.",
    hinglish: "{piece} abhi kata nahi hai. Uska block {block} abhi poora hai.",
    hindi: "{piece} अभी कटा नहीं है। उसका ब्लॉक {block} अभी पूरा है।",
  },
  'fmsSearch.splitNow': {
    english: "{block} is now at: {stage}",
    hinglish: "{block} abhi yahan hai: {stage}",
    hindi: "{block} अभी यहाँ है: {stage}",
  },
  'fmsSearch.splitRequest': {
    english: "Send to {step} to cut",
    hinglish: "Katne ke liye {step} bhejo",
    hindi: "काटने के लिए {step} भेजो",
  },
  'fmsSearch.splitWaiting': {
    english: "Sent to {step}. It will be cut there.",
    hinglish: "{step} bhej diya. Wahan kat jayega.",
    hindi: "{step} भेज दिया। वहाँ कट जाएगा।",
  },
  'fmsSearch.splitAskTitle': {
    english: "Ask for {piece}?",
    hinglish: "{piece} mangwana hai?",
    hindi: "{piece} मँगवाना है?",
  },
  'fmsSearch.splitAskBody': {
    english: "Block {block} will move to {step}. Its current step closes and the people there get it with your note.",
    hinglish: "Block {block} {step} me chala jayega. Abhi ka step band hoga aur wahan ke logon ko aapke note ke saath milega.",
    hindi: "ब्लॉक {block} {step} में चला जाएगा। अभी का स्टेप बंद होगा और वहाँ के लोगों को आपके नोट के साथ मिलेगा।",
  },
  'fmsSearch.splitSend': {
    english: "Send",
    hinglish: "Bhejo",
    hindi: "भेजो",
  },
  'fmsSearch.splitCancel': {
    english: "Cancel",
    hinglish: "Rehne do",
    hindi: "रहने दो",
  },
  'fmsSearch.splitFailed': {
    english: "Could not send. Try again.",
    hinglish: "Bhej nahi paye. Phir try karo.",
    hindi: "भेज नहीं पाए। फिर कोशिश करो।",
  },
  'fmsSearch.splitOpenBlock': {
    english: "Open block {block}",
    hinglish: "Block {block} kholo",
    hindi: "ब्लॉक {block} खोलो",
  },
  'fmsSearch.holder': {
    english: "With: {name}",
    hinglish: "Kiske paas: {name}",
    hindi: "किसके पास: {name}",
  },
  'fmsSearch.onTime': {
    english: "On time",
    hinglish: "Time pe",
    hindi: "समय पर",
  },
  'fmsSearch.yours': {
    english: "With you",
    hinglish: "Aapke paas",
    hindi: "आपके पास",
  },
  'fmsSearch.more': {
    english: "{n} more — type more to narrow",
    hinglish: "{n} aur — aur likh kar chhota karo",
    hindi: "{n} और — और लिखकर छोटा करें",
  },
  'fmsSearch.running': {
    english: "Running",
    hinglish: "Chal raha",
    hindi: "चल रहा",
  },
  'fmsSearch.done': {
    english: "Finished",
    hinglish: "Poora hua",
    hindi: "पूरा हुआ",
  },
  'fmsSearch.started': {
    english: "Started {date}",
    hinglish: "Shuru {date}",
    hindi: "शुरू {date}",
  },
  'fmsSearch.error': {
    english: "Search failed — pull to retry",
    hinglish: "Search nahi hua — dobara try karo",
    hindi: "खोज नहीं हुई — दोबारा कोशिश करें",
  },
  'journey.nowHere': {
    english: "Here now",
    hinglish: "Abhi yahan hai",
    hindi: "अभी यहाँ है",
  },
  'journey.openTask': {
    english: "Open task",
    hinglish: "Task kholo",
    hindi: "टास्क खोलो",
  },
  'journey.info.quality': {
    english: "Quality",
    hinglish: "Quality",
    hindi: "क्वालिटी",
  },
  'journey.info.size': {
    english: "Size (L × H × W)",
    hinglish: "Size (L × H × W)",
    hindi: "साइज़ (L × H × W)",
  },
  'journey.info.weight': {
    english: "Weight",
    hinglish: "Weight",
    hindi: "वज़न",
  },
  'journey.info.mines': {
    english: "Mines no",
    hinglish: "Mines no",
    hindi: "माइंस नंबर",
  },
  'journey.info.gaadi': {
    english: "Truck no",
    hinglish: "Gaadi no",
    hindi: "गाड़ी नंबर",
  },
  'journey.info.arrival': {
    english: "Arrived",
    hinglish: "Aane ki date",
    hindi: "आने की तारीख",
  },
  'journey.info.factory': {
    english: "Factory",
    hinglish: "Factory",
    hindi: "फैक्ट्री",
  },
  'journey.info.enteredBy': {
    english: "Entry by",
    hinglish: "Entry kisne ki",
    hindi: "एंट्री किसने की",
  },
  'journey.expectedBy': {
    english: "expected by {date}",
    hinglish: "{date} tak hona chahiye",
    hindi: "{date} तक होना चाहिए",
  },
  'journey.readyBy': {
    english: "Should be ready by {date} (on today's deadlines)",
    hinglish: "{date} tak taiyaar hona chahiye (aaj ki deadline se)",
    hindi: "{date} तक तैयार होना चाहिए (आज की डेडलाइन से)",
  },
  'journey.readyByMayChange': {
    english: "may change with form answers",
    hinglish: "form ke jawab se badal sakta hai",
    hindi: "फॉर्म के जवाब से बदल सकता है",
  },
  'journey.mark': {
    english: "Mark",
    hinglish: "Marka",
    hindi: "मार्का",
  },
  'journey.status.running': {
    english: "In progress",
    hinglish: "Chal raha hai",
    hindi: "चल रहा है",
  },
  'journey.status.done': {
    english: "Completed / dispatched",
    hinglish: "Poora / dispatch",
    hindi: "पूरा / भेजा गया",
  },
  'journey.status.split': {
    english: "Split into parts",
    hinglish: "Hisson mein kata",
    hindi: "हिस्सों में कटा",
  },
  'journey.status.stopped': {
    english: "Moved out",
    hinglish: "Bahar gaya",
    hindi: "बाहर गया",
  },
  'journey.buyToSale': {
    english: "From arrival to completion: {n} days",
    hinglish: "Aane se poora hone tak: {n} din",
    hindi: "आने से पूरा होने तक: {n} दिन",
  },
  'journey.parentJourney': {
    english: "See the original item's journey",
    hinglish: "Asli ka safar dekho",
    hindi: "मूल का सफ़र देखें",
  },
  'journey.done': {
    english: "Done",
    hinglish: "Ho gaye",
    hindi: "हो गए",
  },

  // --- settings page ---------------------------------------------------------
  'settings.title': {
    english: "Task Engine · Settings",
    hinglish: "FMS kaam · Settings",
    hindi: "टास्क इंजन · सेटिंग्स",
  },
  'settings.subtitle': {
    english: "Which step, which form, who does it, in how many days, who hears when it's late — change it all here.",
    hinglish: "Kaunsa step, kaunsa form, kaun karega, kitne din mein, late hone pe kisko — sab yahan se badlo.",
    hindi: "कौन-सा चरण, कौन-सा फ़ॉर्म, कौन करेगा, कितने दिन में, देर होने पर किसे — सब यहाँ से बदलें।",
  },
  'settings.viewOnly': {
    english: "You can view this; only the owner / admin can make changes.",
    hinglish: "Aap dekh sakte ho; badlav sirf owner / admin kar sakte hain.",
    hindi: "आप देख सकते हैं; बदलाव सिर्फ़ मालिक / एडमिन कर सकते हैं।",
  },
  'settings.tabChain': {
    english: "Process (steps)",
    hinglish: "Chain (steps)",
    hindi: "प्रक्रिया (चरण)",
  },
  'settings.tabRules': {
    english: "Rules setup",
    hinglish: "Rules setup",
    hindi: "नियम सेटअप",
  },
  'settings.tabAlerts': {
    english: "Alerts and WhatsApp",
    hinglish: "Alerts aur WhatsApp",
    hindi: "अलर्ट और WhatsApp",
  },
  'settings.tabCalendar': {
    english: "Reasons and holidays",
    hinglish: "Reasons aur chhutti",
    hindi: "कारण और छुट्टियाँ",
  },
  'settings.tabGoLive': {
    english: "Go-live",
    hinglish: "Go-live",
    hindi: "Go-live",
  },

  // --- Rules setup -----------------------------------------------------------
  'rules.later': {
    english: "Applies later",
    hinglish: "Baad mein lagu hoga",
    hindi: "बाद में लागू होगा",
  },
  'rules.badDigestTime': {
    english: "Write digest times as HH:MM, e.g. 12:00",
    hinglish: "Digest time HH:MM mein likho, jaise 12:00",
    hindi: "सारांश का समय HH:MM में लिखें, जैसे 12:00",
  },
  'rules.badDelegationTime': {
    english: "Write the delegation time as HH:MM, e.g. 18:00",
    hinglish: "Delegation ka time HH:MM mein likho, jaise 18:00",
    hindi: "सौंपे गए काम का समय HH:MM में लिखें, जैसे 18:00",
  },
  'rules.categoryName': {
    english: "Give every help-slip category a name",
    hinglish: "Har help-slip category ka naam likho",
    hindi: "हर हेल्प-स्लिप श्रेणी का नाम लिखें",
  },
  'rules.saved': {
    english: "Rules saved",
    hinglish: "Rules save ho gaye",
    hindi: "नियम सेव हो गए",
  },
  'rules.intro': {
    english: "These are starting values — change them to fit your work. No developer is needed to change any rule.",
    hinglish: "Yeh shuruaati values hain — apne kaam ke hisaab se badlo. Koi bhi rule badalne ke liye developer ki zarurat nahi.",
    hindi: "ये शुरुआती मान हैं — अपने काम के हिसाब से बदलें। कोई भी नियम बदलने के लिए डेवलपर की ज़रूरत नहीं।",
  },
  'rules.languageTitle': {
    english: "Language",
    hinglish: "Bhasha",
    hindi: "भाषा",
  },
  'rules.languageHint': {
    english: "The default for screens, errors and WhatsApp messages. Each person can still switch their own on My Work.",
    hinglish: "Screens, errors aur WhatsApp ki default bhasha. Har banda My Work pe apni bhasha khud badal sakta hai.",
    hindi: "स्क्रीन, त्रुटि और WhatsApp संदेशों की डिफ़ॉल्ट भाषा। हर व्यक्ति My Work पर अपनी भाषा ख़ुद बदल सकता है।",
  },
  'rules.testTitle': {
    english: "Test accounts",
    hinglish: "Test accounts",
    hindi: "टेस्ट अकाउंट",
  },
  'rules.testHint': {
    english: "These people are left out of search, holder names and \"entered by\". Until you pick anyone, names with \"tester\" are left out.",
    hinglish: "Ye log search, kiske paas aur \"kisne bhara\" mein nahi dikhenge. Jab tak koi nahi chuna, \"tester\" naam wale nahi dikhte.",
    hindi: "ये लोग सर्च, किसके पास और \"किसने भरा\" में नहीं दिखेंगे। जब तक कोई नहीं चुना, \"tester\" नाम वाले नहीं दिखते।",
  },
  'rules.testNone': {
    english: "No test account picked",
    hinglish: "Koi test account nahi chuna",
    hindi: "कोई टेस्ट अकाउंट नहीं चुना",
  },
  'rules.pcTitle': {
    english: "Who is the PC",
    hinglish: "PC kaun hai",
    hindi: "PC कौन है",
  },
  'rules.pcHint': {
    english: "Production controller — \"Not required\" approvals and fallbacks go to them.",
    hinglish: "Production controller — \"Not required\" ka OK aur fallback inhi ke paas jaata hai.",
    hindi: "प्रोडक्शन कंट्रोलर — \"ज़रूरी नहीं\" की मंज़ूरी और fallback इन्हीं के पास जाते हैं।",
  },
  'rules.pcNone': {
    english: "Nobody — then owner / admin / manager",
    hinglish: "Koi nahi — tab owner / admin / manager",
    hindi: "कोई नहीं — तब मालिक / एडमिन / मैनेजर",
  },
  'rules.scoreTitle': {
    english: "Score (weekly)",
    hinglish: "Score (har hafte ka)",
    hindi: "स्कोर (हर हफ़्ते का)",
  },
  'rules.scoreHint': {
    english: "% not done = (planned − done) / planned · % late = late / done. Planned counts only work due this week.",
    hinglish: "% kaam nahi hua = (plan − hue) / plan · % late = late / hue. Plan mein sirf woh kaam jinki due time is hafte mein ho.",
    hindi: "% काम नहीं हुआ = (योजना − हुए) / योजना · % देर = देर / हुए। योजना में सिर्फ़ इस हफ़्ते के काम गिने जाते हैं।",
  },
  'rules.scoreKinds': {
    english: "Which work counts in the score",
    hinglish: "Kaunsa kaam score mein gina jaye",
    hindi: "कौन-सा काम स्कोर में गिना जाए",
  },
  'rules.kind.fms': {
    english: "Process steps (FMS)",
    hinglish: "Chain ke steps (FMS)",
    hindi: "प्रक्रिया के चरण (FMS)",
  },
  'rules.kind.checklist': {
    english: "Checklists (daily / weekly…)",
    hinglish: "Checklist (roz / weekly…)",
    hindi: "चेकलिस्ट (रोज़ / साप्ताहिक…)",
  },
  'rules.kind.delegation': {
    english: "Delegations (assigned work)",
    hinglish: "Delegation (diya hua kaam)",
    hindi: "सौंपा गया काम",
  },
  'rules.kind.material': {
    english: "Find material",
    hinglish: "Material dhundo",
    hindi: "सामान खोजें",
  },
  'rules.kind.lead': {
    english: "Sales follow-up (leads)",
    hinglish: "Sales follow-up (lead)",
    hindi: "सेल्स फ़ॉलो-अप (लीड)",
  },
  'weekdayLong.0': {
    english: "Sunday",
    hinglish: "Ravivar",
    hindi: "रविवार",
  },
  'weekdayLong.1': {
    english: "Monday",
    hinglish: "Somvar",
    hindi: "सोमवार",
  },
  'weekdayLong.2': {
    english: "Tuesday",
    hinglish: "Mangalvar",
    hindi: "मंगलवार",
  },
  'weekdayLong.3': {
    english: "Wednesday",
    hinglish: "Budhvar",
    hindi: "बुधवार",
  },
  'weekdayLong.4': {
    english: "Thursday",
    hinglish: "Guruvar",
    hindi: "गुरुवार",
  },
  'weekdayLong.5': {
    english: "Friday",
    hinglish: "Shukravar",
    hindi: "शुक्रवार",
  },
  'weekdayLong.6': {
    english: "Saturday",
    hinglish: "Shanivar",
    hindi: "शनिवार",
  },
  'rules.weekStarts': {
    english: "Week starts on",
    hinglish: "Hafta kis din se shuru",
    hindi: "हफ़्ता किस दिन से शुरू",
  },
  'rules.grace': {
    english: "Grace time (minutes)",
    hinglish: "Grace time (minute)",
    hindi: "छूट का समय (मिनट)",
  },
  'rules.graceHint': {
    english: "Done within this much extra time is not late",
    hinglish: "Itni der baad tak Done = late nahi",
    hindi: "इतनी देर बाद तक पूरा = देर नहीं",
  },
  'rules.greenUpTo': {
    english: "Green — up to what %",
    hinglish: "Green — kitne % tak",
    hindi: "हरा — कितने % तक",
  },
  'rules.greenHint': {
    english: "e.g. −10 = Green up to −10%",
    hinglish: "Jaise −10 = −10% tak Green",
    hindi: "जैसे −10 = −10% तक हरा",
  },
  'rules.yellowUpTo': {
    english: "Yellow — up to what %",
    hinglish: "Yellow — kitne % tak",
    hindi: "पीला — कितने % तक",
  },
  'rules.yellowHint': {
    english: "Below this is Red",
    hinglish: "Isse neeche Red",
    hindi: "इससे नीचे लाल",
  },
  'rules.nrTitle': {
    english: "\"Not required\" (process steps)",
    hinglish: "\"Not required\" (chain ke step)",
    hindi: "\"ज़रूरी नहीं\" (प्रक्रिया के चरण)",
  },
  'rules.nrHint': {
    english: "You can also turn it off or require the PC first per step (Process tab).",
    hinglish: "Har step pe alag se band / PC-pehle bhi kar sakte ho (Chain tab).",
    hindi: "हर चरण पर अलग से बंद / पहले-PC भी कर सकते हैं (प्रक्रिया टैब)।",
  },
  'rules.nrNeedsOk': {
    english: "Needs the PC's OK",
    hinglish: "PC ka OK chahiye",
    hindi: "PC की मंज़ूरी चाहिए",
  },
  'rules.nrNeedsOkHint': {
    english: "Off = the step is skipped at once, no OK needed",
    hinglish: "Band = dabate hi step skip, kisi OK ke bina",
    hindi: "बंद = दबाते ही चरण छूटे, बिना मंज़ूरी",
  },
  'rules.nrWho': {
    english: "Who approves",
    hinglish: "OK kaun dega",
    hindi: "मंज़ूरी कौन देगा",
  },
  'rules.emptyPc': {
    english: "Empty = PC",
    hinglish: "Khaali = PC",
    hindi: "ख़ाली = PC",
  },
  'rules.nrWhilePending': {
    english: "Until the OK, the next step",
    hinglish: "OK aane tak agla step",
    hindi: "मंज़ूरी आने तक अगला चरण",
  },
  'rules.nrOpenNext': {
    english: "Opens at once (PC approves later)",
    hinglish: "Turant khule (PC baad mein OK kare)",
    hindi: "तुरंत खुले (PC बाद में मंज़ूरी दें)",
  },
  'rules.nrWait': {
    english: "Waits until approved",
    hinglish: "Ruka rahe jab tak OK na aaye",
    hindi: "रुका रहे जब तक मंज़ूरी न आए",
  },
  'rules.nrHours': {
    english: "PC must answer within (hours)",
    hinglish: "PC kitne ghante mein jawab de",
    hindi: "PC कितने घंटे में जवाब दें",
  },
  'rules.nrNoReply': {
    english: "If there is no answer",
    hinglish: "Jawab na aaye to",
    hindi: "जवाब न आए तो",
  },
  'rules.nrEscalate': {
    english: "Escalate (owner / chosen people)",
    hinglish: "Upar bhejo (owner / chune log)",
    hindi: "ऊपर भेजें (मालिक / चुने लोग)",
  },
  'rules.nrAutoOk': {
    english: "Approve automatically",
    hinglish: "Apne aap OK",
    hindi: "अपने आप मंज़ूर",
  },
  'rules.nrEscalateTo': {
    english: "Escalate to",
    hinglish: "Upar kisko",
    hindi: "ऊपर किसे",
  },
  'rules.emptyOwner': {
    english: "Empty = owner",
    hinglish: "Khaali = owner",
    hindi: "ख़ाली = मालिक",
  },
  'rules.nrNote': {
    english: "If the PC rejects, the step reopens for the same person; the next step that is running keeps going. In the score, \"Not required\" leaves the plan only once approved.",
    hinglish: "PC mana kare to step wapas usi bande ko khulta hai; jo agla step chal raha hai woh nahi rukta. Score mein \"Not required\" tabhi plan se hatta hai jab OK ho jaye.",
    hindi: "PC मना करें तो चरण वापस उसी व्यक्ति के लिए खुलता है; जो अगला चरण चल रहा है वह नहीं रुकता। स्कोर में \"ज़रूरी नहीं\" तभी योजना से हटता है जब मंज़ूरी हो जाए।",
  },
  'rules.cameraOnly': {
    english: "Photo proof from the camera only (no gallery)",
    hinglish: "Photo proof sirf camera se (gallery nahi)",
    hindi: "फ़ोटो प्रमाण सिर्फ़ कैमरे से (गैलरी नहीं)",
  },
  'rules.cameraOnlyHint': {
    english: "On a phone the camera opens. On a computer, choosing a file stays possible.",
    hinglish: "Phone pe camera khulega. Computer pe file chunne ka option hi rahega.",
    hindi: "फ़ोन पर कैमरा खुलेगा। कंप्यूटर पर फ़ाइल चुनने का विकल्प ही रहेगा।",
  },
  'rules.delegationTitle': {
    english: "Delegation colour",
    hinglish: "Delegation ka rang",
    hindi: "सौंपे गए काम का रंग",
  },
  'rules.delegationHint': {
    english: "Based on how many times the date was changed.",
    hinglish: "Date kitni baar badli, uske hisaab se.",
    hindi: "तारीख़ कितनी बार बदली, उसके हिसाब से।",
  },
  'rules.yellowAfter': {
    english: "Yellow — after this many date changes",
    hinglish: "Yellow — itni baar date badli",
    hindi: "पीला — इतनी बार तारीख़ बदली",
  },
  'rules.redAfter': {
    english: "Red — after this many date changes",
    hinglish: "Red — itni baar date badli",
    hindi: "लाल — इतनी बार तारीख़ बदली",
  },
  'rules.defaultTime': {
    english: "Time when only a day is said (like \"by tomorrow\")",
    hinglish: "\"Kal tak\" jaisa sirf din bola ho to time",
    hindi: "सिर्फ़ दिन बोला हो (\"कल तक\") तो समय",
  },
  'rules.defaultTimeHint': {
    english: "Assign work's AI uses this time (HH:MM)",
    hinglish: "Kaam do mein AI yahi time lagayega (HH:MM)",
    hindi: "काम दो में AI यही समय लगाएगा (HH:MM)",
  },
  'rules.hhmmExample': {
    english: "HH:MM, e.g. 18:00",
    hinglish: "HH:MM, jaise 18:00",
    hindi: "HH:MM, जैसे 18:00",
  },
  'rules.overdueRed': {
    english: "Red once overdue",
    hinglish: "Overdue ho gaya to Red",
    hindi: "देर हो गई तो लाल",
  },
  'rules.freezeOnDone': {
    english: "Keep the colour when done (even if late)",
    hinglish: "Done hone pe rang wahi rahe (late hone pe bhi)",
    hindi: "पूरा होने पर रंग वही रहे (देर होने पर भी)",
  },
  'rules.missedTitle': {
    english: "When a checklist is missed",
    hinglish: "Checklist chhoot jaye to",
    hindi: "चेकलिस्ट छूट जाए तो",
  },
  'rules.expireDaily': {
    english: "Daily ones end at the end of the day (counted as not done)",
    hinglish: "Roz wale din ke end pe khatam ('nahi hua' gine jayen)",
    hindi: "रोज़ वाले दिन के अंत में ख़त्म (\"नहीं हुआ\" गिने जाएँ)",
  },
  'rules.expireDailyHint': {
    english: "Weekly and longer ones stay in the list until done. Done later counts as late in the week it was done — the old week doesn't change.",
    hinglish: "Weekly aur usse bade kaam done hone tak list mein rahenge. Baad mein done hua to jis hafte done hua usme 'late' gina jayega — purana hafta nahi badlega.",
    hindi: "साप्ताहिक और उससे बड़े काम पूरे होने तक सूची में रहेंगे। बाद में पूरा हुआ तो जिस हफ़्ते पूरा हुआ उसमें \"देर\" गिना जाएगा — पुराना हफ़्ता नहीं बदलेगा।",
  },
  'rules.commitmentTitle': {
    english: "Weekly target (commitment)",
    hinglish: "Hafte ka vaada (commitment)",
    hindi: "हफ़्ते का लक्ष्य",
  },
  'rules.lockOnSign': {
    english: "Lock after signing",
    hinglish: "Sign hone ke baad lock",
    hindi: "साइन होने के बाद लॉक",
  },
  'rules.editors': {
    english: "Who can change it after the lock",
    hinglish: "Lock ke baad kaun badal sake",
    hindi: "लॉक के बाद कौन बदल सके",
  },
  'rules.emptyOwnerPc': {
    english: "Empty = owner + PC",
    hinglish: "Khaali = owner + PC",
    hindi: "ख़ाली = मालिक + PC",
  },
  'rules.reasonRequired': {
    english: "A reason is required to change (shown in the log)",
    hinglish: "Badalne pe reason zaroori (log mein dikhega)",
    hindi: "बदलने पर कारण ज़रूरी (लॉग में दिखेगा)",
  },
  'rules.slipTitle': {
    english: "Help slip — who it goes to",
    hinglish: "Help slip — kisko jaaye",
    hindi: "हेल्प स्लिप — किसे जाए",
  },
  'rules.slipHint': {
    english: "Category → who solves it → within how many hours → who if not. With no fallback: the PC first, then the owner.",
    hinglish: "Category → kaun hal karega → kitne ghante mein → na kare to kisko. Fallback khaali ho to pehle PC, phir owner.",
    hindi: "श्रेणी → कौन हल करेगा → कितने घंटे में → न करे तो किसे। Fallback ख़ाली हो तो पहले PC, फिर मालिक।",
  },
  'rules.category': {
    english: "Category",
    hinglish: "Category",
    hindi: "श्रेणी",
  },
  'rules.categoryPlaceholder': {
    english: "e.g. Material ran out",
    hinglish: "jaise Maal khatam",
    hindi: "जैसे सामान ख़त्म",
  },
  'rules.solver': {
    english: "Who solves it",
    hinglish: "Kaun hal karega",
    hindi: "कौन हल करेगा",
  },
  'rules.answerHours': {
    english: "Answer within (hours)",
    hinglish: "Kitne ghante mein jawab",
    hindi: "कितने घंटे में जवाब",
  },
  'rules.fallback': {
    english: "If not, who",
    hinglish: "Na kare to kisko",
    hindi: "न करे तो किसे",
  },
  'rules.emptyPcOwner': {
    english: "Empty = PC, then owner",
    hinglish: "Khaali = PC, phir owner",
    hindi: "ख़ाली = PC, फिर मालिक",
  },
  'rules.addCategory': {
    english: "Add category",
    hinglish: "Category jodo",
    hindi: "श्रेणी जोड़ें",
  },
  'rules.digestTimes': {
    english: "When the digest goes (HH:MM)",
    hinglish: "Digest kab jaaye (HH:MM)",
    hindi: "सारांश कब जाए (HH:MM)",
  },
  'rules.digestTimesHint': {
    english: "At these times the solver gets all slips together",
    hinglish: "Solver ko din mein in times pe saari slips ek saath",
    hindi: "इन समयों पर हल करने वाले को सारी स्लिप एक साथ",
  },
  'rules.badTimes': {
    english: "Invalid time: {list}",
    hinglish: "Galat time: {list}",
    hindi: "ग़लत समय: {list}",
  },
  'rules.allowNoIdea': {
    english: "The doer may write \"No idea\" when they have no solution",
    hinglish: "Solution na pata ho to \"pata nahi\" likh sakte hain",
    hindi: "समाधान न पता हो तो \"पता नहीं\" लिख सकते हैं",
  },
  'rules.allowNoIdeaHint': {
    english: "Then the solver has to write their own answer",
    hinglish: "Tab solver ko apna jawab likhna hoga",
    hindi: "तब हल करने वाले को अपना जवाब लिखना होगा",
  },
  'rules.requireSolutions': {
    english: "Solutions the doer must write",
    hinglish: "Doer kitne solution likhe (zaroori)",
    hindi: "करने वाला कितने समाधान लिखे (ज़रूरी)",
  },
  'rules.waTitle': {
    english: "WhatsApp replies (doer)",
    hinglish: "WhatsApp se jawab (doer)",
    hindi: "WhatsApp से जवाब (करने वाला)",
  },
  'rules.waHint': {
    english: "The doer can send \"2 DONE\", a photo, \"WRONG 2\", \"HELP 4 …\", \"LIST\" to the notifier number. A process step never closes from WhatsApp — the form link is sent.",
    hinglish: "Doer notifier number pe \"2 DONE\", photo, \"GALAT 2\", \"HELP 4 …\", \"LIST\" bhej sake. Chain ka step WhatsApp se band nahi hota — form ka link jaata hai.",
    hindi: "करने वाला notifier नंबर पर \"2 DONE\", फ़ोटो, \"GALAT 2\", \"HELP 4 …\", \"LIST\" भेज सके। प्रक्रिया का चरण WhatsApp से बंद नहीं होता — फ़ॉर्म का लिंक जाता है।",
  },
  'rules.waOn': {
    english: "On",
    hinglish: "Chalu",
    hindi: "चालू",
  },
  'rules.waOnHint': {
    english: "Off = as today (staff messages ignored, the old morning list)",
    hinglish: "Band = aaj jaisa (staff ke message ignore, purani morning list)",
    hindi: "बंद = आज जैसा (स्टाफ़ के संदेश अनदेखे, पुरानी सुबह की सूची)",
  },
  'rules.waTest': {
    english: "Only for these people (test)",
    hinglish: "Sirf in logon ke liye (test)",
    hindi: "सिर्फ़ इन लोगों के लिए (टेस्ट)",
  },
  'rules.waTestHint': {
    english: "Empty = everyone. While anyone is on this list, all Task Engine WhatsApp (digests, lists, alerts, delegations) goes only to them — others get only the app bell.",
    hinglish: "Khaali = sab. Jab tak is list mein koi hai, Task Engine ka saara WhatsApp (digest, list, alerts, delegation) sirf inhe jaata hai — baaki ko sirf app ki bell.",
    hindi: "ख़ाली = सब। जब तक इस सूची में कोई है, टास्क इंजन का सारा WhatsApp (सारांश, सूची, अलर्ट, सौंपे काम) सिर्फ़ इन्हें जाता है — बाक़ी को सिर्फ़ ऐप की घंटी।",
  },
  'rules.waUndo': {
    english: "WRONG works for (minutes)",
    hinglish: "GALAT kitne min tak",
    hindi: "GALAT कितने मिनट तक",
  },
  'rules.waPhotoWindow': {
    english: "DONE within (minutes) after a photo",
    hinglish: "Photo ke baad DONE kitne min mein",
    hindi: "फ़ोटो के बाद DONE कितने मिनट में",
  },
  'rules.waCooldown': {
    english: "\"Didn't understand\" at most once per (minutes)",
    hinglish: "\"Samajh nahi aaya\" kitni der mein ek baar (min)",
    hindi: "\"समझ नहीं आया\" कितनी देर में एक बार (मिनट)",
  },

  // --- alerts settings -------------------------------------------------------
  'alerts.afterHours': {
    english: "Hours after it is late",
    hinglish: "Late hone ke kitne ghante baad",
    hindi: "देर होने के कितने घंटे बाद",
  },
  'alerts.who': {
    english: "Who",
    hinglish: "Kisko",
    hindi: "किसे",
  },
  'alerts.toAssignee': {
    english: "The person doing it",
    hinglish: "Kaam wale bande ko",
    hindi: "काम करने वाले को",
  },
  'alerts.toUsers': {
    english: "These people",
    hinglish: "In logon ko",
    hindi: "इन लोगों को",
  },
  'alerts.people': {
    english: "People",
    hinglish: "Log",
    hindi: "लोग",
  },
  'alerts.how': {
    english: "How",
    hinglish: "Kaise",
    hindi: "कैसे",
  },
  'alerts.appBell': {
    english: "App (bell)",
    hinglish: "App (bell)",
    hindi: "ऐप (घंटी)",
  },
  'alerts.badTime': {
    english: "Write the time as HH:MM, e.g. 08:00",
    hinglish: "Time HH:MM mein likho, jaise 08:00",
    hindi: "समय HH:MM में लिखें, जैसे 08:00",
  },
  'alerts.saved': {
    english: "Alerts saved",
    hinglish: "Alerts save ho gaye",
    hindi: "अलर्ट सेव हो गए",
  },
  'alerts.ladderTitle': {
    english: "Late ladder",
    hinglish: "Late hone ki seedhi",
    hindi: "देरी की सीढ़ी",
  },
  'alerts.ladderHint': {
    english: "As work gets later it climbs from top to bottom. Each rung alerts only once.",
    hinglish: "Kaam late hote hi upar se neeche chadhta hai. Har seedhi pe sirf ek baar alert jata hai.",
    hindi: "काम देर होते ही ऊपर से नीचे चढ़ता है। हर सीढ़ी पर सिर्फ़ एक बार अलर्ट जाता है।",
  },
  'alerts.addRung': {
    english: "Add rung",
    hinglish: "Seedhi jodo",
    hindi: "सीढ़ी जोड़ें",
  },
  'alerts.rungNobody': {
    english: "A rung has \"These people\" chosen but nobody selected — that alert reaches no one.",
    hinglish: "Kisi seedhi pe \"In logon ko\" chuna hai par koi banda nahi — wahan alert kisi ko nahi jayega.",
    hindi: "किसी सीढ़ी पर \"इन लोगों को\" चुना है पर कोई व्यक्ति नहीं — वहाँ अलर्ट किसी को नहीं जाएगा।",
  },
  'alerts.waTitle': {
    english: "WhatsApp and times",
    hinglish: "WhatsApp aur time",
    hindi: "WhatsApp और समय",
  },
  'alerts.fromNumber': {
    english: "WhatsApp number alerts are sent from",
    hinglish: "Alert kis WhatsApp number se jaye",
    hindi: "अलर्ट किस WhatsApp नंबर से जाए",
  },
  'alerts.orgDefault': {
    english: "Org default ({name})",
    hinglish: "Org ka default ({name})",
    hindi: "संस्था का डिफ़ॉल्ट ({name})",
  },
  'alerts.orgDefaultUnset': {
    english: "Org default (not set yet)",
    hinglish: "Org ka default (abhi set nahi)",
    hindi: "संस्था का डिफ़ॉल्ट (अभी सेट नहीं)",
  },
  'alerts.noNumber': {
    english: "No number is set — WhatsApp alerts won't go out, only the app bell.",
    hinglish: "Koi number set nahi — WhatsApp alerts nahi jayenge, sirf app ki bell.",
    hindi: "कोई नंबर सेट नहीं — WhatsApp अलर्ट नहीं जाएँगे, सिर्फ़ ऐप की घंटी।",
  },
  'alerts.morning': {
    english: "Morning list (everyone)",
    hinglish: "Subah ki list (sabko)",
    hindi: "सुबह की सूची (सबको)",
  },
  'alerts.evening': {
    english: "Evening summary (owner)",
    hinglish: "Shaam ka summary (owner)",
    hindi: "शाम का सारांश (मालिक)",
  },
  'alerts.maxPerDay': {
    english: "Max WhatsApp per person per day",
    hinglish: "Ek bande ko din mein max WhatsApp",
    hindi: "एक व्यक्ति को दिन में अधिकतम WhatsApp",
  },
  'alerts.newTaskBell': {
    english: "Bell on new work",
    hinglish: "Naya kaam aane pe bell",
    hindi: "नया काम आने पर घंटी",
  },
  'alerts.ladderOn': {
    english: "Late ladder on",
    hinglish: "Late ki seedhi chalu",
    hindi: "देरी की सीढ़ी चालू",
  },
  'alerts.exemptCap': {
    english: "Don't count toward the daily limit",
    hinglish: "Daily limit mein mat gino",
    hindi: "रोज़ की सीमा में न गिनें",
  },
  'alerts.exemptCapHint': {
    english: "These alerts go even when a person has hit the daily WhatsApp limit",
    hinglish: "Yeh alerts tab bhi jayenge jab kisi ki daily WhatsApp limit poori ho gayi ho",
    hindi: "ये अलर्ट तब भी जाएँगे जब किसी की रोज़ की WhatsApp सीमा पूरी हो गई हो",
  },
  'alerts.hereHint': {
    english: "Each switch works on its own here. Inherit = same as the group / org; On or Off = only for this, whatever the org says. Digest times and the daily limit are set for the whole org.",
    hinglish: "Yahan har switch alag chalta hai. Inherit = group / org jaisa; On ya Off = sirf iske liye, org kuch bhi kahe. Digest time aur daily limit poore org ke liye hain.",
    hindi: "यहाँ हर स्विच अलग चलता है। Inherit = ग्रुप / संगठन जैसा; On या Off = सिर्फ़ इसके लिए, संगठन कुछ भी कहे। डाइजेस्ट समय और रोज़ की सीमा पूरे संगठन के लिए हैं।",
  },
  'alerts.inherit': { english: "Inherit", hinglish: "Upar jaisa", hindi: "ऊपर जैसा" },
  'alerts.on': { english: "On", hinglish: "On", hindi: "चालू" },
  'alerts.off': { english: "Off", hinglish: "Off", hindi: "बंद" },
  'alerts.fromOrg': { english: "org", hinglish: "org", hindi: "संगठन" },
  'alerts.inheritsValue': {
    english: "Now {value} (from {from})",
    hinglish: "Abhi {value} ({from} se)",
    hindi: "अभी {value} ({from} से)",
  },
  'alerts.slipAlert': {
    english: "Help slip alert",
    hinglish: "Help slip alert",
    hindi: "हेल्प स्लिप अलर्ट",
  },
  'alerts.oldSlipTitle': {
    english: "Blocked (older help slips)",
    hinglish: "Atka hai (help slip)",
    hindi: "रुका है (पुरानी हेल्प स्लिप)",
  },
  'alerts.slipTo': {
    english: "Help slips go to (PC)",
    hinglish: "Help slip kisko jaye (PC)",
    hindi: "हेल्प स्लिप किसे जाए (PC)",
  },
  'alerts.slipToHint': {
    english: "If nobody is chosen it goes to the owner",
    hinglish: "Koi nahi chuna to owner ko jayegi",
    hindi: "कोई नहीं चुना तो मालिक को जाएगी",
  },
  'alerts.slipEscalateHours': {
    english: "Escalate if unanswered for (hours)",
    hinglish: "Kitne ghante mein jawab na aaye to aage",
    hindi: "कितने घंटे में जवाब न आए तो आगे",
  },
  'alerts.slipEscalateTo': {
    english: "Escalate to",
    hinglish: "Aage kisko",
    hindi: "आगे किसे",
  },
  'alerts.missingTitle': {
    english: "People without a WhatsApp number",
    hinglish: "Jinka WhatsApp number nahi hai",
    hindi: "जिनका WhatsApp नंबर नहीं है",
  },
  'alerts.allHaveNumbers': {
    english: "Everyone has a number.",
    hinglish: "Sabke number hain.",
    hindi: "सबके नंबर हैं।",
  },
  'alerts.missingHint': {
    english: "They won't get WhatsApp alerts (\"Number not available\"), only the app bell. Add numbers in Settings → Team.",
    hinglish: "Inko WhatsApp alert nahi jayega (\"Number not available\"), sirf app ki bell. Number Settings → Team mein bharo.",
    hindi: "इन्हें WhatsApp अलर्ट नहीं जाएगा (\"नंबर उपलब्ध नहीं\"), सिर्फ़ ऐप की घंटी। नंबर Settings → Team में भरें।",
  },

  // --- calendar settings -----------------------------------------------------
  'calendar.badLeave': {
    english: "For each leave, choose the person and valid dates (from ≤ to)",
    hinglish: "Chutti mein banda aur sahi tareekh (se ≤ tak) bharo",
    hindi: "छुट्टी में व्यक्ति और सही तारीख़ (से ≤ तक) भरें",
  },
  'calendar.reasons': {
    english: "Reasons",
    hinglish: "Reasons",
    hindi: "कारण",
  },
  'calendar.skipReasons': {
    english: "\"Not needed\" reasons",
    hinglish: "\"Zarurat nahi\" ke reasons",
    hindi: "\"ज़रूरत नहीं\" के कारण",
  },
  'calendar.blockReasons': {
    english: "\"Blocked\" reasons (older help slips)",
    hinglish: "\"Atka hai\" ke reasons",
    hindi: "\"रुका है\" के कारण",
  },
  'calendar.daysTitle': {
    english: "Working days and holidays",
    hinglish: "Kaam ke din aur chhutti",
    hindi: "कामकाजी दिन और छुट्टियाँ",
  },
  'calendar.daysHint': {
    english: "Deadlines count only working days.",
    hinglish: "Deadline sirf kaam ke dinon mein ginti hai.",
    hindi: "समय सीमा सिर्फ़ कामकाजी दिनों में गिनी जाती है।",
  },
  'calendar.holidays': {
    english: "Holidays",
    hinglish: "Holidays",
    hindi: "छुट्टियाँ",
  },
  'calendar.date': {
    english: "Date",
    hinglish: "Tareekh",
    hindi: "तारीख़",
  },
  'calendar.name': {
    english: "Name",
    hinglish: "Naam",
    hindi: "नाम",
  },
  'calendar.addHoliday': {
    english: "Add holiday",
    hinglish: "Holiday jodo",
    hindi: "छुट्टी जोड़ें",
  },
  'calendar.leaveTitle': {
    english: "Leave",
    hinglish: "Bande ki chutti",
    hindi: "व्यक्ति की छुट्टी",
  },
  'calendar.leaveHint': {
    english: "During leave their new work goes to the backup (or, without a backup, to the others on the list).",
    hinglish: "Chutti ke dinon mein uske naye kaam backup ko jayenge (backup na ho to list ke baaki logon ko).",
    hindi: "छुट्टी के दिनों में उसके नए काम बैकअप को जाएँगे (बैकअप न हो तो सूची के बाक़ी लोगों को)।",
  },
  'calendar.from': {
    english: "From",
    hinglish: "Se",
    hindi: "से",
  },
  'calendar.to': {
    english: "To",
    hinglish: "Tak",
    hindi: "तक",
  },
  'calendar.addLeave': {
    english: "Add leave",
    hinglish: "Chutti jodo",
    hindi: "छुट्टी जोड़ें",
  },

  // --- go-live ---------------------------------------------------------------
  'goLive.status.start': {
    english: "From the start",
    hinglish: "Shuru se",
    hindi: "शुरू से",
  },
  'goLive.status.continue': {
    english: "Mid-way",
    hinglish: "Beech mein",
    hindi: "बीच में",
  },
  'goLive.status.done': {
    english: "Completed",
    hinglish: "Poora hua",
    hindi: "पूरा हुआ",
  },
  'goLive.status.stopped': {
    english: "Moved out",
    hinglish: "Bahar gaya",
    hindi: "बाहर गया",
  },
  'goLive.status.split': {
    english: "Split into parts",
    hinglish: "Hisse bane",
    hindi: "हिस्से बने",
  },
  'goLive.status.stale': {
    english: "Old / quiet",
    hinglish: "Purana / chup",
    hindi: "पुराना / शांत",
  },
  'goLive.status.no_next': {
    english: "Next not decided",
    hinglish: "Agla tay nahi",
    hindi: "अगला तय नहीं",
  },
  'goLive.status.has_chain': {
    english: "Already running",
    hinglish: "Pehle se chal raha",
    hindi: "पहले से चल रहा",
  },
  'goLive.help.start': {
    english: "Only arrived, no form after it — the first step opens",
    hinglish: "Sirf aaya, aage koi form nahi — pehla step khulega",
    hindi: "सिर्फ़ आया, आगे कोई फ़ॉर्म नहीं — पहला चरण खुलेगा",
  },
  'goLive.help.continue': {
    english: "The next step opens from the last form filled",
    hinglish: "Aakhri form ke hisaab se agla step khulega",
    hindi: "आख़िरी फ़ॉर्म के हिसाब से अगला चरण खुलेगा",
  },
  'goLive.help.done': {
    english: "Already dispatched — no work",
    hinglish: "Dispatch ho chuka — koi kaam nahi",
    hindi: "भेजा जा चुका — कोई काम नहीं",
  },
  'goLive.help.stopped': {
    english: "The process ends here",
    hinglish: "Chain yahin band",
    hindi: "प्रक्रिया यहीं बंद",
  },
  'goLive.help.split': {
    english: "The parts run their own process",
    hinglish: "Hisson ki apni chain chalegi",
    hindi: "हिस्सों की अपनी प्रक्रिया चलेगी",
  },
  'goLive.help.stale': {
    english: "No entry for a long time — will be left out",
    hinglish: "Bahut din se koi entry nahi — chhoda jayega",
    hindi: "बहुत दिन से कोई एंट्री नहीं — छोड़ा जाएगा",
  },
  'goLive.help.no_next': {
    english: "No default in the rules — check the process",
    hinglish: "Rules mein default nahi — chain dekho",
    hindi: "नियमों में डिफ़ॉल्ट नहीं — प्रक्रिया देखें",
  },
  'goLive.help.has_chain': {
    english: "The app already follows this one",
    hinglish: "App pehle se ise follow kar raha hai",
    hindi: "ऐप पहले से इसे देख रहा है",
  },
  'goLive.done': {
    english: "Go-live done",
    hinglish: "Go-live ho gaya",
    hindi: "Go-live हो गया",
  },
  'goLive.created': {
    english: "Next task created for {n} items",
    hinglish: "{n} ka agla kaam ban gaya",
    hindi: "{n} का अगला काम बन गया",
  },
  'goLive.noChain': {
    english: "First create the process in the Process tab.",
    hinglish: "Pehle Chain tab mein chain banao.",
    hindi: "पहले प्रक्रिया टैब में प्रक्रिया बनाएँ।",
  },
  'goLive.title': {
    english: "Bring work already in progress into the app",
    hinglish: "Jo kaam chal raha hai use app mein lao",
    hindi: "जो काम चल रहा है उसे ऐप में लाएँ",
  },
  'goLive.intro': {
    english: "Each item's next step is worked out from its last filled form, with deadlines from today — nothing turns red on day one. Look at the report first, have it checked, untick what you don't want, then apply.",
    hinglish: "Har item ka aakhri bhara hua form dekh ke uska agla step banta hai, deadline aaj se — pehle din koi galat laal nahi. Pehle report dekho, check karwao, jo nahi chahiye uska tick hatao, phir apply.",
    hindi: "हर आइटम का आख़िरी भरा फ़ॉर्म देखकर उसका अगला चरण बनता है, समय सीमा आज से — पहले दिन कुछ ग़लत लाल नहीं। पहले रिपोर्ट देखें, जाँच करवाएँ, जो नहीं चाहिए उसका टिक हटाएँ, फिर लागू करें।",
  },
  'goLive.staleDays': {
    english: "Leave out if no entry for this many days",
    hinglish: "Itne din se koi entry nahi to chhodo",
    hindi: "इतने दिन से कोई एंट्री नहीं तो छोड़ें",
  },
  'goLive.staleDaysHint': {
    english: "Empty = take everything",
    hinglish: "Khaali = sab lo",
    hindi: "ख़ाली = सब लें",
  },
  'goLive.report': {
    english: "Build report",
    hinglish: "Report banao",
    hindi: "रिपोर्ट बनाएँ",
  },
  'goLive.apply': {
    english: "Apply ({n})",
    hinglish: "Apply ({n})",
    hindi: "लागू करें ({n})",
  },
  'goLive.afterApply': {
    english: "After applying, turn the process on in the Process tab and run Apply once more (for anything new that came in meanwhile).",
    hinglish: "Apply ke baad Chain tab mein chain chalu karo, aur ek baar phir Apply chalao (beech mein aaye naye ke liye).",
    hindi: "लागू करने के बाद प्रक्रिया टैब में प्रक्रिया चालू करें, और एक बार फिर लागू करें (बीच में आए नए के लिए)।",
  },
  'goLive.gaps': {
    english: "Gaps in the process",
    hinglish: "Chain mein kami",
    hindi: "प्रक्रिया में कमी",
  },
  'goLive.noPerson': {
    english: "No person: {list}",
    hinglish: "Banda nahi: {list}",
    hindi: "व्यक्ति नहीं: {list}",
  },
  'goLive.noForm': {
    english: "No form: {list}",
    hinglish: "Form nahi: {list}",
    hindi: "फ़ॉर्म नहीं: {list}",
  },
  'goLive.opensAt': {
    english: "Where work opens:",
    hinglish: "Kaunsa kaam kis step pe khulega:",
    hindi: "कौन-सा काम किस चरण पर खुलेगा:",
  },
  'goLive.filterOpens': {
    english: "Work that opens",
    hinglish: "Jinka kaam khulega",
    hindi: "जिनका काम खुलेगा",
  },
  'goLive.filterAll': {
    english: "All",
    hinglish: "Sab",
    hindi: "सब",
  },
  'goLive.colInclude': {
    english: "Include",
    hinglish: "Lena hai",
    hindi: "लेना है",
  },
  'goLive.colQuality': {
    english: "Quality",
    hinglish: "Quality",
    hindi: "क्वालिटी",
  },
  'goLive.colLastForm': {
    english: "Last form",
    hinglish: "Aakhri form",
    hindi: "आख़िरी फ़ॉर्म",
  },
  'goLive.colLastEntry': {
    english: "Last entry",
    hinglish: "Aakhri entry",
    hindi: "आख़िरी एंट्री",
  },
  'goLive.colNext': {
    english: "Next task",
    hinglish: "Agla kaam",
    hindi: "अगला काम",
  },
  'goLive.colState': {
    english: "State",
    hinglish: "Haal",
    hindi: "स्थिति",
  },
  'goLive.onlyArrived': {
    english: "Only arrived",
    hinglish: "Sirf aaya",
    hindi: "सिर्फ़ आया",
  },
  'goLive.confirmTitle': {
    english: "Apply go-live?",
    hinglish: "Go-live apply karein?",
    hindi: "Go-live लागू करें?",
  },
  'goLive.confirmText': {
    english: "The next task is created for {n} items, deadlines from today. Unticked ones ({excluded}) get no task. Running it again only adds new ones.",
    hinglish: "{n} ka agla kaam banega, deadline aaj se. Jinka tick hataya ({excluded}) unka kaam nahi banega. Dobara chalane pe sirf naye judte hain.",
    hindi: "{n} का अगला काम बनेगा, समय सीमा आज से। जिनका टिक हटाया ({excluded}) उनका काम नहीं बनेगा। दोबारा चलाने पर सिर्फ़ नए जुड़ते हैं।",
  },
  'goLive.confirmYes': {
    english: "Yes, apply",
    hinglish: "Haan, apply karo",
    hindi: "हाँ, लागू करें",
  },

  // --- process (chain) editor ------------------------------------------------
  'chain.slaFrom.prev': {
    english: "From when the previous step is done",
    hinglish: "Pichla step hone se",
    hindi: "पिछला चरण होने से",
  },
  'chain.slaFrom.start': {
    english: "From when the item arrives",
    hinglish: "Item aane se",
    hindi: "आइटम आने से",
  },
  'chain.slaFrom.step': {
    english: "After a specific step",
    hinglish: "Kisi khaas step ke baad",
    hindi: "किसी ख़ास चरण के बाद",
  },
  'chain.proof.form': {
    english: "Form must be filled",
    hinglish: "Form bharna zaroori",
    hindi: "फ़ॉर्म भरना ज़रूरी",
  },
  'chain.proof.photo': {
    english: "Form + photo required",
    hinglish: "Form + photo zaroori",
    hindi: "फ़ॉर्म + फ़ोटो ज़रूरी",
  },
  'chain.proof.none': {
    english: "Tick only (no form)",
    hinglish: "Sirf tick (form nahi)",
    hindi: "सिर्फ़ टिक (फ़ॉर्म नहीं)",
  },
  'chain.skip.allowed': {
    english: "Yes — as per Rules setup",
    hinglish: "Haan — Rules setup ke hisaab se",
    hindi: "हाँ — Rules setup के हिसाब से",
  },
  'chain.skip.confirm': {
    english: "PC's OK first; the process waits until then",
    hinglish: "Pehle PC ka OK, tab tak chain ruke",
    hindi: "पहले PC की मंज़ूरी, तब तक प्रक्रिया रुके",
  },
  'chain.skip.off': {
    english: "No — this step can't be skipped",
    hinglish: "Nahi — yeh step chhoot nahi sakta",
    hindi: "नहीं — यह चरण छूट नहीं सकता",
  },
  'chain.goEnd': {
    english: "Process complete",
    hinglish: "Chain poori",
    hindi: "प्रक्रिया पूरी",
  },
  'chain.goStop': {
    english: "Process stops here",
    hinglish: "Chain yahin ruke",
    hindi: "प्रक्रिया यहीं रुके",
  },
  'chain.rulesTitle': {
    english: "How the next step is decided (the first match from the top wins)",
    hinglish: "Agla step kaise tay ho (upar se pehla match jeetega)",
    hindi: "अगला चरण कैसे तय हो (ऊपर से पहला मेल जीतेगा)",
  },
  'chain.when': {
    english: "When",
    hinglish: "Jab",
    hindi: "जब",
  },
  'chain.whenDefault': {
    english: "Everything else (default)",
    hinglish: "Baaki sab (default)",
    hindi: "बाक़ी सब (डिफ़ॉल्ट)",
  },
  'chain.whenForm': {
    english: "This form was filled",
    hinglish: "Ye form bhara",
    hindi: "यह फ़ॉर्म भरा",
  },
  'chain.whenAnswer': {
    english: "This answer in the form",
    hinglish: "Form mein ye jawab",
    hindi: "फ़ॉर्म में यह जवाब",
  },
  'chain.form': {
    english: "Form",
    hinglish: "Form",
    hindi: "फ़ॉर्म",
  },
  'chain.moveTasksTo': {
    english: "Move its open tasks to",
    hinglish: "Iske khule kaam kis step pe jaayein",
    hindi: "इसके खुले काम किस चरण पर जाएँ",
  },
  'chain.moveTasksHint': {
    english: "Open tasks keep their deadline and go to the people of the chosen step",
    hinglish: "Khule kaam ki deadline wahi rahegi, kaam chune gaye step ke logon ko jaayega",
    hindi: "खुले काम की समय-सीमा वही रहेगी, काम चुने गए चरण के लोगों को जाएगा",
  },
  'chain.orphansTitle': {
    english: "Tasks on a deleted step — workers cannot open them",
    hinglish: "Delete hue step ke kaam — worker inhe khol nahi pa rahe",
    hindi: "हटाए गए चरण के काम — कर्मचारी इन्हें खोल नहीं पा रहे",
  },
  'chain.orphansRow': {
    english: "{n} open tasks on \"{step}\"",
    hinglish: "\"{step}\" pe {n} khule kaam",
    hindi: "\"{step}\" पर {n} खुले काम",
  },
  'chain.orphansMove': {
    english: "Move",
    hinglish: "Bhejo",
    hindi: "भेजें",
  },
  'chain.orphansMoved': {
    english: "{n} tasks moved",
    hinglish: "{n} kaam bhej diye",
    hindi: "{n} काम भेज दिए",
  },
  'chain.formUnlinked': {
    english: "This form is no longer linked to the step — pick another or delete this rule",
    hinglish: "Ye form ab step se juda nahi hai — doosra chuno ya ye rule hatao",
    hindi: "यह फ़ॉर्म अब इस चरण से जुड़ा नहीं है — दूसरा चुनें या यह नियम हटाएँ",
  },
  'chain.question': {
    english: "Question",
    hinglish: "Sawaal",
    hindi: "सवाल",
  },
  'chain.choose': {
    english: "Choose",
    hinglish: "Chuno",
    hindi: "चुनें",
  },
  'chain.noDropdown': {
    english: "This form has no dropdown question",
    hinglish: "Is form mein dropdown sawaal nahi",
    hindi: "इस फ़ॉर्म में ड्रॉपडाउन सवाल नहीं",
  },
  'chain.condition': {
    english: "Condition",
    hinglish: "Shart",
    hindi: "शर्त",
  },
  'chain.opEq': {
    english: "Equals",
    hinglish: "Barabar",
    hindi: "बराबर",
  },
  'chain.opIn': {
    english: "Any of these",
    hinglish: "Inme se koi",
    hindi: "इनमें से कोई",
  },
  'chain.opNeq': {
    english: "Not this",
    hinglish: "Ye nahi",
    hindi: "यह नहीं",
  },
  'chain.answer': {
    english: "Answer",
    hinglish: "Jawab",
    hindi: "जवाब",
  },
  'chain.then': {
    english: "Then next",
    hinglish: "To agla",
    hindi: "तो अगला",
  },
  'chain.up': {
    english: "Up",
    hinglish: "Upar",
    hindi: "ऊपर",
  },
  'chain.down': {
    english: "Down",
    hinglish: "Neeche",
    hindi: "नीचे",
  },
  'chain.addRule': {
    english: "Add rule",
    hinglish: "Rule jodo",
    hindi: "नियम जोड़ें",
  },
  'chain.noDefault': {
    english: "No default rule — if nothing matches, the item gets stuck here.",
    hinglish: "Default rule nahi hai — koi match na hua to yahin atak jayega.",
    hindi: "डिफ़ॉल्ट नियम नहीं है — कोई मेल न हुआ तो यहीं अटक जाएगा।",
  },
  'chain.stepSaved': {
    english: "{name} saved",
    hinglish: "{name} save ho gaya",
    hindi: "{name} सेव हो गया",
  },
  'chain.deleteConfirm': {
    english: "Delete the \"{name}\" step? If the work isn't needed, turning it off is better.",
    hinglish: "\"{name}\" step hatana hai? Agar kaam nahi chahiye to band (off) karna behtar hai.",
    hindi: "\"{name}\" चरण हटाना है? अगर काम नहीं चाहिए तो बंद करना बेहतर है।",
  },
  'chain.deleteFailed': {
    english: "Couldn't delete",
    hinglish: "Hata nahi saka",
    hindi: "हटा नहीं सका",
  },
  'chain.nobody': {
    english: "Nobody",
    hinglish: "Koi banda nahi",
    hindi: "कोई व्यक्ति नहीं",
  },
  'chain.nDays': {
    english: "{n} days",
    hinglish: "{n} din",
    hindi: "{n} दिन",
  },
  'chain.nForms': {
    english: "{n} form(s)",
    hinglish: "{n} form",
    hindi: "{n} फ़ॉर्म",
  },
  'chain.noForm': {
    english: "no form linked",
    hinglish: "form nahi juda",
    hindi: "फ़ॉर्म नहीं जुड़ा",
  },
  'chain.linkForm': {
    english: "Link a form",
    hinglish: "Form jodo",
    hindi: "फ़ॉर्म जोड़ें",
  },
  'chain.stepName': {
    english: "Step name",
    hinglish: "Step ka naam",
    hindi: "चरण का नाम",
  },
  'chain.stepOn': {
    english: "Step is on",
    hinglish: "Step chalu hai",
    hindi: "चरण चालू है",
  },
  'chain.formsLabel': {
    english: "Which form completes the step",
    hinglish: "Kaunsa form bharne se step poora ho",
    hindi: "कौन-सा फ़ॉर्म भरने से चरण पूरा हो",
  },
  'chain.formsHint': {
    english: "There can be two forms (e.g. two ways of doing the same step)",
    hinglish: "Do form ho sakte hain (ek hi step ke do tareeke)",
    hindi: "दो फ़ॉर्म हो सकते हैं (एक ही चरण के दो तरीक़े)",
  },
  'chain.whoDoes': {
    english: "Who does it",
    hinglish: "Kaun karega",
    hindi: "कौन करेगा",
  },
  'chain.modeAnyone': {
    english: "Open to everyone — first to fill",
    hinglish: "Sabko dikhe — jo pehle bhare",
    hindi: "सबको दिखे — जो पहले भरे",
  },
  'chain.modeLoad': {
    english: "Whoever has least work",
    hinglish: "Jiske paas kam kaam",
    hindi: "जिसके पास कम काम",
  },
  'chain.modeFixed': {
    english: "Always the same person",
    hinglish: "Hamesha ek hi",
    hindi: "हमेशा एक ही",
  },
  'chain.inDays': {
    english: "Within how many days",
    hinglish: "Kitne din mein",
    hindi: "कितने दिन में",
  },
  'chain.slaFromLabel': {
    english: "Count time from",
    hinglish: "Time kab se gine",
    hindi: "समय कब से गिनें",
  },
  'chain.afterSteps': {
    english: "After these steps",
    hinglish: "In steps ke baad se",
    hindi: "इन चरणों के बाद से",
  },
  'chain.skipLabel': {
    english: "Can \"Not required\" be used?",
    hinglish: "\"Not required\" daba sakte hain?",
    hindi: "\"ज़रूरी नहीं\" दबा सकते हैं?",
  },
  'chain.kitting': {
    english: "Preparation (ticked before the work)",
    hinglish: "Taiyari (kaam se pehle tick)",
    hindi: "तैयारी (काम से पहले टिक)",
  },
  'chain.kittingHint': {
    english: "Press Enter to add each item",
    hinglish: "Enter dabake ek-ek item jodo",
    hindi: "Enter दबाकर एक-एक आइटम जोड़ें",
  },
  'chain.deleteStep': {
    english: "Delete step",
    hinglish: "Step hatao",
    hindi: "चरण हटाएँ",
  },
  'chain.newStep': {
    english: "New step",
    hinglish: "Naya step",
    hindi: "नया चरण",
  },
  'chain.stepNamePlaceholder': {
    english: "e.g. Edge polish",
    hinglish: "Jaise: Edge polish",
    hindi: "जैसे: Edge polish",
  },
  'chain.internalName': {
    english: "Internal name: {key} (used in the rules)",
    hinglish: "Andar ka naam: {key} (rules mein yahi use hota hai)",
    hindi: "अंदरूनी नाम: {key} (नियमों में यही इस्तेमाल होता है)",
  },
  'chain.newStepHint': {
    english: "After creating it, open the step to set the form, people and routing, and link it from the previous step's rule.",
    hinglish: "Banne ke baad step kholke form, bande aur routing set karo, aur pichle step ke rule mein isse jodo.",
    hindi: "बनने के बाद चरण खोलकर फ़ॉर्म, लोग और रूटिंग सेट करें, और पिछले चरण के नियम में इसे जोड़ें।",
  },
  'chain.addStep': {
    english: "Add step",
    hinglish: "Step jodo",
    hindi: "चरण जोड़ें",
  },
  'chain.seedDone': {
    english: "Production process created (off for now)",
    hinglish: "Production chain ban gayi (abhi band hai)",
    hindi: "प्रोडक्शन प्रक्रिया बन गई (अभी बंद है)",
  },
  'chain.seedFailed': {
    english: "Process not created",
    hinglish: "Chain nahi bani",
    hindi: "प्रक्रिया नहीं बनी",
  },
  'chain.seedIntro': {
    english: "A sample production process can be created from the spec. Look at the report first: which forms and people were found, what is missing. It is created switched off — turn it on only after checking everything.",
    hinglish: "Spec ke hisaab se ek sample production chain ban sakti hai. Pehle report dekho: kaunsa form aur kaunsa banda mila, kya missing hai. Chain band halat mein banegi — sab check karke hi chalu karna.",
    hindi: "स्पेक के हिसाब से एक नमूना प्रोडक्शन प्रक्रिया बन सकती है। पहले रिपोर्ट देखें: कौन-सा फ़ॉर्म और कौन-सा व्यक्ति मिला, क्या कम है। प्रक्रिया बंद हालत में बनेगी — सब जाँचकर ही चालू करें।",
  },
  'chain.seedReport': {
    english: "See the report first",
    hinglish: "Pehle report dekho",
    hindi: "पहले रिपोर्ट देखें",
  },
  'chain.seedCreate': {
    english: "Create the process",
    hinglish: "Chain banao",
    hindi: "प्रक्रिया बनाएँ",
  },
  'chain.startForm': {
    english: "Start form: {name}",
    hinglish: "Start form: {name}",
    hindi: "शुरुआती फ़ॉर्म: {name}",
  },
  'chain.seedWarnings': {
    english: "{n} things to set later",
    hinglish: "{n} cheezein baad mein set karni hongi",
    hindi: "{n} चीज़ें बाद में सेट करनी होंगी",
  },
  'chain.seedAllFound': {
    english: "All forms and people were found.",
    hinglish: "Sab forms aur bande mil gaye.",
    hindi: "सारे फ़ॉर्म और लोग मिल गए।",
  },
  'chain.pick': {
    english: "Chain",
    hinglish: "Chain",
    hindi: "चेन",
  },
  'chain.new': {
    english: "New chain",
    hinglish: "Nayi chain",
    hindi: "नई चेन",
  },
  'chain.newTitle': {
    english: "Make a new chain",
    hinglish: "Nayi chain banao",
    hindi: "नई चेन बनाएँ",
  },
  'chain.newIntro': {
    english: "A chain is a set of forms that follows one item (an order, a job, a block) from start to end. Make as many chains as you need — each with its own forms, people and timings.",
    hinglish: "Chain kuch forms ka set hai jo ek item (order, job, block) ko shuru se ant tak follow karta hai. Jitni chahiye utni chains banao — har chain ke apne forms, log aur timing.",
    hindi: "चेन कुछ फ़ॉर्म का सेट है जो एक आइटम (ऑर्डर, जॉब, ब्लॉक) को शुरू से अंत तक फ़ॉलो करता है। जितनी चाहिए उतनी चेन बनाएँ — हर चेन के अपने फ़ॉर्म, लोग और समय।",
  },
  'chain.name': {
    english: "Chain name",
    hinglish: "Chain ka naam",
    hindi: "चेन का नाम",
  },
  'chain.namePlaceholder': {
    english: "e.g. Dispatch, Service job, Sampling",
    hinglish: "jaise Dispatch, Service job, Sampling",
    hindi: "जैसे Dispatch, Service job, Sampling",
  },
  'chain.create': {
    english: "Create chain",
    hinglish: "Chain banao",
    hindi: "चेन बनाएँ",
  },
  'chain.created': {
    english: "Chain created — it is off. Add its steps, then switch it on.",
    hinglish: "Chain ban gayi — abhi band hai. Steps jodo, phir chalu karo.",
    hindi: "चेन बन गई — अभी बंद है। स्टेप जोड़ें, फिर चालू करें।",
  },
  'chain.offBadge': {
    english: "Off",
    hinglish: "Band",
    hindi: "बंद",
  },
  'chain.groups': {
    english: "Groups",
    hinglish: "Groups",
    hindi: "ग्रुप",
  },
  'chain.groupsHint': {
    english: "Your own groups — department, plant, branch, anything",
    hinglish: "Aapke apne groups — department, plant, branch, kuch bhi",
    hindi: "आपके अपने ग्रुप — विभाग, प्लांट, ब्रांच, कुछ भी",
  },
  'chain.itemField': {
    english: "Item number question",
    hinglish: "Item number wala sawaal",
    hindi: "आइटम नंबर वाला सवाल",
  },
  'chain.itemFieldHint': {
    english: "The start-form question that names each item. Step forms find their item through a lookup into the start form, or a question with this same key.",
    hinglish: "Start form ka wo sawaal jo har item ka naam/number batata hai. Step forms apna item start form ke lookup se, ya isi key wale sawaal se pehchante hain.",
    hindi: "स्टार्ट फ़ॉर्म का वह सवाल जो हर आइटम का नाम/नंबर बताता है। स्टेप फ़ॉर्म अपना आइटम स्टार्ट फ़ॉर्म के लुकअप से, या इसी key वाले सवाल से पहचानते हैं।",
  },
  'chain.deleteChain': {
    english: "Delete chain",
    hinglish: "Chain delete karo",
    hindi: "चेन हटाएँ",
  },
  'chain.deleteChainConfirm': {
    english: "Delete chain \"{name}\"? Its history stays.",
    hinglish: "Chain \"{name}\" delete karein? Purana record rahega.",
    hindi: "चेन \"{name}\" हटाएँ? पुराना रिकॉर्ड रहेगा।",
  },
  'chain.deleteOffFirst': {
    english: "Switch the chain off to delete it",
    hinglish: "Delete karne ke liye pehle chain band karo",
    hindi: "हटाने के लिए पहले चेन बंद करें",
  },
  'chain.chainDeleted': {
    english: "Chain deleted",
    hinglish: "Chain delete ho gayi",
    hindi: "चेन हटा दी गई",
  },
  'chain.unlinkedTitle': {
    english: "{n} forms cannot tell which item they are for",
    hinglish: "{n} forms ko pata nahi chalega ki wo kis item ke hain",
    hindi: "{n} फ़ॉर्म को पता नहीं चलेगा कि वे किस आइटम के हैं",
  },
  'chain.unlinkedHint': {
    english: "Entries on these forms will not move the chain. Add a lookup to the start form, or a question with the item number key.",
    hinglish: "In forms ki entry se chain aage nahi badhegi. Inme start form ka lookup jodo, ya item number wali key ka sawaal.",
    hindi: "इन फ़ॉर्म की एंट्री से चेन आगे नहीं बढ़ेगी। इनमें स्टार्ट फ़ॉर्म का लुकअप जोड़ें, या आइटम नंबर वाली key का सवाल।",
  },
  'chain.noGroup': {
    english: "No group",
    hinglish: "Bina group",
    hindi: "बिना ग्रुप",
  },
  'chain.how1': {
    english: "Make the forms for each step in Operations → Forms (who fills what, with photos if needed).",
    hinglish: "Har step ka form Operations → Forms mein banao (kaun kya bharega, zarurat ho to photo).",
    hindi: "हर स्टेप का फ़ॉर्म Operations → Forms में बनाएँ (कौन क्या भरेगा, ज़रूरत हो तो फ़ोटो)।",
  },
  'chain.how2': {
    english: "New chain: give it a name, say what it follows (Order, Job, Block…) and pick the form that starts it.",
    hinglish: "New chain: naam do, batao kya follow karti hai (Order, Job, Block…) aur shuru karne wala form chuno.",
    hindi: "नई चेन: नाम दें, बताएँ क्या फ़ॉलो करती है (Order, Job, Block…) और शुरू करने वाला फ़ॉर्म चुनें।",
  },
  'chain.how3': {
    english: "Add the steps in order: the form, who does it (one or many people) and how many days it may take.",
    hinglish: "Steps order mein jodo: form, kaun karega (ek ya kai log) aur kitne din lag sakte hain.",
    hindi: "स्टेप क्रम से जोड़ें: फ़ॉर्म, कौन करेगा (एक या कई लोग) और कितने दिन लग सकते हैं।",
  },
  'chain.how4': {
    english: "Check everything, then switch the chain on. Each form submit closes a step and opens the next.",
    hinglish: "Sab check karo, phir chain ON karo. Har form submit ek step band karke agla kholta hai.",
    hindi: "सब जाँचें, फिर चेन चालू करें। हर फ़ॉर्म सबमिट एक स्टेप बंद करके अगला खोलता है।",
  },
  'chain.goForms': {
    english: "Go to Forms",
    hinglish: "Forms pe jao",
    hindi: "Forms पर जाएँ",
  },
  'chain.orSeed': {
    english: "Or start from the Production sample",
    hinglish: "Ya Production sample se shuru karo",
    hindi: "या Production सैंपल से शुरू करें",
  },
  'settings.tabGroups': {
    english: "Groups",
    hinglish: "Groups",
    hindi: "ग्रुप",
  },
  'groups.intro': {
    english: "Sort chains and checklists your own way — by department, plant, branch, customer or anything else. One chain or checklist can be in several groups.",
    hinglish: "Chains aur checklists ko apne tareeke se baanto — department, plant, branch, customer, kuch bhi. Ek chain ya checklist kai groups mein ho sakti hai.",
    hindi: "चेन और चेकलिस्ट को अपने तरीके से बाँटें — विभाग, प्लांट, ब्रांच, ग्राहक, कुछ भी। एक चेन या चेकलिस्ट कई ग्रुप में हो सकती है।",
  },
  'groups.add': {
    english: "Add group",
    hinglish: "Group jodo",
    hindi: "ग्रुप जोड़ें",
  },
  'groups.name': {
    english: "Group name",
    hinglish: "Group ka naam",
    hindi: "ग्रुप का नाम",
  },
  'groups.namePlaceholder': {
    english: "e.g. Plant 2, Export, Accounts",
    hinglish: "jaise Plant 2, Export, Accounts",
    hindi: "जैसे Plant 2, Export, Accounts",
  },
  'groups.parent': {
    english: "Inside group",
    hinglish: "Kis group ke andar",
    hindi: "किस ग्रुप के अंदर",
  },
  'groups.parentNone': {
    english: "Top level",
    hinglish: "Sabse upar",
    hindi: "सबसे ऊपर",
  },
  'groups.color': {
    english: "Colour",
    hinglish: "Rang",
    hindi: "रंग",
  },
  'groups.counts': {
    english: "{chains} chains · {checklists} checklists",
    hinglish: "{chains} chains · {checklists} checklists",
    hindi: "{chains} चेन · {checklists} चेकलिस्ट",
  },
  'groups.empty': {
    english: "No groups yet. Add one to sort your chains and checklists.",
    hinglish: "Abhi koi group nahi. Chains aur checklists baantne ke liye group jodo.",
    hindi: "अभी कोई ग्रुप नहीं। चेन और चेकलिस्ट बाँटने के लिए ग्रुप जोड़ें।",
  },
  'groups.deleteConfirm': {
    english: "Delete group \"{name}\"? No work is deleted — it is only taken out of this group.",
    hinglish: "Group \"{name}\" delete karein? Koi kaam delete nahi hoga — bas is group se hat jaayega.",
    hindi: "ग्रुप \"{name}\" हटाएँ? कोई काम नहीं हटेगा — बस इस ग्रुप से हट जाएगा।",
  },
  'groups.deleted': {
    english: "Group deleted",
    hinglish: "Group delete ho gaya",
    hindi: "ग्रुप हटा दिया गया",
  },
  'groups.filterAll': {
    english: "All groups",
    hinglish: "Sab groups",
    hindi: "सभी ग्रुप",
  },
  'chain.loading': {
    english: "Loading…",
    hinglish: "Load ho raha hai…",
    hindi: "लोड हो रहा है…",
  },
  'chain.nSteps': {
    english: "{n} steps",
    hinglish: "{n} steps",
    hindi: "{n} चरण",
  },
  'chain.activeNote': {
    english: "on — every form creates the next task",
    hinglish: "chalu hai — har form se agla kaam ban raha hai",
    hindi: "चालू है — हर फ़ॉर्म से अगला काम बन रहा है",
  },
  'chain.inactiveNote': {
    english: "off — no new tasks are being created",
    hinglish: "band hai — koi naya kaam nahi ban raha",
    hindi: "बंद है — कोई नया काम नहीं बन रहा",
  },
  'chain.activateConfirm': {
    english: "Turn the process on? First create work for existing items from the Go-live tab, or only new items will show.",
    hinglish: "Chain chalu karni hai? Pehle Go-live tab se purane kaam bana lo, warna sirf naye hi dikhenge.",
    hindi: "प्रक्रिया चालू करनी है? पहले Go-live टैब से पुराने काम बना लें, वरना सिर्फ़ नए ही दिखेंगे।",
  },
  'chain.startFormLabel': {
    english: "Form that starts the process (each new entry = a new item)",
    hinglish: "Chain kis form se shuru ho (har nayi entry = naya item)",
    hindi: "प्रक्रिया किस फ़ॉर्म से शुरू हो (हर नई एंट्री = नया आइटम)",
  },
  'chain.infoFields': {
    english: "Information shown on the task",
    hinglish: "Task pe kaunsi jaankari dikhe",
    hindi: "काम पर कौन-सी जानकारी दिखे",
  },
  'chain.addNewStep': {
    english: "Add a new step",
    hinglish: "Naya step jodo",
    hindi: "नया चरण जोड़ें",
  },
  'chain.altKeyFields': {
    english: "Other numbers that name an item",
    hinglish: "Item ke doosre number",
    hindi: "आइटम के दूसरे नंबर",
  },
  'chain.altKeyFieldsHint': {
    english: "Start-form questions (e.g. a PI number) that also find an item when someone writes them in a WhatsApp group",
    hinglish: "Start form ke sawaal (jaise PI number) jinse WhatsApp group mein likhne pe bhi item mil jaaye",
    hindi: "स्टार्ट फ़ॉर्म के सवाल (जैसे PI नंबर) जिनसे WhatsApp ग्रुप में लिखने पर भी आइटम मिल जाए",
  },
  'chain.referencePattern': {
    english: "Item number pattern (optional)",
    hinglish: "Item number ka pattern (optional)",
    hindi: "आइटम नंबर का पैटर्न (वैकल्पिक)",
  },
  'chain.referencePatternHint': {
    english: "A regular expression that finds the item number in a message. Empty = any word with a digit.",
    hinglish: "Regular expression jo message mein item number dhoondhe. Khali = koi bhi shabd jisme ank ho.",
    hindi: "रेगुलर एक्सप्रेशन जो संदेश में आइटम नंबर ढूँढे। खाली = कोई भी शब्द जिसमें अंक हो।",
  },
  'chain.referencePatternBad': {
    english: "Not a valid pattern",
    hinglish: "Pattern sahi nahi hai",
    hindi: "पैटर्न सही नहीं है",
  },
  'chain.subjectLabel': {
    english: "Name for one item",
    hinglish: "Ek item ka naam",
    hindi: "एक आइटम का नाम",
  },
  'chain.subjectHint': {
    english: "Shown on screens like \"Block B-2041\"",
    hinglish: "Screens pe \"Block B-2041\" jaisa dikhega",
    hindi: "स्क्रीन पर \"Block B-2041\" जैसा दिखेगा",
  },
  'chain.subjectPlaceholder': {
    english: "e.g. Block, Order, Job",
    hinglish: "jaise Block, Order, Job",
    hindi: "जैसे Block, Order, Job",
  },

  // --- navigation ------------------------------------------------------------
  'nav.myWork': {
    english: "My Work",
    hinglish: "Mera kaam",
    hindi: "मेरा काम",
  },
  'nav.followUp': {
    english: "PC follow-up",
    hinglish: "PC follow-up",
    hindi: "PC फ़ॉलो-अप",
  },
  'nav.checklists': {
    english: "Checklist Master",
    hinglish: "Checklist Master",
    hindi: "चेकलिस्ट मास्टर",
  },

  // --- interactive operations (§10) ----------------------------------------
  'peek.doer': {
    english: "Doer",
    hinglish: "Kaam karne wala",
    hindi: "काम करने वाला",
  },
  'peek.givenBy': {
    english: "Given by",
    hinglish: "Kisne diya",
    hindi: "किसने दिया",
  },
  'peek.givenOn': {
    english: "Given on",
    hinglish: "Kab diya",
    hindi: "कब दिया",
  },
  'peek.due': {
    english: "Due",
    hinglish: "Kab tak",
    hindi: "कब तक",
  },
  'peek.firstDue': {
    english: "First date {date}",
    hinglish: "Pehli date {date}",
    hindi: "पहली तारीख़ {date}",
  },
  'peek.doneOn': {
    english: "Done on",
    hinglish: "Kab hua",
    hindi: "कब हुआ",
  },
  'person.talkTitle': {
    english: "What to tell them",
    hinglish: "Inko kya bolna hai",
    hindi: "इन्हें क्या बोलना है",
  },
  'person.talkDefault': {
    english: "{name}, you have {late} late and {today} due today.\nFinish the late ones first:\n{lateList}\nDue today:\n{todayList}\nIf it is done, fill the form in the app now. Today's target: at least {target}. If you are stuck, raise a Help Slip.",
    hinglish: "{name}, aapke {late} kaam late hain aur {today} aaj ke hain.\nPehle ye late kaam khatam karo:\n{lateList}\nAaj ke:\n{todayList}\nKaam ho gaya ho to abhi app mein form bharo. Aaj ka target: kam se kam {target}. Kahin atke ho to Help Slip daalo.",
    hindi: "{name}, आपके {late} काम देर से हैं और {today} आज के हैं।\nपहले ये देर वाले काम खत्म करो:\n{lateList}\nआज के:\n{todayList}\nकाम हो गया हो तो अभी ऐप में फ़ॉर्म भरो। आज का लक्ष्य: कम से कम {target}। कहीं अटके हो तो Help Slip डालो।",
  },
  'person.copy': {
    english: "Copy message",
    hinglish: "Message copy karo",
    hindi: "मैसेज कॉपी करें",
  },
  'person.copied': {
    english: "✓ Copied",
    hinglish: "✓ Copy ho gaya",
    hindi: "✓ कॉपी हो गया",
  },
  'person.remindNow': {
    english: "Send late reminder (WhatsApp)",
    hinglish: "Late reminder bhejo (WhatsApp)",
    hindi: "देरी की याद भेजें (WhatsApp)",
  },
  'person.reminded': {
    english: "Reminder sent",
    hinglish: "Reminder bhej diya",
    hindi: "याद भेज दी",
  },
  'mi.estimate': {
    english: "estimate {value}",
    hinglish: "andaza {value}",
    hindi: "अंदाज़ा {value}",
  },
  'peek.howTo': {
    english: "How to do this step",
    hinglish: "Ye step kaise karna hai",
    hindi: "यह चरण कैसे करना है",
  },
  'peek.proof': {
    english: "Proof",
    hinglish: "Proof",
    hindi: "प्रमाण",
  },
  'peek.proofNone': {
    english: "Not needed",
    hinglish: "Zaroorat nahi",
    hindi: "ज़रूरत नहीं",
  },
  'peek.openBlock': {
    english: "Open journey",
    hinglish: "Safar dekho",
    hindi: "सफ़र देखें",
  },
  'peek.openWork': {
    english: "All their work",
    hinglish: "Unka saara kaam",
    hindi: "उनका सारा काम",
  },
  'peek.shared': {
    english: "Open to everyone: {names}",
    hinglish: "Sabko dikhe: {names}",
    hindi: "सबको दिखे: {names}",
  },
  'peek.statusOpen': {
    english: "Open",
    hinglish: "Baaki",
    hindi: "बाक़ी",
  },
  'peek.statusDone': {
    english: "Done",
    hinglish: "Ho gaya",
    hindi: "हो गया",
  },
  'peek.statusSkipped': {
    english: "Skipped",
    hinglish: "Skip hua",
    hindi: "छोड़ा गया",
  },
  'peek.actions': {
    english: "What to do",
    hinglish: "Kya karein",
    hindi: "क्या करें",
  },
  'peek.giveTo': {
    english: "Give to someone else",
    hinglish: "Kisi aur ko do",
    hindi: "किसी और को दें",
  },
  'peek.giveToLabel': {
    english: "New doer",
    hinglish: "Naya kaam karne wala",
    hindi: "नया काम करने वाला",
  },
  'peek.giveToNote': {
    english: "Note (optional)",
    hinglish: "Note (zaroori nahi)",
    hindi: "नोट (ज़रूरी नहीं)",
  },
  'peek.given': {
    english: "Given to {name}",
    hinglish: "{name} ko de diya",
    hindi: "{name} को दे दिया",
  },
  'peek.edit': {
    english: "Change",
    hinglish: "Badlo",
    hindi: "बदलें",
  },
  'peek.titleLabel': {
    english: "What to do",
    hinglish: "Kya karna hai",
    hindi: "क्या करना है",
  },
  'peek.descLabel': {
    english: "Detail",
    hinglish: "Detail",
    hindi: "विवरण",
  },
  'peek.cancelTask': {
    english: "Cancel this task",
    hinglish: "Yeh kaam cancel karo",
    hindi: "यह काम रद्द करें",
  },
  'peek.cancelConfirm': {
    english: "It leaves {name}'s list and does not count in anyone's score.",
    hinglish: "Yeh {name} ki list se hat jayega aur kisi ke score mein nahi gina jayega.",
    hindi: "यह {name} की सूची से हट जाएगा और किसी के स्कोर में नहीं गिना जाएगा।",
  },
  'peek.reasonLabel': {
    english: "Why (the doer sees it)",
    hinglish: "Kyun (doer ko dikhega)",
    hindi: "क्यों (करने वाले को दिखेगा)",
  },
  'peek.cancelled': {
    english: "Task cancelled",
    hinglish: "Kaam cancel ho gaya",
    hindi: "काम रद्द हो गया",
  },
  'peek.changed': {
    english: "Changes saved",
    hinglish: "Badlav save ho gaya",
    hindi: "बदलाव सेव हो गया",
  },
  'peek.whatsappToo': {
    english: "Also send on WhatsApp",
    hinglish: "WhatsApp par bhi bhejo",
    hindi: "WhatsApp पर भी भेजें",
  },
  'peek.remind': {
    english: "Remind on WhatsApp",
    hinglish: "WhatsApp par yaad dilao",
    hindi: "WhatsApp पर याद दिलाएँ",
  },
  'peek.nrTitle': {
    english: "Asked: not required",
    hinglish: "Not required maanga hai",
    hindi: "\"ज़रूरी नहीं\" माँगा गया",
  },
  'peek.slipTitle': {
    english: "Help slip — waiting for an answer",
    hinglish: "Help slip — jawab baaki",
    hindi: "हेल्प स्लिप — जवाब बाक़ी",
  },
  'peek.slipFor': {
    english: "Raised by {by} · for {names}",
    hinglish: "{by} ne uthaya · {names} ke liye",
    hindi: "{by} ने उठाई · {names} के लिए",
  },
  'peek.history': {
    english: "History",
    hinglish: "Kya-kya hua",
    hindi: "इतिहास",
  },
  'peek.noHistory': {
    english: "Nothing yet",
    hinglish: "Abhi kuch nahi",
    hindi: "अभी कुछ नहीं",
  },
  'peek.moved': {
    english: "{from} → {to}",
    hinglish: "{from} → {to}",
    hindi: "{from} → {to}",
  },
  'peek.sameDoer': {
    english: "Choose someone else",
    hinglish: "Kisi aur ko chuno",
    hindi: "किसी और को चुनें",
  },
  'history.created': {
    english: "Given",
    hinglish: "Diya gaya",
    hindi: "दिया गया",
  },
  'history.done': {
    english: "Done",
    hinglish: "Ho gaya",
    hindi: "हो गया",
  },
  'history.skipped': {
    english: "Skipped",
    hinglish: "Skip hua",
    hindi: "छोड़ा गया",
  },
  'history.auto_skipped': {
    english: "Skipped by the rules",
    hinglish: "Niyam se skip hua",
    hindi: "नियम से छोड़ा गया",
  },
  'history.blocked': {
    english: "Stuck",
    hinglish: "Atka",
    hindi: "अटका",
  },
  'history.unblocked': {
    english: "Moving again",
    hinglish: "Phir chalu",
    hindi: "फिर चालू",
  },
  'history.reassigned': {
    english: "Given to someone else",
    hinglish: "Kisi aur ko diya",
    hindi: "किसी और को दिया",
  },
  'history.escalated': {
    english: "Late — sent up",
    hinglish: "Late — upar bheja",
    hindi: "देरी — ऊपर भेजा",
  },
  'history.reminded': {
    english: "Reminder sent",
    hinglish: "Yaad dilaya",
    hindi: "याद दिलाया",
  },
  'history.notify_skipped_no_phone': {
    english: "Not sent — no number",
    hinglish: "Nahi gaya — number nahi",
    hindi: "नहीं गया — नंबर नहीं",
  },
  'history.notify_skipped': {
    english: "WhatsApp not sent",
    hinglish: "WhatsApp nahi gaya",
    hindi: "WhatsApp नहीं गया",
  },
  'history.reopened': {
    english: "Opened again",
    hinglish: "Phir khula",
    hindi: "फिर खुला",
  },
  'history.instance_started': {
    english: "Started",
    hinglish: "Shuru hua",
    hindi: "शुरू हुआ",
  },
  'history.instance_ended': {
    english: "Finished",
    hinglish: "Khatam hua",
    hindi: "ख़त्म हुआ",
  },
  'history.form_logged': {
    english: "Form filled",
    hinglish: "Form bhara",
    hindi: "फ़ॉर्म भरा",
  },
  'history.not_required': {
    english: "Asked: not required",
    hinglish: "Not required maanga",
    hindi: "\"ज़रूरी नहीं\" माँगा",
  },
  'history.not_required_approved': {
    english: "Not required — OK",
    hinglish: "Not required — OK",
    hindi: "\"ज़रूरी नहीं\" — मंज़ूर",
  },
  'history.not_required_rejected': {
    english: "Not required — sent back",
    hinglish: "Not required — wapas bheja",
    hindi: "\"ज़रूरी नहीं\" — वापस भेजा",
  },
  'history.not_required_escalated': {
    english: "Not required — sent up",
    hinglish: "Not required — upar bheja",
    hindi: "\"ज़रूरी नहीं\" — ऊपर भेजा",
  },
  'history.due_changed': {
    english: "Date moved",
    hinglish: "Date badli",
    hindi: "तारीख़ बदली",
  },
  'history.promised': {
    english: "Promised a time",
    hinglish: "Time ka wada",
    hindi: "समय का वादा",
  },
  'history.edited': {
    english: "Changed",
    hinglish: "Badla",
    hindi: "बदला",
  },
  'history.cancelled': {
    english: "Cancelled",
    hinglish: "Cancel hua",
    hindi: "रद्द हुआ",
  },
  'history.other': {
    english: "Update",
    hinglish: "Update",
    hindi: "अपडेट",
  },
  'history.by': {
    english: "by {name}",
    hinglish: "{name} ne",
    hindi: "{name} ने",
  },
  'remind.button': {
    english: "Remind everyone late",
    hinglish: "Sab late walon ko yaad dilao",
    hindi: "सब देर वालों को याद दिलाएँ",
  },
  'remind.title': {
    english: "Remind on WhatsApp",
    hinglish: "WhatsApp par yaad dilao",
    hindi: "WhatsApp पर याद दिलाएँ",
  },
  'remind.intro': {
    english: "Each person gets one message with their late work, in their own language.",
    hinglish: "Har vyakti ko ek message — unke late kaam, unki apni bhasha mein.",
    hindi: "हर व्यक्ति को एक संदेश — उनके देर वाले काम, उनकी अपनी भाषा में।",
  },
  'remind.nobody': {
    english: "Nobody is late.",
    hinglish: "Koi late nahi.",
    hindi: "कोई देर से नहीं।",
  },
  'remind.nLate': {
    english: "{n} late",
    hinglish: "{n} late",
    hindi: "{n} देर से",
  },
  'remind.wa.ready': {
    english: "WhatsApp ✓",
    hinglish: "WhatsApp ✓",
    hindi: "WhatsApp ✓",
  },
  'remind.wa.queued': {
    english: "Sent",
    hinglish: "Bhej diya",
    hindi: "भेज दिया",
  },
  'remind.wa.no_phone': {
    english: "No number — bell only",
    hinglish: "Number nahi — sirf bell",
    hindi: "नंबर नहीं — सिर्फ़ घंटी",
  },
  'remind.wa.no_notifier': {
    english: "No WhatsApp number set — bell only",
    hinglish: "WhatsApp number set nahi — sirf bell",
    hindi: "WhatsApp नंबर सेट नहीं — सिर्फ़ घंटी",
  },
  'remind.wa.daily_cap': {
    english: "Daily limit reached — bell only",
    hinglish: "Aaj ki limit poori — sirf bell",
    hindi: "आज की सीमा पूरी — सिर्फ़ घंटी",
  },
  'remind.wa.test_mode': {
    english: "Test mode — bell only",
    hinglish: "Test mode — sirf bell",
    hindi: "टेस्ट मोड — सिर्फ़ घंटी",
  },
  'remind.wa.failed': {
    english: "WhatsApp failed",
    hinglish: "WhatsApp nahi gaya",
    hindi: "WhatsApp नहीं गया",
  },
  'remind.shared': {
    english: "{n} tasks open to everyone are not included.",
    hinglish: "{n} sabko-dikhne wale kaam shaamil nahi.",
    hindi: "सबको दिखने वाले {n} काम शामिल नहीं।",
  },
  'remind.send': {
    english: "Send to {n}",
    hinglish: "{n} ko bhejo",
    hindi: "{n} को भेजें",
  },
  'remind.sentToast': {
    english: "Reminder sent to {n} people",
    hinglish: "{n} logon ko yaad dilaya",
    hindi: "{n} लोगों को याद दिलाया",
  },
  'followUp.showAll': {
    english: "Show all",
    hinglish: "Sab dikhao",
    hindi: "सब दिखाएँ",
  },
  'followUp.slipsTitle': {
    english: "Help slips waiting",
    hinglish: "Help slips — jawab baaki",
    hindi: "हेल्प स्लिप — जवाब बाक़ी",
  },
  'followUp.noSlips': {
    english: "No help slip is waiting.",
    hinglish: "Koi help slip baaki nahi.",
    hindi: "कोई हेल्प स्लिप बाक़ी नहीं।",
  },
  'followUp.slipLine': {
    english: "{by} · for {solvers} · waiting {waiting}",
    hinglish: "{by} · {solvers} ke liye · {waiting} se",
    hindi: "{by} · {solvers} के लिए · {waiting} से",
  },
  'followUp.noNr': {
    english: "Nothing is waiting.",
    hinglish: "Kuch baaki nahi.",
    hindi: "कुछ बाक़ी नहीं।",
  },
  'followUp.register': {
    english: "Full register",
    hinglish: "Poora register",
    hindi: "पूरा रजिस्टर",
  },
  'followUp.filterAll': {
    english: "All",
    hinglish: "Sab",
    hindi: "सभी",
  },
  'followUp.filterDone': {
    english: "Done",
    hinglish: "Hue",
    hindi: "हुए",
  },
  'followUp.everyone': {
    english: "Everyone",
    hinglish: "Sab log",
    hindi: "सभी लोग",
  },
  'followUp.onlyBlocked': {
    english: "Only stuck",
    hinglish: "Sirf atke",
    hindi: "सिर्फ़ अटके",
  },
  'followUp.openStep': {
    english: "Open {step} on the board",
    hinglish: "Board par {step} kholo",
    hindi: "बोर्ड पर {step} खोलें",
  },
  'register.title': {
    english: "Delegation register",
    hinglish: "Delegation register",
    hindi: "सौंपे गए काम — रजिस्टर",
  },
  'register.subtitle': {
    english: "Every task given with Assign work — done and open.",
    hinglish: "Kaam do se diye saare kaam — hue aur baaki.",
    hindi: "\"काम दो\" से दिए सभी काम — हुए और बाक़ी।",
  },
  'register.total': {
    english: "Total",
    hinglish: "Kul",
    hindi: "कुल",
  },
  'register.open': {
    english: "Open",
    hinglish: "Baaki",
    hindi: "बाक़ी",
  },
  'register.done': {
    english: "Done",
    hinglish: "Hue",
    hindi: "हुए",
  },
  'register.onTime': {
    english: "Done on time",
    hinglish: "Time pe hue",
    hindi: "समय पर हुए",
  },
  'register.late': {
    english: "Done late",
    hinglish: "Late hue",
    hindi: "देर से हुए",
  },
  'register.status': {
    english: "Status",
    hinglish: "Status",
    hindi: "स्थिति",
  },
  'register.dateField': {
    english: "Which date",
    hinglish: "Kaunsi date",
    hindi: "कौन-सी तारीख़",
  },
  'register.dateGiven': {
    english: "Given",
    hinglish: "Diya",
    hindi: "दिया",
  },
  'register.dateDone': {
    english: "Done",
    hinglish: "Hua",
    hindi: "हुआ",
  },
  'register.dateDue': {
    english: "Due",
    hinglish: "Kab tak",
    hindi: "कब तक",
  },
  'register.from': {
    english: "From",
    hinglish: "Se",
    hindi: "से",
  },
  'register.to': {
    english: "To",
    hinglish: "Tak",
    hindi: "तक",
  },
  'register.search': {
    english: "Search in the task",
    hinglish: "Kaam mein dhundo",
    hindi: "काम में खोजें",
  },
  'register.empty': {
    english: "No task matches.",
    hinglish: "Koi kaam nahi mila.",
    hindi: "कोई काम नहीं मिला।",
  },
  'register.more': {
    english: "Showing the first {n}. Narrow the filters to see the rest.",
    hinglish: "Pehle {n} dikh rahe hain. Baaki ke liye filter lagao.",
    hindi: "पहले {n} दिख रहे हैं। बाक़ी के लिए फ़िल्टर लगाएँ।",
  },
  'register.doneLate': {
    english: "done late",
    hinglish: "late hua",
    hindi: "देर से हुआ",
  },
  'register.colour': {
    english: "Colour",
    hinglish: "Rang",
    hindi: "रंग",
  },
  'register.anyColour': {
    english: "Any colour",
    hinglish: "Koi bhi rang",
    hindi: "कोई भी रंग",
  },
  'register.clear': {
    english: "Clear filters",
    hinglish: "Filter hatao",
    hindi: "फ़िल्टर हटाएँ",
  },
  'person.title': {
    english: "{name}'s work",
    hinglish: "{name} ka kaam",
    hindi: "{name} का काम",
  },
  'person.open': {
    english: "Open work",
    hinglish: "Baaki kaam",
    hindi: "बाक़ी काम",
  },
  'person.none': {
    english: "No open work.",
    hinglish: "Koi kaam baaki nahi.",
    hindi: "कोई काम बाक़ी नहीं।",
  },
  'person.late': {
    english: "Late",
    hinglish: "Late",
    hindi: "देर से",
  },
  'person.today': {
    english: "Today",
    hinglish: "Aaj",
    hindi: "आज",
  },
  'person.upcoming': {
    english: "Coming up",
    hinglish: "Aane wale",
    hindi: "आने वाले",
  },
  'person.thisWeek': {
    english: "This week so far",
    hinglish: "Is hafte ab tak",
    hindi: "इस हफ़्ते अब तक",
  },
  'person.trend': {
    english: "Last 4 weeks (% not done)",
    hinglish: "Pichhle 4 hafte (% nahi hua)",
    hindi: "पिछले 4 हफ़्ते (% नहीं हुआ)",
  },
  'person.slipsOpen': {
    english: "{n} help slips open",
    hinglish: "{n} help slip baaki",
    hindi: "{n} हेल्प स्लिप बाक़ी",
  },
  'board.showing': {
    english: "Showing only {step}",
    hinglish: "Sirf {step} dikh raha hai",
    hindi: "सिर्फ़ {step} दिख रहा है",
  },
  'board.allSteps': {
    english: "Show all steps",
    hinglish: "Saare step dikhao",
    hindi: "सभी चरण दिखाएँ",
  },
  'board.stuckFilter': {
    english: "Showing: {what}",
    hinglish: "Dikha rahe: {what}",
    hindi: "दिखा रहे: {what}",
  },

  // --- mobile app only (mobile/lib/features/task_engine) ---------------------
  'app.camera': {
    english: "Camera",
    hinglish: "Camera",
    hindi: "कैमरा",
  },
  'app.gallery': {
    english: "Gallery",
    hinglish: "Gallery",
    hindi: "गैलरी",
  },
  'app.notifications': {
    english: "Notifications",
    hinglish: "Notifications",
    hindi: "सूचनाएँ",
  },
  'app.logout': {
    english: "Log out",
    hinglish: "Logout",
    hindi: "लॉग आउट",
  },
  'app.fieldRequired': {
    english: "{field} is required",
    hinglish: "{field} bharna zaroori hai",
    hindi: "{field} भरना ज़रूरी है",
  },
  'app.browserTitle': {
    english: "Fill this form in the browser",
    hinglish: "Ye form browser mein bharo",
    hindi: "यह फ़ॉर्म ब्राउज़र में भरें",
  },
  'app.browserText': {
    english: "\"{field}\" can't be filled in the app yet. The same task opens on ventaiq.ai — log in there once.",
    hinglish: "\"{field}\" abhi app mein nahi bharta. Yahi kaam ventaiq.ai par khulega — wahan ek baar login karo.",
    hindi: "\"{field}\" अभी ऐप में नहीं भरता। यही काम ventaiq.ai पर खुलेगा — वहाँ एक बार लॉग इन करें।",
  },
  'app.browserButton': {
    english: "Open in browser",
    hinglish: "Browser mein kholo",
    hindi: "ब्राउज़र में खोलें",
  },
  'app.cameraPermission': {
    english: "Allow the camera to take the photo",
    hinglish: "Photo ke liye camera allow karo",
    hindi: "फ़ोटो के लिए कैमरा की अनुमति दें",
  },

  // --- chain safety: health, impact, history, decisions, moves -------------
  'history.decided': {
    english: "Next step chosen",
    hinglish: "Agla step chuna",
    hindi: "अगला चरण चुना",
  },
  'history.auto_decided': {
    english: "Next step chosen automatically",
    hinglish: "Apne aap agla step chuna gaya",
    hindi: "अपने आप अगला चरण चुना गया",
  },
  'history.block_moved': {
    english: "Sent to another step",
    hinglish: "Doosre step pe bheja",
    hindi: "दूसरे चरण पर भेजा",
  },
  'history.step_moved': {
    english: "Moved with a chain change",
    hinglish: "Chain badalne se bheja gaya",
    hindi: "श्रृंखला बदलने से भेजा गया",
  },
  'kind.decision': {
    english: "Decision",
    hinglish: "Faisla",
    hindi: "फ़ैसला",
  },
  'rules.kind.decision': {
    english: "Decisions (choosing the next step)",
    hinglish: "Faisle (agla step chunna)",
    hindi: "फ़ैसले (अगला चरण चुनना)",
  },
  'work.decideNext': {
    english: "Choose the next step",
    hinglish: "Agla step chuno",
    hindi: "अगला चरण चुनें",
  },
  'decide.title': {
    english: "Where does it go next?",
    hinglish: "Ab kahan jaayega?",
    hindi: "अब कहाँ जाएगा?",
  },
  'decide.hint': {
    english: "The rules suggest one step; you choose.",
    hinglish: "Rules ek step suggest karte hain; aap chuno.",
    hindi: "नियम एक चरण सुझाते हैं; आप चुनें।",
  },
  'decide.suggested': {
    english: "Suggested",
    hinglish: "Suggested",
    hindi: "सुझाया गया",
  },
  'decide.back': {
    english: "back",
    hinglish: "peeche",
    hindi: "पीछे",
  },
  'decide.answers': {
    english: "From the form",
    hinglish: "Form se",
    hindi: "फ़ॉर्म से",
  },
  'decide.note': {
    english: "Note (optional)",
    hinglish: "Note (zaroori nahi)",
    hindi: "नोट (ज़रूरी नहीं)",
  },
  'decide.sent': {
    english: "Sent to {step}",
    hinglish: "{step} pe bhej diya",
    hindi: "{step} पर भेज दिया",
  },
  'decide.autoAt': {
    english: "If nobody decides, it goes to the suggested step at {time}",
    hinglish: "Faisla nahi hua to {time} pe suggested step pe chala jaayega",
    hindi: "फ़ैसला नहीं हुआ तो {time} पर सुझाए चरण पर चला जाएगा",
  },
  'move.title': {
    english: "Send to another step",
    hinglish: "Doosre step pe bhejo",
    hindi: "दूसरे चरण पर भेजें",
  },
  'move.step': {
    english: "Step",
    hinglish: "Step",
    hindi: "चरण",
  },
  'move.reason': {
    english: "Reason",
    hinglish: "Kaaran",
    hindi: "कारण",
  },
  'move.note': {
    english: "Note (optional)",
    hinglish: "Note (zaroori nahi)",
    hindi: "नोट (ज़रूरी नहीं)",
  },
  'move.send': {
    english: "Send",
    hinglish: "Bhejo",
    hindi: "भेजें",
  },
  'move.done': {
    english: "Sent to {step}",
    hinglish: "{step} pe bhej diya",
    hindi: "{step} पर भेज दिया",
  },
  'move.hint': {
    english: "The open task closes as moved; the new step's people get the work with its deadline.",
    hinglish: "Khula kaam 'bheja gaya' ho ke band hoga; naye step ke logon ko kaam unki deadline ke saath milega.",
    hindi: "खुला काम 'भेजा गया' होकर बंद होगा; नए चरण के लोगों को काम उसकी समय-सीमा के साथ मिलेगा।",
  },
  'health.title': {
    english: "Chain Health",
    hinglish: "Chain Health",
    hindi: "श्रृंखला स्वास्थ्य",
  },
  'health.allGood': {
    english: "No problems found in this chain.",
    hinglish: "Is chain mein koi problem nahi.",
    hindi: "इस श्रृंखला में कोई समस्या नहीं।",
  },
  'health.blocker': {
    english: "Blocker",
    hinglish: "Zaroori",
    hindi: "ज़रूरी",
  },
  'health.warning': {
    english: "Warning",
    hinglish: "Dhyan do",
    hindi: "ध्यान दें",
  },
  'health.info': {
    english: "Info",
    hinglish: "Jaankari",
    hindi: "जानकारी",
  },
  'health.moveTo': {
    english: "Move to step",
    hinglish: "Step pe bhejo",
    hindi: "चरण पर भेजें",
  },
  'health.fix': {
    english: "Fix",
    hinglish: "Theek karo",
    hindi: "ठीक करें",
  },
  'health.handOver': {
    english: "Give to step people",
    hinglish: "Step ke logon ko do",
    hindi: "चरण के लोगों को दें",
  },
  'health.keepOldForm': {
    english: "Let the old form close them",
    hinglish: "Purana form unhe band kar sake",
    hindi: "पुराना फ़ॉर्म उन्हें बंद कर सके",
  },
  'health.replaySlips': {
    english: "Run them again",
    hinglish: "Dobara chalao",
    hindi: "फिर से चलाएँ",
  },
  'health.closeTasks': {
    english: "Close them",
    hinglish: "Band karo",
    hindi: "बंद करें",
  },
  'health.openStep': {
    english: "Open step",
    hinglish: "Step kholo",
    hindi: "चरण खोलें",
  },
  'health.openForm': {
    english: "Open form",
    hinglish: "Form kholo",
    hindi: "फ़ॉर्म खोलें",
  },
  'health.fixed': {
    english: "Fixed",
    hinglish: "Theek ho gaya",
    hindi: "ठीक हो गया",
  },
  'health.examples': {
    english: "e.g. {list}",
    hinglish: "jaise {list}",
    hindi: "जैसे {list}",
  },
  'health.showInfo': {
    english: "Show {n} notes",
    hinglish: "{n} jaankari dikhao",
    hindi: "{n} जानकारी दिखाएँ",
  },
  'health.hideInfo': {
    english: "Hide notes",
    hinglish: "Jaankari chhupao",
    hindi: "जानकारी छिपाएँ",
  },
  'impact.title': {
    english: "This change touches open work",
    hinglish: "Is change se khule kaam pe asar padega",
    hindi: "इस बदलाव से खुले काम पर असर पड़ेगा",
  },
  'impact.hint': {
    english: "Choose what happens to the tasks already open.",
    hinglish: "Chuno pehle se khule kaam ka kya ho.",
    hindi: "चुनें पहले से खुले काम का क्या हो।",
  },
  'impact.save': {
    english: "Save with these choices",
    hinglish: "In choices ke saath save karo",
    hindi: "इन विकल्पों के साथ सहेजें",
  },
  'dec.switch': {
    english: "Decision here — a person picks the next step",
    hinglish: "Yahan faisla — ek insaan agla step chunega",
    hindi: "यहाँ फ़ैसला — एक व्यक्ति अगला चरण चुनेगा",
  },
  'dec.hint': {
    english: "The rules below only suggest. The decider gets a task with a button per step.",
    hinglish: "Neeche ke rules sirf suggest karte hain. Faisla lene wale ko har step ka button milega.",
    hindi: "नीचे के नियम सिर्फ़ सुझाते हैं। फ़ैसला लेने वाले को हर चरण का बटन मिलेगा।",
  },
  'dec.mode': {
    english: "When",
    hinglish: "Kab",
    hindi: "कब",
  },
  'dec.afterForm': {
    english: "After the step's form",
    hinglish: "Step ka form bharne ke baad",
    hindi: "चरण का फ़ॉर्म भरने के बाद",
  },
  'dec.insteadOfForm': {
    english: "Instead of a form",
    hinglish: "Form ki jagah",
    hindi: "फ़ॉर्म की जगह",
  },
  'dec.deciders': {
    english: "Who decides",
    hinglish: "Faisla kaun lega",
    hindi: "फ़ैसला कौन लेगा",
  },
  'dec.decidersHint': {
    english: "Empty = the step's people",
    hinglish: "Khaali = step ke log",
    hindi: "खाली = चरण के लोग",
  },
  'dec.options': {
    english: "Steps they may pick",
    hinglish: "Kin steps pe bhej sakte hain",
    hindi: "किन चरणों पर भेज सकते हैं",
  },
  'dec.optionsHint': {
    english: "Empty = every active step and \"Chain done\"",
    hinglish: "Khaali = har chalu step aur \"Chain poori\"",
    hindi: "खाली = हर चालू चरण और \"श्रृंखला पूरी\"",
  },
  'dec.hours': {
    english: "Hours to decide",
    hinglish: "Faisle ke ghante",
    hindi: "फ़ैसले के घंटे",
  },
  'dec.noDeadline': {
    english: "No deadline",
    hinglish: "Koi deadline nahi",
    hindi: "कोई समय-सीमा नहीं",
  },
  'dec.auto': {
    english: "Auto after (hours)",
    hinglish: "Itne ghante baad apne aap",
    hindi: "इतने घंटे बाद अपने आप",
  },
  'dec.autoHint': {
    english: "Empty = never; late work escalates instead",
    hinglish: "Khaali = kabhi nahi; der hone pe escalation hoga",
    hindi: "खाली = कभी नहीं; देर होने पर एस्केलेशन होगा",
  },
  'dec.allowBack': {
    english: "May send back to an earlier step",
    hinglish: "Peeche ke step pe bhej sakte hain",
    hindi: "पिछले चरण पर भेज सकते हैं",
  },
  'dec.badge': {
    english: "Decision",
    hinglish: "Faisla",
    hindi: "फ़ैसला",
  },
  'dec.end': {
    english: "Chain done",
    hinglish: "Chain poori",
    hindi: "श्रृंखला पूरी",
  },
  'dec.stop': {
    english: "Stop here",
    hinglish: "Yahin roko",
    hindi: "यहीं रोकें",
  },
  'chainHist.title': {
    english: "Change history",
    hinglish: "Badlav ka record",
    hindi: "बदलाव का रिकॉर्ड",
  },
  'chainHist.empty': {
    english: "No changes yet.",
    hinglish: "Abhi koi badlav nahi.",
    hindi: "अभी कोई बदलाव नहीं।",
  },
  'chainHist.undo': {
    english: "Undo",
    hinglish: "Wapas karo",
    hindi: "वापस करें",
  },
  'chainHist.undone': {
    english: "Undone",
    hinglish: "Wapas hua",
    hindi: "वापस हुआ",
  },
  'chainHist.undoConfirm': {
    english: "Undo this change?",
    hinglish: "Ye badlav wapas karna hai?",
    hindi: "यह बदलाव वापस करना है?",
  },
  'chainHist.undoDone': {
    english: "Change undone",
    hinglish: "Badlav wapas ho gaya",
    hindi: "बदलाव वापस हो गया",
  },
  'chainHist.by': {
    english: "by {name}",
    hinglish: "{name} ne",
    hindi: "{name} ने",
  },
  'chainHist.viaMcp': {
    english: "via Claude",
    hinglish: "Claude se",
    hindi: "Claude से",
  },
  'chainHist.system': {
    english: "system",
    hinglish: "system",
    hindi: "सिस्टम",
  },
  'chainHist.moved': {
    english: "{n} tasks moved",
    hinglish: "{n} kaam bheje",
    hindi: "{n} काम भेजे",
  },
  'chainHist.deadlines': {
    english: "{n} deadlines changed",
    hinglish: "{n} deadline badli",
    hindi: "{n} समय-सीमा बदली",
  },
  'chainHist.show': {
    english: "Show history",
    hinglish: "History dikhao",
    hindi: "इतिहास दिखाएँ",
  },
  'chainHist.hide': {
    english: "Hide history",
    hinglish: "History chhupao",
    hindi: "इतिहास छिपाएँ",
  },
  'chainHist.fields': {
    english: "Changed: {list}",
    hinglish: "Badla: {list}",
    hindi: "बदला: {list}",
  },
  'chainHist.a.chain_created': {
    english: "Chain created",
    hinglish: "Chain bani",
    hindi: "श्रृंखला बनी",
  },
  'chainHist.a.chain_updated': {
    english: "Chain changed",
    hinglish: "Chain badli",
    hindi: "श्रृंखला बदली",
  },
  'chainHist.a.chain_deleted': {
    english: "Chain deleted",
    hinglish: "Chain hatayi",
    hindi: "श्रृंखला हटाई",
  },
  'chainHist.a.step_created': {
    english: "Step added",
    hinglish: "Step joda",
    hindi: "चरण जोड़ा",
  },
  'chainHist.a.step_updated': {
    english: "Step changed",
    hinglish: "Step badla",
    hindi: "चरण बदला",
  },
  'chainHist.a.step_deleted': {
    english: "Step deleted",
    hinglish: "Step hataya",
    hindi: "चरण हटाया",
  },
  'chainHist.a.steps_reordered': {
    english: "Steps reordered",
    hinglish: "Steps ka kram badla",
    hindi: "चरणों का क्रम बदला",
  },
  'chainHist.a.tasks_moved': {
    english: "Tasks moved",
    hinglish: "Kaam bheje",
    hindi: "काम भेजे",
  },
  'chainHist.a.forms_retired': {
    english: "Old form kept for open tasks",
    hinglish: "Purana form khule kaam ke liye rakha",
    hindi: "पुराना फ़ॉर्म खुले काम के लिए रखा",
  },
  'chainHist.a.people_resynced': {
    english: "Tasks given to step people",
    hinglish: "Kaam step ke logon ko diye",
    hindi: "काम चरण के लोगों को दिए",
  },
  'rules.moveTitle': {
    english: "Send a block to another step",
    hinglish: "Block ko doosre step pe bhejna",
    hindi: "ब्लॉक को दूसरे चरण पर भेजना",
  },
  'rules.moveHint': {
    english: "Who may send a block to any step by hand, and the reasons they pick from. The owner always may.",
    hinglish: "Kaun block ko haath se kisi bhi step pe bhej sakta hai, aur kaaran ki list. Owner hamesha bhej sakta hai.",
    hindi: "कौन ब्लॉक को हाथ से किसी भी चरण पर भेज सकता है, और कारणों की सूची। मालिक हमेशा भेज सकता है।",
  },
  'rules.moveRoles': {
    english: "Roles",
    hinglish: "Roles",
    hindi: "भूमिकाएँ",
  },
  'rules.movePeople': {
    english: "Also these people",
    hinglish: "Ye log bhi",
    hindi: "ये लोग भी",
  },
  'rules.moveReasons': {
    english: "Reasons (Enter to add)",
    hinglish: "Kaaran (Enter dabao)",
    hindi: "कारण (Enter दबाएँ)",
  },

  // --- permissions (groups plan G1) ----------------------------------------
  'perm.tab': {
    english: "Permissions",
    hinglish: "Permissions",
    hindi: "अनुमतियाँ",
  },
  'perm.intro': {
    english: "Who may do what. The owner always may. Choose roles and / or people for each — the starting values are what each role could do before.",
    hinglish: "Kaun kya kar sakta hai. Owner hamesha kar sakta hai. Har kaam ke liye roles aur/ya log chuno — shuru me wahi hai jo pehle har role kar sakta tha.",
    hindi: "कौन क्या कर सकता है। मालिक हमेशा कर सकता है। हर काम के लिए भूमिकाएँ और/या लोग चुनें — शुरू में वही है जो पहले हर भूमिका कर सकती थी।",
  },
  'perm.ownerOnly': {
    english: "Only the owner can change these.",
    hinglish: "Ye sirf owner badal sakta hai.",
    hindi: "यह सिर्फ़ मालिक बदल सकता है।",
  },
  'perm.who': {
    english: "Who may",
    hinglish: "Kaun kar sakta hai",
    hindi: "कौन कर सकता है",
  },
  'perm.saved': {
    english: "Permissions saved",
    hinglish: "Permissions save ho gayi",
    hindi: "अनुमतियाँ सहेजी गईं",
  },
  'perm.elsewhere': {
    english: "Hold / release and sending a block to another step have their own pickers in Rules.",
    hinglish: "Hold/release aur block doosre step pe bhejne ki permission Rules tab me hai.",
    hindi: "होल्ड/रिलीज़ और ब्लॉक दूसरे चरण पर भेजने की अनुमति नियम टैब में है।",
  },
  'perm.area.chains': {
    english: "Chains and steps",
    hinglish: "Chain aur steps",
    hindi: "श्रृंखला और चरण",
  },
  'perm.area.groups': {
    english: "Groups",
    hinglish: "Groups",
    hindi: "समूह",
  },
  'perm.area.settings': {
    english: "Task Engine settings",
    hinglish: "Task Engine settings",
    hindi: "टास्क इंजन सेटिंग",
  },
  'perm.area.checklists': {
    english: "Checklist Master",
    hinglish: "Checklist Master",
    hindi: "चेकलिस्ट मास्टर",
  },
  'perm.area.forms': {
    english: "Forms builder",
    hinglish: "Forms builder",
    hindi: "फ़ॉर्म बिल्डर",
  },
  'perm.area.health': {
    english: "Chain Health fixes and undo",
    hinglish: "Chain Health fix aur undo",
    hindi: "श्रृंखला स्वास्थ्य सुधार और वापसी",
  },
  'perm.area.delegate': {
    english: "Give work (delegations)",
    hinglish: "Kaam dena (delegation)",
    hindi: "काम देना (डेलीगेशन)",
  },
  'perm.area.followUp': {
    english: "Follow-up of everyone",
    hinglish: "Sabka follow-up",
    hindi: "सबका फ़ॉलो-अप",
  },
  'perm.area.reassign': {
    english: "Give a chain task to someone else",
    hinglish: "Chain ka kaam doosre ko dena",
    hindi: "श्रृंखला का काम दूसरे को देना",
  },
  'perm.hint.chains': {
    english: "Make, change and delete chains and steps, decisions at a step, go-live.",
    hinglish: "Chain aur step banana, badalna, hatana; step pe faisla; go-live.",
    hindi: "श्रृंखला और चरण बनाना, बदलना, हटाना; चरण पर फ़ैसला; गो-लाइव।",
  },
  'perm.hint.groups': {
    english: "Make, change and delete groups.",
    hinglish: "Groups banana, badalna, hatana.",
    hindi: "समूह बनाना, बदलना, हटाना।",
  },
  'perm.hint.settings': {
    english: "Rules, alerts, calendar, late ladder and the other Task Engine settings.",
    hinglish: "Rules, alerts, calendar, late-ladder aur baaki settings.",
    hindi: "नियम, अलर्ट, कैलेंडर, देरी की सीढ़ी और बाक़ी सेटिंग।",
  },
  'perm.hint.checklists': {
    english: "Add and change repeating checklists. A manager let in by role changes one only before it starts.",
    hinglish: "Checklist banana aur badalna. Role se aaya manager sirf shuru hone se pehle badal sakta hai.",
    hindi: "चेकलिस्ट बनाना और बदलना। भूमिका से आया मैनेजर सिर्फ़ शुरू होने से पहले बदल सकता है।",
  },
  'perm.hint.forms': {
    english: "Make, change, publish, archive and delete forms. Filling forms is not affected.",
    hinglish: "Form banana, badalna, publish, archive, delete. Form bharna is se nahi rukta.",
    hindi: "फ़ॉर्म बनाना, बदलना, प्रकाशित, आर्काइव, हटाना। फ़ॉर्म भरना इससे नहीं रुकता।",
  },
  'perm.hint.health': {
    english: "Run Chain Health fixes (move tasks, hand over, keep an old form) and undo setup changes.",
    hinglish: "Chain Health ke fix chalana (kaam bhejna, saunpna, purana form) aur badlav wapas karna.",
    hindi: "श्रृंखला स्वास्थ्य के सुधार चलाना और बदलाव वापस करना।",
  },
  'perm.hint.delegate': {
    english: "Give work to people and change or cancel work others gave. Everyone may change what they gave.",
    hinglish: "Logon ko kaam dena aur doosron ka diya kaam badalna/cancel karna. Apna diya kaam har koi badal sakta hai.",
    hindi: "लोगों को काम देना और दूसरों का दिया काम बदलना/रद्द करना। अपना दिया काम हर कोई बदल सकता है।",
  },
  'perm.hint.followUp': {
    english: "See everyone's overdue work and delegations, and send reminders.",
    hinglish: "Sabka late kaam aur delegations dekhna, aur yaad dilana.",
    hindi: "सबका देर वाला काम और डेलीगेशन देखना, और याद दिलाना।",
  },
  'perm.hint.reassign': {
    english: "Move an open chain task to another person.",
    hinglish: "Khula chain ka kaam doosre insaan ko dena.",
    hindi: "खुला श्रृंखला का काम दूसरे व्यक्ति को देना।",
  },
  'perm.notAllowed': {
    english: "The owner has not given you this",
    hinglish: "Owner ne ye permission nahi di",
    hindi: "मालिक ने यह अनुमति नहीं दी",
  },

  // --- group overview (groups plan G2) -------------------------------------
  'groupsOv.title': {
    english: "Groups",
    hinglish: "Groups",
    hindi: "समूह",
  },
  'groupsOv.subtitle': {
    english: "Your groups with their work. A group includes its sub-groups; work in two sub-groups counts once.",
    hinglish: "Aapke groups aur unka kaam. Group me uske sub-groups bhi jude hain; do sub-groups wala kaam ek hi baar gina jaata hai.",
    hindi: "आपके समूह और उनका काम। समूह में उसके उप-समूह भी जुड़े हैं; दो उप-समूहों वाला काम एक ही बार गिना जाता है।",
  },
  'groupsOv.manage': {
    english: "Manage groups",
    hinglish: "Groups sambhalo",
    hindi: "समूह संभालें",
  },
  'groupsOv.noGroups': {
    english: "No groups yet. Make them in FMS → Groups and put chains and checklists in them.",
    hinglish: "Abhi koi group nahi. FMS → Groups me banao aur chains/checklists unme daalo.",
    hindi: "अभी कोई समूह नहीं। FMS → समूह में बनाएँ और श्रृंखलाएँ/चेकलिस्ट उनमें डालें।",
  },
  'groupsOv.none': {
    english: "Not in any group",
    hinglish: "Kisi group me nahi",
    hindi: "किसी समूह में नहीं",
  },
  'groupsOv.noneHint': {
    english: "Chains, checklists and work you have not put in a group",
    hinglish: "Woh chains, checklists aur kaam jo kisi group me nahi",
    hindi: "वे श्रृंखलाएँ, चेकलिस्ट और काम जो किसी समूह में नहीं",
  },
  'groupsOv.allInGroup': {
    english: "All of this group",
    hinglish: "Poora group",
    hindi: "पूरा समूह",
  },
  'groupsOv.chainsLine': {
    english: "{on}/{all} chains on · {running} items running · {checklists} checklists",
    hinglish: "{on}/{all} chains chalu · {running} item chal rahe · {checklists} checklist",
    hindi: "{on}/{all} श्रृंखलाएँ चालू · {running} आइटम चल रहे · {checklists} चेकलिस्ट",
  },
  'groupsOv.open': {
    english: "Open",
    hinglish: "Khule",
    hindi: "खुले",
  },
  'groupsOv.late': {
    english: "Late",
    hinglish: "Late",
    hindi: "देर",
  },
  'groupsOv.stuck': {
    english: "Stuck / held",
    hinglish: "Atke / hold",
    hindi: "अटके / होल्ड",
  },
  'groupsOv.decisions': {
    english: "Decisions",
    hinglish: "Faisle",
    hindi: "फ़ैसले",
  },
  'groupsOv.running': {
    english: "Running",
    hinglish: "Chal rahe",
    hindi: "चल रहे",
  },
  'groupsOv.week': {
    english: "This week: not done {notDone} · late {late}",
    hinglish: "Is hafte: nahi hua {notDone} · late {late}",
    hindi: "इस हफ़्ते: नहीं हुआ {notDone} · देर {late}",
  },
  'groupsOv.blockers': {
    english: "{n} blockers",
    hinglish: "{n} zaroori problem",
    hindi: "{n} ज़रूरी समस्या",
  },
  'groupsOv.warnings': {
    english: "{n} warnings",
    hinglish: "{n} dhyan do",
    hindi: "{n} ध्यान दें",
  },
  'groupsOv.tabWork': {
    english: "Work ({n})",
    hinglish: "Kaam ({n})",
    hindi: "काम ({n})",
  },
  'groupsOv.tabChains': {
    english: "Chains ({n})",
    hinglish: "Chains ({n})",
    hindi: "श्रृंखलाएँ ({n})",
  },
  'groupsOv.tabPeople': {
    english: "People ({n})",
    hinglish: "Log ({n})",
    hindi: "लोग ({n})",
  },
  'groupsOv.noWork': {
    english: "No open work here.",
    hinglish: "Yahan koi khula kaam nahi.",
    hindi: "यहाँ कोई खुला काम नहीं।",
  },
  'groupsOv.noChains': {
    english: "No chains in this group.",
    hinglish: "Is group me koi chain nahi.",
    hindi: "इस समूह में कोई श्रृंखला नहीं।",
  },
  'groupsOv.colTask': {
    english: "Task",
    hinglish: "Kaam",
    hindi: "काम",
  },
  'groupsOv.colChain': {
    english: "Chain",
    hinglish: "Chain",
    hindi: "श्रृंखला",
  },
  'groupsOv.colWho': {
    english: "Who",
    hinglish: "Kaun",
    hindi: "कौन",
  },
  'groupsOv.colDue': {
    english: "Due",
    hinglish: "Kab tak",
    hindi: "कब तक",
  },
  'nav.groups': {
    english: "Groups",
    hinglish: "Groups",
    hindi: "समूह",
  },

  // --- group filters (groups plan G3) --------------------------------------
  'groupFilter.label': {
    english: "Group",
    hinglish: "Group",
    hindi: "समूह",
  },
  'groupFilter.all': {
    english: "All groups",
    hinglish: "Saare groups",
    hindi: "सभी समूह",
  },
  'groupBoard.title': {
    english: "{n} chains in this group",
    hinglish: "Is group me {n} chains",
    hindi: "इस समूह में {n} श्रृंखलाएँ",
  },
  'groupBoard.openChain': {
    english: "Open this chain",
    hinglish: "Ye chain kholo",
    hindi: "यह श्रृंखला खोलें",
  },
  'groupBoard.empty': {
    english: "No chains in this group.",
    hinglish: "Is group me koi chain nahi.",
    hindi: "इस समूह में कोई श्रृंखला नहीं।",
  },
  'groupBoard.stuck': {
    english: "Late or stuck",
    hinglish: "Late ya atke",
    hindi: "देर या अटके",
  },
  'form.groups': {
    english: "Groups",
    hinglish: "Groups",
    hindi: "समूह",
  },
  'form.groupsHint': {
    english: "Owner groups this form belongs to — for filters and group pages",
    hinglish: "Ye form kis group ka hai — filter aur group page ke liye",
    hindi: "यह फ़ॉर्म किस समूह का है — फ़िल्टर और समूह पेज के लिए",
  },
  'delegation.groups': {
    english: "Group",
    hinglish: "Group",
    hindi: "समूह",
  },

  // --- settings ladder (groups plan G4) ------------------------------------
  'scope.label': {
    english: "Settings for",
    hinglish: "Kiske liye settings",
    hindi: "किसकी सेटिंग",
  },
  'scope.hint': {
    english: "A group (and its sub-groups) or one chain can have its own calendar, late ladder, PC and rules; the rest comes from above.",
    hinglish: "Ek group (aur uske sub-groups) ya ek chain ka apna calendar, late-ladder, PC aur niyam ho sakte hain; baaki upar se aata hai.",
    hindi: "एक समूह (और उसके उप-समूह) या एक श्रृंखला का अपना कैलेंडर, देरी की सीढ़ी, PC और नियम हो सकते हैं; बाक़ी ऊपर से आता है।",
  },
  'scope.org': {
    english: "Organisation",
    hinglish: "Organisation",
    hindi: "संगठन",
  },
  'scope.wholeOrg': {
    english: "Whole organisation (default)",
    hinglish: "Poori organisation (default)",
    hindi: "पूरा संगठन (डिफ़ॉल्ट)",
  },
  'scope.groups': {
    english: "Groups",
    hinglish: "Groups",
    hindi: "समूह",
  },
  'scope.chains': {
    english: "Chains",
    hinglish: "Chains",
    hindi: "श्रृंखलाएँ",
  },
  'scope.title': {
    english: "Settings for {name}",
    hinglish: "{name} ki settings",
    hindi: "{name} की सेटिंग",
  },
  'scope.onlyThese': {
    english: "Here only these can differ: {list}. Other settings are the same for the whole organisation.",
    hinglish: "Yahan sirf ye alag ho sakte hain: {list}. Baaki settings poori organisation ki ek hain.",
    hindi: "यहाँ सिर्फ़ ये अलग हो सकते हैं: {list}। बाक़ी सेटिंग पूरे संगठन की एक हैं।",
  },
  'scope.ownHere': {
    english: "Set here:",
    hinglish: "Yahan set:",
    hindi: "यहाँ तय:",
  },
  'scope.noneHere': {
    english: "Nothing set here yet — it all comes from above.",
    hinglish: "Abhi yahan kuch set nahi — sab upar se aata hai.",
    hindi: "अभी यहाँ कुछ तय नहीं — सब ऊपर से आता है।",
  },
  'scope.backToInherited': {
    english: "Back to inherited",
    hinglish: "Wapas upar wala",
    hindi: "वापस ऊपर वाला",
  },
  'scope.cleared': {
    english: "{key}: back to inherited",
    hinglish: "{key}: wapas upar wala",
    hindi: "{key}: वापस ऊपर वाला",
  },
  'scope.inheritedFrom': {
    english: "{key} from {name}",
    hinglish: "{key} — {name} se",
    hindi: "{key} — {name} से",
  },
  'scope.primaryGroup': {
    english: "Settings follow",
    hinglish: "Settings kiski",
    hindi: "सेटिंग किसकी",
  },
  'scope.primaryGroupHint': {
    english: "This chain is in several groups — whose calendar, late ladder and rules it uses",
    hinglish: "Ye chain kai groups me hai — kiska calendar, late-ladder aur niyam lagenge",
    hindi: "यह श्रृंखला कई समूहों में है — किसका कैलेंडर, देरी की सीढ़ी और नियम लगेंगे",
  },
  'scope.key.workingDays': {
    english: "Working days",
    hinglish: "Kaam ke din",
    hindi: "काम के दिन",
  },
  'scope.key.holidays': {
    english: "Holidays",
    hinglish: "Chhuttiyan",
    hindi: "छुट्टियाँ",
  },
  'scope.key.escalationLadder': {
    english: "Late ladder",
    hinglish: "Late-ladder",
    hindi: "देरी की सीढ़ी",
  },
  'scope.key.roles': {
    english: "PC",
    hinglish: "PC",
    hindi: "PC",
  },
  'scope.key.notifierInstanceId': {
    english: "WhatsApp number",
    hinglish: "WhatsApp number",
    hindi: "WhatsApp नंबर",
  },
  'scope.key.hold': {
    english: "Hold reasons",
    hinglish: "Hold ke kaaran",
    hindi: "होल्ड के कारण",
  },
  'scope.key.skipReasons': {
    english: "Not-required reasons",
    hinglish: "Not-required ke kaaran",
    hindi: "नॉट-रिक्वायर्ड के कारण",
  },
  'scope.key.moveBlock': {
    english: "Sending a block",
    hinglish: "Block bhejna",
    hindi: "ब्लॉक भेजना",
  },
  'scope.key.notRequired': {
    english: "Not-required rules",
    hinglish: "Not-required niyam",
    hindi: "नॉट-रिक्वायर्ड नियम",
  },
  'scope.key.alerts': {
    english: "Alerts",
    hinglish: "Alerts",
    hindi: "अलर्ट",
  },
  'scope.key.helpSlip': {
    english: "Help slips",
    hinglish: "Help slips",
    hindi: "हेल्प स्लिप",
  },
  'scope.calendarFrom': {
    english: "Deadline counted on {name}'s calendar",
    hinglish: "Deadline {name} ke calendar se gini gayi",
    hindi: "समय-सीमा {name} के कैलेंडर से गिनी गई",
  },

  // --- bulk + copy (groups plan G5) ----------------------------------------
  'bulk.allOn': {
    english: "Switch all chains on",
    hinglish: "Saari chains chalu karo",
    hindi: "सारी श्रृंखलाएँ चालू करें",
  },
  'bulk.allOff': {
    english: "Switch all chains off",
    hinglish: "Saari chains band karo",
    hindi: "सारी श्रृंखलाएँ बंद करें",
  },
  'bulk.nothing': {
    english: "Nothing to change — they already are.",
    hinglish: "Kuch nahi badlega — pehle se aisa hi hai.",
    hindi: "कुछ नहीं बदलेगा — पहले से ऐसा ही है।",
  },
  'bulk.onEffect': {
    english: "{n} chains will start taking new items.",
    hinglish: "{n} chains naye items lene lagengi.",
    hindi: "{n} श्रृंखलाएँ नए आइटम लेने लगेंगी।",
  },
  'bulk.offEffect': {
    english: "{n} chains stop taking new items. Their {running} running items and {open} open tasks carry on to the end.",
    hinglish: "{n} chains naye items lena band karengi. Unke {running} chalte items aur {open} khule kaam poore honge.",
    hindi: "{n} श्रृंखलाएँ नए आइटम लेना बंद करेंगी। उनके {running} चलते आइटम और {open} खुले काम पूरे होंगे।",
  },
  'bulk.runningOpen': {
    english: "{running} running · {open} open",
    hinglish: "{running} chal rahe · {open} khule",
    hindi: "{running} चल रहे · {open} खुले",
  },
  'bulk.confirm': {
    english: "Yes, do it",
    hinglish: "Haan, karo",
    hindi: "हाँ, करें",
  },
  'bulk.switched': {
    english: "{n} chains changed",
    hinglish: "{n} chains badli",
    hindi: "{n} श्रृंखलाएँ बदलीं",
  },
  'bulk.copyGroup': {
    english: "Copy this group",
    hinglish: "Is group ki copy",
    hindi: "इस समूह की कॉपी",
  },
  'bulk.copyGroupOf': {
    english: "Copy {name}",
    hinglish: "{name} ki copy",
    hindi: "{name} की कॉपी",
  },
  'bulk.copyGroupHint': {
    english: "Sub-groups, their settings, every chain and checklist are copied — all switched off. The same forms are used.",
    hinglish: "Sub-groups, unki settings, saari chains aur checklists copy hongi — sab band. Forms wahi rahenge.",
    hindi: "उप-समूह, उनकी सेटिंग, सारी श्रृंखलाएँ और चेकलिस्ट कॉपी होंगी — सब बंद। फ़ॉर्म वही रहेंगे।",
  },
  'bulk.copyChain': {
    english: "Copy chain",
    hinglish: "Chain ki copy",
    hindi: "श्रृंखला की कॉपी",
  },
  'bulk.copyChainHint': {
    english: "Steps, rules, decisions, deadlines and this chain's own settings are copied; the same forms are used. The copy starts switched off.",
    hinglish: "Steps, rules, faisle, deadline aur chain ki apni settings copy hongi; forms wahi. Copy band shuru hogi.",
    hindi: "चरण, नियम, फ़ैसले, समय-सीमा और श्रृंखला की अपनी सेटिंग कॉपी होंगी; फ़ॉर्म वही। कॉपी बंद शुरू होगी।",
  },
  'bulk.newName': {
    english: "Name",
    hinglish: "Naam",
    hindi: "नाम",
  },
  'bulk.people': {
    english: "Who does the work in the copy",
    hinglish: "Copy me kaam kaun karega",
    hindi: "कॉपी में काम कौन करेगा",
  },
  'bulk.peopleHint': {
    english: "Keep the same person, pick another, or choose later (Chain Health will remind you).",
    hinglish: "Wahi insaan rakho, doosra chuno, ya baad me chuno (Chain Health yaad dilayega).",
    hindi: "वही व्यक्ति रखें, दूसरा चुनें, या बाद में चुनें (श्रृंखला स्वास्थ्य याद दिलाएगा)।",
  },
  'bulk.chooseLater': {
    english: "Choose later",
    hinglish: "Baad me chunenge",
    hindi: "बाद में चुनेंगे",
  },
  'bulk.copy': {
    english: "Copy",
    hinglish: "Copy karo",
    hindi: "कॉपी करें",
  },
  'bulk.copied': {
    english: "Copied — it starts switched off",
    hinglish: "Copy ho gayi — band shuru hogi",
    hindi: "कॉपी हो गई — बंद शुरू होगी",
  },
  'bulk.moveChains': {
    english: "Move {n} chains",
    hinglish: "{n} chains bhejo",
    hindi: "{n} श्रृंखलाएँ भेजें",
  },
  'bulk.addTo': {
    english: "Add to groups",
    hinglish: "In groups me daalo",
    hindi: "इन समूहों में डालें",
  },
  'bulk.removeFrom': {
    english: "Take out of groups",
    hinglish: "In groups se nikalo",
    hindi: "इन समूहों से निकालें",
  },
  'bulk.moved': {
    english: "{n} chains moved",
    hinglish: "{n} chains bheji",
    hindi: "{n} श्रृंखलाएँ भेजीं",
  },

  // --- setup history (groups plan G6) --------------------------------------
  'setupHist.title': {
    english: "Setup history",
    hinglish: "Setup ka record",
    hindi: "सेटअप का रिकॉर्ड",
  },
  'setupHist.allKinds': {
    english: "All kinds",
    hinglish: "Sab tarah ke",
    hindi: "सब तरह के",
  },
  'setupHist.scope.chain': {
    english: "Chain",
    hinglish: "Chain",
    hindi: "श्रृंखला",
  },
  'setupHist.scope.group': {
    english: "Group",
    hinglish: "Group",
    hindi: "समूह",
  },
  'setupHist.scope.settings': {
    english: "Settings",
    hinglish: "Settings",
    hindi: "सेटिंग",
  },
  'setupHist.scope.checklist': {
    english: "Checklist",
    hinglish: "Checklist",
    hindi: "चेकलिस्ट",
  },
  'setupHist.scope.bulk': {
    english: "Bulk / copy",
    hinglish: "Ek saath / copy",
    hindi: "एक साथ / कॉपी",
  },
  'setupHist.a.settings_changed': {
    english: "Settings changed",
    hinglish: "Settings badli",
    hindi: "सेटिंग बदली",
  },
  'setupHist.a.group_created': {
    english: "Group created",
    hinglish: "Group bana",
    hindi: "समूह बना",
  },
  'setupHist.a.group_updated': {
    english: "Group changed",
    hinglish: "Group badla",
    hindi: "समूह बदला",
  },
  'setupHist.a.group_deleted': {
    english: "Group deleted",
    hinglish: "Group hata",
    hindi: "समूह हटा",
  },
  'setupHist.a.checklist_created': {
    english: "Checklist added",
    hinglish: "Checklist joda",
    hindi: "चेकलिस्ट जोड़ी",
  },
  'setupHist.a.checklist_updated': {
    english: "Checklist changed",
    hinglish: "Checklist badli",
    hindi: "चेकलिस्ट बदली",
  },
  'setupHist.a.checklist_deleted': {
    english: "Checklist stopped",
    hinglish: "Checklist band",
    hindi: "चेकलिस्ट बंद",
  },
  'setupHist.a.chains_switched': {
    english: "Chains switched on / off",
    hinglish: "Chains on/off hui",
    hindi: "श्रृंखलाएँ चालू/बंद",
  },
  'setupHist.a.chains_moved': {
    english: "Chains moved between groups",
    hinglish: "Chains group badle",
    hindi: "श्रृंखलाएँ समूह बदले",
  },
  'setupHist.a.chain_copied': {
    english: "Chain copied",
    hinglish: "Chain ki copy",
    hindi: "श्रृंखला की कॉपी",
  },
  'setupHist.a.group_copied': {
    english: "Group copied",
    hinglish: "Group ki copy",
    hindi: "समूह की कॉपी",
  },
  'setupHist.a.chain_created': {
    english: "Chain created",
    hinglish: "Chain bani",
    hindi: "श्रृंखला बनी",
  },
  'setupHist.a.chain_updated': {
    english: "Chain changed",
    hinglish: "Chain badli",
    hindi: "श्रृंखला बदली",
  },
  'setupHist.a.chain_deleted': {
    english: "Chain deleted",
    hinglish: "Chain hatayi",
    hindi: "श्रृंखला हटाई",
  },
  'setupHist.a.step_created': {
    english: "Step added",
    hinglish: "Step joda",
    hindi: "चरण जोड़ा",
  },
  'setupHist.a.step_updated': {
    english: "Step changed",
    hinglish: "Step badla",
    hindi: "चरण बदला",
  },
  'setupHist.a.step_deleted': {
    english: "Step deleted",
    hinglish: "Step hataya",
    hindi: "चरण हटाया",
  },
  'setupHist.a.steps_reordered': {
    english: "Steps reordered",
    hinglish: "Steps ka kram badla",
    hindi: "चरणों का क्रम बदला",
  },
  'setupHist.a.tasks_moved': {
    english: "Tasks moved",
    hinglish: "Kaam bheje",
    hindi: "काम भेजे",
  },
  'setupHist.a.forms_retired': {
    english: "Old form kept",
    hinglish: "Purana form rakha",
    hindi: "पुराना फ़ॉर्म रखा",
  },
  'setupHist.a.people_resynced': {
    english: "Tasks given to step people",
    hinglish: "Kaam step ke logon ko",
    hindi: "काम चरण के लोगों को",
  },
  'mi.tab': {
    english: "Missing info",
    hinglish: "Missing info",
    hindi: "अधूरी जानकारी",
  },
  'mi.title': {
    english: "Missing info follow-up",
    hinglish: "Missing info follow-up",
    hindi: "अधूरी जानकारी की पड़ताल",
  },
  'mi.intro': {
    english: "When ON, a form with any question left blank becomes a task for the person who filled it. Turn it on for the whole business, a group, a chain, one step or one form — the most specific one wins.",
    hinglish: "ON karne par jis form mein koi bhi sawal khali reh gaya, uska task fill karne wale ko jata hai. Poore business, group, chain, ek step ya ek form par on karo — sabse specific wala chalta hai.",
    hindi: "चालू करने पर जिस फ़ॉर्म में कोई भी सवाल खाली रह गया, उसका काम भरने वाले को जाता है। पूरे बिज़नेस, ग्रुप, चेन, एक स्टेप या एक फ़ॉर्म पर चालू करें — सबसे ख़ास वाला चलता है।",
  },
  'mi.ownerOnly': {
    english: "Only the owner can turn this on or off.",
    hinglish: "Sirf owner ise on/off kar sakta hai.",
    hindi: "सिर्फ़ मालिक इसे चालू/बंद कर सकता है।",
  },
  'mi.rules': {
    english: "Where it is on",
    hinglish: "Kahan on hai",
    hindi: "कहाँ चालू है",
  },
  'mi.forms.blankN': {
    english: "{n} entries with blanks",
    hinglish: "{n} entries mein khaali",
    hindi: "{n} एंट्री में खाली",
  },
  'mi.nOn': {
    english: "{n} on",
    hinglish: "{n} on",
    hindi: "{n} चालू",
  },
  'mi.onFrom': {
    english: "On from {level}",
    hinglish: "{level} se on",
    hindi: "{level} से चालू",
  },
  'mi.listHint': {
    english: "Turn it on or off right here. A row's own setting beats the level above it.",
    hinglish: "Yahin on/off karo. Jis row ki apni setting hai, wahi chalegi, upar wale level ki nahi.",
    hindi: "यहीं चालू/बंद करें। जिस पंक्ति की अपनी सेटिंग है, वही चलेगी।",
  },
  'mi.search': {
    english: "Search",
    hinglish: "Dhundho",
    hindi: "खोजें",
  },
  'mi.nothingHere': {
    english: "Nothing here yet.",
    hinglish: "Yahan abhi kuch nahi hai.",
    hindi: "यहाँ अभी कुछ नहीं है।",
  },
  'mi.noRules': {
    english: "Not on anywhere yet.",
    hinglish: "Abhi kahin on nahi hai.",
    hindi: "अभी कहीं चालू नहीं है।",
  },
  'mi.scope.org': {
    english: "Whole business",
    hinglish: "Poora business",
    hindi: "पूरा बिज़नेस",
  },
  'mi.scope.group': {
    english: "Group",
    hinglish: "Group",
    hindi: "ग्रुप",
  },
  'mi.scope.chain': {
    english: "Chain",
    hinglish: "Chain",
    hindi: "चेन",
  },
  'mi.scope.step': {
    english: "Chain step",
    hinglish: "Chain ka step",
    hindi: "चेन का स्टेप",
  },
  'mi.scope.form': {
    english: "Form",
    hinglish: "Form",
    hindi: "फ़ॉर्म",
  },
  'mi.pickTarget': {
    english: "Pick which one",
    hinglish: "Kaunsa chuno",
    hindi: "चुनें कौन सा",
  },
  'mi.add': {
    english: "Turn on here",
    hinglish: "Yahan on karo",
    hindi: "यहाँ चालू करें",
  },
  'mi.on': {
    english: "On",
    hinglish: "On",
    hindi: "चालू",
  },
  'mi.off': {
    english: "Off",
    hinglish: "Off",
    hindi: "बंद",
  },
  'mi.mode': {
    english: "Tasks",
    hinglish: "Tasks",
    hindi: "काम",
  },
  'mi.mode.auto': {
    english: "Made automatically",
    hinglish: "Apne aap ban jayein",
    hindi: "अपने आप बनें",
  },
  'mi.mode.manual': {
    english: "I pick from the list",
    hinglish: "Main list se chunu",
    hindi: "मैं सूची से चुनूँ",
  },
  'mi.dueHours': {
    english: "Hours to fill",
    hinglish: "Bharne ke ghante",
    hindi: "भरने के घंटे",
  },
  'mi.questions': {
    english: "Only these questions",
    hinglish: "Sirf ye sawal",
    hindi: "सिर्फ़ ये सवाल",
  },
  'mi.questionsHint': {
    english: "Leave empty = every blank question counts",
    hinglish: "Khali = har khali sawal ginega",
    hindi: "खाली = हर खाली सवाल गिना जाएगा",
  },
  'mi.assignees': {
    english: "Who gets the tasks",
    hinglish: "Task kisko jaye",
    hindi: "काम किसे जाए",
  },
  'mi.assigneesHint': {
    english: "Leave empty = the step's block rules pick the person; else whoever filled the form",
    hinglish: "Khali = step ke block rule se sahi aadmi ko; warna jisne form bhara usi ko",
    hindi: "खाली = स्टेप के ब्लॉक नियम से सही व्यक्ति को; वरना जिसने फ़ॉर्म भरा उसी को",
  },
  'mi.saved': {
    english: "Saved",
    hinglish: "Save ho gaya",
    hindi: "सेव हो गया",
  },
  'mi.previewTitle': {
    english: "Turn it on here?",
    hinglish: "Yahan on karein?",
    hindi: "यहाँ चालू करें?",
  },
  'mi.previewFound': {
    english: "This finds {n} forms with blanks.",
    hinglish: "Isse {n} forms mile jinme sawal khali hain.",
    hindi: "इससे {n} फ़ॉर्म मिले जिनमें सवाल खाली हैं।",
  },
  'mi.previewNone': {
    english: "Nothing is missing right now.",
    hinglish: "Abhi kuch missing nahi hai.",
    hindi: "अभी कुछ अधूरा नहीं है।",
  },
  'mi.previewAuto': {
    english: "Tasks will be made for all of them right away, and for every new form.",
    hinglish: "Sab ke task abhi ban jayenge, aur har naye form ka bhi.",
    hindi: "सबके काम अभी बन जाएँगे, और हर नए फ़ॉर्म का भी।",
  },
  'mi.previewManual': {
    english: "No task is made until you pick them from the list.",
    hinglish: "Jab tak aap list se na chuno, koi task nahi banega.",
    hindi: "जब तक आप सूची से न चुनें, कोई काम नहीं बनेगा।",
  },
  'mi.confirmOn': {
    english: "Turn on",
    hinglish: "On karo",
    hindi: "चालू करें",
  },
  'mi.list': {
    english: "Who left what blank",
    hinglish: "Kisne kya khali chhoda",
    hindi: "किसने क्या खाली छोड़ा",
  },
  'mi.byUser': {
    english: "By person",
    hinglish: "Person ke hisaab se",
    hindi: "व्यक्ति के अनुसार",
  },
  'mi.byForm': {
    english: "By form",
    hinglish: "Form ke hisaab se",
    hindi: "फ़ॉर्म के अनुसार",
  },
  'mi.byQuestion': {
    english: "By question",
    hinglish: "Sawal ke hisaab se",
    hindi: "सवाल के अनुसार",
  },
  'mi.each': {
    english: "One by one",
    hinglish: "Ek ek",
    hindi: "एक-एक",
  },
  'mi.nSubs': {
    english: "{n} forms",
    hinglish: "{n} forms",
    hindi: "{n} फ़ॉर्म",
  },
  'mi.listEmpty': {
    english: "Nothing to show. Turn it on above, or everything is filled.",
    hinglish: "Dikhane ko kuch nahi. Upar on karo, ya sab bhara hua hai.",
    hindi: "दिखाने को कुछ नहीं। ऊपर चालू करें, या सब भरा हुआ है।",
  },
  'mi.makeAll': {
    english: "Make tasks for all",
    hinglish: "Sab ke task banao",
    hindi: "सबके काम बनाएँ",
  },
  'mi.giveMe': {
    english: "Give all to me",
    hinglish: "Sab mujhe do",
    hindi: "सब मुझे दें",
  },
  'mi.makeSelected': {
    english: "Make tasks for selected ({n})",
    hinglish: "Chune hue ke task banao ({n})",
    hindi: "चुने हुए के काम बनाएँ ({n})",
  },
  'mi.makeFor': {
    english: "Make tasks",
    hinglish: "Task banao",
    hindi: "काम बनाएँ",
  },
  'mi.assignTo': {
    english: "Give to",
    hinglish: "Kisko do",
    hindi: "किसे दें",
  },
  'mi.createdN': {
    english: "{n} tasks made",
    hinglish: "{n} task ban gaye",
    hindi: "{n} काम बन गए",
  },
  'mi.alreadyN': {
    english: "{n} already had a task",
    hinglish: "{n} ka task pehle se tha",
    hindi: "{n} का काम पहले से था",
  },
  'ep.title': {
    english: "Buttons on the Tasks page",
    hinglish: "Tasks page ke buttons",
    hindi: "टास्क पेज के बटन",
  },
  'ep.hint': {
    english: "Forms people start from the Tasks page, and whose entries someone is answerable for. Works for any form.",
    hinglish: "Jo forms log Tasks page se shuru karte hain, aur jinki entries ki kisi ki jimmedari hai. Kisi bhi form ke liye.",
    hindi: "जो फ़ॉर्म लोग टास्क पेज से शुरू करते हैं, और जिनकी एंट्री की किसी की ज़िम्मेदारी है। किसी भी फ़ॉर्म के लिए।",
  },
  'ep.add': {
    english: "Add a button",
    hinglish: "Button jodo",
    hindi: "बटन जोड़ें",
  },
  'ep.form': {
    english: "Form",
    hinglish: "Form",
    hindi: "फ़ॉर्म",
  },
  'ep.label': {
    english: "Button name",
    hinglish: "Button ka naam",
    hindi: "बटन का नाम",
  },
  'ep.labelHint': {
    english: "Empty = the form's name",
    hinglish: "Khali = form ka naam",
    hindi: "खाली = फ़ॉर्म का नाम",
  },
  'ep.canStart': {
    english: "Can fill a new entry",
    hinglish: "Nayi entry bhar sake",
    hindi: "नई एंट्री भर सके",
  },
  'ep.showMine': {
    english: "Show today's entries",
    hinglish: "Aaj ki entries dikhao",
    hindi: "आज की एंट्री दिखाएँ",
  },
  'ep.who': {
    english: "Who gets it",
    hinglish: "Kisko dikhe",
    hindi: "किसे दिखे",
  },
  'ep.who.form': {
    english: "Form's audience",
    hinglish: "Form ka audience",
    hindi: "फ़ॉर्म का ऑडियंस",
  },
  'ep.who.all': {
    english: "Everyone",
    hinglish: "Sab",
    hindi: "सभी",
  },
  'ep.who.roles': {
    english: "Roles",
    hinglish: "Roles",
    hindi: "रोल",
  },
  'ep.who.users': {
    english: "People",
    hinglish: "Log",
    hindi: "लोग",
  },
  'ep.role.agent': {
    english: "Agents",
    hinglish: "Agents",
    hindi: "एजेंट",
  },
  'ep.role.manager': {
    english: "Managers",
    hinglish: "Managers",
    hindi: "मैनेजर",
  },
  'ep.scope': {
    english: "Whose entries they can open and fix",
    hinglish: "Kiski entries khol aur theek kar sakte hain",
    hindi: "किसकी एंट्री खोल और ठीक कर सकते हैं",
  },
  'ep.scope.own': {
    english: "Only their own",
    hinglish: "Sirf apni",
    hindi: "सिर्फ़ अपनी",
  },
  'ep.scope.all': {
    english: "Every entry of this form",
    hinglish: "Is form ki sabhi entries",
    hindi: "इस फ़ॉर्म की सभी एंट्री",
  },
  'ep.scopeWarn': {
    english: "Anyone covered can change any person's entry of this form. Every change shows in its history with their name.",
    hinglish: "Jinko ye mila hai wo is form ki kisi ki bhi entry badal sakte hain. Har badlav history me unke naam ke saath dikhta hai.",
    hindi: "जिन्हें यह मिला है वे इस फ़ॉर्म की किसी की भी एंट्री बदल सकते हैं। हर बदलाव उनके नाम के साथ हिस्ट्री में दिखता है।",
  },
  'ep.notInAudience': {
    english: "Not in the form's audience yet, so this button will not show for them: {list}",
    hinglish: "Form ke audience me abhi nahi hain, isliye unko ye button nahi dikhega: {list}",
    hindi: "फ़ॉर्म के ऑडियंस में अभी नहीं हैं, इसलिए उन्हें यह बटन नहीं दिखेगा: {list}",
  },
  'ep.addToAudience': {
    english: "Add them to the form's audience",
    hinglish: "Form ke audience me jodo",
    hindi: "फ़ॉर्म के ऑडियंस में जोड़ें",
  },
  'ep.changeAudienceByHand': {
    english: "Change the form's audience in the form's settings to let them in.",
    hinglish: "Unko andar lene ke liye form ki settings me audience badlo.",
    hindi: "उन्हें शामिल करने के लिए फ़ॉर्म की सेटिंग में ऑडियंस बदलें।",
  },
  'ep.audienceAdded': {
    english: "Added to the form's audience",
    hinglish: "Form ke audience me jod diya",
    hindi: "फ़ॉर्म के ऑडियंस में जोड़ दिया",
  },
  'ep.draft': {
    english: "This form is not published, so the button will not show.",
    hinglish: "Ye form publish nahi hai, isliye button nahi dikhega.",
    hindi: "यह फ़ॉर्म पब्लिश नहीं है, इसलिए बटन नहीं दिखेगा।",
  },
  'ep.chainOff': {
    english: "The chain is switched off, so these buttons do not show yet.",
    hinglish: "Chain band hai, isliye ye buttons abhi nahi dikhenge.",
    hindi: "चेन बंद है, इसलिए ये बटन अभी नहीं दिखेंगे।",
  },
  'ep.remove': {
    english: "Remove",
    hinglish: "Hatao",
    hindi: "हटाएँ",
  },
  'ep.pickForm': {
    english: "Pick a form",
    hinglish: "Form chuno",
    hindi: "फ़ॉर्म चुनें",
  },
  'ep.entries': {
    english: "Entries",
    hinglish: "Entries",
    hindi: "एंट्री",
  },
  'ep.myToday': {
    english: "Entries today: {name}",
    hinglish: "Aaj ki entries: {name}",
    hindi: "आज की एंट्री: {name}",
  },
  'ep.allToday': {
    english: "Today's entries (everyone's)",
    hinglish: "Aaj ki entries (sabki)",
    hindi: "आज की एंट्री (सभी की)",
  },
  'ep.none': {
    english: "No entries today",
    hinglish: "Aaj koi entry nahi",
    hindi: "आज कोई एंट्री नहीं",
  },
  'ep.edit': {
    english: "Open / fix",
    hinglish: "Kholo / theek karo",
    hindi: "खोलें / ठीक करें",
  },
  'ep.by': {
    english: "by {name}",
    hinglish: "{name} ne",
    hindi: "{name} द्वारा",
  },
  'mi.hasTask': {
    english: "Task made",
    hinglish: "Task ban chuka",
    hindi: "काम बन चुका",
  },
  'mi.blank': {
    english: "Blank: {list}",
    hinglish: "Khali: {list}",
    hindi: "खाली: {list}",
  },
  'mi.mineTitle': {
    english: "Missing info",
    hinglish: "Missing info",
    hindi: "अधूरी जानकारी",
  },
  'mi.mineHint': {
    english: "Forms you filled where some questions were left blank. Fill them from here.",
    hinglish: "Aapke bhare forms jinme kuch sawal khali hain. Yahin se bhar do.",
    hindi: "आपके भरे फ़ॉर्म जिनमें कुछ सवाल खाली हैं। यहीं से भरें।",
  },
  'mi.mineNone': {
    english: "Nothing missing. Well done!",
    hinglish: "Kuch missing nahi. Shabaash!",
    hindi: "कुछ अधूरा नहीं। शाबाश!",
  },
  'mi.fill': {
    english: "Fill now",
    hinglish: "Abhi bharo",
    hindi: "अभी भरें",
  },
  'mi.noPersonN': {
    english: "{n} have no known submitter — pick who gets them",
    hinglish: "{n} ka fill karne wala pata nahi — chuno kisko dena hai",
    hindi: "{n} को भरने वाला पता नहीं — चुनें किसे देना है",
  },
  'setupHist.a.missing_info_changed': {
    english: "Missing info rule changed",
    hinglish: "Missing info rule badla",
    hindi: "अधूरी जानकारी का नियम बदला",
  },
  'mi.savedToast': {
    english: "Saved",
    hinglish: "Save ho gaya",
    hindi: "सेव हो गया",
  },

  // --- planning (plan the next step before it starts) and "I'm doing it" ----
  'plan.settingTitle': {
    english: "After this step",
    hinglish: "Iske baad agla kaam",
    hindi: "इसके बाद अगला काम",
  },
  'plan.startNow': {
    english: "Start the next step at once",
    hinglish: "Agla step turant shuru ho",
    hindi: "अगला चरण तुरंत शुरू हो",
  },
  'plan.startPlanned': {
    english: "Wait until it is planned",
    hinglish: "Plan hone tak ruke",
    hindi: "योजना बनने तक रुके",
  },
  'plan.settingHelp': {
    english: "Items wait in a \"To plan\" list with no deadline and no alerts, until a planner picks the next step and the day.",
    hinglish: "Item \"Plan karo\" list mein rukte hain — na deadline, na alert — jab tak planner agla step aur din na chune.",
    hindi: "आइटम \"योजना\" सूची में रुकते हैं — न समय-सीमा, न सूचना — जब तक योजनाकार अगला चरण और दिन न चुने।",
  },
  'plan.planners': {
    english: "Planners",
    hinglish: "Planner",
    hindi: "योजनाकार",
  },
  'plan.plannersHelp': {
    english: "Empty = this step's people. Owner, admin and manager can always plan.",
    hinglish: "Khaali = is step ke log. Owner, admin aur manager hamesha plan kar sakte hain.",
    hindi: "खाली = इस चरण के लोग। मालिक, एडमिन और मैनेजर हमेशा योजना बना सकते हैं।",
  },
  'plan.options': {
    english: "Next steps the planner can pick",
    hinglish: "Planner kaunse agle step chun sakta hai",
    hindi: "योजनाकार कौन से अगले चरण चुन सकता है",
  },
  'plan.optionsHelp': {
    english: "Empty = any other step",
    hinglish: "Khaali = koi bhi doosra step",
    hindi: "खाली = कोई भी दूसरा चरण",
  },
  'plan.pickPerson': {
    english: "Planner can choose who does it",
    hinglish: "Planner chun sakta hai kaun karega",
    hindi: "योजनाकार चुन सकता है कौन करेगा",
  },
  'plan.shifts': {
    english: "Shifts (optional)",
    hinglish: "Shift (zaroori nahi)",
    hindi: "शिफ्ट (ज़रूरी नहीं)",
  },
  'plan.shiftsHelp': {
    english: "e.g. Day, Night",
    hinglish: "jaise Din, Raat",
    hindi: "जैसे दिन, रात",
  },
  'plan.remindAfter': {
    english: "Remind planners after (days)",
    hinglish: "Kitne din baad planner ko yaad dilayein",
    hindi: "कितने दिन बाद योजनाकार को याद दिलाएँ",
  },
  'plan.remindHelp': {
    english: "Empty = no reminder",
    hinglish: "Khaali = koi reminder nahi",
    hindi: "खाली = कोई याद नहीं",
  },
  'plan.dailyLimit': {
    english: "Most per day on this step",
    hinglish: "Is step par ek din mein zyada se zyada",
    hindi: "इस चरण पर एक दिन में अधिकतम",
  },
  'plan.dailyLimitHelp': {
    english: "Planners are warned when a day goes over. Empty = no limit.",
    hinglish: "Din bhar jaane par planner ko chetavani milegi. Khaali = koi limit nahi.",
    hindi: "दिन भर जाने पर योजनाकार को चेतावनी मिलेगी। खाली = कोई सीमा नहीं।",
  },
  'plan.claimHours': {
    english: "\"I'm doing it\" (hours)",
    hinglish: "\"Main kar raha hoon\" (ghante)",
    hindi: "\"मैं कर रहा हूँ\" (घंटे)",
  },
  'chain.instructions': {
    english: "How to do this step",
    hinglish: "Ye step kaise karna hai",
    hindi: "यह चरण कैसे करना है",
  },
  'chain.instructionsHelp': {
    english: "Plain words for the worker; shown on their card. Optional.",
    hinglish: "Worker ke liye saaf shabdon mein; unke card par dikhega. Zaroori nahi.",
    hindi: "कर्मचारी के लिए सरल शब्दों में; उनके कार्ड पर दिखेगा। ज़रूरी नहीं।",
  },
  'work.w4.what': {
    english: "What",
    hinglish: "Kya karna hai",
    hindi: "क्या करना है",
  },
  'work.w4.when': {
    english: "When",
    hinglish: "Kab tak",
    hindi: "कब तक",
  },
  'work.w4.who': {
    english: "Who",
    hinglish: "Kaun karega",
    hindi: "कौन करेगा",
  },
  'work.howTo': {
    english: "How to do it",
    hinglish: "Kaise karna hai",
    hindi: "कैसे करना है",
  },
  'plan.claimHelp': {
    english: "On shared tasks a worker can take the task for these hours; others see who. Empty = off.",
    hinglish: "Shared kaam ko ek worker itne ghante ke liye le sakta hai; baaki ko naam dikhega. Khaali = band.",
    hindi: "साझा काम को एक कर्मचारी इतने घंटे के लिए ले सकता है; बाकी को नाम दिखेगा। खाली = बंद।",
  },
  'plan.navTitle': {
    english: "Plan",
    hinglish: "Plan karo",
    hindi: "योजना",
  },
  'plan.listsTitle': {
    english: "To plan",
    hinglish: "Plan karna hai",
    hindi: "योजना बाकी",
  },
  'plan.listsEmpty': {
    english: "Nothing is waiting to be planned",
    hinglish: "Plan karne ke liye kuch nahi ruka",
    hindi: "योजना के लिए कुछ नहीं रुका",
  },
  'plan.waitingCount': {
    english: "{n} waiting",
    hinglish: "{n} ruke hain",
    hindi: "{n} रुके हैं",
  },
  'plan.oldest': {
    english: "on this list up to {n} days",
    hinglish: "list pe {n} din tak se",
    hindi: "लिस्ट पर {n} दिन तक से",
  },
  'plan.waitingDays': {
    english: "{n} days waiting",
    hinglish: "{n} din se ruka",
    hindi: "{n} दिन से रुका",
  },
  'plan.waitingToday': {
    english: "waiting since today",
    hinglish: "aaj se ruka",
    hindi: "आज से रुका",
  },
  'plan.suggested': {
    english: "Suggested",
    hinglish: "Sujhaav",
    hindi: "सुझाव",
  },
  'plan.selectAll': {
    english: "Select all",
    hinglish: "Sab chuno",
    hindi: "सब चुनें",
  },
  'plan.selected': {
    english: "{n} selected",
    hinglish: "{n} chune",
    hindi: "{n} चुने",
  },
  'plan.search': {
    english: "Search number or details",
    hinglish: "Number ya detail dhoondo",
    hindi: "नंबर या जानकारी खोजें",
  },
  'plan.nextStep': {
    english: "Next step",
    hinglish: "Agla step",
    hindi: "अगला चरण",
  },
  'plan.day': {
    english: "Day",
    hinglish: "Din",
    hindi: "दिन",
  },
  'plan.today': {
    english: "Today",
    hinglish: "Aaj",
    hindi: "आज",
  },
  'plan.tomorrow': {
    english: "Tomorrow",
    hinglish: "Kal",
    hindi: "कल",
  },
  'plan.pickDay': {
    english: "Pick a day",
    hinglish: "Din chuno",
    hindi: "दिन चुनें",
  },
  'plan.who': {
    english: "Who",
    hinglish: "Kaun karega",
    hindi: "कौन करेगा",
  },
  'plan.whoDefault': {
    english: "Step's people",
    hinglish: "Step ke log",
    hindi: "चरण के लोग",
  },
  'plan.sumDone': {
    english: "{n} done on the day",
    hinglish: "{n} din pe hue",
    hindi: "{n} दिन पर हुए",
  },
  'plan.sumLater': {
    english: "{n} done later",
    hinglish: "{n} baad mein hue",
    hindi: "{n} बाद में हुए",
  },
  'plan.sumMissed': {
    english: "{n} missed",
    hinglish: "{n} chhoote",
    hindi: "{n} छूटे",
  },
  'plan.sumOpen': {
    english: "{n} open",
    hinglish: "{n} baaki",
    hindi: "{n} बाकी",
  },
  'plan.sumSkipped': {
    english: "{n} not needed",
    hinglish: "{n} zaroorat nahi",
    hindi: "{n} ज़रूरत नहीं",
  },
  'plan.missedTitle': {
    english: "Missed — plan again",
    hinglish: "Chhoot gaye — dobara plan karo",
    hindi: "छूट गए — दोबारा प्लान करो",
  },
  'plan.missedHelp': {
    english: "Planned for a past day and still not done. Pick a new day.",
    hinglish: "Pichhle din ke liye plan the, abhi tak nahi hue. Naya din chuno.",
    hindi: "पिछले दिन के लिए प्लान थे, अभी तक नहीं हुए। नया दिन चुनो।",
  },
  'plan.missedBadge': {
    english: "Missed",
    hinglish: "Chhoota",
    hindi: "छूटा",
  },
  'plan.planAgain': {
    english: "Plan again",
    hinglish: "Dobara plan karo",
    hindi: "दोबारा प्लान करो",
  },
  'plan.wasFor': {
    english: "Was for {date}",
    hinglish: "{date} ke liye tha",
    hindi: "{date} के लिए था",
  },
  'plan.weekAdherence': {
    english: "This week: {done} of {planned} done on their day ({pct}%)",
    hinglish: "Is hafte: {planned} mein se {done} apne din pe hue ({pct}%)",
    hindi: "इस हफ्ते: {planned} में से {done} अपने दिन पर हुए ({pct}%)",
  },
  'plan.planNow': {
    english: "Plan",
    hinglish: "Plan karo",
    hindi: "प्लान करो",
  },
  'plan.filterAny': {
    english: "All",
    hinglish: "Sab",
    hindi: "सब",
  },
  'plan.sortBy': {
    english: "Sort",
    hinglish: "Kram",
    hindi: "क्रम",
  },
  'plan.sortWaiting': {
    english: "Longest on the list",
    hinglish: "List pe sabse purane",
    hindi: "लिस्ट पर सबसे पुराने",
  },
  'plan.sortAge': {
    english: "Oldest by {field}",
    hinglish: "{field} se sabse purane",
    hindi: "{field} से सबसे पुराने",
  },
  'plan.sortNumber': {
    english: "Number",
    hinglish: "Number",
    hindi: "नंबर",
  },
  'plan.age': {
    english: "{field}: {age} ago",
    hinglish: "{field}: {age} pehle",
    hindi: "{field}: {age} पहले",
  },
  'plan.ageDays': {
    english: "{n} d",
    hinglish: "{n} din",
    hindi: "{n} दिन",
  },
  'plan.ageMonths': {
    english: "{n} mo",
    hinglish: "{n} mahine",
    hindi: "{n} महीने",
  },
  'plan.ageYears': {
    english: "{n} yr",
    hinglish: "{n} saal",
    hindi: "{n} साल",
  },
  'plan.clearFilters': {
    english: "Clear filters",
    hinglish: "Filter hatao",
    hindi: "फ़िल्टर हटाओ",
  },
  'plan.urgent': {
    english: "Urgent",
    hinglish: "Urgent",
    hindi: "अर्जेंट",
  },
  'plan.markUrgent': {
    english: "Mark urgent",
    hinglish: "Urgent karo",
    hindi: "अर्जेंट करो",
  },
  'plan.unmarkUrgent': {
    english: "Not urgent",
    hinglish: "Urgent hatao",
    hindi: "अर्जेंट हटाओ",
  },
  'plan.groupBy': {
    english: "Group by",
    hinglish: "Group karo",
    hindi: "ग्रुप करो",
  },
  'plan.groupNone': {
    english: "No grouping",
    hinglish: "Group nahi",
    hindi: "ग्रुप नहीं",
  },
  'plan.selectGroup': {
    english: "Select these {n}",
    hinglish: "Ye {n} chuno",
    hindi: "ये {n} चुनो",
  },
  'plan.batch': {
    english: "Lot / batch (optional)",
    hinglish: "Lot / batch (zaroori nahi)",
    hindi: "लॉट / बैच (ज़रूरी नहीं)",
  },
  'plan.shift': {
    english: "Shift",
    hinglish: "Shift",
    hindi: "शिफ्ट",
  },
  'plan.note': {
    english: "Note for workers (optional)",
    hinglish: "Worker ke liye note (zaroori nahi)",
    hindi: "कर्मचारियों के लिए नोट (ज़रूरी नहीं)",
  },
  'plan.spread': {
    english: "Fill days by the daily limit",
    hinglish: "Roz ki limit se din bharo",
    hindi: "रोज़ की सीमा से दिन भरें",
  },
  'plan.spreadHint': {
    english: "From the chosen day, each working day up to the limit; the rest go to later days (not late).",
    hinglish: "Chune din se, har kaam ke din limit tak; baaki aage ke din (late nahi gine jayenge).",
    hindi: "चुने दिन से, हर कामकाजी दिन सीमा तक; बाकी आगे के दिन (देर नहीं गिने जाएँगे)।",
  },
  'plan.previewTitle': {
    english: "Plan like this?",
    hinglish: "Aise plan karein?",
    hindi: "ऐसे योजना बनाएँ?",
  },
  'plan.previewYes': {
    english: "Yes, plan",
    hinglish: "Haan, plan karo",
    hindi: "हाँ, योजना बनाएँ",
  },
  'plan.openTab': {
    english: "Open work",
    hinglish: "Chalu kaam",
    hindi: "चालू काम",
  },
  'plan.openHint': {
    english: "Work not started at any step: give it a day and who. A later day hides it until that morning.",
    hinglish: "Kisi bhi step ka shuru na hua kaam: din aur kaun tay karo. Aage ka din ho to us subah tak chhupa rahega.",
    hindi: "किसी भी स्टेप का शुरू न हुआ काम: दिन और कौन तय करें। आगे का दिन हो तो उस सुबह तक छिपा रहेगा।",
  },
  'plan.openEmpty': {
    english: "No open work to plan",
    hinglish: "Plan karne ko koi chalu kaam nahi",
    hindi: "योजना के लिए कोई चालू काम नहीं",
  },
  'plan.allSteps': {
    english: "All steps",
    hinglish: "Sab steps",
    hindi: "सभी स्टेप",
  },
  'plan.loadTitle': {
    english: "Load vs daily limit",
    hinglish: "Load vs roz ki limit",
    hindi: "लोड बनाम रोज़ की सीमा",
  },
  'plan.setupTab': {
    english: "What gets planned",
    hinglish: "Kya plan hoga",
    hindi: "क्या प्लान होगा",
  },
  'plan.setupHint': {
    english: "Turn planning on for any step of any chain. Items wait in its To plan list until someone gives them a day, next step and who.",
    hinglish: "Kisi bhi chain ke kisi bhi step par planning on karo. Items uski To plan list mein rukenge jab tak koi din, agla step aur kaun tay na kare.",
    hindi: "किसी भी चेन के किसी भी स्टेप पर प्लानिंग चालू करें। आइटम उसकी सूची में रुकेंगे जब तक कोई दिन, अगला स्टेप और कौन तय न करे।",
  },
  'plan.setupNoChains': {
    english: "No chains yet. Make one in FMS first.",
    hinglish: "Abhi koi chain nahi. Pehle FMS mein chain banao.",
    hindi: "अभी कोई चेन नहीं। पहले FMS में चेन बनाएँ।",
  },
  'plan.setupOn': {
    english: "Planned",
    hinglish: "Planning on",
    hindi: "प्लानिंग चालू",
  },
  'plan.setupLimit': {
    english: "Daily limit",
    hinglish: "Roz ki limit",
    hindi: "रोज़ की सीमा",
  },
  'plan.setupPlanAfter': {
    english: "Plan after this step",
    hinglish: "Is step ke baad plan karo",
    hindi: "इस स्टेप के बाद प्लान करें",
  },
  'plan.setupMode': {
    english: "When it waits",
    hinglish: "Kab rukega",
    hindi: "कब रुकेगा",
  },
  'plan.setupModeAfter': {
    english: "After its form is filled",
    hinglish: "Form bharne ke baad",
    hindi: "फ़ॉर्म भरने के बाद",
  },
  'plan.setupModeInstead': {
    english: "As soon as it arrives (no form)",
    hinglish: "Pahunchte hi (form nahi)",
    hindi: "पहुँचते ही (फ़ॉर्म नहीं)",
  },
  'plan.setupPlanners': {
    english: "Who plans",
    hinglish: "Kaun plan karega",
    hindi: "कौन प्लान करेगा",
  },
  'plan.setupPlannersDefault': {
    english: "The step's people",
    hinglish: "Step ke log",
    hindi: "स्टेप के लोग",
  },
  'plan.setupOptions': {
    english: "Next steps allowed",
    hinglish: "Aage kaunse step chun sakte",
    hindi: "आगे कौन से स्टेप चुन सकते",
  },
  'plan.setupOptionsDefault': {
    english: "Any step",
    hinglish: "Koi bhi step",
    hindi: "कोई भी स्टेप",
  },
  'plan.setupRemind': {
    english: "Remind planners after days",
    hinglish: "Kitne din baad planner ko yaad dilao",
    hindi: "कितने दिन बाद याद दिलाएँ",
  },
  'plan.setupPickPerson': {
    english: "Planner picks who does it",
    hinglish: "Planner chune kaun karega",
    hindi: "प्लानर चुने कौन करेगा",
  },
  'plan.setupTakeOpen': {
    english: "{n} items already went on from {step} and nobody started them. Bring them back to its To plan list?",
    hinglish: "{step} se {n} items aage ja chuke hain aur kisi ne shuru nahi kiye. Unhe wapas To plan list mein le aayein?",
    hindi: "{step} से {n} आइटम आगे जा चुके हैं और किसी ने शुरू नहीं किए। उन्हें वापस सूची में लाएँ?",
  },
  'plan.listsEmptySetup': {
    english: "No step is planned yet. Open What gets planned and turn planning on for a step.",
    hinglish: "Abhi kisi step par planning nahi. 'Kya plan hoga' kholkar kisi step par on karo.",
    hindi: "अभी किसी स्टेप पर प्लानिंग नहीं। 'क्या प्लान होगा' खोलकर चालू करें।",
  },
  'plan.anyChain': {
    english: "All chains",
    hinglish: "Sab chains",
    hindi: "सभी चेन",
  },
  'plan.anyPerson': {
    english: "Anyone",
    hinglish: "Koi bhi banda",
    hindi: "कोई भी",
  },
  'plan.olderThan': {
    english: "Waiting over (days)",
    hinglish: "Kitne din se zyada",
    hindi: "कितने दिन से ज़्यादा",
  },
  'plan.sortOldest': {
    english: "Oldest first",
    hinglish: "Sabse purana pehle",
    hindi: "सबसे पुराना पहले",
  },
  'plan.sortNewest': {
    english: "Newest first",
    hinglish: "Naya pehle",
    hindi: "नया पहले",
  },
  'plan.showMore': {
    english: "Show {n} more",
    hinglish: "{n} aur dikhao",
    hindi: "{n} और दिखाएँ",
  },
  'plan.daysOpen': {
    english: "{n} d open",
    hinglish: "{n} din se",
    hindi: "{n} दिन से",
  },
  'plan.clearSel': {
    english: "Clear",
    hinglish: "Hatao",
    hindi: "हटाएँ",
  },
  'nav.teams': {
    english: "Teams",
    hinglish: "Teams",
    hindi: "टीमें",
  },
  'teams.search': {
    english: "Search teams or people…",
    hinglish: "Team ya banda dhundho…",
    hindi: "टीम या व्यक्ति खोजें…",
  },
  'groups.search': {
    english: "Search groups…",
    hinglish: "Group dhundho…",
    hindi: "समूह खोजें…",
  },
  'common.noSearchMatch': {
    english: "Nothing matches your search",
    hinglish: "Search se kuch nahi mila",
    hindi: "खोज से कुछ नहीं मिला",
  },
  'teams.title': {
    english: "Teams",
    hinglish: "Teams",
    hindi: "टीमें",
  },
  'teams.subtitle': {
    english: "A team is a set of people. Their role in the team decides whose work they see and what they may do. Groups sort chains; member templates set how the app looks.",
    hinglish: "Team = logon ka set. Team mein role tay karta hai ki wo kiska kaam dekhe aur kya kar sake. Groups chains ko sort karte hain; member template app ka look tay karta hai.",
    hindi: "टीम = लोगों का समूह। टीम में भूमिका तय करती है कि वे किसका काम देखें और क्या कर सकें। ग्रुप चेन को छाँटते हैं; मेंबर टेम्पलेट ऐप का रूप तय करता है।",
  },
  'teams.powersNone': {
    english: "Own work only",
    hinglish: "Sirf apna kaam",
    hindi: "सिर्फ़ अपना काम",
  },
  'teams.powerSees': { english: "sees team", hinglish: "team dekhe", hindi: "टीम देखे" },
  'teams.powerReassign': { english: "reassigns", hinglish: "kaam badle", hindi: "काम बदले" },
  'teams.powerDecide': { english: "decides", hinglish: "faisla kare", hindi: "फ़ैसला करे" },
  'teams.powerFill': { english: "fills forms", hinglish: "form bhare", hindi: "फ़ॉर्म भरे" },
  'teams.add': {
    english: "New team",
    hinglish: "Nayi team",
    hindi: "नई टीम",
  },
  'teams.name': {
    english: "Name",
    hinglish: "Naam",
    hindi: "नाम",
  },
  'teams.lead': {
    english: "Lead",
    hinglish: "Lead",
    hindi: "प्रमुख",
  },
  'teams.members': {
    english: "Members",
    hinglish: "Log",
    hindi: "सदस्य",
  },
  'teams.note': {
    english: "Note",
    hinglish: "Note",
    hindi: "नोट",
  },
  'teams.empty': {
    english: "No teams yet. Make one: Cutting team, Office, Dispatch…",
    hinglish: "Abhi koi team nahi. Banao: Cutting team, Office, Dispatch…",
    hindi: "अभी कोई टीम नहीं। बनाएँ: कटिंग टीम, ऑफ़िस, डिस्पैच…",
  },
  'teams.deleteConfirm': {
    english: "Delete this team? Plans keep their people.",
    hinglish: "Team delete karni hai? Plans mein log rahenge.",
    hindi: "टीम हटानी है? प्लान में लोग रहेंगे।",
  },
  'teams.count': {
    english: "{n} people",
    hinglish: "{n} log",
    hindi: "{n} लोग",
  },
  'plan.board.tab': {
    english: "Calendar",
    hinglish: "Calendar",
    hindi: "कैलेंडर",
  },
  'plan.board.listTab': {
    english: "Planned list",
    hinglish: "Planned list",
    hindi: "प्लान सूची",
  },
  'plan.board.today': {
    english: "Today",
    hinglish: "Aaj",
    hindi: "आज",
  },
  'plan.board.day': {
    english: "Day",
    hinglish: "Din",
    hindi: "दिन",
  },
  'plan.board.week': {
    english: "Week",
    hinglish: "Hafta",
    hindi: "हफ़्ता",
  },
  'plan.board.twoWeeks': {
    english: "2 weeks",
    hinglish: "2 hafte",
    hindi: "2 हफ़्ते",
  },
  'plan.board.byTeam': {
    english: "Teams",
    hinglish: "Teams",
    hindi: "टीमें",
  },
  'plan.board.byStep': {
    english: "Steps",
    hinglish: "Steps",
    hindi: "स्टेप",
  },
  'plan.board.byPerson': {
    english: "People",
    hinglish: "Log",
    hindi: "लोग",
  },
  'plan.board.backlog': {
    english: "Backlog",
    hinglish: "Backlog",
    hindi: "बैकलॉग",
  },
  'plan.board.dragHint': {
    english: "Drag onto a day. Click an empty day to add. Drag a card to move it.",
    hinglish: "Kisi din par kheencho. Khaali din par click = naya. Card kheench kar din badlo.",
    hindi: "किसी दिन पर खींचें। खाली दिन पर क्लिक = नया। कार्ड खींचकर दिन बदलें।",
  },
  'plan.board.forms': {
    english: "Forms",
    hinglish: "Forms",
    hindi: "फ़ॉर्म",
  },
  'plan.board.checklists': {
    english: "Checklists",
    hinglish: "Checklists",
    hindi: "चेकलिस्ट",
  },
  'plan.board.otherWork': {
    english: "Forms, jobs, checklists",
    hinglish: "Forms, kaam, checklists",
    hindi: "फ़ॉर्म, काम, चेकलिस्ट",
  },
  'plan.board.noLane': {
    english: "No team",
    hinglish: "Bina team",
    hindi: "बिना टीम",
  },
  'plan.board.dayDone': {
    english: "{done}/{n} done",
    hinglish: "{done}/{n} hue",
    hindi: "{done}/{n} हुए",
  },
  'plan.board.done': {
    english: "done",
    hinglish: "hue",
    hindi: "हुए",
  },
  'plan.board.made': {
    english: "made",
    hinglish: "ban gaya",
    hindi: "बन गया",
  },
  'plan.board.repeatMove': {
    english: "A repeating card can't be dragged. Open it to change its days.",
    hinglish: "Repeat wala card kheench nahi sakte. Kholkar din badlo.",
    hindi: "दोहराने वाला कार्ड खींच नहीं सकते। खोलकर दिन बदलें।",
  },
  'plan.board.dropOpenText': {
    english: "Plan {n} items for {day}?",
    hinglish: "{n} items {day} ke liye plan karein?",
    hindi: "{n} आइटम {day} के लिए प्लान करें?",
  },
  'plan.board.moveTo': {
    english: "Move to",
    hinglish: "Kis din le jaayein",
    hindi: "किस दिन ले जाएँ",
  },
  'plan.board.moveN': {
    english: "Move {n}",
    hinglish: "{n} le jao",
    hindi: "{n} ले जाएँ",
  },
  'plan.board.unplanAll': {
    english: "Take off the plan",
    hinglish: "Plan se hatao",
    hindi: "प्लान से हटाएँ",
  },
  'plan.entry.new': {
    english: "Add to plan",
    hinglish: "Plan mein jodo",
    hindi: "प्लान में जोड़ें",
  },
  'plan.entry.edit': {
    english: "Plan card",
    hinglish: "Plan card",
    hindi: "प्लान कार्ड",
  },
  'plan.entry.kind.task': {
    english: "Job",
    hinglish: "Kaam",
    hindi: "काम",
  },
  'plan.entry.kind.form': {
    english: "Form to fill",
    hinglish: "Form bharwana",
    hindi: "फ़ॉर्म भरवाना",
  },
  'plan.entry.kind.checklist': {
    english: "Checklist",
    hinglish: "Checklist",
    hindi: "चेकलिस्ट",
  },
  'plan.entry.kind.route': {
    english: "Move items",
    hinglish: "Items aage bhejo",
    hindi: "आइटम आगे भेजें",
  },
  'plan.entry.what': {
    english: "What to do",
    hinglish: "Kya karna hai",
    hindi: "क्या करना है",
  },
  'plan.entry.team': {
    english: "Team",
    hinglish: "Team",
    hindi: "टीम",
  },
  'plan.entry.people': {
    english: "People",
    hinglish: "Log",
    hindi: "लोग",
  },
  'plan.entry.form': {
    english: "Form",
    hinglish: "Form",
    hindi: "फ़ॉर्म",
  },
  'plan.entry.fillForm': {
    english: "Fill",
    hinglish: "Bharo",
    hindi: "भरें",
  },
  'plan.entry.checklist': {
    english: "Checklist",
    hinglish: "Checklist",
    hindi: "चेकलिस्ट",
  },
  'plan.entry.cl.start': {
    english: "Start",
    hinglish: "Chalu karo",
    hindi: "चालू करें",
  },
  'plan.entry.cl.pause': {
    english: "Pause",
    hinglish: "Roko",
    hindi: "रोकें",
  },
  'plan.entry.cl.stop': {
    english: "Stop",
    hinglish: "Band karo",
    hindi: "बंद करें",
  },
  'plan.entry.cl.handover': {
    english: "Change doer",
    hinglish: "Doer badlo",
    hindi: "करने वाला बदलें",
  },
  'plan.entry.route': {
    english: "Move",
    hinglish: "Aage bhejo",
    hindi: "आगे भेजें",
  },
  'plan.entry.chain': {
    english: "Chain",
    hinglish: "Chain",
    hindi: "चेन",
  },
  'plan.entry.items': {
    english: "Items",
    hinglish: "Items",
    hindi: "आइटम",
  },
  'plan.entry.stages': {
    english: "Stages in order (day and who for each)",
    hinglish: "Stages kram se (har ek ka din aur kaun)",
    hindi: "स्टेज क्रम से (हर एक का दिन और कौन)",
  },
  'plan.entry.addStage': {
    english: "Add stage",
    hinglish: "Stage jodo",
    hindi: "स्टेज जोड़ें",
  },
  'plan.entry.repeat': {
    english: "Repeat",
    hinglish: "Dohrao",
    hindi: "दोहराएँ",
  },
  'plan.entry.until': {
    english: "Until (optional)",
    hinglish: "Kab tak (zaroori nahi)",
    hindi: "कब तक (ज़रूरी नहीं)",
  },
  'plan.entry.titleOptional': {
    english: "Title (optional)",
    hinglish: "Naam (zaroori nahi)",
    hindi: "नाम (ज़रूरी नहीं)",
  },
  'plan.entry.remove': {
    english: "Remove",
    hinglish: "Hatao",
    hindi: "हटाएँ",
  },
  'plan.board.month': {
    english: "Month",
    hinglish: "Mahina",
    hindi: "महीना",
  },
  'plan.board.more': {
    english: "+{n} more",
    hinglish: "+{n} aur",
    hindi: "+{n} और",
  },
  'plan.board.noTeams': {
    english: "No teams yet, so work shows under No team.",
    hinglish: "Abhi koi team nahi, isliye kaam 'Bina team' mein dikhega.",
    hindi: "अभी कोई टीम नहीं, इसलिए काम 'बिना टीम' में दिखेगा।",
  },
  'plan.board.guideTitle': {
    english: "Nothing planned here yet. To start:",
    hinglish: "Yahan abhi kuch plan nahi. Shuru karne ke liye:",
    hindi: "यहाँ अभी कुछ प्लान नहीं। शुरू करने के लिए:",
  },
  'plan.board.guide1': {
    english: "Drag an Open work step (left) onto a day: those items get that day.",
    hinglish: "Baayein Open work ka koi step kisi din par kheencho: wo items us din ke ho jaayenge.",
    hindi: "बाएँ ओपन वर्क का कोई स्टेप किसी दिन पर खींचें: वे आइटम उस दिन के हो जाएँगे।",
  },
  'plan.board.guide2': {
    english: "Drag a form or checklist onto a day, or click an empty day for a job.",
    hinglish: "Form ya checklist kisi din par kheencho, ya khaali din par click karke kaam do.",
    hindi: "फ़ॉर्म या चेकलिस्ट किसी दिन पर खींचें, या खाली दिन पर क्लिक करके काम दें।",
  },
  'plan.board.guide3': {
    english: "Click any card to change its day, people, or take it off.",
    hinglish: "Kisi bhi card par click karke din, log badlo ya hatao.",
    hindi: "किसी भी कार्ड पर क्लिक करके दिन, लोग बदलें या हटाएँ।",
  },
  'teams.sumTeams': {
    english: "Teams",
    hinglish: "Teams",
    hindi: "टीमें",
  },
  'teams.sumOpen': {
    english: "Open today",
    hinglish: "Aaj khule",
    hindi: "आज खुले",
  },
  'teams.sumLate': {
    english: "Late",
    hinglish: "Late",
    hindi: "देर",
  },
  'teams.sumNoTeam': {
    english: "People in no team",
    hinglish: "Bina team ke log",
    hindi: "बिना टीम के लोग",
  },
  'teams.open': {
    english: "{n} open",
    hinglish: "{n} khule",
    hindi: "{n} खुले",
  },
  'teams.late': {
    english: "{n} late",
    hinglish: "{n} late",
    hindi: "{n} देर",
  },
  'teams.doneToday': {
    english: "{n} done today",
    hinglish: "Aaj {n} hue",
    hindi: "आज {n} हुए",
  },
  'teams.onTime': {
    english: "{n}% on time",
    hinglish: "{n}% time par",
    hindi: "{n}% समय पर",
  },
  'teams.handles': {
    english: "Looks after",
    hinglish: "Sambhalti hai",
    hindi: "संभालती है",
  },
  'teams.handlesNone': {
    english: "Nothing linked yet",
    hinglish: "Abhi kuch nahi juda",
    hindi: "अभी कुछ नहीं जुड़ा",
  },
  'teams.capacity': {
    english: "Jobs per day",
    hinglish: "Roz kitne kaam",
    hindi: "रोज़ कितने काम",
  },
  'teams.shift': {
    english: "Shift",
    hinglish: "Shift",
    hindi: "शिफ़्ट",
  },
  'teams.noTeamTitle': {
    english: "No team",
    hinglish: "Bina team",
    hindi: "बिना टीम",
  },
  'teams.noTeamHint': {
    english: "Drag a person onto a team",
    hinglish: "Bande ko kisi team par kheencho",
    hindi: "किसी को टीम पर खींचें",
  },
  'teams.addedTo': {
    english: "{name} added to {team}",
    hinglish: "{name} {team} mein jud gaye",
    hindi: "{name} {team} में जुड़ गए",
  },
  'teams.tabPeople': {
    english: "People",
    hinglish: "Log",
    hindi: "लोग",
  },
  'teams.tabWork': {
    english: "Work",
    hinglish: "Kaam",
    hindi: "काम",
  },
  'teams.tabWeek': {
    english: "Week plan",
    hinglish: "Hafte ka plan",
    hindi: "हफ़्ते का प्लान",
  },
  'teams.tabScore': {
    english: "Score",
    hinglish: "Score",
    hindi: "स्कोर",
  },
  'teams.tabHandles': {
    english: "Looks after",
    hinglish: "Sambhalti hai",
    hindi: "संभालती है",
  },
  'teams.onLeave': {
    english: "On leave",
    hinglish: "Chhutti par",
    hindi: "छुट्टी पर",
  },
  'teams.backup': {
    english: "backup {name}",
    hinglish: "backup {name}",
    hindi: "बैकअप {name}",
  },
  'teams.makeLead': {
    english: "Make lead",
    hinglish: "Lead banao",
    hindi: "लीड बनाएँ",
  },
  'teams.remove': {
    english: "Remove",
    hinglish: "Hatao",
    hindi: "हटाएँ",
  },
  'teams.addPeople': {
    english: "Add people",
    hinglish: "Log jodo",
    hindi: "लोग जोड़ें",
  },
  'teams.noWork': {
    english: "No open work",
    hinglish: "Koi khula kaam nahi",
    hindi: "कोई खुला काम नहीं",
  },
  'teams.steps': {
    english: "FMS steps (their people = this team)",
    hinglish: "FMS steps (inke log = ye team)",
    hindi: "FMS स्टेप (इनके लोग = यह टीम)",
  },
  'teams.checklists': {
    english: "Checklists (doer = lead)",
    hinglish: "Checklists (doer = lead)",
    hindi: "चेकलिस्ट (करने वाला = लीड)",
  },
  'teams.forms': {
    english: "Forms this team fills",
    hinglish: "Ye team kaunse forms bharti hai",
    hindi: "यह टीम कौन से फ़ॉर्म भरती है",
  },
  'teams.syncNote': {
    english: "Saving puts the team's people on these steps and the lead on these checklists.",
    hinglish: "Save karne par in steps par team ke log aur in checklists par lead lag jayega.",
    hindi: "सेव करने पर इन स्टेप पर टीम के लोग और चेकलिस्ट पर लीड लग जाएगा।",
  },
  'teams.planWeek': {
    english: "Open this team in the Plan calendar",
    hinglish: "Plan calendar mein is team ko kholo",
    hindi: "प्लान कैलेंडर में इस टीम को खोलें",
  },
  'teams.weekHint': {
    english: "The calendar shows this team's lane: drag work onto its days there.",
    hinglish: "Calendar mein is team ki line hai: wahan din par kaam kheencho.",
    hindi: "कैलेंडर में इस टीम की लाइन है: वहाँ दिन पर काम खींचें।",
  },
  'teams.byWeek': {
    english: "On time per week",
    hinglish: "Har hafte time par",
    hindi: "हर हफ़्ते समय पर",
  },
  'teams.byPerson': {
    english: "Per person (8 weeks)",
    hinglish: "Har banda (8 hafte)",
    hindi: "हर व्यक्ति (8 हफ़्ते)",
  },
  'teams.kind.fms': {
    english: "FMS",
    hinglish: "FMS",
    hindi: "FMS",
  },
  'teams.kind.checklist': {
    english: "Checklist",
    hinglish: "Checklist",
    hindi: "चेकलिस्ट",
  },
  'teams.kind.delegation': {
    english: "Job",
    hinglish: "Kaam",
    hindi: "काम",
  },
  'teams.kind.help_slip': {
    english: "Help",
    hinglish: "Madad",
    hindi: "मदद",
  },
  'teams.allTeams': {
    english: "All teams",
    hinglish: "Sab teams",
    hindi: "सभी टीमें",
  },
  'teams.role': {
    english: "Role",
    hinglish: "Role",
    hindi: "भूमिका",
  },
  'teams.rolesTitle': {
    english: "Roles in teams",
    hinglish: "Team ke roles",
    hindi: "टीम की भूमिकाएँ",
  },
  'teams.rolesHint': {
    english: "What each role does in a team. Add your own (Checker, Helper…).",
    hinglish: "Har role team mein kya karta hai. Apne role bhi banao (Checker, Helper…).",
    hindi: "हर भूमिका टीम में क्या करती है। अपनी भूमिका भी बनाएँ।",
  },
  'teams.roleGetsWork': {
    english: "Gets the team's work",
    hinglish: "Team ka kaam milta hai",
    hindi: "टीम का काम मिलता है",
  },
  'teams.roleToldLate': {
    english: "Told when work is late",
    hinglish: "Late par khabar",
    hindi: "देर होने पर सूचना",
  },
  'teams.roleCanEdit': {
    english: "Can change the team",
    hinglish: "Team badal sakta hai",
    hindi: "टीम बदल सकता है",
  },
  'teams.roleSeesWork': {
    english: "Sees the team's work",
    hinglish: "Team ka kaam dekhta hai",
    hindi: "टीम का काम देखता है",
  },
  'teams.roleCanReassign': {
    english: "Can reassign",
    hinglish: "Kaam badal sakta hai",
    hindi: "काम दूसरे को दे सकता है",
  },
  'teams.roleCanDecide': {
    english: "Can decide (skip, not required, hold)",
    hinglish: "Faisla kar sakta hai (skip, zaroorat nahi, hold)",
    hindi: "फ़ैसला कर सकता है (छोड़ें, ज़रूरत नहीं, रोकें)",
  },
  'teams.roleCanFill': {
    english: "Can fill for the team",
    hinglish: "Team ke liye form bhar sakta hai",
    hindi: "टीम के लिए फ़ॉर्म भर सकता है",
  },
  'chain.peopleFromTeam': {
    english: "From team {teams}. Team members follow the team; anyone else you add here stays.",
    hinglish: "Team {teams} se. Team ke log team ke saath badlte hain; yahan alag se jode log rehte hain.",
    hindi: "टीम {teams} से। टीम के लोग टीम के साथ बदलते हैं; यहाँ अलग से जोड़े लोग बने रहते हैं।",
  },
  'hold.alsoTeamRoles': {
    english: "Also team roles (Supervisor of any team…)",
    hinglish: "Team roles bhi (kisi bhi team ka Supervisor…)",
    hindi: "टीम भूमिकाएँ भी (किसी भी टीम का सुपरवाइज़र…)",
  },
  'teams.roleAdd': {
    english: "Add role",
    hinglish: "Role jodo",
    hindi: "भूमिका जोड़ें",
  },
  'teams.roleName': {
    english: "Role name",
    hinglish: "Role ka naam",
    hindi: "भूमिका का नाम",
  },
  'teams.manageRoles': {
    english: "Roles",
    hinglish: "Roles",
    hindi: "भूमिकाएँ",
  },
  'plan.planButton': {
    english: "Plan {n}",
    hinglish: "{n} plan karo",
    hindi: "{n} की योजना बनाएँ",
  },
  'plan.plannedToast': {
    english: "{n} planned",
    hinglish: "{n} plan ho gaye",
    hindi: "{n} की योजना बनी",
  },
  'plan.overLimitTitle': {
    english: "Over the daily limit",
    hinglish: "Din ki limit se zyada",
    hindi: "दिन की सीमा से अधिक",
  },
  'plan.overLimitText': {
    english: "{step} on {date}: {already} already planned, limit {limit}. Add {adding} more?",
    hinglish: "{date} ko {step}: {already} pehle se plan, limit {limit}. {adding} aur jodein?",
    hindi: "{date} को {step}: {already} पहले से योजना में, सीमा {limit}। {adding} और जोड़ें?",
  },
  'plan.overLimitYes': {
    english: "Plan anyway",
    hinglish: "Phir bhi plan karo",
    hindi: "फिर भी योजना बनाएँ",
  },
  'plan.loadOfLimit': {
    english: "{n}/{limit}",
    hinglish: "{n}/{limit}",
    hindi: "{n}/{limit}",
  },
  'plan.loadCount': {
    english: "{n} planned",
    hinglish: "{n} plan",
    hindi: "{n} योजना",
  },
  'plan.calendar': {
    english: "Plan calendar",
    hinglish: "Plan calendar",
    hindi: "योजना कैलेंडर",
  },
  'plan.calendarEmpty': {
    english: "Nothing planned",
    hinglish: "Kuch plan nahi",
    hindi: "कुछ योजना में नहीं",
  },
  'plan.changeDay': {
    english: "Change day",
    hinglish: "Din badlo",
    hindi: "दिन बदलें",
  },
  'plan.changePeople': {
    english: "Change people",
    hinglish: "Log badlo",
    hindi: "लोग बदलें",
  },
  'plan.moveUp': {
    english: "Move up",
    hinglish: "Upar karo",
    hindi: "ऊपर करें",
  },
  'plan.moveDown': {
    english: "Move down",
    hinglish: "Neeche karo",
    hindi: "नीचे करें",
  },
  'plan.unplan': {
    english: "Back to the list",
    hinglish: "Wapas list mein",
    hindi: "वापस सूची में",
  },
  'plan.unplanConfirm': {
    english: "Send {item} back to the waiting list?",
    hinglish: "{item} ko wapas list mein bhejein?",
    hindi: "{item} को वापस सूची में भेजें?",
  },
  'plan.started': {
    english: "Started",
    hinglish: "Shuru ho gaya",
    hindi: "शुरू हो गया",
  },
  'plan.doneBy': {
    english: "Done by {name}",
    hinglish: "{name} ne kiya",
    hindi: "{name} ने किया",
  },
  'plan.notAllowed': {
    english: "You are not a planner for this list",
    hinglish: "Aap is list ke planner nahi ho",
    hindi: "आप इस सूची के योजनाकार नहीं हैं",
  },
  'plan.lot': {
    english: "Lot {name}",
    hinglish: "Lot {name}",
    hindi: "लॉट {name}",
  },
  'plan.order': {
    english: "#{n}",
    hinglish: "#{n}",
    hindi: "#{n}",
  },
  'plan.forDay': {
    english: "Planned for {date}",
    hinglish: "{date} ke liye plan",
    hindi: "{date} के लिए योजना",
  },
  'plan.saved': {
    english: "Plan changed",
    hinglish: "Plan badal gaya",
    hindi: "योजना बदल गई",
  },
  'plan.openList': {
    english: "Open list",
    hinglish: "List kholo",
    hindi: "सूची खोलें",
  },
  'plan.takeOpen': {
    english: "Move work not started yet into the list",
    hinglish: "Shuru na hua kaam list mein bhejo",
    hindi: "शुरू न हुआ काम सूची में भेजें",
  },
  'plan.takeOpenConfirm': {
    english: "{n} tasks not started yet will go back to the \"To plan\" list: {list}",
    hinglish: "{n} kaam jo shuru nahi hue wapas \"Plan karna hai\" list mein jayenge: {list}",
    hindi: "{n} काम जो शुरू नहीं हुए वापस \"योजना बाकी\" सूची में जाएँगे: {list}",
  },
  'plan.takeOpenNone': {
    english: "No work to move",
    hinglish: "Bhejne ko kuch nahi",
    hindi: "भेजने को कुछ नहीं",
  },
  'plan.takeOpenDone': {
    english: "{n} moved to the list",
    hinglish: "{n} list mein gaye",
    hindi: "{n} सूची में गए",
  },
  'plan.prevWeek': {
    english: "Previous week",
    hinglish: "Pichla hafta",
    hindi: "पिछला हफ़्ता",
  },
  'plan.nextWeek': {
    english: "Next week",
    hinglish: "Agla hafta",
    hindi: "अगला हफ़्ता",
  },
  'plan.thisWeek': {
    english: "This week",
    hinglish: "Is hafte",
    hindi: "इस हफ़्ते",
  },
  'plan.whenWait': {
    english: "When does it wait?",
    hinglish: "Kab rukega?",
    hindi: "कब रुकेगा?",
  },
  'plan.modeAfter': {
    english: "After this step's form is filled",
    hinglish: "Is step ka form bharne ke baad",
    hindi: "इस चरण का फ़ॉर्म भरने के बाद",
  },
  'plan.modeInstead': {
    english: "As soon as it reaches this step (planning replaces the form)",
    hinglish: "Is step par aate hi (form ki jagah plan)",
    hindi: "इस चरण पर आते ही (फ़ॉर्म की जगह योजना)",
  },
  'plan.modeInsteadHelp': {
    english: "Nobody gets a task for this step. The planner picks the next step and day. If someone fills the form anyway, the item moves on as usual.",
    hinglish: "Is step ka kisi ko task nahi milega. Planner agla step aur din chunega. Koi form bhar de to item pehle jaisa aage badhega.",
    hindi: "इस चरण का किसी को काम नहीं मिलेगा। योजनाकार अगला चरण और दिन चुनेगा। कोई फ़ॉर्म भर दे तो आइटम पहले जैसा आगे बढ़ेगा।",
  },
  'claim.take': {
    english: "I'm doing it",
    hinglish: "Main kar raha hoon",
    hindi: "मैं कर रहा हूँ",
  },
  'claim.release': {
    english: "Give back",
    hinglish: "Wapas do",
    hindi: "वापस दें",
  },
  'claim.takenBy': {
    english: "{name} is doing it",
    hinglish: "{name} kar rahe hain",
    hindi: "{name} कर रहे हैं",
  },
  'claim.mine': {
    english: "You are doing it until {time}",
    hinglish: "Aap {time} tak kar rahe ho",
    hindi: "आप {time} तक कर रहे हैं",
  },
  // --- form lookup (pick an entry from another form) -------------------------
  'lookup.loadFailed': {
    english: "List did not load",
    hinglish: "List load nahi hui",
    hindi: "सूची लोड नहीं हुई",
  },
  'lookup.newTitle': {
    english: "New {label}",
    hinglish: "Naya {label}",
    hindi: "नया {label}",
  },
  'lookup.newHint': {
    english: "Type the new value",
    hinglish: "Naya likho",
    hindi: "नया लिखें",
  },
  'lookup.add': {
    english: "Add",
    hinglish: "Add",
    hindi: "जोड़ें",
  },
  'lookup.typeHint': {
    english: "Type {label}…",
    hinglish: "{label} likho…",
    hindi: "{label} लिखें…",
  },
  'lookup.loading': {
    english: "Loading list…",
    hinglish: "List load ho rahi hai…",
    hindi: "सूची लोड हो रही है…",
  },
  'lookup.found': {
    english: "{count} found",
    hinglish: "{count} mile",
    hindi: "{count} मिले",
  },
  'lookup.foundOf': {
    english: "{count} found (of {total})",
    hinglish: "{count} mile (kul {total})",
    hindi: "{count} मिले (कुल {total})",
  },
  'lookup.empty': {
    english: "List is empty",
    hinglish: "List khaali hai",
    hindi: "सूची खाली है",
  },
  'lookup.notFound': {
    english: "\"{query}\" is not in the list",
    hinglish: "\"{query}\" list mein nahi mila",
    hindi: "\"{query}\" सूची में नहीं मिला",
  },
  'lookup.addNew': {
    english: "Add new",
    hinglish: "Naya add karein",
    hindi: "नया जोड़ें",
  },
  'lookup.pickFilterFirst': {
    english: "Choose the filter above first",
    hinglish: "Pehle upar wala filter chunein",
    hindi: "पहले ऊपर वाला फ़िल्टर चुनें",
  },
  'lookup.searchHelp': {
    english: "Tap, type, then choose",
    hinglish: "Tap karo, likho, phir chuno",
    hindi: "टैप करें, लिखें, फिर चुनें",
  },
  'lookup.noSourceForm': {
    english: "Lookup form is not set",
    hinglish: "Lookup form select nahi hua",
    hindi: "लुकअप फ़ॉर्म चुना नहीं गया",
  },
  'lookup.filterHelp': {
    english: "Choose this first. Matching entries will show next.",
    hinglish: "Pehle ye chunein. Phir matching entries dikhengi.",
    hindi: "पहले इसे चुनें। फिर मिलती एंट्री दिखेंगी।",
  },
  'lookup.filterFirst': {
    english: "Choose the filter first.",
    hinglish: "Pehle filter chunein.",
    hindi: "पहले फ़िल्टर चुनें।",
  },
  'lookup.matching': {
    english: "{count} matching entries",
    hinglish: "{count} matching entries",
    hindi: "{count} मिलती एंट्री",
  },
  'lookup.matchingOne': {
    english: "1 matching entry",
    hinglish: "1 matching entry",
    hindi: "1 मिलती एंट्री",
  },
  'lookup.pickHelp': {
    english: "Choose an entry from the other form",
    hinglish: "Doosre form se entry chunein",
    hindi: "दूसरे फ़ॉर्म से एंट्री चुनें",
  },
  'lookup.newPicked': {
    english: "New: {value} (created when you submit)",
    hinglish: "Naya: {value} (submit karte hi ban jaayega)",
    hindi: "नया: {value} (सबमिट करते ही बन जाएगा)",
  },
  'lookup.notInList': {
    english: "Not in the list? Add new",
    hinglish: "List mein nahi hai? Naya add karein",
    hindi: "सूची में नहीं है? नया जोड़ें",
  },
  'q.tab': {
    english: "Questions",
    hinglish: "Sawaal",
    hindi: "सवाल",
  },
  'q.ask': {
    english: "Ask a question",
    hinglish: "Poochho",
    hindi: "पूछें",
  },
  'q.askTitle': {
    english: "Ask a question",
    hinglish: "Sawaal poochho",
    hindi: "सवाल पूछें",
  },
  'q.askGeneralTitle': {
    english: "Ask the office",
    hinglish: "Office se poochho",
    hindi: "ऑफ़िस से पूछें",
  },
  'q.about': {
    english: "About: {title}",
    hinglish: "Kaam: {title}",
    hindi: "काम: {title}",
  },
  'q.placeholder': {
    english: "Write your question",
    hinglish: "Apna sawaal likho",
    hindi: "अपना सवाल लिखें",
  },
  'q.routeAuto': {
    english: "Send to the usual person",
    hinglish: "Route par bhejo",
    hindi: "हमेशा वाले व्यक्ति को भेजें",
  },
  'q.pickPerson': {
    english: "Choose a person",
    hinglish: "Kisi ko chuno",
    hindi: "किसी को चुनें",
  },
  'q.pickWho': {
    english: "Who should answer?",
    hinglish: "Kisse poochna hai?",
    hindi: "किससे पूछना है?",
  },
  'q.pickRequired': {
    english: "Choose who to send it to",
    hinglish: "Kisko bhejna hai, chuno",
    hindi: "किसको भेजना है, चुनें",
  },
  'q.send': {
    english: "Send",
    hinglish: "Bhejo",
    hindi: "भेजें",
  },
  'q.sent': {
    english: "Question sent",
    hinglish: "Sawaal bhej diya",
    hindi: "सवाल भेज दिया",
  },
  'q.notSent': {
    english: "Not sent",
    hinglish: "Nahi bheja",
    hindi: "नहीं भेजा",
  },
  'q.photo': {
    english: "Add photo",
    hinglish: "Photo lagao",
    hindi: "फ़ोटो लगाएं",
  },
  'q.photoFailed': {
    english: "Photo did not upload",
    hinglish: "Photo upload nahi hui",
    hindi: "फ़ोटो अपलोड नहीं हुई",
  },
  'q.answerWithin': {
    english: "Answer expected within {n} h",
    hinglish: "Jawab {n} ghante mein aana chahiye",
    hindi: "जवाब {n} घंटे में आना चाहिए",
  },
  'q.thread': {
    english: "Question",
    hinglish: "Sawaal",
    hindi: "सवाल",
  },
  'q.reply': {
    english: "Reply",
    hinglish: "Jawab likho",
    hindi: "जवाब लिखें",
  },
  'q.replyPlaceholder': {
    english: "Write a message",
    hinglish: "Message likho",
    hindi: "संदेश लिखें",
  },
  'q.close': {
    english: "Close question",
    hinglish: "Sawaal band karo",
    hindi: "सवाल बंद करें",
  },
  'q.closedNote': {
    english: "This question is closed",
    hinglish: "Ye sawaal band hai",
    hindi: "यह सवाल बंद है",
  },
  'q.status.open': {
    english: "Waiting",
    hinglish: "Jawab baaki",
    hindi: "जवाब बाकी",
  },
  'q.status.answered': {
    english: "Answered",
    hinglish: "Jawab mila",
    hindi: "जवाब मिला",
  },
  'q.status.closed': {
    english: "Closed",
    hinglish: "Band",
    hindi: "बंद",
  },
  'q.inbox.title': {
    english: "Questions",
    hinglish: "Sawaal",
    hindi: "सवाल",
  },
  'q.inbox.forMe': {
    english: "Asked to me",
    hinglish: "Mujhse poochhe gaye",
    hindi: "मुझसे पूछे गए",
  },
  'q.inbox.mine': {
    english: "My questions",
    hinglish: "Mere sawaal",
    hindi: "मेरे सवाल",
  },
  'q.inbox.all': {
    english: "All",
    hinglish: "Sab",
    hindi: "सब",
  },
  'q.inbox.empty': {
    english: "No questions here",
    hinglish: "Yahan koi sawaal nahi",
    hindi: "यहां कोई सवाल नहीं",
  },
  'q.general': {
    english: "Office question",
    hinglish: "Office se sawaal",
    hindi: "ऑफ़िस से सवाल",
  },
  'q.onTask': {
    english: "Questions on this task",
    hinglish: "Is kaam ke sawaal",
    hindi: "इस काम के सवाल",
  },
  'q.unread': {
    english: "{n} new",
    hinglish: "{n} naye",
    hindi: "{n} नए",
  },
  'q.you': {
    english: "You",
    hinglish: "Aap",
    hindi: "आप",
  },
  'q.askedBy': {
    english: "{name} asked",
    hinglish: "{name} ne poochha",
    hindi: "{name} ने पूछा",
  },
  'q.off': {
    english: "Questions are off here",
    hinglish: "Yahan sawaal poochna band hai",
    hindi: "यहां सवाल पूछना बंद है",
  },
  'q.set.tab': {
    english: "Questions",
    hinglish: "Sawaal",
    hindi: "सवाल",
  },
  'q.set.intro': {
    english: "Workers can ask a question on a task, or ask the office. You decide who they ask, where they can ask from and who is reminded. Questions never change anyone's score.",
    hinglish: "Worker kaam par ya office se sawaal pooch sakte hain. Aap tay karo kisse poochein, kahan se poochein aur reminder kise jaaye. Sawaal se kisi ka score nahi badalta.",
    hindi: "वर्कर काम पर या ऑफ़िस से सवाल पूछ सकते हैं। आप तय करें किससे पूछें, कहां से पूछें और याद किसे दिलाया जाए। सवाल से किसी का स्कोर नहीं बदलता।",
  },
  'q.set.enabled': {
    english: "Workers can ask questions",
    hinglish: "Workers sawaal pooch sakte hain",
    hindi: "वर्कर सवाल पूछ सकते हैं",
  },
  'q.set.askModes': {
    english: "How a worker chooses who to ask",
    hinglish: "Worker kisse poochhe, kaise chune",
    hindi: "वर्कर किससे पूछे, कैसे चुने",
  },
  'q.set.mode.route': {
    english: "Goes to the usual person (route)",
    hinglish: "Route par apne aap jaaye",
    hindi: "अपने आप तय व्यक्ति के पास जाए",
  },
  'q.set.mode.pick': {
    english: "Worker picks a person",
    hinglish: "Worker khud kisi ko chune",
    hindi: "वर्कर खुद किसी को चुने",
  },
  'q.set.modesHint': {
    english: "Switch on one, or both — then the worker sees both choices.",
    hinglish: "Ek on karo ya dono — dono on hon to worker ko dono choice dikhengi.",
    hindi: "एक चालू करें या दोनों — दोनों हों तो वर्कर को दोनों विकल्प दिखेंगे।",
  },
  'q.set.pickFrom': {
    english: "Whom the worker may pick",
    hinglish: "Worker kise chun sakta hai",
    hindi: "वर्कर किसे चुन सकता है",
  },
  'q.set.pickAnyone': {
    english: "Anyone in the team",
    hinglish: "Team mein koi bhi",
    hindi: "टीम में कोई भी",
  },
  'q.set.pickRoles': {
    english: "These roles",
    hinglish: "Ye roles",
    hindi: "ये रोल",
  },
  'q.set.pickPeople': {
    english: "And these named people",
    hinglish: "Aur ye naam wale log",
    hindi: "और ये नाम वाले लोग",
  },
  'q.set.routeOrder': {
    english: "Usual route (first person who is available gets it)",
    hinglish: "Route (pehla available vyakti)",
    hindi: "तय रास्ता (पहला उपलब्ध व्यक्ति)",
  },
  'q.set.fallback': {
    english: "If nobody answers in time, next",
    hinglish: "Jawab na aaye to agla",
    hindi: "जवाब न आए तो अगला",
  },
  'q.set.addStep': {
    english: "Add",
    hinglish: "Jodo",
    hindi: "जोड़ें",
  },
  'q.set.receiver.assigner': {
    english: "Who gave the task",
    hinglish: "Jisne kaam diya",
    hindi: "जिसने काम दिया",
  },
  'q.set.receiver.pc': {
    english: "PC",
    hinglish: "PC",
    hindi: "PC",
  },
  'q.set.receiver.owner': {
    english: "Owner",
    hinglish: "Owner",
    hindi: "ओनर",
  },
  'q.set.receiver.users': {
    english: "Named people",
    hinglish: "Naam wale log",
    hindi: "नाम वाले लोग",
  },
  'q.set.receiver.people': {
    english: "Choose people",
    hinglish: "Log chuno",
    hindi: "लोग चुनें",
  },
  'q.set.inquiry': {
    english: "Questions not about a task (ask the office)",
    hinglish: "Bina kaam ke sawaal (office se poochna)",
    hindi: "बिना काम के सवाल (ऑफ़िस से पूछना)",
  },
  'q.set.allowInquiry': {
    english: "Workers can ask the office",
    hinglish: "Workers office se pooch sakte hain",
    hindi: "वर्कर ऑफ़िस से पूछ सकते हैं",
  },
  'q.set.inquiryTargets': {
    english: "Office question goes to",
    hinglish: "Office ka sawaal kise jaaye",
    hindi: "ऑफ़िस का सवाल किसे जाए",
  },
  'q.set.delivery': {
    english: "When more than one person",
    hinglish: "Ek se zyada log hon to",
    hindi: "एक से ज़्यादा लोग हों तो",
  },
  'q.set.delivery.all': {
    english: "All at once",
    hinglish: "Sabko ek saath",
    hindi: "सबको एक साथ",
  },
  'q.set.delivery.worker_picks': {
    english: "Worker picks one",
    hinglish: "Worker ek chune",
    hindi: "वर्कर एक चुने",
  },
  'q.set.delivery.sequence': {
    english: "First one, then the next if unanswered",
    hinglish: "Pehle ek ko, jawab na aaye to agle ko",
    hindi: "पहले एक को, जवाब न आए तो अगले को",
  },
  'q.set.askChannels': {
    english: "Where a worker may ask from",
    hinglish: "Worker kahan se pooch sakta hai",
    hindi: "वर्कर कहां से पूछ सकता है",
  },
  'q.set.channel.app': {
    english: "Phone app",
    hinglish: "Phone app",
    hindi: "फ़ोन ऐप",
  },
  'q.set.channel.web': {
    english: "Website",
    hinglish: "Website",
    hindi: "वेबसाइट",
  },
  'q.set.channel.whatsapp': {
    english: "WhatsApp",
    hinglish: "WhatsApp",
    hindi: "WhatsApp",
  },
  'q.set.channel.inapp': {
    english: "Bell / app alert",
    hinglish: "Bell / app alert",
    hindi: "बेल / ऐप अलर्ट",
  },
  'q.set.answerChannels': {
    english: "Worker hears the answer on",
    hinglish: "Worker ko jawab kahan mile",
    hindi: "वर्कर को जवाब कहां मिले",
  },
  'q.set.alertChannels': {
    english: "The person asked is alerted on",
    hinglish: "Jisse poochha usko alert kahan jaaye",
    hindi: "जिससे पूछा उसे अलर्ट कहां जाए",
  },
  'q.set.photo': {
    english: "Allow photo",
    hinglish: "Photo allow karo",
    hindi: "फ़ोटो की अनुमति",
  },
  'q.set.voice': {
    english: "Allow voice note (phone app)",
    hinglish: "Voice note allow karo (phone app)",
    hindi: "वॉइस नोट की अनुमति (फ़ोन ऐप)",
  },
  'q.set.hours': {
    english: "Answer within (hours)",
    hinglish: "Jawab kitne ghante mein",
    hindi: "जवाब कितने घंटे में",
  },
  'q.set.latePc': {
    english: "Tell the PC when a question is open on a late task",
    hinglish: "Late kaam par sawaal khula ho to PC ko batao",
    hindi: "लेट काम पर सवाल खुला हो तो PC को बताएं",
  },
  'q.set.autoClose': {
    english: "Close after the task is done (days, 0 = never)",
    hinglish: "Kaam hone ke itne din baad band karo (0 = kabhi nahi)",
    hindi: "काम होने के इतने दिन बाद बंद करें (0 = कभी नहीं)",
  },
  'q.set.saved': {
    english: "Question settings saved",
    hinglish: "Sawaal settings save ho gayi",
    hindi: "सवाल सेटिंग सेव हो गई",
  },
  'q.set.noRoute': {
    english: "Add at least one person to the route",
    hinglish: "Route mein kam se kam ek jodo",
    hindi: "रूट में कम से कम एक जोड़ें",
  },
  'q.set.waNote': {
    english: "On WhatsApp a worker writes: Q + task number + question (no number = to the office). It also needs \"Doer WhatsApp replies\" switched on in Rules. Choosing a person is only possible in the app or website.",
    hinglish: "WhatsApp par worker likhta hai: Q + kaam number + sawaal (number nahi = office se). Iske liye Rules mein \"Doer WhatsApp replies\" on hona chahiye. Kisi ko chunna sirf app ya website se hota hai.",
    hindi: "WhatsApp पर वर्कर लिखता है: Q + काम नंबर + सवाल (नंबर नहीं = ऑफ़िस से)। इसके लिए Rules में \"Doer WhatsApp replies\" चालू होना चाहिए। किसी को चुनना सिर्फ़ ऐप या वेबसाइट से होता है।",
  },
  'perm.area.questions': {
    english: "See and answer all worker questions",
    hinglish: "Workers ke sab sawaal dekhna aur jawab dena",
    hindi: "वर्कर्स के सब सवाल देखना और जवाब देना",
  },
  'perm.hint.questions': {
    english: "Everyone can see their own questions and the ones asked to them. This is for seeing all of them.",
    hinglish: "Apne aur apne se poochhe gaye sawaal sab dekh sakte hain. Ye sabke sawaal dekhne ke liye hai.",
    hindi: "अपने और अपने से पूछे गए सवाल सब देख सकते हैं। यह सबके सवाल देखने के लिए है।",
  },
  'hist.title': {
    english: "History",
    hinglish: "History",
    hindi: "हिस्ट्री",
  },
  'hist.settings': {
    english: "History settings",
    hinglish: "History settings",
    hindi: "हिस्ट्री सेटिंग्स",
  },
  'hist.tab.stage': {
    english: "Stages",
    hinglish: "Stages",
    hindi: "स्टेज",
  },
  'hist.tab.form': {
    english: "Forms",
    hinglish: "Forms",
    hindi: "फ़ॉर्म",
  },
  'hist.tab.checklist': {
    english: "Checklist",
    hinglish: "Checklist",
    hindi: "चेकलिस्ट",
  },
  'hist.tab.delegation': {
    english: "Delegation",
    hinglish: "Delegation",
    hindi: "डेलिगेशन",
  },
  'hist.tab.help_slip': {
    english: "Help slips",
    hinglish: "Help slips",
    hindi: "हेल्प स्लिप",
  },
  'hist.tab.edits': {
    english: "Edits",
    hinglish: "Badlav",
    hindi: "बदलाव",
  },
  'hist.day.today': {
    english: "Today",
    hinglish: "Aaj",
    hindi: "आज",
  },
  'hist.day.yesterday': {
    english: "Yesterday",
    hinglish: "Kal",
    hindi: "कल",
  },
  'hist.day.week': {
    english: "7 days",
    hinglish: "7 din",
    hindi: "7 दिन",
  },
  'hist.day.month': {
    english: "This month",
    hinglish: "Is mahine",
    hindi: "इस महीने",
  },
  'hist.day.pick': {
    english: "Pick dates",
    hinglish: "Date chuno",
    hindi: "तारीख़ चुनें",
  },
  'hist.search': {
    english: "Search block / item no. or any answer",
    hinglish: "Block / item no. ya koi bhi answer dhoondo",
    hindi: "ब्लॉक / आइटम नंबर या कोई भी जवाब खोजें",
  },
  'hist.sortBy': {
    english: "Sort",
    hinglish: "Sort",
    hindi: "क्रम",
  },
  'hist.sort.new': {
    english: "Newest first",
    hinglish: "Naya pehle",
    hindi: "नया पहले",
  },
  'hist.sort.old': {
    english: "Oldest first",
    hinglish: "Purana pehle",
    hindi: "पुराना पहले",
  },
  'hist.sort.late': {
    english: "Late first",
    hinglish: "Late pehle",
    hindi: "लेट पहले",
  },
  'hist.sort.item': {
    english: "By item no.",
    hinglish: "Item no. se",
    hindi: "आइटम नंबर से",
  },
  'hist.empty': {
    english: "Nothing done in these days.",
    hinglish: "In dinon mein koi kaam nahi.",
    hindi: "इन दिनों में कोई काम नहीं।",
  },
  'hist.total': {
    english: "{n} entries",
    hinglish: "{n} entries",
    hindi: "{n} एंट्री",
  },
  'hist.who.me': {
    english: "Me",
    hinglish: "Main",
    hindi: "मैं",
  },
  'hist.who.team': {
    english: "My team",
    hinglish: "Meri team",
    hindi: "मेरी टीम",
  },
  'hist.who.all': {
    english: "Everyone",
    hinglish: "Sab log",
    hindi: "सब लोग",
  },
  'hist.who.pick': {
    english: "Pick a person",
    hinglish: "Insaan chuno",
    hindi: "व्यक्ति चुनें",
  },
  'hist.allSteps': {
    english: "All stages",
    hinglish: "Sab stages",
    hindi: "सब स्टेज",
  },
  'hist.allForms': {
    english: "All forms",
    hinglish: "Sab forms",
    hindi: "सब फ़ॉर्म",
  },
  'hist.late': {
    english: "Late",
    hinglish: "Late",
    hindi: "लेट",
  },
  'hist.onTime': {
    english: "On time",
    hinglish: "Time pe",
    hindi: "समय पर",
  },
  'hist.edited': {
    english: "Edited",
    hinglish: "Badli gayi",
    hindi: "बदली गई",
  },
  'hist.photos': {
    english: "{n} photos",
    hinglish: "{n} photo",
    hindi: "{n} फ़ोटो",
  },
  'hist.tapToEdit': {
    english: "Tap to open or fix",
    hinglish: "Kholne ya theek karne ke liye dabao",
    hindi: "खोलने या ठीक करने के लिए दबाएँ",
  },
  'hist.editLine': {
    english: "{name} changed it {after}",
    hinglish: "{name} ne badla, {after}",
    hindi: "{name} ने बदला, {after}",
  },
  'hist.afterHours': {
    english: "{n} h after submit",
    hinglish: "submit ke {n} ghante baad",
    hindi: "सबमिट के {n} घंटे बाद",
  },
  'hist.afterDays': {
    english: "{n} days after submit",
    hinglish: "submit ke {n} din baad",
    hindi: "सबमिट के {n} दिन बाद",
  },
  'hist.slipOf': {
    english: "Slip filled by {name}",
    hinglish: "Slip {name} ne bhari thi",
    hindi: "स्लिप {name} ने भरी थी",
  },
  'hist.moreChanges': {
    english: "+{n} more changes",
    hinglish: "+{n} aur badlav",
    hindi: "+{n} और बदलाव",
  },
  'hist.openSlip': {
    english: "Open slip",
    hinglish: "Slip kholo",
    hindi: "स्लिप खोलें",
  },
  'hist.openFix': {
    english: "Open slip / fix",
    hinglish: "Slip kholo / theek karo",
    hindi: "स्लिप खोलें / ठीक करें",
  },
  'hist.closingSlip': {
    english: "Slip of this task",
    hinglish: "Is kaam ki slip",
    hindi: "इस काम की स्लिप",
  },
  'hist.more': {
    english: "Show more",
    hinglish: "Aur dikhao",
    hindi: "और दिखाएँ",
  },
  'hist.noAccess': {
    english: "History is not turned on for you. Ask the owner.",
    hinglish: "Aapke liye History on nahi hai. Owner se poochein.",
    hindi: "आपके लिए हिस्ट्री चालू नहीं है। ओनर से पूछें।",
  },
  'hist.set.whereWho': {
    english: "Who gets History is set in Settings → Permissions (Work history).",
    hinglish: "History kisko mile, ye Settings → Permissions (Kaam ki History) mein set hota hai.",
    hindi: "हिस्ट्री किसे मिले, यह सेटिंग्स → परमिशन (काम की हिस्ट्री) में सेट होता है।",
  },
  'hist.set.title': {
    english: "History settings",
    hinglish: "History settings",
    hindi: "हिस्ट्री सेटिंग्स",
  },
  'hist.set.roles': {
    english: "Roles",
    hinglish: "Roles",
    hindi: "रोल",
  },
  'hist.set.teamRoles': {
    english: "Team roles",
    hinglish: "Team roles",
    hindi: "टीम रोल",
  },
  'hist.set.templates': {
    english: "Member templates",
    hinglish: "Member templates",
    hindi: "मेंबर टेम्पलेट",
  },
  'hist.set.people': {
    english: "People",
    hinglish: "Log",
    hindi: "लोग",
  },
  'hist.set.addPeople': {
    english: "Add people",
    hinglish: "Log jodo",
    hindi: "लोग जोड़ें",
  },
  'hist.set.alert': {
    english: "Alert when an old slip is changed",
    hinglish: "Purani slip badle toh alert",
    hindi: "पुरानी स्लिप बदले तो अलर्ट",
  },
  'hist.set.alertHint': {
    english: "Editing stays open for everyone; the owner just gets a bell when a slip older than this is changed.",
    hinglish: "Edit sabke liye khula rahega; is se purani slip badle toh owner ko bell aayegi.",
    hindi: "एडिट सबके लिए खुला रहेगा; इससे पुरानी स्लिप बदले तो ओनर को बेल आएगी।",
  },
  'hist.set.alertOff': {
    english: "Off",
    hinglish: "Band",
    hindi: "बंद",
  },
  'hist.set.days': {
    english: "{n} days",
    hinglish: "{n} din",
    hindi: "{n} दिन",
  },
  'hist.set.cards': {
    english: "Answers on History cards",
    hinglish: "History card pe answers",
    hindi: "हिस्ट्री कार्ड पर जवाब",
  },
  'hist.set.cardsHint': {
    english: "Pick up to 3 answers per form. Forms not set show their first answers.",
    hinglish: "Har form ke 3 tak answers chuno. Jo form set nahi, uske pehle answers dikhenge.",
    hindi: "हर फ़ॉर्म के 3 तक जवाब चुनें। जो फ़ॉर्म सेट नहीं, उसके पहले जवाब दिखेंगे।",
  },
  'hist.set.pickForm': {
    english: "Set a form",
    hinglish: "Form set karo",
    hindi: "फ़ॉर्म सेट करें",
  },
  'print.slip': {
    english: "Print slip",
    hinglish: "Slip print karo",
    hindi: "स्लिप प्रिंट करें",
  },
  'print.reprint': {
    english: "Print",
    hinglish: "Print",
    hindi: "प्रिंट",
  },
  'print.printer': {
    english: "Printer",
    hinglish: "Printer",
    hindi: "प्रिंटर",
  },
  'print.pickHint': {
    english: "Turn the printer on and keep it close. Pick it from the list below, or search for it.",
    hinglish: "Printer on karo aur paas rakho. Neeche list se chuno, ya search karo.",
    hindi: "प्रिंटर चालू करें और पास रखें। नीचे की सूची से चुनें, या खोजें।",
  },
  'print.noPaired': {
    english: "No paired printer found",
    hinglish: "Koi paired printer nahi mila",
    hindi: "कोई पेयर किया प्रिंटर नहीं मिला",
  },
  'print.refresh': {
    english: "Refresh",
    hinglish: "Dobara dekho",
    hindi: "फिर से देखें",
  },
  'print.change': {
    english: "Change",
    hinglish: "Badlo",
    hindi: "बदलें",
  },
  'print.paper': {
    english: "Paper",
    hinglish: "Kagaz",
    hindi: "कागज़",
  },
  'print.forget': {
    english: "Forget this printer",
    hinglish: "Yeh printer hatao",
    hindi: "यह प्रिंटर हटाएँ",
  },
  'print.test': {
    english: "Test print",
    hinglish: "Test print",
    hindi: "टेस्ट प्रिंट",
  },
  'print.testOk': {
    english: "The printer is working",
    hinglish: "Printer chal raha hai",
    hindi: "प्रिंटर चल रहा है",
  },
  'print.printing': {
    english: "Printing…",
    hinglish: "Print ho raha hai…",
    hindi: "प्रिंट हो रहा है…",
  },
  'print.done': {
    english: "Printed",
    hinglish: "Print ho gaya",
    hindi: "प्रिंट हो गया",
  },
  'print.androidOnly': {
    english: "Printing works on Android phones for now",
    hinglish: "Abhi print sirf Android phone se hota hai",
    hindi: "अभी प्रिंट सिर्फ़ Android फ़ोन से होता है",
  },
  'print.permission': {
    english: "Allow Nearby devices so the app can reach the printer",
    hinglish: "Nearby devices ki permission do, taaki app printer tak pahunche",
    hindi: "Nearby devices की अनुमति दें, ताकि ऐप प्रिंटर तक पहुँचे",
  },
  'print.btOff': {
    english: "Bluetooth is off. Turn it on and try again.",
    hinglish: "Bluetooth band hai. On karke dobara try karo.",
    hindi: "ब्लूटूथ बंद है। चालू करके फिर कोशिश करें।",
  },
  'print.connectFailed': {
    english: "Could not reach the printer. Check that it is on and close to the phone.",
    hinglish: "Printer se connect nahi hua. Dekho printer on hai aur phone ke paas hai.",
    hindi: "प्रिंटर से नहीं जुड़ पाए। देखें कि प्रिंटर चालू है और फ़ोन के पास है।",
  },
  'print.sendFailed': {
    english: "The printer stopped. Check the paper and try again.",
    hinglish: "Printer ruk gaya. Kagaz dekho aur dobara try karo.",
    hindi: "प्रिंटर रुक गया। कागज़ देखें और फिर कोशिश करें।",
  },
  'print.failed': {
    english: "Could not print",
    hinglish: "Print nahi hua",
    hindi: "प्रिंट नहीं हुआ",
  },
  'print.scan': {
    english: "Search for printers",
    hinglish: "Printer search karo",
    hindi: "प्रिंटर खोजें",
  },
  'print.scanning': {
    english: "Searching…",
    hinglish: "Dhoondh rahe hain…",
    hindi: "खोज रहे हैं…",
  },
  'print.scanNone': {
    english: "No printer found yet. Switch the printer on, keep it close, then search again.",
    hinglish: "Abhi koi printer nahi mila. Printer on karo, paas rakho, phir dobara search karo.",
    hindi: "अभी कोई प्रिंटर नहीं मिला। प्रिंटर चालू करें, पास रखें, फिर दोबारा खोजें।",
  },
  'print.paired': {
    english: "Paired printers",
    hinglish: "Paired printers",
    hindi: "पेयर किए प्रिंटर",
  },
  'print.nearby': {
    english: "Printers nearby",
    hinglish: "Paas ke printers",
    hindi: "पास के प्रिंटर",
  },
  'print.pairing': {
    english: "Pairing… allow it on the phone if it asks",
    hinglish: "Pair ho raha hai… phone poochhe to allow karo",
    hindi: "पेयर हो रहा है… फ़ोन पूछे तो अनुमति दें",
  },
  'print.pairFailed': {
    english: "Could not pair. Pair the printer in the phone's Bluetooth settings (the PIN is often 0000 or 1234), then pick it here.",
    hinglish: "Pair nahi hua. Phone ki Bluetooth settings mein printer pair karo (PIN aksar 0000 ya 1234 hota hai), phir yahan chuno.",
    hindi: "पेयर नहीं हुआ। फ़ोन की ब्लूटूथ सेटिंग में प्रिंटर पेयर करें (PIN अक्सर 0000 या 1234 होता है), फिर यहाँ चुनें।",
  },
  'print.openSettings': {
    english: "Open settings",
    hinglish: "Settings kholo",
    hindi: "सेटिंग खोलें",
  },
  'print.locationOff': {
    english: "Turn on Location so the phone can find printers nearby",
    hinglish: "Location on karo, taaki phone paas ke printer dhoondh sake",
    hindi: "लोकेशन चालू करें, ताकि फ़ोन पास के प्रिंटर खोज सके",
  },
  'print.wifi': {
    english: "Wi-Fi printer",
    hinglish: "Wi-Fi printer",
    hindi: "Wi-Fi प्रिंटर",
  },
  'print.wifiHint': {
    english: "Printer IP address, e.g. 192.168.1.50",
    hinglish: "Printer ka IP address, jaise 192.168.1.50",
    hindi: "प्रिंटर का IP पता, जैसे 192.168.1.50",
  },
  'print.wifiAdd': {
    english: "Add",
    hinglish: "Jodo",
    hindi: "जोड़ें",
  },
  'print.wifiFind': {
    english: "Find Wi-Fi printers",
    hinglish: "Wi-Fi printer dhoondho",
    hindi: "Wi-Fi प्रिंटर खोजें",
  },
  'print.netFailed': {
    english: "Could not reach the Wi-Fi printer. The phone and the printer must be on the same Wi-Fi.",
    hinglish: "Wi-Fi printer se connect nahi hua. Phone aur printer ek hi Wi-Fi par hone chahiye.",
    hindi: "Wi-Fi प्रिंटर से नहीं जुड़ पाए। फ़ोन और प्रिंटर एक ही Wi-Fi पर होने चाहिए।",
  },
  'print.other': {
    english: "Other printer (phone print window)",
    hinglish: "Doosra printer (phone ka print window)",
    hindi: "दूसरा प्रिंटर (फ़ोन की प्रिंट विंडो)",
  },
  'print.otherHint': {
    english: "Use any printer your phone can reach: USB, Wi-Fi, HP, Epson, Canon.",
    hinglish: "Phone se jude kisi bhi printer se print karo: USB, Wi-Fi, HP, Epson, Canon.",
    hindi: "फ़ोन से जुड़े किसी भी प्रिंटर से प्रिंट करें: USB, Wi-Fi, HP, Epson, Canon।",
  },
  'hist.set.print.title': {
    english: "Slip printing",
    hinglish: "Slip print",
    hindi: "स्लिप प्रिंट",
  },
  'hist.set.print.hint': {
    english: "Workers print a slip from the Android app on a Bluetooth or Wi-Fi receipt printer (58 or 80 mm), or on any printer their phone can reach, and print any old slip again from History.",
    hinglish: "Worker Android app se Bluetooth ya Wi-Fi receipt printer (58 ya 80 mm) par, ya phone se jude kisi bhi printer par slip print karte hain, aur History se koi bhi purani slip dobara print kar sakte hain.",
    hindi: "वर्कर Android ऐप से ब्लूटूथ या Wi-Fi रसीद प्रिंटर (58 या 80 mm) पर, या फ़ोन से जुड़े किसी भी प्रिंटर पर स्लिप प्रिंट करते हैं, और हिस्ट्री से कोई भी पुरानी स्लिप दोबारा प्रिंट कर सकते हैं।",
  },
  'hist.set.print.enabled': {
    english: "Show the Print button",
    hinglish: "Print button dikhao",
    hindi: "प्रिंट बटन दिखाएँ",
  },
  'hist.set.print.name': {
    english: "Business name at the top",
    hinglish: "Upar business ka naam",
    hindi: "ऊपर बिज़नेस का नाम",
  },
  'hist.set.print.header': {
    english: "Line under the name",
    hinglish: "Naam ke neeche ki line",
    hindi: "नाम के नीचे की लाइन",
  },
  'hist.set.print.headerPh': {
    english: "Address, phone",
    hinglish: "Address, phone",
    hindi: "पता, फ़ोन",
  },
  'hist.set.print.footer': {
    english: "Line at the bottom",
    hinglish: "Neeche ki line",
    hindi: "नीचे की लाइन",
  },
  'hist.set.print.footerPh': {
    english: "Thank you",
    hinglish: "Dhanyavaad",
    hindi: "धन्यवाद",
  },
  'hist.set.print.qr': {
    english: "QR code that opens the item",
    hinglish: "Item kholne wala QR code",
    hindi: "आइटम खोलने वाला QR कोड",
  },
  'hist.set.print.all': {
    english: "Print every answer (off = only the card answers above)",
    hinglish: "Har answer print karo (off = sirf upar ke card answers)",
    hindi: "हर जवाब प्रिंट करें (बंद = सिर्फ़ ऊपर के कार्ड वाले जवाब)",
  },
  'hist.set.pick3': {
    english: "Up to 3 answers",
    hinglish: "3 tak answers",
    hindi: "3 तक जवाब",
  },
  'hist.set.chosen': {
    english: "{n} answers chosen",
    hinglish: "{n} answers chune",
    hindi: "{n} जवाब चुने",
  },
  'perm.area.history': {
    english: "Work history (own)",
    hinglish: "Kaam ki History (apni)",
    hindi: "काम की हिस्ट्री (अपनी)",
  },
  'perm.hint.history': {
    english: "A History button on Tasks: everything this person did, by kind and date, and their own slips to fix any time. A team role that sees team work also sees its team here.",
    hinglish: "Tasks par History button: is insaan ne jo bhi kaam kiya, type aur date ke hisaab se, aur apni slips kabhi bhi theek karna. Jis team role ko team ka kaam dikhta hai, use yahan team bhi dikhegi.",
    hindi: "टास्क पर हिस्ट्री बटन: इस व्यक्ति ने जो भी काम किया, प्रकार और तारीख़ के हिसाब से, और अपनी स्लिप कभी भी ठीक करना। जिस टीम रोल को टीम का काम दिखता है, उसे यहाँ टीम भी दिखेगी।",
  },
  'perm.area.historyAll': {
    english: "Everyone's work history and edits",
    hinglish: "Sabki History aur badlav",
    hindi: "सबकी हिस्ट्री और बदलाव",
  },
  'perm.hint.historyAll': {
    english: "History of every person, the list of slips changed after submit (old → new) and the alert for changes to old slips.",
    hinglish: "Har insaan ki History, submit ke baad badli gayi slips ki list (purana → naya) aur purani slip badalne ka alert.",
    hindi: "हर व्यक्ति की हिस्ट्री, सबमिट के बाद बदली गई स्लिप की सूची (पुराना → नया) और पुरानी स्लिप बदलने का अलर्ट।",
  },
  'hold.alsoTemplates': {
    english: "Also these member templates",
    hinglish: "Ye member templates bhi",
    hindi: "ये मेंबर टेम्पलेट भी",
  },
  'scope.key.workerButtons': {
    english: "Worker buttons",
    hinglish: "Worker ke buttons",
    hindi: "कर्मचारी के बटन",
  },
  'scope.key.questions': {
    english: "Questions",
    hinglish: "Sawaal",
    hindi: "सवाल",
  },
  'q.micPermission': {
    english: "Allow the microphone to record a voice note",
    hinglish: "Voice note ke liye microphone allow karo",
    hindi: "वॉइस नोट के लिए माइक्रोफ़ोन की अनुमति दें",
  },
  'q.voice': {
    english: "Voice note",
    hinglish: "Voice note",
    hindi: "वॉइस नोट",
  },
  'q.recording': {
    english: "Recording… tap Stop",
    hinglish: "Record ho raha hai… Stop dabao",
    hindi: "रिकॉर्ड हो रहा है… स्टॉप दबाएं",
  },
  'q.tapToRecord': {
    english: "Tap Start and speak",
    hinglish: "Start dabao aur bolo",
    hindi: "स्टार्ट दबाएं और बोलें",
  },
  'q.start': {
    english: "Start",
    hinglish: "Start",
    hindi: "शुरू",
  },
  'q.stop': {
    english: "Stop",
    hinglish: "Stop",
    hindi: "रुकें",
  },
  'q.recordFailed': {
    english: "Recording failed",
    hinglish: "Recording nahi hui",
    hindi: "रिकॉर्डिंग नहीं हुई",
  },
  'q.voiceReady': {
    english: "Voice note ready",
    hinglish: "Voice note taiyaar",
    hindi: "वॉइस नोट तैयार",
  },
  'q.photoReady': {
    english: "Photo ready",
    hinglish: "Photo taiyaar",
    hindi: "फ़ोटो तैयार",
  },
  'dflow.doneTitle': {
    english: "What happened?",
    hinglish: "Kya hua?",
    hindi: "क्या हुआ?",
  },
  'dflow.remark': {
    english: "Remark",
    hinglish: "Remark",
    hindi: "टिप्पणी",
  },
  'dflow.remarkRequired': {
    english: "Remark (required)",
    hinglish: "Remark (zaroori)",
    hindi: "टिप्पणी (ज़रूरी)",
  },
  'dflow.remarkHint': {
    english: "What was done, what the customer said…",
    hinglish: "Kya kiya, customer ne kya bola…",
    hindi: "क्या किया, ग्राहक ने क्या कहा…",
  },
  'dflow.whatNext': {
    english: "What next?",
    hinglish: "Aage kya?",
    hindi: "आगे क्या?",
  },
  'dflow.finished': {
    english: "Work finished",
    hinglish: "Kaam pura",
    hindi: "काम पूरा",
  },
  'dflow.needFollowUp': {
    english: "Follow up again",
    hinglish: "Follow-up chahiye",
    hindi: "फ़ॉलो-अप चाहिए",
  },
  'dflow.nextDate': {
    english: "Next follow-up date",
    hinglish: "Agla follow-up kab",
    hindi: "अगला फ़ॉलो-अप कब",
  },
  'dflow.nextNote': {
    english: "Note for next time (optional)",
    hinglish: "Agli baar ke liye note (optional)",
    hindi: "अगली बार के लिए नोट (वैकल्पिक)",
  },
  'dflow.save': {
    english: "Save & Done",
    hinglish: "Save karo, Done",
    hindi: "सेव करें, पूरा",
  },
  'dflow.nextMade': {
    english: "Next follow-up set",
    hinglish: "Agla follow-up set ho gaya",
    hindi: "अगला फ़ॉलो-अप सेट हो गया",
  },
  'dflow.waitingCheck': {
    english: "Sent for check",
    hinglish: "Check ke liye bheja",
    hindi: "जाँच के लिए भेजा",
  },
  'dflow.update': {
    english: "Update",
    hinglish: "Update do",
    hindi: "अपडेट दें",
  },
  'dflow.updateTitle': {
    english: "How far is it?",
    hinglish: "Kitna hua?",
    hindi: "कितना हुआ?",
  },
  'dflow.updateSent': {
    english: "Update sent",
    hinglish: "Update bheja",
    hindi: "अपडेट भेजा",
  },
  'dflow.askTime': {
    english: "Ask more time",
    hinglish: "Aur time maango",
    hindi: "और समय माँगें",
  },
  'dflow.askTimeTitle': {
    english: "Ask for more time",
    hinglish: "Zyada time maango",
    hindi: "ज़्यादा समय माँगें",
  },
  'dflow.askDate': {
    english: "New date",
    hinglish: "Nayi date",
    hindi: "नई तारीख़",
  },
  'dflow.askWhy': {
    english: "Why?",
    hinglish: "Kyun?",
    hindi: "क्यों?",
  },
  'dflow.askSent': {
    english: "Asked — waiting for the answer",
    hinglish: "Maang liya — jawab ka intezaar",
    hindi: "माँग लिया — जवाब का इंतज़ार",
  },
  'dflow.timePending': {
    english: "More time asked: {when}",
    hinglish: "Time maanga: {when}",
    hindi: "समय माँगा: {when}",
  },
  'dflow.timeRejected': {
    english: "More time not given",
    hinglish: "Zyada time nahi mila",
    hindi: "ज़्यादा समय नहीं मिला",
  },
  'dflow.sentBack': {
    english: "Sent back",
    hinglish: "Wapas aaya",
    hindi: "वापस आया",
  },
  'dflow.lastUpdate': {
    english: "Last update",
    hinglish: "Pichla update",
    hindi: "पिछला अपडेट",
  },
  'dflow.send': {
    english: "Send",
    hinglish: "Bhejo",
    hindi: "भेजें",
  },
  'dflow.checkTitle': {
    english: "Check this Done",
    hinglish: "Ye Done check karo",
    hindi: "यह काम जाँचें",
  },
  'dflow.checkOk': {
    english: "OK",
    hinglish: "Theek hai",
    hindi: "ठीक है",
  },
  'dflow.sendBack': {
    english: "Send back",
    hinglish: "Wapas bhejo",
    hindi: "वापस भेजें",
  },
  'dflow.sendBackWhy': {
    english: "Why does it go back?",
    hinglish: "Wapas kyun?",
    hindi: "वापस क्यों?",
  },
  'dflow.timeAskTitle': {
    english: "More time asked",
    hinglish: "Zyada time maanga",
    hindi: "ज़्यादा समय माँगा",
  },
  'dflow.give': {
    english: "Give time",
    hinglish: "Time do",
    hindi: "समय दें",
  },
  'dflow.refuse': {
    english: "No",
    hinglish: "Nahi",
    hindi: "नहीं",
  },
  'dflow.noteOptional': {
    english: "Note (optional)",
    hinglish: "Note (optional)",
    hindi: "नोट (वैकल्पिक)",
  },
  'dflow.waitingFilter': {
    english: "Waiting for me",
    hinglish: "Mere paas ruke",
    hindi: "मेरे पास रुके",
  },
  'dflow.checkPending': {
    english: "To check",
    hinglish: "Check karna",
    hindi: "जाँचना है",
  },
  'dflow.checkedOk': {
    english: "Checked OK",
    hinglish: "Check: theek",
    hindi: "जाँच: ठीक",
  },
  'dflow.followUpOf': {
    english: "Follow-up",
    hinglish: "Follow-up",
    hindi: "फ़ॉलो-अप",
  },
  'dflow.saved': {
    english: "Saved",
    hinglish: "Ho gaya",
    hindi: "हो गया",
  },
  'rules.remarkOnDone': {
    english: "Remark on Done",
    hinglish: "Done par remark",
    hindi: "पूरा करने पर टिप्पणी",
  },
  'rules.remarkOff': {
    english: "Don't ask",
    hinglish: "Mat poocho",
    hindi: "न पूछें",
  },
  'rules.remarkOptional': {
    english: "Optional",
    hinglish: "Optional",
    hindi: "वैकल्पिक",
  },
  'rules.remarkRequired': {
    english: "Required",
    hinglish: "Zaroori",
    hindi: "ज़रूरी",
  },
  'rules.followUpOnDone': {
    english: "Doer can set the next follow-up on Done",
    hinglish: "Done par worker agla follow-up rakh sake",
    hindi: "पूरा करने पर कर्मचारी अगला फ़ॉलो-अप रख सके",
  },
  'rules.giverCheck': {
    english: "Done waits for the giver's check",
    hinglish: "Done ko dene wala check kare",
    hindi: "पूरा काम देने वाला जाँचे",
  },
  'rules.giverCheckHint': {
    english: "The giver says OK or sends it back with a note",
    hinglish: "Dene wala 'theek hai' bole ya note ke saath wapas bheje",
    hindi: "देने वाला 'ठीक है' कहे या नोट के साथ वापस भेजे",
  },
  'rules.doerAsksTime': {
    english: "Doer can ask for more time",
    hinglish: "Worker zyada time maang sake",
    hindi: "कर्मचारी ज़्यादा समय माँग सके",
  },
  'rules.progressUpdates': {
    english: "Doer can post updates before Done",
    hinglish: "Worker Done se pehle update de sake",
    hindi: "कर्मचारी पूरा होने से पहले अपडेट दे सके",
  },
  'history.progress': {
    english: "Update",
    hinglish: "Update",
    hindi: "अपडेट",
  },
  'history.time_asked': {
    english: "More time asked",
    hinglish: "Time maanga",
    hindi: "समय माँगा",
  },
  'history.time_approved': {
    english: "More time given",
    hinglish: "Time diya",
    hindi: "समय दिया",
  },
  'history.time_rejected': {
    english: "More time refused",
    hinglish: "Time nahi diya",
    hindi: "समय नहीं दिया",
  },
  'history.check_ok': {
    english: "Checked OK",
    hinglish: "Check: theek",
    hindi: "जाँच: ठीक",
  },
  'history.sent_back': {
    english: "Sent back",
    hinglish: "Wapas bheja",
    hindi: "वापस भेजा",
  },
  'history.follow_up': {
    english: "Done, next follow-up set",
    hinglish: "Done, agla follow-up",
    hindi: "पूरा, अगला फ़ॉलो-अप",
  },
  'dflow.attach': {
    english: "Add photo / voice / file",
    hinglish: "Photo / voice / file jodo",
    hindi: "फ़ोटो / आवाज़ / फ़ाइल जोड़ें",
  },
  'dflow.priority': {
    english: "Priority",
    hinglish: "Priority",
    hindi: "प्राथमिकता",
  },
  'dflow.low': {
    english: "Low",
    hinglish: "Kam",
    hindi: "कम",
  },
  'dflow.medium': {
    english: "Normal",
    hinglish: "Normal",
    hindi: "सामान्य",
  },
  'dflow.high': {
    english: "High",
    hinglish: "Zaroori",
    hindi: "ज़रूरी",
  },
  'dflow.urgent': {
    english: "Urgent",
    hinglish: "Turant",
    hindi: "तुरंत",
  },
  'rules.dueRequired': {
    english: "A date is required when giving work",
    hinglish: "Kaam dete waqt date zaroori",
    hindi: "काम देते समय तारीख़ ज़रूरी",
  },
  'rules.noDueRemindDays': {
    english: "Remind about work with no date every … days",
    hinglish: "Bina date wale kaam ki yaad har … din",
    hindi: "बिना तारीख़ वाले काम की याद हर … दिन",
  },
  'rules.noDueRemindHint': {
    english: "Bell to the doer and who gave it. 0 = off",
    hinglish: "Worker aur dene wale ko bell. 0 = band",
    hindi: "कर्मचारी और देने वाले को सूचना। 0 = बंद",
  },
  // --- Operations sidebar (U4/U5) -------------------------------------------
  'nav.workflows': { english: "Workflows", hinglish: "Workflows", hindi: "वर्कफ़्लो" },
  'nav.people': { english: "People", hinglish: "Log", hindi: "लोग" },
  'nav.opsSettings': { english: "Ops settings", hinglish: "Ops settings", hindi: "ऑप्स सेटिंग्स" },
  'nav.secWork': { english: "Work", hinglish: "Kaam", hindi: "काम" },
  'nav.secWatch': { english: "Track", hinglish: "Nazar", hindi: "नज़र" },
  'nav.secSetup': { english: "Setup", hinglish: "Setup", hindi: "सेटअप" },
  'nav.tabFms': { english: "FMS chains", hinglish: "FMS chains", hindi: "FMS चेन" },
  'nav.tabGroupSetup': { english: "Group setup", hinglish: "Group setup", hindi: "ग्रुप सेटअप" },
  'names.tab': { english: "Names", hinglish: "Naam", hindi: "नाम" },
  'names.hint': {
    english: "Rename the Operations menu for your team. Leave a box empty to keep the default name.",
    hinglish: "Operations menu ke naam apni team ke hisaab se badlo. Box khali chhodo to default naam rahega.",
    hindi: "अपनी टीम के लिए Operations मेन्यू के नाम बदलें। बॉक्स खाली छोड़ें तो डिफ़ॉल्ट नाम रहेगा।",
  },
  'names.saved': { english: "Names saved", hinglish: "Naam save ho gaye", hindi: "नाम सेव हो गए" },
  'live.tab': { english: "Live flow", hinglish: "Live flow", hindi: "लाइव फ़्लो" },
  'live.help': {
    english: "Each dot is an item waiting at its step. A dot travels only when that item really moves to the next step. Red dots are late — click a step to see them.",
    hinglish: "Har dot ek item hai jo apne step pe pada hai. Dot tabhi chalta hai jab item sach mein agle step pe jaata hai. Laal dot late hain — step pe click karke dekho.",
    hindi: "हर बिंदु एक आइटम है जो अपने चरण पर रुका है। बिंदु तभी चलता है जब आइटम सच में अगले चरण पर जाता है। लाल बिंदु देर वाले हैं — चरण पर क्लिक करके देखें।",
  },
  'live.active': { english: "{n} active", hinglish: "{n} chalu", hindi: "{n} चालू" },
  'live.late': { english: "{n} late", hinglish: "{n} late", hindi: "{n} देर से" },
  'live.held': { english: "{n} on hold", hinglish: "{n} ruke hue", hindi: "{n} रुके हुए" },
  'live.lateShort': { english: "{n} late", hinglish: "{n} late", hindi: "{n} देर" },
  'live.empty': { english: "This chain has no steps yet.", hinglish: "Is chain mein abhi koi step nahi hai.", hindi: "इस चेन में अभी कोई चरण नहीं है।" },
  'live.noItems': { english: "No open items at this step.", hinglish: "Is step pe koi chalu item nahi.", hindi: "इस चरण पर कोई चालू आइटम नहीं।" },
  'live.nobody': { english: "Not assigned", hinglish: "Kisi ko nahi diya", hindi: "किसी को नहीं दिया" },
  'live.stepOf': { english: "Step {n} of {total}", hinglish: "Step {n} / {total}", hindi: "चरण {n} / {total}" },
  'live.statHere': { english: "Here now", hinglish: "Abhi yahan", hindi: "अभी यहाँ" },
  'live.statLate': { english: "Late", hinglish: "Late", hindi: "देर से" },
  'live.statHeld': { english: "On hold", hinglish: "Ruke hue", hindi: "रुके हुए" },
  'live.statWorst': { english: "Most late", hinglish: "Sabse zyada late", hindi: "सबसे ज़्यादा देर" },
  'live.people': { english: "Who holds them", hinglish: "Kiske paas hain", hindi: "किसके पास हैं" },
  'live.blocks': { english: "Items at this step", hinglish: "Is step ke items", hindi: "इस चरण के आइटम" },
  'live.openFull': { english: "Open full page", hinglish: "Poora page kholo", hindi: "पूरा पेज खोलें" },
  'live.close': { english: "Close", hinglish: "Band karo", hindi: "बंद करें" },
  'live.noJourney': { english: "This item has no journey yet.", hinglish: "Is item ki journey abhi nahi hai.", hindi: "इस आइटम की यात्रा अभी नहीं है।" },
  'live.statDone': { english: "Steps done", hinglish: "Steps ho gaye", hindi: "चरण पूरे" },
  'live.statLeft': { english: "Steps left", hinglish: "Steps baaki", hindi: "चरण बाकी" },
  'live.statFinish': { english: "Expected finish", hinglish: "Kab tak khatam", hindi: "कब तक पूरा" },
  'doer.title': { english: "Who handles which blocks", hinglish: "Kaun kaunse blocks sambhalega", hindi: "कौन कौन से ब्लॉक संभालेगा" },
  'doer.help': { english: "Give each person only the blocks they work on, by any detail of the block (category, size…). No rules = everyone on the step sees every block.", hinglish: "Har bande ko sirf uske kaam ke blocks dikhao, block ki kisi bhi detail se (category, size…). Koi rule nahi = step ke sab log saare blocks dekhte hain.", hindi: "हर व्यक्ति को सिर्फ उसके काम के ब्लॉक दिखाएँ, ब्लॉक की किसी भी जानकारी से (श्रेणी, साइज़…)। कोई नियम नहीं = चरण के सभी लोग सारे ब्लॉक देखते हैं।" },
  'doer.noFields': { english: "This chain's start form has no questions to filter on.", hinglish: "Is chain ke start form mein filter karne layak koi sawaal nahi hai.", hindi: "इस श्रृंखला के प्रारंभ फ़ॉर्म में फ़िल्टर करने लायक कोई प्रश्न नहीं है।" },
  'doer.person': { english: "Person", hinglish: "Banda", hindi: "व्यक्ति" },
  'doer.blocksNow': { english: "{n} open blocks", hinglish: "{n} khule blocks", hindi: "{n} खुले ब्लॉक" },
  'doer.removeRule': { english: "Remove rule", hinglish: "Rule hatao", hindi: "नियम हटाएँ" },
  'doer.removeCondition': { english: "Remove condition", hinglish: "Shart hatao", hindi: "शर्त हटाएँ" },
  'doer.when': { english: "When", hinglish: "Jab", hindi: "जब" },
  'doer.and': { english: "and", hinglish: "aur", hindi: "और" },
  'doer.field': { english: "Field", hinglish: "Field", hindi: "फ़ील्ड" },
  'doer.opIn': { english: "is any of", hinglish: "inmein se", hindi: "इनमें से" },
  'doer.opNot': { english: "is not", hinglish: "nahi hai", hindi: "नहीं है" },
  'doer.values': { english: "Values", hinglish: "Values", hindi: "मान" },
  'doer.addCondition': { english: "Add condition", hinglish: "Shart jodo", hindi: "शर्त जोड़ें" },
  'doer.addRule': { english: "Add person rule", hinglish: "Bande ka rule jodo", hindi: "व्यक्ति का नियम जोड़ें" },
  'doer.mode': { english: "What the rules do", hinglish: "Rules kya karein", hindi: "नियम क्या करें" },
  'doer.modeShow': { english: "Only show", hinglish: "Sirf dikhao", hindi: "सिर्फ दिखाएँ" },
  'doer.modeAssign': { english: "Assign", hinglish: "Assign karo", hindi: "सौंपें" },
  'doer.modeShowHelp': { english: "Matching people see the block and one of them takes it.", hinglish: "Match hone wale log block dekhte hain, unmein se koi ek le leta hai.", hindi: "मेल खाने वाले लोग ब्लॉक देखते हैं, उनमें से कोई एक ले लेता है।" },
  'doer.modeAssignHelp': { english: "The matching person gets the block straight away (least busy one if several match).", hinglish: "Match hone wale bande ko block seedha mil jaata hai (kai hon to jiske paas kam kaam ho).", hindi: "मेल खाने वाले व्यक्ति को ब्लॉक सीधे मिल जाता है (कई हों तो जिसके पास कम काम हो)।" },
  'doer.unmatched': { english: "Blocks no rule matches go to", hinglish: "Jo block kisi rule mein na aaye, wo jaaye", hindi: "जो ब्लॉक किसी नियम में न आए, वह जाए" },
  'doer.unmatchedEveryone': { english: "Everyone on this step", hinglish: "Is step ke sab log", hindi: "इस चरण के सभी लोग" },
  'doer.unmatchedManagers': { english: "Managers / PC", hinglish: "Manager / PC", hindi: "प्रबंधक / PC" },
  'doer.previewLine': { english: "Open blocks now: {open}. {split}. No rule: {none}.", hinglish: "Abhi khule blocks: {open}. {split}. Kisi rule mein nahi: {none}.", hindi: "अभी खुले ब्लॉक: {open}। {split}। किसी नियम में नहीं: {none}।" },
  'doer.chip': { english: "Your blocks: {facts}", hinglish: "Aapke blocks: {facts}", hindi: "आपके ब्लॉक: {facts}" },
  'board.personFilter': { english: "Only this person's blocks", hinglish: "Sirf is bande ke blocks", hindi: "सिर्फ इस व्यक्ति के ब्लॉक" },
  'plan.intro.page': { english: "The owner's control room: put any item, form or checklist on a day for a person, and set how much each step takes per day.", hinglish: "Owner ka control room: koi bhi item, form ya checklist kisi din kisi bande ko do, aur har step ki ek din ki limit rakho.", hindi: "मालिक का कंट्रोल रूम: कोई भी आइटम, फ़ॉर्म या चेकलिस्ट किसी दिन किसी व्यक्ति को दें, और हर स्टेप की एक दिन की सीमा रखें।" },
  'plan.intro.board': { english: "Everything planned, day by day. Drag a card to another day or row to move it. + Add to plan puts a job, form, checklist or items on a day.", hinglish: "Sab plan kiya kaam, din ke hisaab se. Card ko kheench kar doosre din ya row mein le jao. + Add to plan se job, form, checklist ya items kisi din par daalo.", hindi: "सारा योजना बना काम, दिन के हिसाब से। कार्ड को खींचकर दूसरे दिन या पंक्ति में ले जाएँ। + Add to plan से काम, फ़ॉर्म, चेकलिस्ट या आइटम किसी दिन पर डालें।" },
  'plan.intro.items': { english: "Every chain and every step, with how many items stand there now. Click a step, tick items, then give them a day and who — they show up for that person on that day.", hinglish: "Har chain aur har step, abhi wahan kitne items khade hain. Step dabao, items chuno, phir din aur kaun do — us din us bande ko dikhenge.", hindi: "हर चेन और हर स्टेप, अभी वहाँ कितने आइटम हैं। स्टेप दबाएँ, आइटम चुनें, फिर दिन और कौन दें — उस दिन उस व्यक्ति को दिखेंगे।" },
  'plan.intro.find': { english: "Type an item number to see where it is now and everything done on it.", hinglish: "Item number likho — abhi kahan hai aur us par kya-kya hua, sab dikhega.", hindi: "आइटम नंबर लिखें — अभी कहाँ है और उस पर क्या-क्या हुआ, सब दिखेगा।" },
  'plan.intro.progress': { english: "How far each item has come through its steps.", hinglish: "Har item apne steps mein kahan tak pahuncha.", hindi: "हर आइटम अपने स्टेप में कहाँ तक पहुँचा।" },
  'plan.intro.calendar': { english: "The same plan as a list: what is planned, for whom, on which day. Open a row to change or remove it.", hinglish: "Wahi plan list mein: kya, kiske liye, kis din. Row kholkar badlo ya hatao.", hindi: "वही योजना सूची में: क्या, किसके लिए, किस दिन। पंक्ति खोलकर बदलें या हटाएँ।" },
  'plan.intro.production': { english: "Live view of one chain: each step's items right now. Pick the chain at the top.", hinglish: "Ek chain ka live view: har step par abhi ke items. Upar chain chuno.", hindi: "एक चेन का लाइव दृश्य: हर स्टेप पर अभी के आइटम। ऊपर चेन चुनें।" },
  'plan.intro.limits': { english: "How many items each step can take in one day. Planning more than that warns you and spreads the rest to the next days.", hinglish: "Har step ek din mein kitne items le sakta hai. Isse zyada plan karoge to chetavni aayegi aur baaki agle dino mein jayenge.", hindi: "हर स्टेप एक दिन में कितने आइटम ले सकता है। इससे ज़्यादा प्लान करने पर चेतावनी आएगी और बाकी अगले दिनों में जाएँगे।" },
  'plan.itemsTab': { english: "All items", hinglish: "Sab items", hindi: "सभी आइटम" },
  'plan.progressTab': { english: "Work progress", hinglish: "Kaam kahan tak", hindi: "काम की प्रगति" },
  'plan.limitsTab': { english: "Daily limits", hinglish: "Roz ki limit", hindi: "रोज़ की सीमा" },
  'plan.items.noChains': { english: "No chain is on yet. Make or turn on a chain in Workflows.", hinglish: "Abhi koi chain on nahi hai. Workflows mein chain banao ya on karo.", hindi: "अभी कोई चेन चालू नहीं है। Workflows में चेन बनाएँ या चालू करें।" },
  'plan.items.chain': { english: "Chain", hinglish: "Chain", hindi: "चेन" },
  'plan.items.inChain': { english: "{n} items", hinglish: "{n} items", hindi: "{n} आइटम" },
  'plan.items.emptyChain': { english: "Nothing in this chain right now.", hinglish: "Is chain mein abhi kuch nahi hai.", hindi: "इस चेन में अभी कुछ नहीं है।" },
  'plan.items.emptyChainForm': { english: "Nothing in this chain right now. Items come in when the form \"{form}\" is filled.", hinglish: "Is chain mein abhi kuch nahi hai. Form \"{form}\" bharne par items aayenge.", hindi: "इस चेन में अभी कुछ नहीं है। फ़ॉर्म \"{form}\" भरने पर आइटम आएँगे।" },
  'plan.items.openHere': { english: "{n} items here", hinglish: "Yahan {n} items", hindi: "यहाँ {n} आइटम" },
  'plan.items.nothing': { english: "Nothing here right now", hinglish: "Abhi yahan kuch nahi", hindi: "अभी यहाँ कुछ नहीं" },
  'plan.items.nothingFirst': { english: "Nothing here — comes from form \"{form}\"", hinglish: "Kuch nahi — form \"{form}\" se aata hai", hindi: "कुछ नहीं — फ़ॉर्म \"{form}\" से आता है" },
  'plan.items.held': { english: "{n} held for planning", hinglish: "{n} planning ke liye ruke", hindi: "{n} योजना के लिए रुके" },
  'plan.items.show': { english: "Show items", hinglish: "Items dikhao", hindi: "आइटम दिखाएँ" },
  'plan.items.hide': { english: "Hide", hinglish: "Chhupao", hindi: "छिपाएँ" },
  'plan.entry.help.task': { english: "A one-off job for people on this day. It shows in their Tasks that day.", hinglish: "Is din logon ke liye ek kaam. Us din unke Tasks mein dikhega.", hindi: "इस दिन लोगों के लिए एक काम। उस दिन उनके Tasks में दिखेगा।" },
  'plan.entry.help.form': { english: "Asks people to fill this form on this day. It shows as a task to fill.", hinglish: "Is din logon se ye form bharwata hai. Bharne ka task dikhega.", hindi: "इस दिन लोगों से यह फ़ॉर्म भरवाता है। भरने का काम दिखेगा।" },
  'plan.entry.help.checklist': { english: "Starts, pauses, stops or hands over a checklist from this day.", hinglish: "Is din se checklist shuru, rok, band ya kisi aur ko dena.", hindi: "इस दिन से चेकलिस्ट शुरू, रोकना, बंद या किसी और को देना।" },
  'plan.entry.help.route': { english: "Pick items already in a chain and fix their next steps: which step, which day, who. Each person gets the item on that day.", hinglish: "Chain mein pade items chuno aur agle step tay karo: kaunsa step, kis din, kaun. Har bande ko us din item milega.", hindi: "चेन में पड़े आइटम चुनें और अगले स्टेप तय करें: कौनसा स्टेप, किस दिन, कौन। हर व्यक्ति को उस दिन आइटम मिलेगा।" },
  'plan.entry.noForms': { english: "No form found. Make one in Workflows → Forms.", hinglish: "Koi form nahi mila. Workflows → Forms mein banao.", hindi: "कोई फ़ॉर्म नहीं मिला। Workflows → Forms में बनाएँ।" },
  'plan.entry.noChecklists': { english: "No checklist found. Make one in Workflows → Checklist Master.", hinglish: "Koi checklist nahi mili. Workflows → Checklist Master mein banao.", hindi: "कोई चेकलिस्ट नहीं मिली। Workflows → Checklist Master में बनाएँ।" },
  'plan.entry.chainCount': { english: "{name} ({n} items)", hinglish: "{name} ({n} items)", hindi: "{name} ({n} आइटम)" },
  'plan.entry.noItems': { english: "Nothing in {chain} is waiting right now, so there is nothing to move.", hinglish: "{chain} mein abhi kuch nahi ruka hai, isliye aage bhejne ko kuch nahi.", hindi: "{chain} में अभी कुछ नहीं रुका है, इसलिए आगे भेजने को कुछ नहीं।" },
  'plan.entry.noItemsForm': { english: "Nothing in {chain} is waiting right now. Items come in when the form \"{form}\" is filled.", hinglish: "{chain} mein abhi kuch nahi ruka hai. Form \"{form}\" bharne par items aayenge.", hindi: "{chain} में अभी कुछ नहीं रुका है। फ़ॉर्म \"{form}\" भरने पर आइटम आएँगे।" },
  'plan.entry.pickChainFirst': { english: "Pick a chain first", hinglish: "Pehle chain chuno", hindi: "पहले चेन चुनें" },
  'plan.entry.noMatch': { english: "No item matches", hinglish: "Koi item match nahi", hindi: "कोई आइटम मेल नहीं" },
  'plan.entry.summary': { english: "On save: {n} items of {chain} — {stages}.", hinglish: "Save par: {chain} ke {n} items — {stages}.", hindi: "सेव पर: {chain} के {n} आइटम — {stages}।" },
  'plan.entry.summaryStage': { english: "{day} {who} does {step}", hinglish: "{day} {who} karega {step}", hindi: "{day} {who} करेगा {step}" },
  'plan.entry.summaryAnyone': { english: "the step's people", hinglish: "step ke log", hindi: "स्टेप के लोग" },
  'plan.limits.holds': { english: "Holds items for planning", hinglish: "Planning ke liye rokta hai", hindi: "योजना के लिए रोकता है" },
  'plan.limits.holdsHelp': { english: "Items stop here until someone plans them.", hinglish: "Items yahan rukte hain jab tak koi plan na kare.", hindi: "आइटम यहाँ रुकते हैं जब तक कोई योजना न बनाए।" },
  'plan.limits.changeInWorkflows': { english: "Change in Workflows", hinglish: "Workflows mein badlo", hindi: "Workflows में बदलें" },
  'plan.limits.noLimit': { english: "No limit", hinglish: "Koi limit nahi", hindi: "कोई सीमा नहीं" },
  'plan.limits.perDay': { english: "/ day", hinglish: "/ din", hindi: "/ दिन" },
  'ops.intro.workflows': { english: "Set up how work flows: FMS chains (steps, who does each, which form), checklists and forms. Changes here change what people get in the app.", hinglish: "Kaam kaise chalega yahan banao: FMS chain (steps, kaun karega, kaunsa form), checklist aur forms. Yahan badlav = app mein logon ka kaam badlega.", hindi: "काम कैसे चलेगा यहाँ बनाएँ: FMS चेन (स्टेप, कौन करेगा, कौनसा फ़ॉर्म), चेकलिस्ट और फ़ॉर्म। यहाँ बदलाव से ऐप में लोगों का काम बदलेगा।" },
  'ops.intro.people': { english: "Teams and groups of people. A team on a step gets that step's work.", hinglish: "Teams aur logon ke groups. Jis step par team lagi hai, us step ka kaam usko milega.", hindi: "टीम और लोगों के समूह। जिस स्टेप पर टीम लगी है, उस स्टेप का काम उसे मिलेगा।" },
  'ops.intro.settings': { english: "Rules for the whole of Operations: alerts, working days, missing details, who can do what, and the names shown in the menu.", hinglish: "Poore Operations ke rules: alerts, kaam ke din, chhooti jaankari, kaun kya kar sakta hai, aur menu ke naam.", hindi: "पूरे Operations के नियम: अलर्ट, काम के दिन, छूटी जानकारी, कौन क्या कर सकता है, और मेनू के नाम।" },
  'records.doneWhen': { english: "Done when", hinglish: "Kab poora maana jaye", hindi: "कब पूरा माना जाए" },
  'records.doneWhenHint': { english: "The step's form can be filled many times (part dispatches, many lots). The step closes only when these hold on the item.", hinglish: "Is step ka form kai baar bhar sakte hain (thoda thoda dispatch, kai lot). Step tabhi band hoga jab ye sach ho.", hindi: "इस चरण का फ़ॉर्म कई बार भर सकते हैं (थोड़ा-थोड़ा डिस्पैच, कई लॉट)। चरण तभी बंद होगा जब ये सच हों।" },
  'records.question': { english: "Question", hinglish: "Sawal", hindi: "सवाल" },
  'records.compare': { english: "Is", hinglish: "Kaisa ho", hindi: "कैसा हो" },
  'records.op.gte': { english: "at least", hinglish: "kam se kam", hindi: "कम से कम" },
  'records.op.gt': { english: "more than", hinglish: "se zyada", hindi: "से ज़्यादा" },
  'records.op.lte': { english: "at most", hinglish: "zyada se zyada", hindi: "ज़्यादा से ज़्यादा" },
  'records.op.lt': { english: "less than", hinglish: "se kam", hindi: "से कम" },
  'records.op.eq': { english: "equal to", hinglish: "barabar", hindi: "बराबर" },
  'records.op.neq': { english: "not equal to", hinglish: "barabar nahi", hindi: "बराबर नहीं" },
  'records.op.truthy': { english: "filled", hinglish: "bhara hua", hindi: "भरा हुआ" },
  'records.op.falsy': { english: "empty", hinglish: "khali", hindi: "खाली" },
  'records.against': { english: "Compared with", hinglish: "Kisse milana hai", hindi: "किससे मिलाना है" },
  'records.againstField': { english: "Another answer", hinglish: "Doosra jawab", hindi: "दूसरा जवाब" },
  'records.againstValue': { english: "A fixed value", hinglish: "Ek tay value", hindi: "एक तय मान" },
  'records.otherQuestion': { english: "Other question", hinglish: "Doosra sawal", hindi: "दूसरा सवाल" },
  'records.value': { english: "Value", hinglish: "Value", hindi: "मान" },
  'records.addCondition': { english: "Add condition", hinglish: "Shart jodo", hindi: "शर्त जोड़ें" },
  'records.removeCondition': { english: "Remove condition", hinglish: "Shart hatao", hindi: "शर्त हटाएँ" },
  'records.verifyStep': { english: "Verify step", hinglish: "Verify step", hindi: "जाँच चरण" },
  'records.verifyStepHint': { english: "Only the chosen people can fill this step, and never the person who filled the step it checks.", hinglish: "Sirf chune hue log ye step bharenge, aur jisne pichhla step bhara wo nahi.", hindi: "सिर्फ़ चुने हुए लोग यह चरण भरेंगे, और जिसने जाँचा जाने वाला चरण भरा वह नहीं।" },
  'records.verifyRoles': { english: "Roles who may verify", hinglish: "Kaun se role verify karein", hindi: "कौन से रोल जाँच सकते हैं" },
  'records.verifyPeople': { english: "People who may verify", hinglish: "Kaun log verify karein", hindi: "कौन लोग जाँच सकते हैं" },
  'records.verifyChecks': { english: "Step it checks", hinglish: "Kaunsa step check hota hai", hindi: "कौन सा चरण जाँचा जाता है" },
  'records.verifyChecksHint': { english: "Its filler cannot verify", hinglish: "Usko bharne wala verify nahi karega", hindi: "उसे भरने वाला जाँच नहीं करेगा" },
  'records.stepBefore': { english: "The step before", hinglish: "Pichhla step", hindi: "पिछला चरण" },
  'records.role.owner': { english: "Owner", hinglish: "Owner", hindi: "मालिक" },
  'records.role.admin': { english: "Admin", hinglish: "Admin", hindi: "एडमिन" },
  'records.role.manager': { english: "Manager", hinglish: "Manager", hindi: "मैनेजर" },
  'records.role.agent': { english: "Staff", hinglish: "Staff", hindi: "स्टाफ़" },
  'records.boardColumns': { english: "Records board columns", hinglish: "Records board ke columns", hindi: "रिकॉर्ड बोर्ड के कॉलम" },
  'records.boardColumnsHint': { english: "Answers shown for each item on the records board. Empty = the info fields.", hinglish: "Records board par har item ke liye dikhne wale jawab. Khali = info fields.", hindi: "रिकॉर्ड बोर्ड पर हर आइटम के जवाब। खाली = जानकारी वाले सवाल।" },
  'records.startFrom': { english: "Start items only from these forms", hinglish: "Sirf in forms se item shuru ho", hindi: "सिर्फ़ इन फ़ॉर्म से आइटम शुरू हो" },
  'records.startFromHint': { english: "A start-form entry starts an item only when it is filled inside an entry of one of these forms (e.g. blocks typed in Block Arrival). Entries added from other forms or on their own stay out of the chain. Empty = every entry starts an item.", hinglish: "Start form ki entry tabhi item shuru karegi jab woh in forms ki entry ke andar bhari gayi ho (jaise Block Arrival mein likhe blocks). Doosre forms se ya alag se bani entries chain mein nahi aayengi. Khali = har entry item shuru karegi.", hindi: "स्टार्ट फ़ॉर्म की एंट्री तभी आइटम शुरू करेगी जब वह इन फ़ॉर्म की एंट्री के अंदर भरी गई हो (जैसे ब्लॉक अराइवल में लिखे ब्लॉक)। दूसरे फ़ॉर्म से या अलग से बनी एंट्री चेन में नहीं आएंगी। खाली = हर एंट्री आइटम शुरू करेगी।" },
  'records.startFromAll': { english: "Every entry starts an item", hinglish: "Har entry item shuru karegi", hindi: "हर एंट्री आइटम शुरू करेगी" },
  'records.childChains': { english: "Child chains", hinglish: "Child chains", hindi: "चाइल्ड चेन" },
  'records.childChainsHint': { english: "Each entry of the form that links to an item of this chain starts the other chain for it (e.g. one sample approval per lot).", hinglish: "Is chain ke item se judi har entry ke liye doosri chain shuru hogi (jaise har lot ka sample approval).", hindi: "इस चेन के आइटम से जुड़ी हर एंट्री के लिए दूसरी चेन शुरू होगी (जैसे हर लॉट का सैंपल अप्रूवल)।" },
  'records.childForm': { english: "Entries of form", hinglish: "Is form ki entries", hindi: "इस फ़ॉर्म की एंट्री" },
  'records.childChain': { english: "Start chain", hinglish: "Ye chain shuru karo", hindi: "यह चेन शुरू करें" },
  'records.addChild': { english: "Add child chain", hinglish: "Child chain jodo", hindi: "चाइल्ड चेन जोड़ें" },
  'records.removeChild': { english: "Remove child chain", hinglish: "Child chain hatao", hindi: "चाइल्ड चेन हटाएँ" },
  'nav.buttons': { english: "Buttons", hinglish: "Buttons", hindi: "बटन" },
  'ab.title': { english: "Buttons", hinglish: "Buttons", hindi: "बटन" },
  'ab.intro': { english: "Make any button, put it on any screen, and choose what it does: open a form, start a chain, save an entry in one tap, open a page, give a task or send an alert.", hinglish: "Koi bhi button banao, kisi bhi screen par lagao, aur chuno ki wo kya kare: form khole, chain shuru kare, ek tap mein entry kare, page khole, kaam de ya alert bheje.", hindi: "कोई भी बटन बनाएँ, किसी भी स्क्रीन पर लगाएँ, और चुनें कि वह क्या करे: फ़ॉर्म खोले, चेन शुरू करे, एक टैप में एंट्री करे, पेज खोले, काम दे या अलर्ट भेजे।" },
  'ab.add': { english: "Add a button", hinglish: "Button jodo", hindi: "बटन जोड़ें" },
  'ab.empty': { english: "No buttons yet.", hinglish: "Abhi koi button nahi.", hindi: "अभी कोई बटन नहीं।" },
  'ab.emptyExample': { english: "For example: \"+ New order\" on the Tasks page for sales starts the order chain; \"Truck arrived\" saves an entry in one tap and tells the dispatch group.", hinglish: "Jaise: Tasks page par sales ke liye \"+ Naya order\" order chain shuru kare; \"Gaadi aayi\" ek tap mein entry kare aur dispatch group ko bataye.", hindi: "जैसे: टास्क पेज पर सेल्स के लिए \"+ नया ऑर्डर\" ऑर्डर चेन शुरू करे; \"गाड़ी आई\" एक टैप में एंट्री करे और डिस्पैच ग्रुप को बताए।" },
  'ab.edit': { english: "Edit", hinglish: "Badlo", hindi: "बदलें" },
  'ab.delete': { english: "Delete", hinglish: "Hatao", hindi: "हटाएँ" },
  'ab.deleteConfirm': { english: "Delete the button \"{name}\"? It stops showing for everyone.", hinglish: "\"{name}\" button hatana hai? Ye sabke liye dikhna band ho jayega.", hindi: "\"{name}\" बटन हटाना है? यह सबके लिए दिखना बंद हो जाएगा।" },
  'ab.saved': { english: "Button saved", hinglish: "Button save ho gaya", hindi: "बटन सेव हो गया" },
  'ab.deleted': { english: "Button deleted", hinglish: "Button hata diya", hindi: "बटन हटा दिया" },
  'ab.working': { english: "Working", hinglish: "Chal raha hai", hindi: "चल रहा है" },
  'ab.off': { english: "Off", hinglish: "Band", hindi: "बंद" },
  'ab.pressed': { english: "Pressed {n} times", hinglish: "{n} baar dabaya", hindi: "{n} बार दबाया" },
  'ab.allPlaces': { english: "All screens", hinglish: "Saari screens", hindi: "सभी स्क्रीन" },
  'ab.chainSection': { english: "This chain's buttons", hinglish: "Is chain ke buttons", hindi: "इस चेन के बटन" },
  'ab.chainHint': { english: "Buttons for this chain, on any screen: start it, save an entry in one tap, open its records, give a task or send an alert.", hinglish: "Is chain ke buttons, kisi bhi screen par: chain shuru karo, ek tap mein entry, records kholo, kaam do ya alert bhejo.", hindi: "इस चेन के बटन, किसी भी स्क्रीन पर: चेन शुरू करें, एक टैप में एंट्री, रिकॉर्ड खोलें, काम दें या अलर्ट भेजें।" },
  'ab.openAll': { english: "All buttons", hinglish: "Saare buttons", hindi: "सभी बटन" },
  'ab.f.label': { english: "Button name", hinglish: "Button ka naam", hindi: "बटन का नाम" },
  'ab.f.icon': { english: "Icon", hinglish: "Icon", hindi: "आइकन" },
  'ab.f.color': { english: "Colour", hinglish: "Rang", hindi: "रंग" },
  'ab.f.places': { english: "Where it shows", hinglish: "Kahan dikhe", hindi: "कहाँ दिखे" },
  'ab.f.who': { english: "Who sees it", hinglish: "Kisko dikhe", hindi: "किसे दिखे" },
  'ab.f.actions': { english: "What a press does (in order)", hinglish: "Dabane par kya ho (kram se)", hindi: "दबाने पर क्या हो (क्रम से)" },
  'ab.f.addAction': { english: "Add a step", hinglish: "Kaam jodo", hindi: "काम जोड़ें" },
  'ab.f.confirm': { english: "Ask before running", hinglish: "Chalane se pehle poochho", hindi: "चलाने से पहले पूछें" },
  'ab.f.confirmHint': { english: "Text of the \"Are you sure?\" question. Empty = no question (alerts and one-tap entries always ask).", hinglish: "\"Pakka?\" sawaal ka text. Khali = koi sawaal nahi (alert aur ek-tap entry hamesha poochhte hain).", hindi: "\"पक्का?\" सवाल का टेक्स्ट। खाली = कोई सवाल नहीं (अलर्ट और एक-टैप एंट्री हमेशा पूछते हैं)।" },
  'ab.f.active': { english: "On", hinglish: "Chalu", hindi: "चालू" },
  'ab.f.chain': { english: "Belongs to chain", hinglish: "Kis chain ka", hindi: "किस चेन का" },
  'ab.f.chainHint': { english: "Shown under that chain, and hidden while the chain is off.", hinglish: "Us chain ke neeche dikhega, aur chain band ho to chhup jayega.", hindi: "उस चेन के नीचे दिखेगा, और चेन बंद हो तो छिप जाएगा।" },
  'ab.f.check': { english: "Check", hinglish: "Jaancho", hindi: "जाँचें" },
  'ab.f.seenBy': { english: "{n} people will see it", hinglish: "{n} logon ko dikhega", hindi: "{n} लोगों को दिखेगा" },
  'ab.f.ok': { english: "Ready to save", hinglish: "Save ke liye taiyaar", hindi: "सेव के लिए तैयार" },
  'ab.f.tokens': { english: "Values can fill in by themselves with: {list}", hinglish: "Values apne aap bhar sakti hain: {list}", hindi: "वैल्यू अपने आप भर सकती हैं: {list}" },
  'ab.f.save': { english: "Save button", hinglish: "Button save karo", hindi: "बटन सेव करें" },
  'ab.f.removeStep': { english: "Remove step", hinglish: "Kaam hatao", hindi: "काम हटाएँ" },
  'ab.f.newTitle': { english: "New button", hinglish: "Naya button", hindi: "नया बटन" },
  'ab.f.editTitle': { english: "Edit button", hinglish: "Button badlo", hindi: "बटन बदलें" },
  'ab.f.preview': { english: "How it looks", hinglish: "Kaisa dikhega", hindi: "कैसा दिखेगा" },
  'ab.place.tasks': { english: "Tasks page", hinglish: "Tasks page", hindi: "टास्क पेज" },
  'ab.place.home': { english: "Home / Dashboard", hinglish: "Home / Dashboard", hindi: "होम / डैशबोर्ड" },
  'ab.place.records': { english: "Records board", hinglish: "Records board", hindi: "रिकॉर्ड बोर्ड" },
  'ab.place.task': { english: "Inside a task", hinglish: "Task ke andar", hindi: "टास्क के अंदर" },
  'ab.place.lead': { english: "Lead page", hinglish: "Lead page", hindi: "लीड पेज" },
  'ab.place.chat': { english: "Inbox chat", hinglish: "Inbox chat", hindi: "इनबॉक्स चैट" },
  'ab.place.menu': { english: "Side menu", hinglish: "Side menu", hindi: "साइड मेन्यू" },
  'ab.place.anyChain': { english: "Any chain", hinglish: "Koi bhi chain", hindi: "कोई भी चेन" },
  'ab.place.anyStep': { english: "Any step", hinglish: "Koi bhi step", hindi: "कोई भी स्टेप" },
  'ab.who.all': { english: "Everyone", hinglish: "Sabko", hindi: "सबको" },
  'ab.who.roles': { english: "Roles", hinglish: "Roles", hindi: "रोल" },
  'ab.who.users': { english: "People", hinglish: "Log", hindi: "लोग" },
  'ab.who.teams': { english: "Teams", hinglish: "Teams", hindi: "टीमें" },
  'ab.role.owner': { english: "Owners", hinglish: "Owner", hindi: "ओनर" },
  'ab.role.admin': { english: "Admins", hinglish: "Admin", hindi: "एडमिन" },
  'ab.role.manager': { english: "Managers", hinglish: "Manager", hindi: "मैनेजर" },
  'ab.role.agent': { english: "Agents", hinglish: "Agent", hindi: "एजेंट" },
  'ab.act.open_form': { english: "Open a form", hinglish: "Form kholo", hindi: "फ़ॉर्म खोलें" },
  'ab.act.start_chain': { english: "Start a chain", hinglish: "Chain shuru karo", hindi: "चेन शुरू करें" },
  'ab.act.quick_entry': { english: "Save an entry in one tap", hinglish: "Ek tap mein entry", hindi: "एक टैप में एंट्री" },
  'ab.act.open_page': { english: "Open a page", hinglish: "Page kholo", hindi: "पेज खोलें" },
  'ab.act.open_link': { english: "Open a link", hinglish: "Link kholo", hindi: "लिंक खोलें" },
  'ab.act.give_task': { english: "Give a task", hinglish: "Kaam do", hindi: "काम दें" },
  'ab.act.notify': { english: "Send an alert", hinglish: "Alert bhejo", hindi: "अलर्ट भेजें" },
  'ab.a.form': { english: "Form", hinglish: "Form", hindi: "फ़ॉर्म" },
  'ab.a.chain': { english: "Chain", hinglish: "Chain", hindi: "चेन" },
  'ab.a.prefill': { english: "Filled in already (question key = value)", hinglish: "Pehle se bhara (question key = value)", hindi: "पहले से भरा (question key = value)" },
  'ab.a.answers': { english: "Answers saved (question key = value)", hinglish: "Save hone wale jawab (question key = value)", hindi: "सेव होने वाले जवाब (question key = value)" },
  'ab.a.pairsHint': { english: "One per line, like: {example}", hinglish: "Ek line mein ek, jaise: {example}", hindi: "एक लाइन में एक, जैसे: {example}" },
  'ab.a.canStart': { english: "Can fill a new entry", hinglish: "Nayi entry bhar sake", hindi: "नई एंट्री भर सके" },
  'ab.a.showEntries': { english: "Entries view", hinglish: "Entries dikhao", hindi: "एंट्री दिखाएँ" },
  'ab.a.entriesScope': { english: "Whose entries they can open and fix", hinglish: "Kiski entries khol aur theek kar sake", hindi: "किसकी एंट्री खोल और ठीक कर सके" },
  'ab.a.page': { english: "Page", hinglish: "Page", hindi: "पेज" },
  'ab.a.filters': { english: "Filters (key = value)", hinglish: "Filters (key = value)", hindi: "फ़िल्टर (key = value)" },
  'ab.a.dashboard': { english: "Dashboard", hinglish: "Dashboard", hindi: "डैशबोर्ड" },
  'ab.a.url': { english: "Link (https://…)", hinglish: "Link (https://…)", hindi: "लिंक (https://…)" },
  'ab.a.title': { english: "Task title", hinglish: "Kaam ka naam", hindi: "काम का नाम" },
  'ab.a.desc': { english: "Details", hinglish: "Details", hindi: "विवरण" },
  'ab.a.assignee': { english: "Who gets it", hinglish: "Kisko mile", hindi: "किसे मिले" },
  'ab.a.assigneePick': { english: "Person who presses picks", hinglish: "Dabane wala chune", hindi: "दबाने वाला चुने" },
  'ab.a.dueHours': { english: "Due in hours", hinglish: "Kitne ghante mein", hindi: "कितने घंटे में" },
  'ab.a.priority': { english: "Priority", hinglish: "Priority", hindi: "प्राथमिकता" },
  'ab.a.text': { english: "Alert text", hinglish: "Alert ka text", hindi: "अलर्ट का टेक्स्ट" },
  'ab.a.people': { english: "People", hinglish: "Log", hindi: "लोग" },
  'ab.a.channels': { english: "Send on", hinglish: "Kahan bhejo", hindi: "कहाँ भेजें" },
  'ab.a.group': { english: "WhatsApp group", hinglish: "WhatsApp group", hindi: "व्हाट्सऐप ग्रुप" },
  'ab.show.none': { english: "No", hinglish: "Nahi", hindi: "नहीं" },
  'ab.show.today': { english: "Today", hinglish: "Aaj", hindi: "आज" },
  'ab.show.week': { english: "7 days", hinglish: "7 din", hindi: "7 दिन" },
  'ab.show.all': { english: "All", hinglish: "Sab", hindi: "सब" },
  'ab.page.leads': { english: "Leads", hinglish: "Leads", hindi: "लीड" },
  'ab.page.lead': { english: "One lead", hinglish: "Ek lead", hindi: "एक लीड" },
  'ab.page.tasks': { english: "Tasks", hinglish: "Tasks", hindi: "टास्क" },
  'ab.page.task': { english: "One task", hinglish: "Ek task", hindi: "एक टास्क" },
  'ab.page.chat': { english: "Inbox chat", hinglish: "Inbox chat", hindi: "इनबॉक्स चैट" },
  'ab.page.form': { english: "Form", hinglish: "Form", hindi: "फ़ॉर्म" },
  'ab.page.product': { english: "Product", hinglish: "Product", hindi: "प्रोडक्ट" },
  'ab.page.records': { english: "Records board", hinglish: "Records board", hindi: "रिकॉर्ड बोर्ड" },
  'ab.page.dashboard': { english: "Dashboard", hinglish: "Dashboard", hindi: "डैशबोर्ड" },
  'ab.run.sure': { english: "Are you sure?", hinglish: "Pakka?", hindi: "पक्का?" },
  'ab.run.go': { english: "Yes, do it", hinglish: "Haan, karo", hindi: "हाँ, करें" },
  'ab.run.pick': { english: "Who gets the task?", hinglish: "Kaam kisko dena hai?", hindi: "काम किसे देना है?" },
  'ab.run.done': { english: "Done: {name}", hinglish: "Ho gaya: {name}", hindi: "हो गया: {name}" },
  'ab.run.formOpened': { english: "Some answers are missing, so the form is open to finish it.", hinglish: "Kuch jawab baaki hain, isliye form khula hai — poora karo.", hindi: "कुछ जवाब बाकी हैं, इसलिए फ़ॉर्म खुला है — पूरा करें।" },
  'ab.run.failed': { english: "Could not run the button", hinglish: "Button nahi chala", hindi: "बटन नहीं चला" },
  'ab.entriesWeek': { english: "Entries, last 7 days", hinglish: "Entries, pichhle 7 din", hindi: "एंट्री, पिछले 7 दिन" },
  'ab.entriesAll': { english: "All entries", hinglish: "Saari entries", hindi: "सभी एंट्री" },
});

export type TeKey = keyof typeof TE_MESSAGES;

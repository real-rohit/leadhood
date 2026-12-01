/**
 * Every Task Engine text a person reads (errors, WhatsApp, alerts, labels), in
 * English (the default), Hinglish and Hindi. `{name}` is filled from params.
 * Names and text people typed are never translated — they go in as params.
 */
type Entry = { english: string; hinglish: string; hindi: string };

import { GROUP_BOT_MESSAGES } from '../../block-bot/i18n/group-bot.messages.js';

const m = <T extends Record<string, Entry>>(t: T) => t;

export const MESSAGES = m({
  ...GROUP_BOT_MESSAGES,
  // --- AI Agent (assistant watch + pulse) -------------------------------
  'assistant.pick.nfd_passed': {
    english: 'Follow-up date passed {days} days ago',
    hinglish: 'Follow-up ki date {days} din pehle nikal gayi',
    hindi: 'फ़ॉलो-अप की तारीख {days} दिन पहले निकल गई',
  },
  'assistant.pick.new_uncalled': {
    english: 'New lead, nobody has called yet',
    hinglish: 'Naya lead, abhi tak kisi ne call nahi kiya',
    hindi: 'नई लीड, अभी तक किसी ने कॉल नहीं किया',
  },
  'assistant.pick.gone_quiet': {
    english: 'Important lead, quiet for {days} days',
    hinglish: 'Zaroori lead, {days} din se chup hai',
    hindi: 'ज़रूरी लीड, {days} दिन से चुप है',
  },
  'assistant.wrapup.title': {
    english: 'Day wrap-up',
    hinglish: 'Aaj ka hisaab',
    hindi: 'आज का हिसाब',
  },
  'assistant.wrapup.body': {
    english: 'Done: {done} · still pending: {pending}',
    hinglish: 'Ho gaye: {done} · baaki: {pending}',
    hindi: 'पूरे: {done} · बाकी: {pending}',
  },
  'assistant.wrapup.tomorrow': {
    english: 'First tomorrow: {task}',
    hinglish: 'Kal sabse pehle: {task}',
    hindi: 'कल सबसे पहले: {task}',
  },
  'assistant.edition.pushTitle': {
    english: 'Your Morning Edition is ready',
    hinglish: 'Aapka Morning Edition taiyaar hai',
    hindi: 'आपका मॉर्निंग एडिशन तैयार है',
  },
  'assistant.week.title': {
    english: 'Last week',
    hinglish: 'Pichhla hafta',
    hindi: 'पिछला हफ़्ता',
  },
  'assistant.week.calls': {
    english: 'Team calls: {n} ({change} vs the week before)',
    hinglish: 'Team calls: {n} (pichhle hafte se {change})',
    hindi: 'टीम कॉल: {n} (पिछले हफ़्ते से {change})',
  },
  'assistant.week.leads': {
    english: 'New leads: {n} ({change})',
    hinglish: 'Naye leads: {n} ({change})',
    hindi: 'नई लीड: {n} ({change})',
  },
  'assistant.week.won': {
    english: 'Deals won: {n}',
    hinglish: 'Jeete deals: {n}',
    hindi: 'जीती डील: {n}',
  },
  'assistant.week.tasks': {
    english: 'Tasks done: {n}',
    hinglish: 'Pure kaam: {n}',
    hindi: 'पूरे काम: {n}',
  },
  'assistant.week.best': {
    english: 'Most calls: {name} ({n})',
    hinglish: 'Sabse zyada calls: {name} ({n})',
    hindi: 'सबसे ज़्यादा कॉल: {name} ({n})',
  },
  'assistant.week.stuckQuotes': {
    english: 'Quotes waiting 7+ days: {n}',
    hinglish: '7+ din se ruke quotes: {n}',
    hindi: '7+ दिन से रुके कोटेशन: {n}',
  },
  'assistant.target.title': {
    english: "Today's target",
    hinglish: 'Aaj ka target',
    hindi: 'आज का लक्ष्य',
  },
  'assistant.target.calls': {
    english: 'Calls: {done} of {target}',
    hinglish: 'Calls: {target} mein se {done}',
    hindi: 'कॉल: {target} में से {done}',
  },
  'assistant.target.tasks': {
    english: 'Tasks done: {done} of {target}',
    hinglish: 'Kaam pure: {target} mein se {done}',
    hindi: 'पूरे काम: {target} में से {done}',
  },
  'assistant.aiDown.credits': {
    english: 'AI credits are used up — customer replies have stopped',
    hinglish: 'AI credits khatam — customers ko reply band ho gaye hain',
    hindi: 'AI क्रेडिट ख़त्म — ग्राहकों को जवाब बंद हो गए हैं',
  },
  'assistant.aiDown.key': {
    english: 'The AI key was rejected — customer replies have stopped',
    hinglish: 'AI key reject ho gayi — customers ko reply band ho gaye hain',
    hindi: 'AI की अस्वीकार हुई — ग्राहकों को जवाब बंद हो गए हैं',
  },
  'assistant.aiDown.detail': {
    english: 'Top up in Google AI Studio or change the key in Settings → AI',
    hinglish:
      'Google AI Studio mein top up karo ya Settings → AI mein key badlo',
    hindi: 'Google AI Studio में टॉप-अप करें या Settings → AI में की बदलें',
  },
  'assistant.aiDown.failures': {
    english:
      'AI checks are failing: {n} calls returned nothing usable in the last hour',
    hinglish:
      'AI checks fail ho rahe hain: pichhle ghante mein {n} calls ne kuch kaam ka nahi diya',
    hindi:
      'AI जाँचें विफल हो रही हैं: पिछले घंटे में {n} कॉल से कुछ काम का नहीं मिला',
  },
  'assistant.edition.subtitle': {
    english: 'Matters today: {n}',
    hinglish: 'Aaj zaroori: {n}',
    hindi: 'आज ज़रूरी: {n}',
  },
  'assistant.edition.subtitleCalm': {
    english: "A calm day — let's get ahead",
    hinglish: 'Aaj shaant din hai — aage nikalte hain',
    hindi: 'आज शांत दिन है — आगे बढ़ते हैं',
  },
  'assistant.edition.directiveLeads': {
    english: 'Leads {name} wants you on',
    hinglish: '{name} ne yeh leads di hain',
    hindi: '{name} ने ये लीड दी हैं',
  },
  'assistant.edition.planTitle': {
    english: "Today's plan",
    hinglish: 'Aaj ka plan',
    hindi: 'आज की योजना',
  },
  'assistant.edition.waitingTitle': {
    english: 'Waiting for your reply',
    hinglish: 'Aapke reply ka wait',
    hindi: 'आपके जवाब का इंतज़ार',
  },
  'assistant.edition.teamTitle': {
    english: 'Team yesterday',
    hinglish: 'Kal team ne kya kiya',
    hindi: 'कल टीम का काम',
  },
  'assistant.edition.recapTitle': {
    english: 'Yesterday',
    hinglish: 'Kal',
    hindi: 'कल',
  },
  'assistant.edition.recapDone': {
    english: 'Tasks done: {n}',
    hinglish: 'Kaam pure: {n}',
    hindi: 'काम पूरे: {n}',
  },
  'assistant.edition.recapCalls': {
    english: 'Calls made: {n}',
    hinglish: 'Calls ki: {n}',
    hindi: 'कॉल कीं: {n}',
  },
  'assistant.edition.recapPending': {
    english: 'Still pending: {n}',
    hinglish: 'Abhi baaki: {n}',
    hindi: 'अभी बाकी: {n}',
  },
  'assistant.edition.morning': {
    english: 'Good morning {name}!',
    hinglish: 'Good morning {name}!',
    hindi: 'सुप्रभात {name}!',
  },
  'assistant.edition.afternoon': {
    english: 'Good afternoon {name}!',
    hinglish: 'Namaste {name}!',
    hindi: 'नमस्ते {name}!',
  },
  'assistant.edition.evening': {
    english: 'Good evening {name}!',
    hinglish: 'Good evening {name}!',
    hindi: 'शुभ संध्या {name}!',
  },
  'assistant.edition.leadDirective': {
    english: '{name} wants this first: {text}',
    hinglish: '{name} ne sabse pehle yeh bola hai: {text}',
    hindi: '{name} ने सबसे पहले यह कहा है: {text}',
  },
  'assistant.edition.leadWaiting': {
    english: "Customers waiting for your reply: {n} — let's answer them first.",
    hinglish: 'Aapke reply ka wait: {n} customer — pehle unko jawab dete hain.',
    hindi: 'आपके जवाब का इंतज़ार: {n} ग्राहक — पहले उन्हें जवाब देते हैं।',
  },
  'assistant.edition.leadOverdue': {
    english: "Overdue tasks: {n} — let's clear them first.",
    hinglish: 'Late kaam: {n} — pehle inko khatam karte hain.',
    hindi: 'देर वाले काम: {n} — पहले इन्हें पूरा करते हैं।',
  },
  'assistant.edition.leadPlan': {
    english: "On today's plan: {n}. Ready when you are.",
    hinglish: 'Aaj ke plan mein: {n}. Shuru karein?',
    hindi: 'आज की योजना में: {n}। शुरू करें?',
  },
  'assistant.edition.leadCalm': {
    english: 'Nothing urgent today. Want me to find leads worth a call?',
    hinglish: 'Aaj kuch urgent nahi. Call karne layak leads dhundhun?',
    hindi: 'आज कुछ ज़रूरी नहीं। कॉल करने लायक लीड ढूँढूँ?',
  },
  // AI Employees (assistant-employee-runner.service.ts): fixed thread lines in the reader's language.
  'assistant.employee.paused': {
    english: 'I am paused right now. Your boss can switch me back on in Settings → AI Employees.',
    hinglish: 'Main abhi ruka hua hoon. Boss mujhe Settings → AI Employees se wapas chalu kar sakte hain.',
    hindi: 'मैं अभी रुका हुआ हूँ। बॉस मुझे Settings → AI Employees से वापस चालू कर सकते हैं।',
  },
  'assistant.employee.budgetSelf': {
    english: 'Stopped: my AI budget for today is used up. I will continue tomorrow.',
    hinglish: 'Ruk gaya: mera aaj ka AI budget khatam ho gaya. Kal aage karunga.',
    hindi: 'रुक गया: मेरा आज का AI बजट खत्म हो गया। कल आगे करूँगा।',
  },
  'assistant.employee.expired': {
    english: 'This approval expired or was already answered.',
    hinglish: 'Ye approval expire ho gaya ya pehle hi jawab mil chuka hai.',
    hindi: 'यह मंज़ूरी समाप्त हो गई या इसका जवाब पहले ही दिया जा चुका है।',
  },
  'assistant.employee.switchedOff': {
    english: 'AI Employees are switched off for this business right now, so I cannot work.',
    hinglish: 'Is business ke liye AI Employees abhi band hain, isliye main kaam nahi kar sakta.',
    hindi: 'इस व्यवसाय के लिए AI Employees अभी बंद हैं, इसलिए मैं काम नहीं कर सकता।',
  },
  'assistant.employee.working': {
    english: 'Working on it. I will answer here when I am done.',
    hinglish: 'Kaam chal raha hai. Ho jaane par yahin jawab dunga.',
    hindi: 'काम चल रहा है। पूरा होने पर यहीं जवाब दूँगा।',
  },
  'assistant.employee.holdCard': {
    english: 'Needs approval: {tool}',
    hinglish: 'Approval chahiye: {tool}',
    hindi: 'मंज़ूरी चाहिए: {tool}',
  },
  'assistant.employee.waitingApprover': {
    english: 'It waits for an approver; I will go on once they answer.',
    hinglish: 'Ye approver ka wait kar raha hai; jawab milte hi aage karunga.',
    hindi: 'यह मंज़ूरी देने वाले का इंतज़ार कर रहा है; जवाब मिलते ही आगे करूँगा।',
  },
  'assistant.employee.approved': {
    english: 'Approved. I am going on with it.',
    hinglish: 'Approve ho gaya. Main aage kar raha hoon.',
    hindi: 'मंज़ूर हो गया। मैं आगे कर रहा हूँ।',
  },
  'assistant.employee.done': {
    english: 'Done.',
    hinglish: 'Ho gaya.',
    hindi: 'हो गया।',
  },
  'assistant.employee.declined': {
    english: 'Declined.',
    hinglish: 'Mana kar diya.',
    hindi: 'मना कर दिया।',
  },
  'assistant.employee.failed': {
    english: 'I could not answer just now. Please try again in a moment.',
    hinglish: 'Abhi jawab nahi de paya. Thodi der mein dobara try karein.',
    hindi: 'अभी जवाब नहीं दे पाया। थोड़ी देर में फिर कोशिश करें।',
  },
  'assistant.say.fromBoss': {
    english: '{name} asked for this',
    hinglish: '{name} ne bola hai',
    hindi: '{name} ने कहा है',
  },
  'assistant.say.directiveSent': {
    english: 'Instruction sent · people: {n}',
    hinglish: 'Instruction bhej di · log: {n}',
    hindi: 'निर्देश भेजा · लोग: {n}',
  },
  'assistant.say.directiveSentAssigned': {
    english: 'Instruction sent · people: {n} · leads moved: {leads}',
    hinglish: 'Instruction bheji · log: {n} · leads di: {leads}',
    hindi: 'निर्देश भेजा · लोग: {n} · लीड सौंपी: {leads}',
  },
  'assistant.say.callSaved': {
    english: 'Call saved for {name}: {outcome}',
    hinglish: '{name} ki call save ho gayi: {outcome}',
    hindi: '{name} की कॉल सेव हुई: {outcome}',
  },
  'assistant.say.stageMoved': {
    english: 'Stage moved to {stage}',
    hinglish: 'Stage {stage} kar diya',
    hindi: 'स्टेज {stage} कर दिया',
  },
  'assistant.say.followupAt': {
    english: 'Follow-up set for {when}',
    hinglish: 'Follow-up {when} ka laga diya',
    hindi: 'फ़ॉलो-अप {when} का लगा दिया',
  },
  'assistant.say.followupTomorrow': {
    english: 'Follow-up set for tomorrow 11:00',
    hinglish: 'Kal 11 baje ka follow-up laga diya',
    hindi: 'कल 11 बजे का फ़ॉलो-अप लगा दिया',
  },
  'assistant.say.outcome.talked': {
    english: 'Talked',
    hinglish: 'Baat ho gayi',
    hindi: 'बात हो गई',
  },
  'assistant.say.outcome.interested': {
    english: 'Interested',
    hinglish: 'Interested hai',
    hindi: 'रुचि है',
  },
  'assistant.say.outcome.call_back': {
    english: 'Call back later',
    hinglish: 'Baad mein call karna hai',
    hindi: 'बाद में कॉल करना है',
  },
  'assistant.say.outcome.no_answer': {
    english: 'No answer',
    hinglish: 'Phone nahi uthaya',
    hindi: 'फ़ोन नहीं उठाया',
  },
  'assistant.say.outcome.busy': {
    english: 'Busy',
    hinglish: 'Busy tha',
    hindi: 'व्यस्त था',
  },
  'assistant.say.outcome.not_interested': {
    english: 'Not interested',
    hinglish: 'Interested nahi',
    hindi: 'रुचि नहीं',
  },
  'assistant.say.outcome.wrong_number': {
    english: 'Wrong number',
    hinglish: 'Galat number',
    hindi: 'गलत नंबर',
  },
  'assistant.say.tapConfirm': {
    english: 'Check the card and tap Confirm to go ahead.',
    hinglish: 'Card check karke Confirm dabaiye.',
    hindi: 'कार्ड देखकर Confirm दबाइए।',
  },
  'assistant.directiveFinishedTitle': {
    english: '{name} finished your instruction',
    hinglish: '{name} ne aapka instruction poora kiya',
    hindi: '{name} ने आपका निर्देश पूरा किया',
  },
  'assistant.say.askedBoss': {
    english: "Asked — you'll hear the answer here",
    hinglish: 'Pooch liya — jawab yahin aayega',
    hindi: 'पूछ लिया — जवाब यहीं आएगा',
  },
  'assistant.say.answered': {
    english: 'Answer sent',
    hinglish: 'Jawab bhej diya',
    hindi: 'जवाब भेज दिया',
  },
  'assistant.question.title': {
    english: '{name} asks you',
    hinglish: '{name} aapse pooch rahe hain',
    hindi: '{name} आपसे पूछ रहे हैं',
  },
  'assistant.question.approved': {
    english: '{name} approved.',
    hinglish: '{name} ne approve kar diya.',
    hindi: '{name} ने मंज़ूरी दे दी।',
  },
  'assistant.question.declined': {
    english: '{name} declined.',
    hinglish: '{name} ne mana kar diya.',
    hindi: '{name} ने मना कर दिया।',
  },
  'assistant.question.replied': {
    english: '{name} replied:',
    hinglish: '{name} ka jawab:',
    hindi: '{name} का जवाब:',
  },
  'assistant.say.off': {
    english: 'AI Agent is off for you',
    hinglish: 'AI Agent aapke liye band hai',
    hindi: 'एआई एजेंट आपके लिए बंद है',
  },
  'assistant.say.cap': {
    english: "You've used today's AI Agent limit. It resets tomorrow morning.",
    hinglish:
      'Aaj ki AI Agent limit khatam ho gayi. Kal subah phir se chalega.',
    hindi: 'आज की एआई एजेंट सीमा पूरी हो गई। कल सुबह फिर चलेगा।',
  },
  'assistant.say.error': {
    english: 'Sorry, something went wrong. Please try again.',
    hinglish: 'Sorry, kuch gadbad ho gayi. Dobara try karo.',
    hindi: 'माफ़ कीजिए, कुछ गड़बड़ हुई। दोबारा कोशिश करें।',
  },
  'assistant.say.tookTooLong': {
    english:
      'That took too long and I stopped. Please try again, maybe with a shorter question.',
    hinglish:
      'Bahut der lag gayi, isliye ruk gaya. Dobara try karo, shayad chhote sawaal ke saath.',
    hindi:
      'बहुत देर लग गई, इसलिए रुक गया। दोबारा कोशिश करें, शायद छोटे सवाल के साथ।',
  },
  'assistant.say.callHow': {
    english: 'How did the call with {name} go?',
    hinglish: '{name} ke saath call kaisi rahi?',
    hindi: '{name} के साथ कॉल कैसी रही?',
  },
  'assistant.say.interested': {
    english: 'Interested',
    hinglish: 'Interested hai',
    hindi: 'रुचि है',
  },
  'assistant.say.noAnswer': {
    english: 'Did not pick up',
    hinglish: 'Phone nahi uthaya',
    hindi: 'फ़ोन नहीं उठाया',
  },
  'assistant.say.callBack': {
    english: 'Call back later',
    hinglish: 'Baad mein call karna hai',
    hindi: 'बाद में कॉल करना है',
  },
  'assistant.say.notInterested': {
    english: 'Not interested',
    hinglish: 'Interested nahi',
    hindi: 'रुचि नहीं',
  },
  'assistant.say.next': {
    english: 'Next lead',
    hinglish: 'Agla lead',
    hindi: 'अगली लीड',
  },
  'assistant.say.done': {
    english: 'Done',
    hinglish: 'Ho gaya',
    hindi: 'हो गया',
  },
  'assistant.say.sent': {
    english: 'Sent',
    hinglish: 'Bhej diya',
    hindi: 'भेज दिया',
  },
  'assistant.say.saved': {
    english: 'Saved',
    hinglish: 'Save ho gaya',
    hindi: 'सेव हो गया',
  },
  'assistant.say.cancelled': {
    english: 'Cancelled',
    hinglish: 'Cancel kar diya',
    hindi: 'रद्द कर दिया',
  },
  'assistant.say.expired': {
    english: 'This action expired. Ask me again.',
    hinglish: 'Yeh action expire ho gaya. Mujhe phir se bolo.',
    hindi: 'यह काम समय से बाहर हो गया। मुझसे फिर कहें।',
  },
  'assistant.say.queueEmpty': {
    english: 'Nothing left in your queue right now. Great work!',
    hinglish: 'Abhi queue mein kuch nahi bacha. Badhiya kaam!',
    hindi: 'अभी आपकी सूची में कुछ नहीं बचा। बढ़िया काम!',
  },
  'assistant.say.formSaved': {
    english: 'Form submitted',
    hinglish: 'Form submit ho gaya',
    hindi: 'फ़ॉर्म जमा हो गया',
  },
  'assistant.say.productsSent': {
    english: 'Products sent',
    hinglish: 'Products bhej diye',
    hindi: 'प्रोडक्ट भेज दिए',
  },
  'assistant.say.messageSent': {
    english: 'Message sent',
    hinglish: 'Message bhej diya',
    hindi: 'मैसेज भेज दिया',
  },
  'assistant.chip.start': {
    english: 'Start my leads one by one',
    hinglish: 'Mere leads ek ek karke shuru karo',
    hindi: 'मेरी लीड एक-एक करके शुरू करो',
  },
  'assistant.chip.overdue': {
    english: 'Show my overdue tasks',
    hinglish: 'Mere late tasks dikhao',
    hindi: 'मेरे देर वाले काम दिखाओ',
  },
  'assistant.chip.today': {
    english: "What's on today?",
    hinglish: 'Aaj kya kya karna hai?',
    hindi: 'आज क्या-क्या करना है?',
  },
  'assistant.chip.directive': {
    english: 'Show what the boss said',
    hinglish: 'Boss ne kya bola dikhao',
    hindi: 'बॉस ने क्या कहा दिखाओ',
  },
  'assistant.chip.replies': {
    english: 'Who is waiting for my reply?',
    hinglish: 'Kaun mere reply ka wait kar raha hai?',
    hindi: 'कौन मेरे जवाब का इंतज़ार कर रहा है?',
  },
  'assistant.chip.slip': {
    english: 'Fill a form from a photo',
    hinglish: 'Photo se form bharo',
    hindi: 'फ़ोटो से फ़ॉर्म भरो',
  },
  'assistant.chip.pulse': {
    english: 'How is the business today?',
    hinglish: 'Aaj business kaisa chal raha hai?',
    hindi: 'आज बिज़नेस कैसा चल रहा है?',
  },
  'assistant.chip.behind': {
    english: 'Who needs a push?',
    hinglish: 'Kisko push chahiye?',
    hindi: 'किसे याद दिलाना है?',
  },
  'assistant.chip.direct': {
    english: 'Give an instruction to the team',
    hinglish: 'Team ko instruction do',
    hindi: 'टीम को निर्देश दो',
  },
  'assistant.chip.autopilot': {
    english: "Autopilot: let me prepare today's work",
    hinglish: 'Autopilot: aaj ka kaam main taiyaar kar deta hoon',
    hindi: 'ऑटोपायलट: आज का काम मैं तैयार कर देता हूँ',
  },
  'assistant.autopilot.title.reply': {
    english: 'Reply to {name}',
    hinglish: '{name} ko reply',
    hindi: '{name} को जवाब',
  },
  'assistant.autopilot.title.followup_message': {
    english: 'Follow up with {name}',
    hinglish: '{name} ka follow-up',
    hindi: '{name} का फ़ॉलो-अप',
  },
  'assistant.autopilot.title.call': {
    english: 'Call {name}',
    hinglish: '{name} ko call karo',
    hindi: '{name} को कॉल करें',
  },
  'assistant.autopilot.title.reminder': {
    english: 'Reminder for {name}: tomorrow 11:00',
    hinglish: '{name} ka reminder: kal 11:00',
    hindi: '{name} का रिमाइंडर: कल 11:00',
  },
  'assistant.autopilot.why.reply': {
    english: 'Waiting for your reply since {time}',
    hinglish: '{time} se aapke reply ka wait',
    hindi: '{time} से आपके जवाब का इंतज़ार',
  },
  'assistant.autopilot.why.followup': {
    english: 'Follow-up was due {time}',
    hinglish: 'Follow-up {time} ka tha',
    hindi: 'फ़ॉलो-अप {time} का था',
  },
  'assistant.autopilot.why.followupNote': {
    english: 'Follow-up due {time}: {note}',
    hinglish: 'Follow-up {time} ka: {note}',
    hindi: 'फ़ॉलो-अप {time} का: {note}',
  },
  'assistant.autopilot.why.callDirective': {
    english: '{name} said: {text}',
    hinglish: '{name} ne bola: {text}',
    hindi: '{name} ने कहा: {text}',
  },
  'assistant.autopilot.why.callTask': {
    english: 'Overdue task: {task}',
    hinglish: 'Late task: {task}',
    hindi: 'देर वाला काम: {task}',
  },
  'assistant.autopilot.why.reminder': {
    english: 'Follow-up date passed {days} days ago, nothing planned',
    hinglish: 'Follow-up date {days} din pehle nikal gayi, kuch plan nahi',
    hindi: 'फ़ॉलो-अप की तारीख {days} दिन पहले निकल गई, कुछ तय नहीं',
  },
  'assistant.autopilot.summary': {
    english: 'Your work is ready ({n} actions). Check them and approve.',
    hinglish:
      'Maine aapke {n} kaam pehle se taiyaar kar diye. Check karke approve karo.',
    hindi: 'मैंने आपके {n} काम पहले से तैयार कर दिए। जाँचकर मंज़ूर करें।',
  },
  'assistant.autopilot.title.template': {
    english: 'Template to {name}',
    hinglish: '{name} ko template',
    hindi: '{name} को टेम्पलेट',
  },
  'assistant.autopilot.title.send_products': {
    english: 'Send photos to {name}',
    hinglish: '{name} ko photos bhejo',
    hindi: '{name} को फ़ोटो भेजें',
  },
  'assistant.autopilot.title.quote': {
    english: 'Quote for {name}',
    hinglish: '{name} ka quote',
    hindi: '{name} का कोटेशन',
  },
  'assistant.autopilot.title.reengage': {
    english: 'Check in with {name}',
    hinglish: '{name} se haal-chaal poocho',
    hindi: '{name} से हालचाल पूछें',
  },
  'assistant.autopilot.why.template': {
    english: 'Follow-up due {time}; the 24 h window is closed',
    hinglish: 'Follow-up {time} ka; 24 ghante ki window band hai',
    hindi: 'फ़ॉलो-अप {time} का; 24 घंटे की विंडो बंद है',
  },
  'assistant.autopilot.why.products': {
    english: 'Asked for photos: {products}',
    hinglish: 'Photos maange: {products}',
    hindi: 'फ़ोटो माँगी: {products}',
  },
  'assistant.autopilot.why.quote': {
    english:
      'Asked for a rate — I draft the proforma, you confirm before it goes',
    hinglish:
      'Rate poocha — main proforma banata hoon, aap confirm karke bhejo',
    hindi: 'रेट पूछा — मैं प्रोफ़ॉर्मा बनाता हूँ, आप पुष्टि करके भेजें',
  },
  'assistant.autopilot.why.reengage': {
    english: 'Quiet for {days} days',
    hinglish: '{days} din se chup',
    hindi: '{days} दिन से चुप',
  },
  'assistant.autopilot.templateCost': {
    english: 'Paid template: {name}',
    hinglish: 'Paid template: {name}',
    hindi: 'सशुल्क टेम्पलेट: {name}',
  },
  'assistant.autopilot.summaryTemplates': {
    english:
      'Your work is ready ({n} actions). {m} paid templates wait for your tap.',
    hinglish:
      'Aapke {n} kaam taiyaar hain. {m} paid template aapke tap ka wait kar rahe hain.',
    hindi:
      'आपके {n} काम तैयार हैं। {m} सशुल्क टेम्पलेट आपके टैप का इंतज़ार कर रहे हैं।',
  },
  'assistant.autopilot.approveLabel': {
    english: 'Approve {n} messages ({m} paid templates)',
    hinglish: '{n} messages approve karo ({m} paid template)',
    hindi: '{n} मैसेज मंज़ूर करें ({m} सशुल्क टेम्पलेट)',
  },
  'assistant.brief.noteTitle': {
    english: 'Note for you',
    hinglish: 'Aapke liye note',
    hindi: 'आपके लिए नोट',
  },
  'assistant.brief.countTitle': {
    english: '{title} ({n})',
    hinglish: '{title} ({n})',
    hindi: '{title} ({n})',
  },
  'assistant.brief.noLeads': {
    english: 'No leads match right now',
    hinglish: 'Abhi koi lead match nahi karti',
    hindi: 'अभी कोई लीड मेल नहीं खाती',
  },
  'assistant.brief.noTasks': {
    english: 'No tasks match right now',
    hinglish: 'Abhi koi task match nahi karta',
    hindi: 'अभी कोई काम मेल नहीं खाता',
  },
  'assistant.brief.filterMissing': {
    english: 'The saved filter of this section was deleted. Ask your manager to pick another one.',
    hinglish: 'Is section ka saved filter delete ho gaya hai. Manager se doosra filter chunne ko kahein.',
    hindi: 'इस सेक्शन का सेव किया हुआ फ़िल्टर हटा दिया गया है। मैनेजर से दूसरा चुनने को कहें।',
  },
  'assistant.brief.askBudget': {
    english: "Skipped today: today's AI Agent budget is used up.",
    hinglish: 'Aaj skip hua: aaj ka AI Agent budget khatam ho gaya hai.',
    hindi: 'आज छोड़ा गया: आज का AI एजेंट बजट ख़त्म हो गया है।',
  },
  'assistant.brief.askFailed': {
    english: 'Could not write this today. Tap Refresh to try again.',
    hinglish: 'Aaj ye nahi likh paya. Dobara try karne ke liye Refresh dabayein.',
    hindi: 'आज यह नहीं लिख पाया। दोबारा कोशिश के लिए रीफ़्रेश दबाएँ।',
  },
  'assistant.edition.topTitle': {
    english: 'Top 3 today',
    hinglish: 'Aaj ke top 3',
    hindi: 'आज के टॉप 3',
  },
  'assistant.edition.handoffTitle': {
    english: 'Handed to you',
    hinglish: 'Aapko diye gaye',
    hindi: 'आपको सौंपे गए',
  },
  'assistant.edition.instructionsTitle': {
    english: 'Your instructions today',
    hinglish: 'Aapke instructions aaj',
    hindi: 'आपके निर्देश आज',
  },
  'assistant.edition.instructionLine': {
    english: '{text}: {touched}/{total} touched',
    hinglish: '{text}: {touched}/{total} par kaam hua',
    hindi: '{text}: {touched}/{total} पर काम हुआ',
  },
  'assistant.edition.instructionMember': {
    english: '{name} {n}',
    hinglish: '{name} {n}',
    hindi: '{name} {n}',
  },
  'assistant.edition.webJobsTitle': {
    english: 'Web jobs since yesterday',
    hinglish: 'Kal se web jobs',
    hindi: 'कल से वेब जॉब',
  },
  'assistant.edition.webJobs.added': {
    english: '{name}: {n} new rows in {dataset}',
    hinglish: '{name}: {dataset} mein {n} nayi rows',
    hindi: '{name}: {dataset} में {n} नई पंक्तियाँ',
  },
  'assistant.edition.webJobs.nothingNew': {
    english: '{name}: ran, nothing new',
    hinglish: '{name}: chala, kuch naya nahi',
    hindi: '{name}: चला, कुछ नया नहीं',
  },
  'assistant.edition.webJobs.detail': {
    english: '{name}: {n} detail pages read',
    hinglish: '{name}: {n} detail pages padhe',
    hindi: '{name}: {n} विवरण पेज पढ़े',
  },
  'assistant.edition.webJobs.broken': {
    english: '{site} reader needs fixing',
    hinglish: '{site} reader ko theek karna hai',
    hindi: '{site} रीडर को ठीक करना है',
  },
  'assistant.edition.webJobs.brokenRepair': {
    english: '{site} reader needs fixing: a repair is ready to check on the Web capture page',
    hinglish: '{site} reader ko theek karna hai: Web capture page par repair check karein',
    hindi: '{site} रीडर को ठीक करना है: वेब कैप्चर पेज पर सुधार जाँचें',
  },
  'assistant.edition.webJobs.missed': {
    english: '{name}: missed, the browser was not online',
    hinglish: '{name}: chhoot gaya, browser online nahi tha',
    hindi: '{name}: छूट गया, ब्राउज़र ऑनलाइन नहीं था',
  },
  'assistant.edition.webJobs.waiting': {
    english: '{name}: waiting for the browser',
    hinglish: '{name}: browser ka intezaar',
    hindi: '{name}: ब्राउज़र का इंतज़ार',
  },
  'assistant.edition.webJobs.failed': {
    english: '{name} failed: {error}',
    hinglish: '{name} fail hua: {error}',
    hindi: '{name} विफल: {error}',
  },
  'assistant.edition.webJobs.skipped': {
    english: "{name}: skipped, the site's daily page limit was reached",
    hinglish: '{name}: skip hua, site ki aaj ki page limit poori',
    hindi: '{name}: छोड़ा गया, साइट की आज की पेज सीमा पूरी',
  },
  'assistant.edition.webJobs.importOffer': {
    english: 'Add {n} rows with a phone from {dataset} to leads',
    hinglish: '{dataset} ki phone wali {n} rows leads mein jodein',
    hindi: '{dataset} की फ़ोन वाली {n} पंक्तियाँ लीड में जोड़ें',
  },
  'assistant.edition.webJobs.importReady': {
    english: '{n} rows with a phone in {dataset} can be added to leads (Approve in the brief)',
    hinglish: '{dataset} ki phone wali {n} rows leads mein jud sakti hain (brief mein Approve karein)',
    hindi: '{dataset} की फ़ोन वाली {n} पंक्तियाँ लीड में जुड़ सकती हैं (ब्रीफ़ में मंज़ूर करें)',
  },
  'assistant.edition.taskLoadTitle': {
    english: 'Task load today',
    hinglish: 'Aaj ka task load',
    hindi: 'आज का काम का भार',
  },
  'assistant.edition.taskLoad.summary': {
    english: 'Today since {since}: {n} automatic sales tasks, {done} done, {open} open',
    hinglish: 'Aaj {since} se: {n} automatic sales tasks, {done} done, {open} open',
    hindi: 'आज {since} से: {n} अपने-आप बने बिक्री काम, {done} पूरे, {open} बाकी',
  },
  'assistant.edition.taskLoad.overflow': {
    english: '{n} tasks went to another agent today because a daily limit was full',
    hinglish: 'Aaj {n} tasks daily limit full hone par dusre agent ko gaye',
    hindi: 'आज {n} काम रोज़ की सीमा पूरी होने पर दूसरे एजेंट को गए',
  },
  'assistant.edition.taskLoad.atCap': {
    english: '{name} reached the daily limit today ({n} of {cap})',
    hinglish: '{name} aaj daily limit tak pahunche ({n} / {cap})',
    hindi: '{name} आज रोज़ की सीमा तक पहुँचे ({n} / {cap})',
  },
  'assistant.edition.taskLoad.overCap': {
    english: '{name} is over the daily limit today ({n} of {cap}): nobody else was free to take more',
    hinglish: '{name} aaj daily limit se upar hain ({n} / {cap}): koi aur free nahi tha',
    hindi: '{name} आज रोज़ की सीमा से ऊपर हैं ({n} / {cap}): कोई और खाली नहीं था',
  },
  'assistant.edition.taskLoad.fallback': {
    english: '{n} tasks had nobody today and got a fallback person',
    hinglish: 'Aaj {n} tasks ka koi nahi tha, fallback person ko diye',
    hindi: 'आज {n} कामों का कोई नहीं था, बैकअप व्यक्ति को दिए',
  },
  'assistant.edition.taskLoad.unassigned': {
    english: '{n} sales tasks from today still have nobody assigned',
    hinglish: 'Aaj ke {n} sales tasks abhi bhi kisi ko assign nahi',
    hindi: 'आज के {n} बिक्री काम अभी भी किसी को नहीं दिए गए',
  },
  'assistant.edition.dontLoseTitle': {
    english: "Don't lose these",
    hinglish: 'Inhe haath se mat jaane do',
    hindi: 'इन्हें हाथ से न जाने दें',
  },
  'assistant.edition.reason.handoff': {
    english: 'Handed over: {reason}',
    hinglish: 'Aapko diya: {reason}',
    hindi: 'आपको सौंपा: {reason}',
  },
  'assistant.edition.reason.quote': {
    english: 'Quote sent {days} d ago, no reply',
    hinglish: 'Quote {days} din pehle bheja, jawab nahi',
    hindi: 'कोटेशन {days} दिन पहले भेजा, जवाब नहीं',
  },
  'assistant.edition.reason.cold': {
    english: 'Was keen, quiet for {days} days',
    hinglish: 'Interest tha, {days} din se chup',
    hindi: 'रुचि थी, {days} दिन से चुप',
  },
  'assistant.edition.reason.promise': {
    english: 'You promised: {text}',
    hinglish: 'Aapne wada kiya: {text}',
    hindi: 'आपने वादा किया: {text}',
  },
  'assistant.edition.firstRunTitle': {
    english: 'While the AI was being set up',
    hinglish: 'Jab AI set ho raha tha',
    hindi: 'जब AI सेट हो रहा था',
  },
  'assistant.edition.coachTitle': {
    english: 'Coach',
    hinglish: 'Coach',
    hindi: 'कोच',
  },
  'assistant.edition.prepReady': {
    english: 'I prepared {n} calls for today — tap a lead for its prep',
    hinglish: 'Aaj ki {n} calls ki taiyari kar di — lead par tap karo',
    hindi: 'आज की {n} कॉल की तैयारी कर दी — लीड पर टैप करें',
  },
  'assistant.chip.powerHour': {
    english: 'Start a Power Hour',
    hinglish: 'Power Hour shuru karo',
    hindi: 'पावर आवर शुरू करें',
  },
  'assistant.chip.prep': {
    english: 'Prep my first call',
    hinglish: 'Pehli call ki taiyari karo',
    hindi: 'पहली कॉल की तैयारी करें',
  },
  'assistant.chip.coaching': {
    english: 'How did my week go?',
    hinglish: 'Mera hafta kaisa raha?',
    hindi: 'मेरा हफ़्ता कैसा रहा?',
  },
  'assistant.powerHour.started': {
    english: 'Power Hour started — {n} leads lined up',
    hinglish: 'Power Hour shuru — {n} leads line mein',
    hindi: 'पावर आवर शुरू — {n} लीड कतार में',
  },
  'assistant.powerHour.empty': {
    english: 'No leads to call right now',
    hinglish: 'Abhi call karne ko koi lead nahi',
    hindi: 'अभी कॉल करने को कोई लीड नहीं',
  },
  'assistant.powerHour.summaryTitle': {
    english: 'Power Hour done',
    hinglish: 'Power Hour khatam',
    hindi: 'पावर आवर पूरा',
  },
  'assistant.powerHour.summaryLine': {
    english:
      '{calls} calls · {interested} interested · {callBacks} call-backs · {minutes} min',
    hinglish:
      '{calls} calls · {interested} interested · {callBacks} call-back · {minutes} min',
    hindi:
      '{calls} कॉल · {interested} इच्छुक · {callBacks} कॉल-बैक · {minutes} मिनट',
  },
  'assistant.powerHour.streak': {
    english: 'Best streak: {n} calls in a row',
    hinglish: 'Best streak: lagatar {n} calls',
    hindi: 'सबसे लंबी लड़ी: लगातार {n} कॉल',
  },
  'assistant.powerHour.notRunning': {
    english: 'This Power Hour has ended',
    hinglish: 'Yeh Power Hour khatam ho chuka hai',
    hindi: 'यह पावर आवर ख़त्म हो चुका है',
  },
  'assistant.coaching.title': {
    english: 'Your week',
    hinglish: 'Aapka hafta',
    hindi: 'आपका हफ़्ता',
  },
  'assistant.coaching.calls': {
    english: 'Calls: {n} ({change} vs last week)',
    hinglish: 'Calls: {n} (pichle hafte se {change})',
    hindi: 'कॉल: {n} (पिछले हफ़्ते से {change})',
  },
  'assistant.coaching.connect': {
    english: '{pct}% of your calls connected',
    hinglish: 'Aapki {pct}% calls lagi',
    hindi: 'आपकी {pct}% कॉल लगीं',
  },
  'assistant.coaching.reply': {
    english: 'First reply in {min} min on average',
    hinglish: 'Pehla reply average {min} min mein',
    hindi: 'पहला जवाब औसतन {min} मिनट में',
  },
  'assistant.coaching.followups': {
    english: '{pct}% of follow-ups done on time',
    hinglish: '{pct}% follow-ups time par hue',
    hindi: '{pct}% फ़ॉलो-अप समय पर हुए',
  },
  'assistant.coaching.bestHour': {
    english: 'Your best hour to call: {hour}',
    hinglish: 'Call karne ka best time: {hour}',
    hindi: 'कॉल करने का सबसे अच्छा समय: {hour}',
  },
  'assistant.coaching.tip.connect': {
    english: 'Try calling around {hour} — more people pick up then',
    hinglish: '{hour} ke aas-paas call karo — tab zyada log uthate hain',
    hindi: '{hour} के आसपास कॉल करें — तब ज़्यादा लोग उठाते हैं',
  },
  'assistant.coaching.tip.reply': {
    english: 'Customers wait {min} min for a first reply — aim for under 15',
    hinglish:
      'Customer pehle reply ke liye {min} min wait karte hain — 15 se kam rakho',
    hindi: 'ग्राहक पहले जवाब के लिए {min} मिनट रुकते हैं — 15 से कम रखें',
  },
  'assistant.coaching.tip.followups': {
    english: 'Close follow-ups on the day they are due',
    hinglish: 'Follow-up usi din poore karo jis din due hain',
    hindi: 'फ़ॉलो-अप उसी दिन पूरे करें जिस दिन तय हैं',
  },
  'assistant.coaching.empty': {
    english: 'Not enough calls or chats this week for a review',
    hinglish: 'Is hafte review ke liye kaafi calls ya chats nahi',
    hindi: 'इस हफ़्ते समीक्षा के लिए पर्याप्त कॉल या चैट नहीं',
  },
  'assistant.coaching.privateNote': {
    english: 'Only you see this. Share it with your manager if you like.',
    hinglish: 'Yeh sirf aap dekhte ho. Chaho to manager ko share karo.',
    hindi: 'यह सिर्फ़ आप देखते हैं। चाहें तो मैनेजर से साझा करें।',
  },
  'assistant.coaching.sharedTitle': {
    english: "{name}'s week",
    hinglish: '{name} ka hafta',
    hindi: '{name} का हफ़्ता',
  },
  'assistant.coaching.sharedBody': {
    english: '{name} shared their week with you',
    hinglish: '{name} ne apna hafta aapse share kiya',
    hindi: '{name} ने अपना हफ़्ता आपसे साझा किया',
  },
  'assistant.coaching.off': {
    english: 'Weekly coaching is off for you — ask your owner to switch it on',
    hinglish: 'Aapke liye weekly coaching band hai — owner se chalu karwao',
    hindi: 'आपके लिए साप्ताहिक कोचिंग बंद है — मालिक से चालू करवाएँ',
  },
  'assistant.autopilot.summaryEmpty': {
    english: 'Nothing to prepare right now. You are all caught up.',
    hinglish: 'Abhi taiyaar karne ko kuch nahi. Sab kaam ho chuka hai.',
    hindi: 'अभी तैयार करने को कुछ नहीं। सब काम हो चुका है।',
  },
  'assistant.pushTitle': {
    english: 'AI Agent',
    hinglish: 'AI Agent',
    hindi: 'एआई एजेंट',
  },
  'assistant.pushUrgentTitle': {
    english: 'Urgent · AI Agent',
    hinglish: 'Urgent · AI Agent',
    hindi: 'ज़रूरी · एआई एजेंट',
  },
  'assistant.firstRunDigest': {
    english: '{n} things are waiting for you: {titles}',
    hinglish: '{n} kaam aapka wait kar rahe hain: {titles}',
    hindi: '{n} काम आपका इंतज़ार कर रहे हैं: {titles}',
  },
  'assistant.pushMore': {
    english: '{title} (+{n} more)',
    hinglish: '{title} (+{n} aur)',
    hindi: '{title} (+{n} और)',
  },
  'assistant.directiveTitle': {
    english: 'Instruction from {name}',
    hinglish: '{name} ka instruction',
    hindi: '{name} का निर्देश',
  },
  'assistant.taskDueTitle': {
    english: 'Due soon: {task}',
    hinglish: 'Jaldi karna hai: {task}',
    hindi: 'जल्द करना है: {task}',
  },
  'assistant.taskOverdueTitle': {
    english: 'Overdue: {task}',
    hinglish: 'Late ho gaya: {task}',
    hindi: 'देर हो गई: {task}',
  },
  'assistant.hotReplyTitle': {
    english: '{name} is waiting for your reply',
    hinglish: '{name} aapke reply ka wait kar rahe hain',
    hindi: '{name} आपके जवाब का इंतज़ार कर रहे हैं',
  },
  'assistant.followupTitle': {
    english: 'Follow up with {name} now',
    hinglish: '{name} ko abhi follow-up karo',
    hindi: '{name} को अभी फ़ॉलो-अप करें',
  },
  'assistant.warnMember': {
    english: 'Still open: {title}. Your lead will be told in 15 minutes.',
    hinglish:
      'Abhi bhi pending: {title}. 15 minute mein aapke lead ko bataya jayega.',
    hindi: 'अभी भी बाकी: {title}. 15 मिनट में आपके लीड को बताया जाएगा.',
  },
  'assistant.recapChip': {
    english: "Today's recap",
    hinglish: 'Aaj ka recap',
    hindi: 'आज का सारांश',
  },
  'assistant.managerTitle': {
    english: '{name} needs a push',
    hinglish: '{name} ko push chahiye',
    hindi: '{name} को याद दिलाना है',
  },
  'assistant.managerText': {
    english: '{name} has {n} urgent item(s) open for {time}: {list}',
    hinglish: '{name} ke {n} urgent kaam {time} se pending hain: {list}',
    hindi: '{name} के {n} ज़रूरी काम {time} से बाकी हैं: {list}',
  },
  'assistant.pulseUp': {
    english: '{metric} up {pct}% on a usual day by this time',
    hinglish: '{metric} aam din ke is time tak se {pct}% zyada',
    hindi: '{metric} आम दिन के इस समय तक से {pct}% ज़्यादा',
  },
  'assistant.pulseDown': {
    english: '{metric} down {pct}% on a usual day by this time',
    hinglish: '{metric} aam din ke is time tak se {pct}% kam',
    hindi: '{metric} आम दिन के इस समय तक से {pct}% कम',
  },
  'assistant.pulseHotWaiting': {
    english: '{name} has {n} customer replies waiting',
    hinglish: '{name} ke {n} customer reply ka wait kar rahe hain',
    hindi: '{name} के {n} ग्राहक जवाब का इंतज़ार कर रहे हैं',
  },
  'assistant.pulseOverdue': {
    english: '{name} has {n} overdue tasks',
    hinglish: '{name} ke {n} task late hain',
    hindi: '{name} के {n} काम देर से हैं',
  },
  'assistant.pulseUnattended': {
    english: '{n} hot leads have no owner',
    hinglish: '{n} hot leads ka koi owner nahi hai',
    hindi: '{n} हॉट लीड का कोई मालिक नहीं है',
  },
  'assistant.pulseAllGood': {
    english: 'Everything is on track today',
    hinglish: 'Aaj sab kuch track par hai',
    hindi: 'आज सब ठीक चल रहा है',
  },
  'assistant.pulseHeadline': {
    english: 'Today · new leads {leads} · replies {replies} · calls {calls}',
    hinglish: 'Aaj · naye leads {leads} · replies {replies} · calls {calls}',
    hindi: 'आज · नई लीड {leads} · जवाब {replies} · कॉल {calls}',
  },
  'assistant.pulseStreak': {
    english: '{n}-day streak of finishing your tasks',
    hinglish: '{n} din se aap saare task time par kar rahe ho',
    hindi: '{n} दिन से आप सारे काम समय पर कर रहे हैं',
  },
  'assistant.pulseVsTeam': {
    english: 'Your calls today: {mine}, team average: {team}',
    hinglish: 'Aaj aapke calls: {mine}, team average: {team}',
    hindi: 'आज आपकी कॉल: {mine}, टीम औसत: {team}',
  },
  'assistant.metricNewLeads': {
    english: 'New leads',
    hinglish: 'Naye leads',
    hindi: 'नई लीड',
  },
  'assistant.metricReplies': {
    english: 'Customer replies',
    hinglish: 'Customer replies',
    hindi: 'ग्राहक जवाब',
  },
  'assistant.metricCalls': {
    english: 'Calls',
    hinglish: 'Calls',
    hindi: 'कॉल',
  },
  'assistant.metricWon': {
    english: 'Won deals',
    hinglish: 'Jeete deals',
    hindi: 'जीती डील',
  },
  'assistant.metricEscalations': {
    english: 'Open escalations',
    hinglish: 'Open escalations',
    hindi: 'खुले एस्केलेशन',
  },
  'assistant.metricTasksDone': {
    english: 'Tasks done',
    hinglish: 'Task pure',
    hindi: 'काम पूरे',
  },
  'assistant.metricMessagesSent': {
    english: 'Messages sent',
    hinglish: 'Bheje messages',
    hindi: 'भेजे मैसेज',
  },
  // --- AI Agent live thinking steps (POST /assistant/chat/stream) ------------
  'assistant.step.thinking': {
    english: 'Thinking…',
    hinglish: 'Soch raha hoon…',
    hindi: 'सोच रहा हूँ…',
  },
  'assistant.step.composing': {
    english: 'Putting it together…',
    hinglish: 'Jawab bana raha hoon…',
    hindi: 'जवाब बना रहा हूँ…',
  },
  'assistant.step.working': {
    english: 'Working on it…',
    hinglish: 'Kaam kar raha hoon…',
    hindi: 'काम कर रहा हूँ…',
  },
  'assistant.step.tookTooLong': {
    english: 'Took too long',
    hinglish: 'Bahut der lag gayi',
    hindi: 'बहुत देर लग गई',
  },
  'assistant.step.found': {
    english: '{n} found',
    hinglish: '{n} mile',
    hindi: '{n} मिले',
  },
  'assistant.step.held': {
    english: 'Waiting for your OK',
    hinglish: 'Aapke OK ka intezaar',
    hindi: 'आपकी मंज़ूरी का इंतज़ार',
  },
  'assistant.step.stopped': {
    english: 'Stopped',
    hinglish: 'Rok diya',
    hindi: 'रोक दिया',
  },
  'assistant.status.still': {
    english: 'Still working on it…',
    hinglish: 'Abhi kaam chal raha hai…',
    hindi: 'अभी काम चल रहा है…',
  },
  'assistant.status.stillStep': {
    english: 'Still on it — {label}',
    hinglish: 'Abhi chal raha hai — {label}',
    hindi: 'अभी चल रहा है — {label}',
  },
  'assistant.say.stopped': {
    english: 'Stopped. Tell me what to do next.',
    hinglish: 'Rok diya. Bataiye aage kya karna hai.',
    hindi: 'रोक दिया। बताइए आगे क्या करना है।',
  },
  'assistant.step.search_leads': {
    english: 'Searching leads…',
    hinglish: 'Leads dhoondh raha hoon…',
    hindi: 'लीड खोज रहा हूँ…',
  },
  'assistant.step.get_lead': {
    english: 'Opening the lead…',
    hinglish: 'Lead khol raha hoon…',
    hindi: 'लीड खोल रहा हूँ…',
  },
  'assistant.step.show_lead': {
    english: 'Opening the lead…',
    hinglish: 'Lead khol raha hoon…',
    hindi: 'लीड खोल रहा हूँ…',
  },
  'assistant.step.show_leads': {
    english: 'Lining up the leads…',
    hinglish: 'Leads laga raha hoon…',
    hindi: 'लीड लगा रहा हूँ…',
  },
  'assistant.step.next_lead': {
    english: 'Picking your next lead…',
    hinglish: 'Agla lead chun raha hoon…',
    hindi: 'अगली लीड चुन रहा हूँ…',
  },
  'assistant.step.open_call': {
    english: 'Getting the call ready…',
    hinglish: 'Call taiyar kar raha hoon…',
    hindi: 'कॉल तैयार कर रहा हूँ…',
  },
  'assistant.step.send_message': {
    english: 'Sending the WhatsApp message…',
    hinglish: 'WhatsApp message bhej raha hoon…',
    hindi: 'WhatsApp मैसेज भेज रहा हूँ…',
  },
  'assistant.step.send_product_message': {
    english: 'Sending the products…',
    hinglish: 'Products bhej raha hoon…',
    hindi: 'प्रोडक्ट भेज रहा हूँ…',
  },
  'assistant.step.search_products': {
    english: 'Searching products…',
    hinglish: 'Products dhoondh raha hoon…',
    hindi: 'प्रोडक्ट खोज रहा हूँ…',
  },
  'assistant.step.open_product_picker': {
    english: 'Opening the product picker…',
    hinglish: 'Product picker khol raha hoon…',
    hindi: 'प्रोडक्ट चुनने की स्क्रीन खोल रहा हूँ…',
  },
  'assistant.step.open_camera': {
    english: 'Opening the camera…',
    hinglish: 'Camera khol raha hoon…',
    hindi: 'कैमरा खोल रहा हूँ…',
  },
  'assistant.step.read_photo': {
    english: 'Reading the photo…',
    hinglish: 'Photo padh raha hoon…',
    hindi: 'फ़ोटो पढ़ रहा हूँ…',
  },
  'assistant.step.show_form': {
    english: 'Filling the form…',
    hinglish: 'Form bhar raha hoon…',
    hindi: 'फ़ॉर्म भर रहा हूँ…',
  },
  'assistant.step.list_ops_forms': {
    english: 'Looking up your forms…',
    hinglish: 'Aapke forms dekh raha hoon…',
    hindi: 'आपके फ़ॉर्म देख रहा हूँ…',
  },
  'assistant.step.create_directive': {
    english: 'Preparing the instruction…',
    hinglish: 'Instruction taiyar kar raha hoon…',
    hindi: 'निर्देश तैयार कर रहा हूँ…',
  },
  'assistant.step.list_directives': {
    english: 'Checking your instructions…',
    hinglish: 'Instructions dekh raha hoon…',
    hindi: 'निर्देश देख रहा हूँ…',
  },
  'assistant.step.ai_filter_leads': {
    english: 'Filtering leads…',
    hinglish: 'Leads filter kar raha hoon…',
    hindi: 'लीड छाँट रहा हूँ…',
  },
  'assistant.step.org_pulse': {
    english: 'Checking how the business is doing…',
    hinglish: 'Business ka haal dekh raha hoon…',
    hindi: 'बिज़नेस का हाल देख रहा हूँ…',
  },
  'assistant.step.my_briefing': {
    english: 'Getting your briefing…',
    hinglish: 'Aapki briefing la raha hoon…',
    hindi: 'आपकी ब्रीफ़िंग ला रहा हूँ…',
  },
  'assistant.step.find_tools': {
    english: 'Finding the right tool…',
    hinglish: 'Sahi tool dhoondh raha hoon…',
    hindi: 'सही टूल खोज रहा हूँ…',
  },
  'assistant.step.run_tool': {
    english: 'Working on it…',
    hinglish: 'Kaam kar raha hoon…',
    hindi: 'काम कर रहा हूँ…',
  },
  'assistant.step.remember': {
    english: 'Saving this for later…',
    hinglish: 'Yaad rakh raha hoon…',
    hindi: 'याद रख रहा हूँ…',
  },
  'assistant.step.forget': {
    english: 'Removing that note…',
    hinglish: 'Note hata raha hoon…',
    hindi: 'नोट हटा रहा हूँ…',
  },
  'assistant.step.propose_call_outcome': {
    english: 'Writing up the call…',
    hinglish: 'Call ka note bana raha hoon…',
    hindi: 'कॉल का नोट बना रहा हूँ…',
  },
  'assistant.step.mark_directive_done': {
    english: 'Marking it done…',
    hinglish: 'Done mark kar raha hoon…',
    hindi: 'पूरा मार्क कर रहा हूँ…',
  },
  'assistant.step.list_tasks': {
    english: 'Checking your tasks…',
    hinglish: 'Aapke tasks dekh raha hoon…',
    hindi: 'आपके काम देख रहा हूँ…',
  },
  'assistant.step.complete_task': {
    english: 'Closing the task…',
    hinglish: 'Task band kar raha hoon…',
    hindi: 'काम पूरा कर रहा हूँ…',
  },
  'assistant.step.get_messages': {
    english: 'Reading the chat…',
    hinglish: 'Chat padh raha hoon…',
    hindi: 'चैट पढ़ रहा हूँ…',
  },
  'assistant.step.create_followup': {
    english: 'Setting a follow-up…',
    hinglish: 'Follow-up set kar raha hoon…',
    hindi: 'फ़ॉलो-अप लगा रहा हूँ…',
  },
  'assistant.step.update_lead': {
    english: 'Updating the lead…',
    hinglish: 'Lead update kar raha hoon…',
    hindi: 'लीड अपडेट कर रहा हूँ…',
  },
  'assistant.step.log_lead_call': {
    english: 'Saving the call…',
    hinglish: 'Call save kar raha hoon…',
    hindi: 'कॉल सेव कर रहा हूँ…',
  },
  // --- AI Agent companion / Instructions v2 / AI Brain contract (WS-0; CONTRACT §4, §7, §13) ---
  'assistant.lead.newLead': {
    english: 'New lead',
    hinglish: 'Naya lead',
    hindi: 'नई लीड',
  },
  'assistant.watch.attention': {
    english: 'Attention',
    hinglish: 'Dhyan dein',
    hindi: 'ध्यान दें',
  },
  'assistant.watch.kind.directive': {
    english: 'Instruction',
    hinglish: 'Instruction',
    hindi: 'निर्देश',
  },
  'assistant.watch.kind.task_due': {
    english: 'Due soon',
    hinglish: 'Jaldi due',
    hindi: 'जल्द देय',
  },
  'assistant.watch.kind.task_overdue': {
    english: 'Overdue',
    hinglish: 'Overdue',
    hindi: 'बाकी',
  },
  'assistant.watch.kind.hot_reply': {
    english: 'Customer waiting',
    hinglish: 'Customer wait kar raha',
    hindi: 'ग्राहक इंतज़ार में',
  },
  'assistant.watch.kind.followup_due': {
    english: 'Follow-up',
    hinglish: 'Follow-up',
    hindi: 'फ़ॉलो-अप',
  },
  'assistant.watch.kind.ai_down': {
    english: 'AI stopped',
    hinglish: 'AI band hai',
    hindi: 'AI बंद है',
  },
  'assistant.watch.kind.handoff': {
    english: 'Handed to you',
    hinglish: 'Aapko diya gaya',
    hindi: 'आपको सौंपा गया',
  },
  'assistant.watch.kind.customer_wrote': {
    english: 'Customer wrote',
    hinglish: 'Customer ne likha',
    hindi: 'ग्राहक ने लिखा',
  },
  'assistant.watch.kind.promise_due': {
    english: 'Promise due',
    hinglish: 'Promise due',
    hindi: 'वादा देय',
  },
  'assistant.watch.kind.quote_waiting': {
    english: 'Quote waiting',
    hinglish: 'Quote wait mein',
    hindi: 'कोटेशन इंतज़ार में',
  },
  'assistant.watch.kind.going_cold': {
    english: 'Going cold',
    hinglish: 'Thanda ho raha',
    hindi: 'ठंडा पड़ रहा',
  },
  'assistant.watch.kind.call_summary_ready': {
    english: 'Call summary ready',
    hinglish: 'Call summary taiyaar',
    hindi: 'कॉल सारांश तैयार',
  },
  'assistant.watch.kind.visit_tomorrow': {
    english: 'Visit tomorrow',
    hinglish: 'Kal visit',
    hindi: 'कल विज़िट',
  },
  'assistant.watch.kind.buying_signal': {
    english: 'Ready to buy',
    hinglish: 'Lene ko taiyaar',
    hindi: 'खरीदने को तैयार',
  },
  'assistant.watch.kind.budget_warning': {
    english: 'AI budget',
    hinglish: 'AI budget',
    hindi: 'AI बजट',
  },
  'assistant.watch.kind.watch_stalled': {
    english: 'AI Watch paused',
    hinglish: 'AI Watch ruka hai',
    hindi: 'AI वॉच रुका है',
  },
  'assistant.watch.kind.edition_missing': {
    english: 'Morning Edition missing',
    hinglish: 'Morning Edition nahi bani',
    hindi: 'मॉर्निंग एडिशन नहीं बना',
  },
  // --- WS-C: event-made watch items, handoff card, telemetry -------------------
  'assistant.handoffTitle': {
    english: '{name} was handed to you',
    hinglish: '{name} aapko diya gaya',
    hindi: '{name} आपको सौंपा गया',
  },
  'assistant.handoffLine': {
    english: '{name} has been handed to you: {reason}. Shall I draft a reply?',
    hinglish: '{name} aapko diya gaya: {reason}. Reply likh doon?',
    hindi: '{name} आपको सौंपा गया: {reason}। जवाब लिख दूँ?',
  },
  'assistant.handoff.agentShould': {
    english: 'Read the last message and reply yourself',
    hinglish: 'Aakhri message padho aur khud reply karo',
    hindi: 'आख़िरी संदेश पढ़ें और ख़ुद जवाब दें',
  },
  'assistant.handoff.noMessage': {
    english: '(no message yet)',
    hinglish: '(abhi koi message nahi)',
    hindi: '(अभी कोई संदेश नहीं)',
  },
  'assistant.handoff.waNote': {
    english: 'AI: customer said',
    hinglish: 'AI: customer ne kaha',
    hindi: 'AI: ग्राहक ने कहा',
  },
  'assistant.handoff.waDo': {
    english: 'AI: you should',
    hinglish: 'AI: aap karein',
    hindi: 'AI: आप करें',
  },
  'assistant.handoff.waReply': {
    english: 'AI: suggested reply',
    hinglish: 'AI: suggested reply',
    hindi: 'AI: सुझाया गया जवाब',
  },
  'assistant.handoff.waOpen': {
    english: 'Open with AI',
    hinglish: 'AI ke saath kholo',
    hindi: 'AI के साथ खोलें',
  },
  'assistant.customerWroteTitle': {
    english: '{name} wrote',
    hinglish: '{name} ne likha',
    hindi: '{name} ने लिखा',
  },
  'assistant.customerWroteMedia': {
    english: '{name} sent a {kind}',
    hinglish: '{name} ne {kind} bheja',
    hindi: '{name} ने {kind} भेजा',
  },
  'assistant.media.photo': {
    english: 'photo',
    hinglish: 'photo',
    hindi: 'फ़ोटो',
  },
  'assistant.media.audio': {
    english: 'voice note',
    hinglish: 'voice note',
    hindi: 'वॉइस नोट',
  },
  'assistant.media.video': {
    english: 'video',
    hinglish: 'video',
    hindi: 'वीडियो',
  },
  'assistant.media.document': {
    english: 'file',
    hinglish: 'file',
    hindi: 'फ़ाइल',
  },
  'assistant.media.other': {
    english: 'message',
    hinglish: 'message',
    hindi: 'संदेश',
  },
  'assistant.promiseDueTitle': {
    english: 'Promise to {name} is due',
    hinglish: '{name} se kiya promise due hai',
    hindi: '{name} से किया वादा देय है',
  },
  'assistant.quoteWaitingTitle': {
    english: 'Quote {number} to {name} has no answer yet',
    hinglish: '{name} ko quote {number} ka jawab nahi aaya',
    hindi: '{name} को भेजे कोटेशन {number} का जवाब नहीं आया',
  },
  'assistant.quoteSentTitle': {
    english: 'Quote {number} sent to {name}',
    hinglish: '{name} ko quote {number} bheja',
    hindi: '{name} को कोटेशन {number} भेजा',
  },
  'assistant.goingColdTitle': {
    english: '{name} has been quiet for {days} days',
    hinglish: '{name} {days} din se chup hai',
    hindi: '{name} {days} दिन से चुप है',
  },
  'assistant.visitTomorrowTitle': {
    english: 'Visit with {name} tomorrow',
    hinglish: 'Kal {name} ke saath visit',
    hindi: 'कल {name} के साथ विज़िट',
  },
  'assistant.callSummaryReadyTitle': {
    english: 'Call summary for {name} is ready',
    hinglish: '{name} ki call summary taiyaar hai',
    hindi: '{name} की कॉल सारांश तैयार है',
  },
  'assistant.watchStalledTitle': {
    english: 'AI Watch has not run for a while',
    hinglish: 'AI Watch kuch der se nahi chala',
    hindi: 'AI वॉच कुछ देर से नहीं चला',
  },
  'assistant.watchStalledDetail': {
    english: 'Last run {minutes} min ago. Members may be missing reminders.',
    hinglish:
      'Aakhri run {minutes} min pehle. Members ko reminders miss ho sakte hain.',
    hindi: 'आख़िरी रन {minutes} मिनट पहले। सदस्यों को रिमाइंडर छूट सकते हैं।',
  },
  'assistant.pushHandoffTitle': {
    english: 'AI: a chat is waiting for you',
    hinglish: 'AI: ek chat aapka wait kar rahi hai',
    hindi: 'AI: एक चैट आपका इंतज़ार कर रही है',
  },
  'assistant.handoff.untouched': {
    english: '{name} was handed to you {minutes} min ago and is still waiting',
    hinglish:
      '{name} {minutes} min pehle aapko diya gaya, abhi bhi wait kar raha hai',
    hindi: '{name} {minutes} मिनट पहले आपको सौंपा गया, अभी भी इंतज़ार में है',
  },
  'assistant.handoff.ruleOnly': {
    english:
      'The bot stopped here. Last from the customer: “{text}”. Reply yourself.',
    hinglish:
      'Bot yahan ruk gaya. Customer ne aakhri mein kaha: “{text}”. Aap khud jawab dein.',
    hindi:
      'बॉट यहाँ रुक गया। ग्राहक ने आख़िर में कहा: “{text}”। आप ख़ुद जवाब दें।',
  },
  'assistant.next.botAnswersAt': {
    english: 'Bot answers at {time} unless you reply',
    hinglish: 'Bot {time} par jawab dega, jab tak aap reply na karein',
    hindi: 'बॉट {time} पर जवाब देगा, जब तक आप जवाब न दें',
  },
  'assistant.next.letBot': {
    english: 'Let the bot answer',
    hinglish: 'Bot ko jawab dene do',
    hindi: 'बॉट को जवाब देने दें',
  },
  'assistant.next.nothingUrgent': {
    english: 'Nothing urgent — nurture',
    hinglish: 'Kuch urgent nahi — nurture karo',
    hindi: 'कुछ ज़रूरी नहीं — संपर्क बनाए रखें',
  },
  'assistant.next.replyNow': {
    english: 'Reply now',
    hinglish: 'Abhi reply karo',
    hindi: 'अभी जवाब दें',
  },
  'assistant.price.noProducts': {
    english: 'No products on this lead',
    hinglish: 'Is lead par koi product nahi',
    hindi: 'इस लीड पर कोई प्रोडक्ट नहीं',
  },
  'assistant.price.pickProducts': {
    english: 'Pick products',
    hinglish: 'Products chuno',
    hindi: 'प्रोडक्ट चुनें',
  },
  'assistant.price.noData': {
    english: 'No rate on record',
    hinglish: 'Koi rate record mein nahi',
    hindi: 'कोई रेट रिकॉर्ड में नहीं',
  },
  'assistant.price.recentlyQuoted': {
    english:
      'Recently quoted {currency}{min}–{max} /{unit} ({n} quotes, last {date})',
    hinglish:
      'Haal mein {currency}{min}–{max} /{unit} quote kiya ({n} quotes, aakhri {date})',
    hindi:
      'हाल में {currency}{min}–{max} /{unit} बताया गया ({n} कोटेशन, आख़िरी {date})',
  },
  'assistant.price.authorityNote': {
    english: 'Floors not set — ask the boss to set them',
    hinglish: 'Floor price set nahi — boss se set karwayein',
    hindi: 'न्यूनतम दाम सेट नहीं — बॉस से सेट करवाएँ',
  },
  'assistant.price.askBoss': {
    english: 'Ask the boss',
    hinglish: 'Boss se poocho',
    hindi: 'बॉस से पूछें',
  },
  'assistant.stock.inStock': {
    english: '{lot}, {thickness}, {sqft} sqft in stock ({location})',
    hinglish: '{lot}, {thickness}, {sqft} sqft stock mein ({location})',
    hindi: '{lot}, {thickness}, {sqft} वर्ग फुट स्टॉक में ({location})',
  },
  'assistant.stock.notFound': {
    english: 'Not in stock',
    hinglish: 'Stock mein nahi',
    hindi: 'स्टॉक में नहीं',
  },
  'assistant.stock.notEnabled': {
    english: 'Stock is not tracked in Leadhood for this business',
    hinglish: 'Is business ka stock Leadhood mein nahi rakha jata',
    hindi: 'इस बिज़नेस का स्टॉक Leadhood में नहीं रखा जाता',
  },
  'assistant.summary.autoSaved': {
    english: 'Call note and commitments saved',
    hinglish: 'Call note aur commitments save ho gaye',
    hindi: 'कॉल नोट और वादे सेव हो गए',
  },
  'assistant.summary.confirmStage': {
    english: 'Move to {stage}?',
    hinglish: '{stage} mein le jayein?',
    hindi: '{stage} में ले जाएँ?',
  },
  'assistant.summary.confirmFollowUp': {
    english: 'Follow-up on {date}: {subject}?',
    hinglish: '{date} ko follow-up: {subject}?',
    hindi: '{date} को फ़ॉलो-अप: {subject}?',
  },
  'assistant.summary.notMentioned': {
    english: 'Not mentioned',
    hinglish: 'Baat nahi hui',
    hindi: 'बात नहीं हुई',
  },
  'assistant.todayLine.first': {
    english: 'First: {items}',
    hinglish: 'Sabse pehle: {items}',
    hindi: 'सबसे पहले: {items}',
  },
  'assistant.todayLine.more': {
    english: '+{n}',
    hinglish: '+{n}',
    hindi: '+{n}',
  },
  'assistant.todayLine.instruction': {
    english: '{name} says: {text}',
    hinglish: '{name} kehte hain: {text}',
    hindi: '{name} कहते हैं: {text}',
  },
  'assistant.todayLine.empty': {
    english: 'Nothing pressing — pick a lead',
    hinglish: 'Kuch pressing nahi — koi lead chuno',
    hindi: 'कुछ ज़रूरी नहीं — कोई लीड चुनें',
  },
  'assistant.template.notOnThisNumber': {
    english: 'Templates cannot be sent from this number',
    hinglish: 'Is number se template nahi bhej sakte',
    hindi: 'इस नंबर से टेम्पलेट नहीं भेज सकते',
  },
  'assistant.template.none': {
    english: 'No approved template fits — write a message instead',
    hinglish: 'Koi approved template fit nahi — message likho',
    hindi: 'कोई मंज़ूर टेम्पलेट नहीं बैठता — मैसेज लिखें',
  },
  'assistant.template.costNote': {
    english: 'Paid template',
    hinglish: 'Paid template',
    hindi: 'सशुल्क टेम्पलेट',
  },
  'assistant.step.lead_dossier': {
    english: 'Opening the lead’s file…',
    hinglish: 'Lead ki file khol raha hoon…',
    hindi: 'लीड की फ़ाइल खोल रहा हूँ…',
  },
  'assistant.step.next_move': {
    english: 'Working out the next move…',
    hinglish: 'Agla kadam soch raha hoon…',
    hindi: 'अगला कदम देख रहा हूँ…',
  },
  'assistant.step.price_check': {
    english: 'Checking the price…',
    hinglish: 'Price check kar raha hoon…',
    hindi: 'दाम जाँच रहा हूँ…',
  },
  'assistant.step.quote_draft': {
    english: 'Drafting the proforma…',
    hinglish: 'Proforma bana raha hoon…',
    hindi: 'प्रोफ़ॉर्मा बना रहा हूँ…',
  },
  'assistant.step.call_prep': {
    english: 'Preparing the call…',
    hinglish: 'Call ki taiyari kar raha hoon…',
    hindi: 'कॉल की तैयारी कर रहा हूँ…',
  },
  'assistant.step.call_summary': {
    english: 'Writing up the call…',
    hinglish: 'Call ka summary bana raha hoon…',
    hindi: 'कॉल का सारांश बना रहा हूँ…',
  },
  'assistant.step.coach': {
    english: 'Thinking what to say…',
    hinglish: 'Kya bolna hai soch raha hoon…',
    hindi: 'क्या कहना है सोच रहा हूँ…',
  },
  'assistant.step.send_template_pick': {
    english: 'Picking a template…',
    hinglish: 'Template chun raha hoon…',
    hindi: 'टेम्पलेट चुन रहा हूँ…',
  },
  'assistant.step.schedule_followup': {
    english: 'Setting a follow-up…',
    hinglish: 'Follow-up set kar raha hoon…',
    hindi: 'फ़ॉलो-अप लगा रहा हूँ…',
  },
  'assistant.step.lead_timeline': {
    english: 'Reading the history…',
    hinglish: 'History padh raha hoon…',
    hindi: 'इतिहास पढ़ रहा हूँ…',
  },
  'assistant.step.stock_lookup': {
    english: 'Checking stock…',
    hinglish: 'Stock dekh raha hoon…',
    hindi: 'स्टॉक देख रहा हूँ…',
  },
  'assistant.step.objection_help': {
    english: 'Looking up the playbook…',
    hinglish: 'Playbook dekh raha hoon…',
    hindi: 'प्लेबुक देख रहा हूँ…',
  },
  'assistant.step.ask_boss': {
    english: 'Sending it to the boss…',
    hinglish: 'Boss ko bhej raha hoon…',
    hindi: 'बॉस को भेज रहा हूँ…',
  },
  'assistant.step.answer_question': {
    english: 'Sending your answer…',
    hinglish: 'Aapka jawab bhej raha hoon…',
    hindi: 'आपका जवाब भेज रहा हूँ…',
  },
  'assistant.step.prepare_autopilot': {
    english: 'Preparing your work…',
    hinglish: 'Aapka kaam taiyar kar raha hoon…',
    hindi: 'आपका काम तैयार कर रहा हूँ…',
  },
  'assistant.step.add_lead_note': {
    english: 'Saving the note…',
    hinglish: 'Note save kar raha hoon…',
    hindi: 'नोट सेव कर रहा हूँ…',
  },
  'assistant.draft.ready': {
    english: 'Draft ready — Send, Edit or Ask the boss',
    hinglish: 'Draft taiyaar — Send, Edit ya Boss se poocho',
    hindi: 'ड्राफ़्ट तैयार — भेजें, बदलें या बॉस से पूछें',
  },
  'assistant.draft.includeRate': {
    english: 'Include rate',
    hinglish: 'Rate daalo',
    hindi: 'रेट जोड़ें',
  },
  'assistant.draft.hasNumber': {
    english: 'This message has a price in it — check it before sending',
    hinglish: 'Is message mein price hai — bhejne se pehle check karein',
    hindi: 'इस मैसेज में दाम है — भेजने से पहले जाँचें',
  },
  'assistant.draft.botHandles': {
    english: 'The bot is handling this chat',
    hinglish: 'Yeh chat bot handle kar raha hai',
    hindi: 'यह चैट बॉट संभाल रहा है',
  },
  'assistant.quote.previewLoading': {
    english: 'Loading the preview…',
    hinglish: 'Preview load ho raha hai…',
    hindi: 'पूर्वावलोकन लोड हो रहा है…',
  },
  'assistant.quote.partial': {
    english: 'Created PI {number} — PDF / send failed',
    hinglish: 'PI {number} ban gaya — PDF / send fail hua',
    hindi: 'PI {number} बन गया — PDF / भेजना विफल',
  },
  'assistant.quote.retrySend': {
    english: 'Retry send',
    hinglish: 'Dobara bhejo',
    hindi: 'फिर से भेजें',
  },
  'assistant.quote.editInProforma': {
    english: 'Edit in Proforma',
    hinglish: 'Proforma mein edit karo',
    hindi: 'प्रोफ़ॉर्मा में बदलें',
  },
  'assistant.quote.off': {
    english: 'Quotes through the AI are off for this business',
    hinglish: 'Is business mein AI se quote band hai',
    hindi: 'इस बिज़नेस में AI से कोटेशन बंद है',
  },
  'assistant.call.logYourCall': {
    english: 'Log your call',
    hinglish: 'Apni call log karo',
    hindi: 'अपनी कॉल लॉग करें',
  },
  'assistant.call.logYourCallWith': {
    english: 'Log your call with {name}',
    hinglish: '{name} ke saath call log karo',
    hindi: '{name} के साथ कॉल लॉग करें',
  },
  'assistant.timeline.nothingYet': {
    english: 'Nothing yet',
    hinglish: 'Abhi kuch nahi',
    hindi: 'अभी कुछ नहीं',
  },
  'assistant.prep.goalOnly': {
    english: 'Not much on record yet — start with the goal and the questions',
    hinglish: 'Abhi record mein zyada nahi — goal aur sawaalon se shuru karo',
    hindi: 'अभी रिकॉर्ड में ज़्यादा नहीं — लक्ष्य और सवालों से शुरू करें',
  },
  /* ---- WS-B: companion cards (next move, chips, prep, timeline, template, quote, assist) ---- */
  'assistant.chip.kyaBolu': {
    english: 'What do I say?',
    hinglish: 'Kya bolu?',
    hindi: 'क्या बोलूँ?',
  },
  'assistant.chip.rate': { english: 'Rate', hinglish: 'Rate', hindi: 'रेट' },
  'assistant.chip.photos': {
    english: 'Photos',
    hinglish: 'Photos',
    hindi: 'फ़ोटो',
  },
  'assistant.chip.next': { english: 'Next', hinglish: 'Next', hindi: 'आगे' },
  'assistant.chip.objection': {
    english: 'Objection',
    hinglish: 'Objection',
    hindi: 'आपत्ति',
  },
  'assistant.chip.template': {
    english: 'Template',
    hinglish: 'Template',
    hindi: 'टेम्पलेट',
  },
  'assistant.chip.stock': {
    english: 'Stock',
    hinglish: 'Stock',
    hindi: 'स्टॉक',
  },
  'assistant.chip.quote': {
    english: 'Quote',
    hinglish: 'Quote',
    hindi: 'कोटेशन',
  },
  'assistant.chip.visit': {
    english: 'Visit',
    hinglish: 'Visit',
    hindi: 'विज़िट',
  },
  'assistant.chip.timeline': {
    english: 'History',
    hinglish: 'History',
    hindi: 'इतिहास',
  },
  'assistant.move.today': { english: 'today', hinglish: 'aaj', hindi: 'आज' },
  'assistant.move.replyLabel': {
    english: 'Reply to the customer',
    hinglish: 'Customer ko reply karo',
    hindi: 'ग्राहक को जवाब दें',
  },
  'assistant.move.replyWhy': {
    english: 'Customer wrote last ({ago}) and nobody answered',
    hinglish:
      'Customer ne aakhri message likha ({ago}), kisi ne jawab nahi diya',
    hindi: 'ग्राहक ने आख़िरी मैसेज लिखा ({ago}), किसी ने जवाब नहीं दिया',
  },
  'assistant.move.letBotWhy': {
    english: 'The bot resumes on its own',
    hinglish: 'Bot apne aap wapas shuru ho jayega',
    hindi: 'बॉट अपने आप फिर से शुरू हो जाएगा',
  },
  'assistant.move.promiseLabel': {
    english: 'Keep the promise',
    hinglish: 'Promise poora karo',
    hindi: 'वादा पूरा करें',
  },
  'assistant.move.promiseWhy': {
    english: 'We promised: {text}',
    hinglish: 'Humne promise kiya: {text}',
    hindi: 'हमने वादा किया: {text}',
  },
  'assistant.move.quoteLabel': {
    english: 'Follow up on the quote',
    hinglish: 'Quote par follow-up karo',
    hindi: 'कोटेशन पर फ़ॉलो-अप करें',
  },
  'assistant.move.quoteWhy': {
    english: 'PI {number} sent {days} d ago, no reply yet',
    hinglish: 'PI {number} {days} din pehle bheja, abhi tak jawab nahi',
    hindi: 'PI {number} {days} दिन पहले भेजा, अभी तक जवाब नहीं',
  },
  'assistant.move.followupLabel': {
    english: 'Follow-up is due',
    hinglish: 'Follow-up due hai',
    hindi: 'फ़ॉलो-अप का समय है',
  },
  'assistant.move.followupWhy': {
    english: 'Planned: {subject}',
    hinglish: 'Plan tha: {subject}',
    hindi: 'योजना थी: {subject}',
  },
  'assistant.move.callBackLabel': {
    english: 'Call back',
    hinglish: 'Wapas call karo',
    hindi: 'वापस कॉल करें',
  },
  'assistant.move.callBackWhy': {
    english: 'Last call: {outcome} ({ago} ago)',
    hinglish: 'Pichli call: {outcome} ({ago} pehle)',
    hindi: 'पिछली कॉल: {outcome} ({ago} पहले)',
  },
  'assistant.move.silentLabel': {
    english: 'Revive the chat',
    hinglish: 'Chat dobara shuru karo',
    hindi: 'बातचीत फिर से शुरू करें',
  },
  'assistant.move.silentWhy': {
    english: 'Quiet for {days} days on an open stage',
    hinglish: '{days} din se chup hai, stage abhi open hai',
    hindi: '{days} दिन से चुप है, स्टेज अभी खुली है',
  },
  'assistant.move.nurtureWhy': {
    english: 'Nothing due; a light check-in keeps it warm',
    hinglish: 'Kuch due nahi; halka check-in rishta garam rakhega',
    hindi: 'कुछ बाकी नहीं; हल्की पूछताछ रिश्ता गर्म रखेगी',
  },
  'assistant.move.similar': {
    english: 'Similar: {name} {outcome} in {days} d after a {kind}',
    hinglish: 'Similar: {name} {days} din mein {outcome}, {kind} ke baad',
    hindi: 'समान: {name} {days} दिन में {outcome}, {kind} के बाद',
  },
  'assistant.move.why.pending': {
    english: 'Tap for the reason',
    hinglish: 'Reason ke liye tap karo',
    hindi: 'कारण के लिए टैप करें',
  },
  'assistant.prep.goal.reply': {
    english: 'Answer what they asked and agree the next step',
    hinglish: 'Jo poocha uska jawab do aur agla step tay karo',
    hindi: 'जो पूछा उसका जवाब दें और अगला कदम तय करें',
  },
  'assistant.prep.goal.promise': {
    english: 'Close the open promise: {text}',
    hinglish: 'Open promise poora karo: {text}',
    hindi: 'खुला वादा पूरा करें: {text}',
  },
  'assistant.prep.goal.quote': {
    english: 'Get a decision on PI {number}',
    hinglish: 'PI {number} par decision lo',
    hindi: 'PI {number} पर निर्णय लें',
  },
  'assistant.prep.goal.visit': {
    english: 'Fix the visit date',
    hinglish: 'Visit ki date fix karo',
    hindi: 'विज़िट की तारीख़ तय करें',
  },
  'assistant.prep.goal.revive': {
    english: 'Find out where they stand and what is holding them',
    hinglish: 'Pata karo kahan hain aur kya rok raha hai',
    hindi: 'पता करें वे कहाँ हैं और क्या रोक रहा है',
  },
  'assistant.prep.goal.new': {
    english: 'Learn the need: product, quantity, city, timeline',
    hinglish: 'Zaroorat samjho: product, quantity, city, timeline',
    hindi: 'ज़रूरत समझें: प्रोडक्ट, मात्रा, शहर, समय',
  },
  'assistant.prep.q.quantity': {
    english: 'How much do you need and by when?',
    hinglish: 'Kitna chahiye aur kab tak?',
    hindi: 'कितना चाहिए और कब तक?',
  },
  'assistant.prep.q.budget': {
    english: 'What budget per sq ft are you working with?',
    hinglish: 'Per sq ft kya budget soch rahe hain?',
    hindi: 'प्रति वर्ग फुट क्या बजट सोच रहे हैं?',
  },
  'assistant.prep.q.decision': {
    english: 'Who else decides with you?',
    hinglish: 'Aapke saath aur kaun decide karta hai?',
    hindi: 'आपके साथ और कौन निर्णय लेता है?',
  },
  'assistant.prep.q.visit': {
    english: 'When can you come and see the material?',
    hinglish: 'Material dekhne kab aa sakte hain?',
    hindi: 'मटेरियल देखने कब आ सकते हैं?',
  },
  'assistant.prep.q.quote': {
    english: 'Did the quote work for you, or should something change?',
    hinglish: 'Quote theek laga, ya kuch badalna hai?',
    hindi: 'कोटेशन ठीक लगा, या कुछ बदलना है?',
  },
  'assistant.prep.q.compare': {
    english: 'What are you comparing us with?',
    hinglish: 'Humein kiske saath compare kar rahe hain?',
    hindi: 'हमें किसके साथ तुलना कर रहे हैं?',
  },
  'assistant.prep.fact.lastCall': {
    english: 'Last call {ago}: {text}',
    hinglish: 'Pichli call {ago}: {text}',
    hindi: 'पिछली कॉल {ago}: {text}',
  },
  'assistant.prep.fact.wants': {
    english: 'Wants: {text}',
    hinglish: 'Chahiye: {text}',
    hindi: 'चाहिए: {text}',
  },
  'assistant.prep.fact.said': {
    english: 'Said: "{text}"',
    hinglish: 'Bola: "{text}"',
    hindi: 'कहा: "{text}"',
  },
  'assistant.prep.fact.handoff': {
    english: 'Handed to you: {text}',
    hinglish: 'Aapko diya gaya: {text}',
    hindi: 'आपको सौंपा गया: {text}',
  },
  'assistant.prep.priceBand': {
    english: 'Quoted before: {text}',
    hinglish: 'Pehle quote kiya: {text}',
    hindi: 'पहले कोटेशन दिया: {text}',
  },
  'assistant.timeline.message': {
    english: 'Message',
    hinglish: 'Message',
    hindi: 'मैसेज',
  },
  'assistant.timeline.voice': {
    english: 'Voice note',
    hinglish: 'Voice note',
    hindi: 'वॉइस नोट',
  },
  'assistant.timeline.call': {
    english: 'Call',
    hinglish: 'Call',
    hindi: 'कॉल',
  },
  'assistant.timeline.note': {
    english: 'Note',
    hinglish: 'Note',
    hindi: 'नोट',
  },
  'assistant.timeline.task': {
    english: 'Task',
    hinglish: 'Task',
    hindi: 'टास्क',
  },
  'assistant.timeline.taskDone': {
    english: 'Task done',
    hinglish: 'Task ho gaya',
    hindi: 'टास्क पूरा',
  },
  'assistant.timeline.quote': {
    english: 'Proforma {number}',
    hinglish: 'Proforma {number}',
    hindi: 'प्रोफ़ॉर्मा {number}',
  },
  'assistant.timeline.stage': {
    english: 'Stage → {stage}',
    hinglish: 'Stage → {stage}',
    hindi: 'स्टेज → {stage}',
  },
  'assistant.timeline.assigned': {
    english: 'Assigned',
    hinglish: 'Assign hua',
    hindi: 'असाइन हुआ',
  },
  'assistant.timeline.other': {
    english: 'Activity',
    hinglish: 'Activity',
    hindi: 'गतिविधि',
  },
  'assistant.template.sendConfirm': {
    english: 'Send template "{name}" to {lead}',
    hinglish: '{lead} ko template "{name}" bhejo',
    hindi: '{lead} को टेम्पलेट "{name}" भेजें',
  },
  'assistant.template.windowOpen': {
    english: 'The chat window is open — write a normal message instead',
    hinglish: 'Chat window khuli hai — normal message likho',
    hindi: 'चैट विंडो खुली है — सामान्य मैसेज लिखें',
  },
  'assistant.followup.set': {
    english: 'Follow-up set for {when}: {subject}',
    hinglish: '{when} ka follow-up set: {subject}',
    hindi: '{when} का फ़ॉलो-अप तय: {subject}',
  },
  'assistant.followup.default': {
    english: 'Follow up with {name}',
    hinglish: '{name} se follow-up',
    hindi: '{name} से फ़ॉलो-अप',
  },
  'assistant.followup.whenUnclear': {
    english: 'Could not read the time — tell me a day and hour',
    hinglish: 'Time samajh nahi aaya — din aur time batao',
    hindi: 'समय समझ नहीं आया — दिन और समय बताएँ',
  },
  'assistant.quote.summary': {
    english: 'Proforma for {lead}: {items} item(s), total {currency} {total}',
    hinglish: '{lead} ka proforma: {items} item, total {currency} {total}',
    hindi: '{lead} का प्रोफ़ॉर्मा: {items} आइटम, कुल {currency} {total}',
  },
  'assistant.quote.belowFloor': {
    english: 'Rate below the floor price — not drafted',
    hinglish: 'Rate floor price se neeche — draft nahi bana',
    hindi: 'रेट न्यूनतम दाम से नीचे — ड्राफ़्ट नहीं बना',
  },
  'assistant.quote.needsApproval': {
    english: "Rate needs the boss's approval — ask them first",
    hinglish: 'Rate ke liye boss ki approval chahiye — pehle poocho',
    hindi: 'रेट के लिए बॉस की मंज़ूरी चाहिए — पहले पूछें',
  },
  'assistant.quote.noItems': {
    english: 'No items for the proforma — add the product and quantity',
    hinglish: 'Proforma ke liye item nahi — product aur quantity do',
    hindi: 'प्रोफ़ॉर्मा के लिए आइटम नहीं — प्रोडक्ट और मात्रा दें',
  },
  'assistant.quote.sent': {
    english: 'PI {number} created, PDF made and sent',
    hinglish: 'PI {number} bana, PDF bani aur bhej di',
    hindi: 'PI {number} बना, PDF बनी और भेज दी',
  },
  'assistant.assist.ruleOnly': {
    english: 'Showing rule cards — the AI line is loading',
    hinglish: 'Rule cards dikha rahe hain — AI line load ho rahi hai',
    hindi: 'नियम कार्ड दिखा रहे हैं — AI पंक्ति लोड हो रही है',
  },
  'assistant.assist.aiBusy': {
    english: 'AI is busy — showing rule cards',
    hinglish: 'AI busy hai — rule cards dikha rahe hain',
    hindi: 'AI व्यस्त है — नियम कार्ड दिखा रहे हैं',
  },
  'assistant.assist.botHandles': {
    english:
      'The bot is handling this chat — no reply needed from you right now',
    hinglish: 'Yeh chat bot handle kar raha hai — abhi aapko reply nahi karna',
    hindi: 'यह चैट बॉट संभाल रहा है — अभी आपको जवाब नहीं देना',
  },
  'assistant.assist.leadNotFound': {
    english: 'Lead not found or not yours',
    hinglish: 'Lead nahi mili ya aapki nahi hai',
    hindi: 'लीड नहीं मिली या आपकी नहीं है',
  },
  'assistant.summary.applied': {
    english: 'Applied',
    hinglish: 'Ho gaya',
    hindi: 'लागू हो गया',
  },
  'assistant.summary.notPending': {
    english: 'Nothing left to confirm for this call',
    hinglish: 'Is call ke liye confirm karne ko kuch nahi bacha',
    hindi: 'इस कॉल के लिए पुष्टि करने को कुछ नहीं बचा',
  },
  'assistant.followup.chip.tomorrow11': {
    english: 'Tomorrow 11',
    hinglish: 'Kal 11',
    hindi: 'कल 11 बजे',
  },
  'assistant.followup.chip.tomorrowEvening': {
    english: 'Tomorrow evening',
    hinglish: 'Kal shaam',
    hindi: 'कल शाम',
  },
  'assistant.followup.chip.friday11': {
    english: 'Friday 11',
    hinglish: 'Friday 11',
    hindi: 'शुक्रवार 11 बजे',
  },
  'assistant.followup.chip.nextWeek': {
    english: 'Next week',
    hinglish: 'Agle hafte',
    hindi: 'अगले हफ़्ते',
  },
  'assistant.task.completed': {
    english: 'Task done: {title}',
    hinglish: 'Task ho gaya: {title}',
    hindi: 'टास्क पूरा: {title}',
  },
  'assistant.coach.noText': {
    english: 'The last message has no text to answer',
    hinglish: 'Aakhri message mein jawab dene layak text nahi',
    hindi: 'आख़िरी मैसेज में जवाब देने लायक लिखा कुछ नहीं',
  },
  /* ---- WS-D: model tools (coach, objection, call summary, draft v2) ---- */
  'assistant.llm.busy': {
    english: 'AI is busy — try again in a moment',
    hinglish: 'AI abhi busy hai — thodi der mein dobara try karein',
    hindi: 'AI अभी व्यस्त है — थोड़ी देर में फिर कोशिश करें',
  },
  'assistant.llm.overBudget': {
    english: 'Today’s AI limit is reached — showing what is on record',
    hinglish:
      'Aaj ki AI limit poori ho gayi — jo record mein hai woh dikha rahe hain',
    hindi: 'आज की AI सीमा पूरी हो गई — जो रिकॉर्ड में है वही दिखा रहे हैं',
  },
  'assistant.coach.drillLimit': {
    english: 'Practice limit reached for today ({n} a day)',
    hinglish: 'Aaj ki practice limit poori ({n} roz)',
    hindi: 'आज की अभ्यास सीमा पूरी ({n} प्रतिदिन)',
  },
  'assistant.objection.noPlaybook': {
    english: 'No playbook for this yet — answer simply, no invented prices',
    hinglish:
      'Iske liye abhi playbook nahi — seedha jawab do, apne se price mat batao',
    hindi: 'इसके लिए अभी प्लेबुक नहीं — सीधा जवाब दें, अपने से दाम न बताएँ',
  },
  'assistant.directive.restatedRule': {
    english: 'I understood it as: {text}',
    hinglish: 'Maine aise samjha: {text}',
    hindi: 'मैंने ऐसे समझा: {text}',
  },
  'assistant.directive.restateTitle': {
    english: 'I understood it as…',
    hinglish: 'Maine aise samjha…',
    hindi: 'मैंने ऐसे समझा…',
  },
  'assistant.directive.reportTitle': {
    english: 'Report: {text}',
    hinglish: 'Report: {text}',
    hindi: 'रिपोर्ट: {text}',
  },
  'assistant.directive.reportLine': {
    english:
      '{name}: {touched}/{total} leads · {calls} calls · {messages} messages',
    hinglish:
      '{name}: {touched}/{total} leads · {calls} calls · {messages} messages',
    hindi: '{name}: {touched}/{total} लीड · {calls} कॉल · {messages} मैसेज',
  },
  'assistant.directive.reportDone': {
    english: 'Done — every lead was worked on',
    hinglish: 'Ho gaya — har lead par kaam hua',
    hindi: 'पूरा — हर लीड पर काम हुआ',
  },
  'assistant.directive.reportDaily': {
    english: 'Today’s report for “{text}”',
    hinglish: '“{text}” ki aaj ki report',
    hindi: '“{text}” की आज की रिपोर्ट',
  },
  'assistant.directive.digestTitle': {
    english: 'Today’s instructions: {done} done, {open} open',
    hinglish: 'Aaj ke instructions: {done} done, {open} open',
    hindi: 'आज के निर्देश: {done} पूरे, {open} खुले',
  },
  'assistant.directive.digestLine': {
    english: '{text} — {touched}/{total}',
    hinglish: '{text} — {touched}/{total}',
    hindi: '{text} — {touched}/{total}',
  },
  'assistant.directive.updated': {
    english: '{name} updated the instruction',
    hinglish: '{name} ne instruction update kiya',
    hindi: '{name} ने निर्देश बदला',
  },
  'assistant.directive.fromName': {
    english: 'From {name}',
    hinglish: '{name} ki taraf se',
    hindi: '{name} की ओर से',
  },
  'assistant.directive.onlyGiverEdits': {
    english: 'Only {name} can change this instruction',
    hinglish: 'Sirf {name} is instruction ko badal sakte hain',
    hindi: 'केवल {name} इस निर्देश को बदल सकते हैं',
  },
  'assistant.directive.pendingAssign': {
    english: '{count} leads move to {name} at {time} — Move now or Cancel',
    hinglish:
      '{count} leads {time} par {name} ko jayenge — Abhi move karo ya Cancel',
    hindi: '{count} लीड {time} पर {name} को जाएँगी — अभी भेजें या रद्द करें',
  },
  'assistant.directive.assignRun': {
    english: '{count} leads moved to {name}',
    hinglish: '{count} leads {name} ko de diye',
    hindi: '{count} लीड {name} को दे दीं',
  },
  'assistant.directive.assignCancelled': {
    english: 'Lead move cancelled',
    hinglish: 'Lead move cancel ho gaya',
    hindi: 'लीड भेजना रद्द हुआ',
  },
  'assistant.directive.occurrence': {
    english: 'Today again: {text}',
    hinglish: 'Aaj phir: {text}',
    hindi: 'आज फिर: {text}',
  },
  'assistant.directive.progressLine': {
    english: 'Called {name} · stage → {stage}',
    hinglish: '{name} ko call kiya · stage → {stage}',
    hindi: '{name} को कॉल किया · स्टेज → {stage}',
  },
  'assistant.directive.snoozed': {
    english: 'Snoozed until {time}',
    hinglish: '{time} tak snooze',
    hindi: '{time} तक स्नूज़',
  },
  'assistant.directive.paused': {
    english: 'Paused',
    hinglish: 'Paused',
    hindi: 'रोका गया',
  },
  'assistant.directive.resumed': {
    english: 'Resumed',
    hinglish: 'Phir se chalu',
    hindi: 'फिर से चालू',
  },
  'assistant.directive.expired': {
    english: 'Expired',
    hinglish: 'Expire ho gaya',
    hindi: 'समाप्त',
  },
  'assistant.brain.why.memberSaid': {
    english: 'You told me on {date}: “{excerpt}”',
    hinglish: 'Aapne {date} ko kaha tha: “{excerpt}”',
    hindi: 'आपने {date} को कहा था: “{excerpt}”',
  },
  'assistant.brain.why.memberSaidOther': {
    english: 'From their chat on {date}',
    hinglish: '{date} ki unki chat se',
    hindi: '{date} की उनकी चैट से',
  },
  'assistant.brain.why.inferred': {
    english: 'I noted it from our chat on {date}',
    hinglish: '{date} ki hamari chat se note kiya',
    hindi: '{date} की हमारी चैट से नोट किया',
  },
  'assistant.brain.why.ownerAdded': {
    english: '{name} added it on {date}',
    hinglish: '{name} ne {date} ko add kiya',
    hindi: '{name} ने {date} को जोड़ा',
  },
  'assistant.brain.why.fold': {
    english: 'Folded from earlier days',
    hinglish: 'Pichle dinon se jodkar',
    hindi: 'पिछले दिनों से समेटा गया',
  },
  'assistant.brain.why.customer': {
    english: 'From the chat with {name}',
    hinglish: '{name} ki chat se',
    hindi: '{name} की चैट से',
  },
  'assistant.brain.why.customerMoved': {
    english: 'From a lead that moved to someone else',
    hinglish: 'Ek lead jo kisi aur ko chala gaya',
    hindi: 'एक लीड से जो किसी और को चली गई',
  },
  'assistant.brain.masked': {
    english: 'Hidden by your org’s privacy setting',
    hinglish: 'Aapke org ki privacy setting se chhupa hua',
    hindi: 'आपके संगठन की गोपनीयता सेटिंग से छिपा हुआ',
  },
  'assistant.brain.rules.org': {
    english: 'Rules from {name}',
    hinglish: '{name} ke rules',
    hindi: '{name} के नियम',
  },
  'assistant.brain.rules.member': {
    english: 'Rules from {name}',
    hinglish: '{name} ke rules',
    hindi: '{name} के नियम',
  },
  'assistant.brain.schedule.edition': {
    english: 'Morning Edition',
    hinglish: 'Morning Edition',
    hindi: 'मॉर्निंग एडिशन',
  },
  'assistant.brain.schedule.wrapup': {
    english: 'Evening wrap-up',
    hinglish: 'Shaam ka wrap-up',
    hindi: 'शाम का समापन',
  },
  'assistant.brain.schedule.watch': {
    english: 'AI Watch',
    hinglish: 'AI Watch',
    hindi: 'AI वॉच',
  },
  'assistant.brain.schedule.nudge': {
    english: 'Nudge: {kind}',
    hinglish: 'Nudge: {kind}',
    hindi: 'सूचना: {kind}',
  },
  'assistant.brain.schedule.interjections': {
    english: 'Interjections today',
    hinglish: 'Aaj ke interjections',
    hindi: 'आज की सूचनाएँ',
  },
  'assistant.brain.schedule.autopilot': {
    english: 'Autopilot',
    hinglish: 'Autopilot',
    hindi: 'ऑटोपायलट',
  },
  'assistant.brain.schedule.nightlyPrep': {
    english: 'Nightly call prep',
    hinglish: 'Raat ki call prep',
    hindi: 'रात की कॉल तैयारी',
  },
  'assistant.brain.schedule.powerHour': {
    english: 'Power Hour',
    hinglish: 'Power Hour',
    hindi: 'पावर आवर',
  },
  'assistant.brain.schedule.coachPrecompute': {
    english: 'Coach while a chat is open',
    hinglish: 'Chat khuli ho to coach',
    hindi: 'चैट खुली हो तो कोच',
  },
  'assistant.brain.schedule.callSummary': {
    english: 'Call summaries',
    hinglish: 'Call summaries',
    hindi: 'कॉल सारांश',
  },
  'assistant.brain.schedule.memoryFold': {
    english: 'Memory fold',
    hinglish: 'Memory fold',
    hindi: 'मेमोरी समेटना',
  },
  'assistant.brain.schedule.quietHours': {
    english: 'Quiet hours',
    hinglish: 'Quiet hours',
    hindi: 'शांत समय',
  },
  'assistant.brain.schedule.budget': {
    english: 'Daily AI budget',
    hinglish: 'Daily AI budget',
    hindi: 'दैनिक AI बजट',
  },
  'assistant.brain.schedule.sounds': {
    english: 'Sounds',
    hinglish: 'Sounds',
    hindi: 'आवाज़ें',
  },
  'assistant.brain.schedule.motion': {
    english: 'Animations',
    hinglish: 'Animations',
    hindi: 'एनिमेशन',
  },
  'assistant.brain.schedule.voice': {
    english: 'Voice',
    hinglish: 'Voice',
    hindi: 'आवाज़',
  },
  'assistant.brain.schedule.editable.owner': {
    english: 'Only the owner or an admin can change this',
    hinglish: 'Sirf owner ya admin ise badal sakte hain',
    hindi: 'केवल मालिक या एडमिन इसे बदल सकते हैं',
  },
  'assistant.brain.schedule.editable.manager': {
    english: 'Your manager or the owner can change this',
    hinglish: 'Aapke manager ya owner ise badal sakte hain',
    hindi: 'आपके मैनेजर या मालिक इसे बदल सकते हैं',
  },
  'assistant.brain.schedule.editable.member': {
    english: 'You can change this',
    hinglish: 'Aap ise badal sakte hain',
    hindi: 'आप इसे बदल सकते हैं',
  },
  'assistant.brain.schedule.editable.none': {
    english: 'Set by the system',
    hinglish: 'System ne set kiya',
    hindi: 'सिस्टम द्वारा सेट',
  },
  'assistant.brain.schedule.setBy': {
    english: 'Set by {name} · {ago}',
    hinglish: '{name} ne set kiya · {ago}',
    hindi: '{name} ने सेट किया · {ago}',
  },
  'assistant.brain.history.message_sent': {
    english: 'Message sent',
    hinglish: 'Message bheja',
    hindi: 'मैसेज भेजा',
  },
  'assistant.brain.history.task_done': {
    english: 'Task done',
    hinglish: 'Task pura',
    hindi: 'काम पूरा',
  },
  'assistant.brain.history.followup_created': {
    english: 'Follow-up set',
    hinglish: 'Follow-up set',
    hindi: 'फ़ॉलो-अप लगाया',
  },
  'assistant.brain.history.call_logged': {
    english: 'Call logged',
    hinglish: 'Call log hui',
    hindi: 'कॉल लॉग हुई',
  },
  'assistant.brain.history.lead_updated': {
    english: 'Lead updated',
    hinglish: 'Lead update hua',
    hindi: 'लीड अपडेट हुई',
  },
  'assistant.brain.history.note_added': {
    english: 'Note added',
    hinglish: 'Note add hua',
    hindi: 'नोट जोड़ा',
  },
  'assistant.brain.history.template_sent': {
    english: 'Template sent',
    hinglish: 'Template bheja',
    hindi: 'टेम्पलेट भेजा',
  },
  'assistant.brain.history.proforma': {
    english: 'Proforma',
    hinglish: 'Proforma',
    hindi: 'प्रोफ़ॉर्मा',
  },
  'assistant.brain.history.products_sent': {
    english: 'Products sent',
    hinglish: 'Products bheje',
    hindi: 'प्रोडक्ट भेजे',
  },
  'assistant.brain.history.confirm': {
    english: 'Confirmed action',
    hinglish: 'Confirm kiya action',
    hindi: 'पुष्ट कार्य',
  },
  'assistant.brain.history.draft': {
    english: 'Draft',
    hinglish: 'Draft',
    hindi: 'ड्राफ़्ट',
  },
  'assistant.brain.history.autopilot': {
    english: 'Autopilot',
    hinglish: 'Autopilot',
    hindi: 'ऑटोपायलट',
  },
  'assistant.brain.history.quote': {
    english: 'Quote',
    hinglish: 'Quote',
    hindi: 'कोटेशन',
  },
  'assistant.brain.history.directive': {
    english: 'Instruction',
    hinglish: 'Instruction',
    hindi: 'निर्देश',
  },
  'assistant.brain.history.suggestion': {
    english: 'Suggestion',
    hinglish: 'Suggestion',
    hindi: 'सुझाव',
  },
  'assistant.brain.history.memory_added': {
    english: 'Memory added',
    hinglish: 'Memory add hui',
    hindi: 'मेमोरी जोड़ी',
  },
  'assistant.brain.history.memory_edited': {
    english: 'Memory edited',
    hinglish: 'Memory edit hui',
    hindi: 'मेमोरी बदली',
  },
  'assistant.brain.history.memory_deleted': {
    english: 'Memory deleted',
    hinglish: 'Memory delete hui',
    hindi: 'मेमोरी हटाई',
  },
  'assistant.brain.history.memory_restored': {
    english: 'Memory restored',
    hinglish: 'Memory restore hui',
    hindi: 'मेमोरी वापस लाई',
  },
  'assistant.brain.history.memory_evicted': {
    english: 'Memory made room',
    hinglish: 'Memory ne jagah banayi',
    hindi: 'मेमोरी ने जगह बनाई',
  },
  'assistant.brain.history.settingChanged': {
    english: 'Org setting changed',
    hinglish: 'Org setting badli',
    hindi: 'संगठन सेटिंग बदली',
  },
  'assistant.brain.history.scheduleToggled': {
    english: 'Schedule changed',
    hinglish: 'Schedule badla',
    hindi: 'शेड्यूल बदला',
  },
  'assistant.brain.history.undo': {
    english: 'Undone',
    hinglish: 'Undo kiya',
    hindi: 'पूर्ववत किया',
  },
  'assistant.brain.history.other': {
    english: 'Other',
    hinglish: 'Aur',
    hindi: 'अन्य',
  },
  'assistant.brain.undo.sent': {
    english: 'Sent — cannot undo',
    hinglish: 'Bhej diya — undo nahi ho sakta',
    hindi: 'भेज दिया — पूर्ववत नहीं हो सकता',
  },
  'assistant.brain.undo.noPrevious': {
    english: 'No previous value',
    hinglish: 'Pehle ki value nahi',
    hindi: 'पिछला मान नहीं',
  },
  'assistant.brain.undo.tooOld': {
    english: 'Older than 24 hours',
    hinglish: '24 ghante se purana',
    hindi: '24 घंटे से पुराना',
  },
  'assistant.brain.undo.done': {
    english: 'Undone',
    hinglish: 'Undo ho gaya',
    hindi: 'पूर्ववत हो गया',
  },
  'assistant.brain.undo.routingOrCapi': {
    english: 'Stage changes with routing or Meta sync on cannot be undone',
    hinglish: 'Routing ya Meta sync on ho to stage change undo nahi hota',
    hindi: 'रूटिंग या मेटा सिंक चालू हो तो स्टेज बदलाव पूर्ववत नहीं होता',
  },
  'assistant.brain.undo.reopenSoon': {
    english: 'Reopen is coming in the next release',
    hinglish: 'Reopen agli release mein aayega',
    hindi: 'फिर से खोलना अगली रिलीज़ में आएगा',
  },
  'assistant.brain.undo.alreadySent': {
    english: 'Already sent',
    hinglish: 'Pehle hi bhej diya',
    hindi: 'पहले ही भेज दिया',
  },
  'assistant.brain.undo.stageMovedSince': {
    english: 'The lead was moved again since',
    hinglish: 'Lead tab se phir move hua hai',
    hindi: 'लीड तब से फिर से बदली गई है',
  },
  'assistant.brain.undo.notFound': {
    english: 'This item no longer exists',
    hinglish: 'Yeh item ab nahi hai',
    hindi: 'यह आइटम अब मौजूद नहीं है',
  },
  'assistant.brain.undo.alreadyUndone': {
    english: 'Already undone',
    hinglish: 'Pehle hi undo ho gaya',
    hindi: 'पहले ही पूर्ववत हो गया',
  },
  'assistant.memory.scrubbedNumber': {
    english: '[number removed]',
    hinglish: '[number hataya]',
    hindi: '[नंबर हटाया]',
  },
  'assistant.memory.scrubbedEmail': {
    english: '[email removed]',
    hinglish: '[email hataya]',
    hindi: '[ईमेल हटाया]',
  },
  'assistant.memory.noContacts': {
    english:
      'Memory never holds phone numbers or e-mail addresses; customer contact details live on the lead record.',
    hinglish:
      'Memory mein kabhi phone number ya email nahi rehta; customer ke contact details lead record mein hain.',
    hindi:
      'मेमोरी में कभी फ़ोन नंबर या ईमेल नहीं रहता; ग्राहक के संपर्क विवरण लीड रिकॉर्ड में हैं।',
  },
  // --- common -------------------------------------------------------------
  'common.andMore': {
    english: '…and {n} more',
    hinglish: '…aur {n}',
    hindi: '…और {n}',
  },
  'common.tryAgain': {
    english: 'please try again',
    hinglish: 'dobara try karo',
    hindi: 'दोबारा कोशिश करें',
  },
  'time.hour': {
    english: '{n} hour',
    hinglish: '{n} ghanta',
    hindi: '{n} घंटा',
  },
  'time.hours': {
    english: '{n} hours',
    hinglish: '{n} ghante',
    hindi: '{n} घंटे',
  },
  'time.day': { english: '{n} day', hinglish: '{n} din', hindi: '{n} दिन' },
  'time.days': { english: '{n} days', hinglish: '{n} din', hindi: '{n} दिन' },

  // --- proof (completing a task) -----------------------------------------
  'proof.photoNotUploaded': {
    english: 'This photo was not uploaded — please take it again',
    hinglish: 'Photo upload nahi hui — dobara lo',
    hindi: 'यह फ़ोटो अपलोड नहीं हुई — दोबारा लें',
  },
  'proof.badNumber': {
    english: 'Enter a valid number',
    hinglish: 'Number sahi likho',
    hindi: 'सही नंबर लिखें',
  },
  'proof.photoRequired': {
    english: 'A photo is required for this task',
    hinglish: 'Is kaam ke liye photo zaroori hai',
    hindi: 'इस काम के लिए फ़ोटो ज़रूरी है',
  },
  'proof.numberRequired': {
    english: 'A number is required for this task',
    hinglish: 'Is kaam ke liye number zaroori hai',
    hindi: 'इस काम के लिए नंबर ज़रूरी है',
  },

  // --- tasks (completing) ----------------------------------------------------
  'task.helpSlipCloseFromSlip': {
    english:
      'Close a help slip by answering it, so the blocked task opens again',
    hinglish: 'Help slip ko jawab dekar band karo, taaki atka kaam phir khule',
    hindi: 'हेल्प स्लिप को जवाब देकर बंद करें, ताकि रुका हुआ काम फिर खुले',
  },
  'task.closesByForm': {
    english:
      'This task is done only by submitting its form — open the task and send the form',
    hinglish:
      'Yeh kaam form bharne se hi Done hoga — task kholo aur form bhejo',
    hindi: 'यह काम फ़ॉर्म भरने से ही पूरा होगा — काम खोलें और फ़ॉर्म भेजें',
  },

  // --- checklists ------------------------------------------------------------
  'checklist.badRemind': {
    english: 'Reminder must be 5 to 1440 minutes before',
    hinglish: 'Reminder 5 se 1440 minute pehle ka ho',
    hindi: 'रिमाइंडर 5 से 1440 मिनट पहले का हो',
  },
  'checklist.pickSome': {
    english: 'Pick at least one checklist',
    hinglish: 'Kam se kam ek checklist chuno',
    hindi: 'कम से कम एक चेकलिस्ट चुनें',
  },
  'checklist.remindTitle': {
    english: 'Reminder',
    hinglish: 'Yaad dilana',
    hindi: 'याद दिलाना',
  },
  'checklist.remindText': {
    english: '"{task}" is due in {n} minutes',
    hinglish: '"{task}" {n} minute mein karna hai',
    hindi: '"{task}" {n} मिनट में करना है',
  },
  'checklist.missedTitle': {
    english: 'Checklist missed',
    hinglish: 'Checklist chhoot gayi',
    hindi: 'चेकलिस्ट छूट गई',
  },
  'checklist.missedText': {
    english: '{n} not done: {list}',
    hinglish: '{n} nahi hue: {list}',
    hindi: '{n} नहीं हुए: {list}',
  },
  'checklist.createNotAllowed': {
    english:
      'Only the owner, an admin, a PC or a manager can create a checklist',
    hinglish: 'Checklist sirf owner / admin / PC / manager bana sakte hain',
    hindi: 'चेकलिस्ट सिर्फ़ मालिक, एडमिन, PC या मैनेजर बना सकते हैं',
  },
  'checklist.editStarted': {
    english:
      'Once a checklist has started, only the owner or a PC can change it',
    hinglish: 'Shuru hone ke baad checklist sirf owner ya PC badal sakte hain',
    hindi: 'शुरू होने के बाद चेकलिस्ट सिर्फ़ मालिक या PC बदल सकते हैं',
  },
  'checklist.deleteStarted': {
    english:
      'Once a checklist has started, only the owner or a PC can delete it',
    hinglish: 'Shuru hone ke baad checklist sirf owner ya PC hata sakte hain',
    hindi: 'शुरू होने के बाद चेकलिस्ट सिर्फ़ मालिक या PC हटा सकते हैं',
  },
  'checklist.titleRequired': {
    english: 'Enter the task name',
    hinglish: 'Kaam ka naam likho',
    hindi: 'काम का नाम लिखें',
  },
  'checklist.badProof': {
    english: 'Proof must be none, photo or number',
    hinglish: 'Proof: kuch nahi / photo / number',
    hindi: 'प्रमाण: कुछ नहीं / फ़ोटो / नंबर',
  },
  'checklist.badGrace': {
    english: 'Grace time must be 0 to 1440 minutes',
    hinglish: 'Grace 0 se 1440 minute',
    hindi: 'छूट का समय 0 से 1440 मिनट',
  },
  'checklist.pickHolidayRule': {
    english: 'Choose what happens on a holiday',
    hinglish: 'Chhutti pe kya ho — chuno',
    hindi: 'छुट्टी पर क्या हो — चुनें',
  },
  'checklist.badStartDate': {
    english: 'Start date must be YYYY-MM-DD',
    hinglish: 'Shuru ki date YYYY-MM-DD',
    hindi: 'शुरू की तारीख़ YYYY-MM-DD',
  },
  'checklist.notFound': {
    english: 'Checklist not found',
    hinglish: 'Checklist nahi mili',
    hindi: 'चेकलिस्ट नहीं मिली',
  },
  'checklist.pickFrequency': {
    english: 'Choose how often',
    hinglish: 'Kitni baar — chuno',
    hindi: 'कितनी बार — चुनें',
  },
  'checklist.badTime': {
    english: 'Enter the time as HH:MM, e.g. 10:00',
    hinglish: 'Time HH:MM mein likho, jaise 10:00',
    hindi: 'समय HH:MM में लिखें, जैसे 10:00',
  },
  'checklist.missedNote': {
    english: 'Day ended — not done',
    hinglish: 'Din khatam — nahi hua',
    hindi: 'दिन ख़त्म — नहीं हुआ',
  },

  // --- delegation (Kaam do) --------------------------------------------------
  'delegation.noTasks': {
    english: 'No tasks were sent',
    hinglish: 'Koi kaam nahi bheja',
    hindi: 'कोई काम नहीं भेजा',
  },
  'task.notFound': {
    english: 'Task not found',
    hinglish: 'Kaam nahi mila',
    hindi: 'काम नहीं मिला',
  },
  'delegation.dueNotAllowed': {
    english:
      'Only the person who gave the task, a PC or a manager can change the date',
    hinglish: 'Date sirf kaam dene wala, PC ya manager badal sakte hain',
    hindi: 'तारीख़ सिर्फ़ काम देने वाला, PC या मैनेजर बदल सकते हैं',
  },
  'task.closed': {
    english: 'This task is already closed',
    hinglish: 'Yeh kaam band ho chuka hai',
    hindi: 'यह काम बंद हो चुका है',
  },
  'delegation.pickDate': {
    english: 'Choose a new date',
    hinglish: 'Nayi date chuno',
    hindi: 'नई तारीख़ चुनें',
  },
  'delegation.dateInPast': {
    english: 'The new date must be in the future',
    hinglish: 'Nayi date aage ki honi chahiye',
    hindi: 'नई तारीख़ आगे की होनी चाहिए',
  },
  'delegation.remarkNeeded': {
    english: 'Write what was done before Done',
    hinglish: 'Done se pehle likho kya hua',
    hindi: 'पूरा करने से पहले लिखें क्या हुआ',
  },
  'delegation.nothingToCheck': {
    english: 'Nothing waiting for your check here',
    hinglish: 'Isme aapke check ke liye kuch nahi hai',
    hindi: 'इसमें आपकी जाँच के लिए कुछ नहीं है',
  },
  'delegation.sendBackWhy': {
    english: 'Say why it goes back',
    hinglish: 'Wapas kyun bhej rahe ho, likho',
    hindi: 'वापस क्यों भेज रहे हैं, लिखें',
  },
  'delegation.askTimeOff': {
    english: 'Asking for more time is turned off',
    hinglish: 'Zyada time maangna band hai',
    hindi: 'ज़्यादा समय माँगना बंद है',
  },
  'delegation.onlyDoer': {
    english: 'Only the person doing this task can do that',
    hinglish: 'Ye sirf kaam karne wala kar sakta hai',
    hindi: 'यह सिर्फ़ काम करने वाला कर सकता है',
  },
  'delegation.askPending': {
    english: 'You already asked for more time — wait for the answer',
    hinglish: 'Time pehle se maanga hai — jawab ka intezaar karo',
    hindi: 'समय पहले से माँगा है — जवाब का इंतज़ार करें',
  },
  'delegation.askWhy': {
    english: 'Say why you need more time',
    hinglish: 'Zyada time kyun chahiye, likho',
    hindi: 'ज़्यादा समय क्यों चाहिए, लिखें',
  },
  'delegation.noTimeAsk': {
    english: 'No ask for more time is waiting',
    hinglish: 'Koi time ki maang baaki nahi',
    hindi: 'कोई समय की माँग बाकी नहीं',
  },
  'delegation.updatesOff': {
    english: 'Updates are turned off',
    hinglish: 'Update band hai',
    hindi: 'अपडेट बंद है',
  },
  'delegation.updateEmpty': {
    english: 'Write the update',
    hinglish: 'Update likho',
    hindi: 'अपडेट लिखें',
  },
  'delegation.doneTitle': {
    english: '{name} finished a task',
    hinglish: '{name} ne kaam pura kiya',
    hindi: '{name} ने काम पूरा किया',
  },
  'delegation.checkTitle': {
    english: '{name} finished — check it',
    hinglish: '{name} ne kaam pura kiya — check karo',
    hindi: '{name} ने काम पूरा किया — जाँचें',
  },
  'delegation.checkOkTitle': {
    english: 'Your work was checked: OK',
    hinglish: 'Aapka kaam check hua: theek hai',
    hindi: 'आपका काम जाँचा गया: ठीक है',
  },
  'delegation.sentBackTitle': {
    english: 'Work sent back to you',
    hinglish: 'Kaam wapas aaya',
    hindi: 'काम वापस आया',
  },
  'delegation.timeAskedTitle': {
    english: '{name} asks for more time',
    hinglish: '{name} ne zyada time maanga',
    hindi: '{name} ने ज़्यादा समय माँगा',
  },
  'delegation.timeRejectedTitle': {
    english: 'More time not given',
    hinglish: 'Zyada time nahi mila',
    hindi: 'ज़्यादा समय नहीं मिला',
  },
  'delegation.progressTitle': {
    english: 'Update from {name}',
    hinglish: '{name} ka update',
    hindi: '{name} का अपडेट',
  },
  'delegation.itemNeedsDate': {
    english: 'Task {n}: pick a date',
    hinglish: 'Task {n}: date chuno',
    hindi: 'काम {n}: तारीख़ चुनें',
  },
  'delegation.badPriority': {
    english: 'Priority must be low, medium, high or urgent',
    hinglish: 'Priority low, medium, high ya urgent ho',
    hindi: 'प्राथमिकता low, medium, high या urgent हो',
  },
  'delegation.noDueTitle': {
    english: 'Work with no date is still open',
    hinglish: 'Bina date ka kaam abhi khula hai',
    hindi: 'बिना तारीख़ का काम अभी खुला है',
  },
  'delegation.noDueText': {
    english: 'given {n} days ago',
    hinglish: '{n} din pehle diya',
    hindi: '{n} दिन पहले दिया',
  },
  'delegation.sameDate': {
    english: 'That is the same date',
    hinglish: 'Date wahi hai',
    hindi: 'तारीख़ वही है',
  },
  'delegation.boardNotAllowed': {
    english: 'This board is for PCs and managers',
    hinglish: 'Yeh board PC / manager ke liye hai',
    hindi: 'यह बोर्ड PC और मैनेजर के लिए है',
  },
  'delegation.notAllowed': {
    english: 'Only the owner, an admin, a manager or a PC can assign tasks',
    hinglish: 'Kaam sirf owner / admin / manager / PC de sakte hain',
    hindi: 'काम सिर्फ़ मालिक, एडमिन, मैनेजर या PC दे सकते हैं',
  },
  'delegation.tooMany': {
    english: 'Up to {n} tasks at a time',
    hinglish: 'Ek baar mein {n} kaam tak',
    hindi: 'एक बार में {n} काम तक',
  },
  'delegation.itemTitle': {
    english: 'Task {n}: enter what needs to be done',
    hinglish: 'Kaam {n}: kya karna hai likho',
    hindi: 'काम {n}: क्या करना है लिखें',
  },
  'delegation.itemAssignee': {
    english: 'Task {n}: choose who does it from the team',
    hinglish: 'Kaam {n}: kisko — team se chuno',
    hindi: 'काम {n}: किसे — टीम से चुनें',
  },
  'delegation.itemDue': {
    english: 'Task {n}: choose a deadline in the future',
    hinglish: 'Kaam {n}: kab tak — aage ka time chuno',
    hindi: 'काम {n}: कब तक — आगे का समय चुनें',
  },
  'delegation.itemProof': {
    english: 'Task {n}: invalid proof type',
    hinglish: 'Kaam {n}: proof galat',
    hindi: 'काम {n}: प्रमाण ग़लत',
  },
  'notify.helpSlipRaised': {
    english: 'New help slip',
    hinglish: 'Help slip aayi',
    hindi: 'नई हेल्प स्लिप आई',
  },
  'notify.newTask': {
    english: 'New task',
    hinglish: 'Naya kaam',
    hindi: 'नया काम',
  },
  'groupTask.givenBy': {
    english: 'Given by {name}',
    hinglish: '{name} ne diya',
    hindi: '{name} ने दिया',
  },
  'groupTask.doer': {
    english: 'Who does it: {name}',
    hinglish: 'Kaun karega: {name}',
    hindi: 'कौन करेगा: {name}',
  },
  'groupTask.getsItDone': {
    english: 'Gets it done: {names}',
    hinglish: 'Karwayega: {names}',
    hindi: 'करवाएगा: {names}',
  },
  'groupTask.due': {
    english: 'Due: {when}',
    hinglish: 'Kab tak: {when}',
    hindi: 'कब तक: {when}',
  },
  'groupTask.noDue': {
    english: 'Due: no date given',
    hinglish: 'Kab tak: date nahi di',
    hindi: 'कब तक: तारीख़ नहीं दी',
  },
  'groupTask.teamTitle': {
    english: 'New task for your team',
    hinglish: 'Team ke liye naya kaam',
    hindi: 'टीम के लिए नया काम',
  },
  'groupTask.soonTitle': {
    english: 'Reminder: task due soon',
    hinglish: 'Yaad dilana: kaam ka time aa raha hai',
    hindi: 'याद दिलाना: काम का समय आ रहा है',
  },
  'groupTask.lateTitle': {
    english: 'Reminder: task is late',
    hinglish: 'Yaad dilana: kaam late hai',
    hindi: 'याद दिलाना: काम देर से है',
  },
  'groupTask.lateBy': {
    english: 'Late by {time}',
    hinglish: '{time} late',
    hindi: '{time} की देरी',
  },
  'groupTask.openTitle': {
    english: 'Reminder: task still open',
    hinglish: 'Yaad dilana: kaam abhi baaki hai',
    hindi: 'याद दिलाना: काम अभी बाकी है',
  },
  'groupTask.openFor': {
    english: 'Open for {time}',
    hinglish: '{time} se khula hai',
    hindi: '{time} से खुला है',
  },
  'common.by': {
    english: 'by {when}',
    hinglish: '{when} tak',
    hindi: '{when} तक',
  },
  'delegation.newDateTitle': {
    english: 'New date',
    hinglish: 'Nayi date',
    hindi: 'नई तारीख़',
  },
  'delegation.nowBy': {
    english: 'now due {when}',
    hinglish: 'ab {when} tak',
    hindi: 'अब {when} तक',
  },
  'work.everyone': {
    english: 'Open to everyone',
    hinglish: 'Sabko dikhe',
    hindi: 'सबको दिखे',
  },
  'delegation.notDelegation': {
    english: 'This is not a delegation',
    hinglish: 'Yeh delegation nahi hai',
    hindi: 'यह सौंपा गया काम नहीं है',
  },
  'delegation.editNotAllowed': {
    english:
      'Only the person who gave the task, a PC or a manager can change or cancel it',
    hinglish:
      'Kaam sirf dene wala, PC ya manager badal / cancel kar sakte hain',
    hindi: 'काम सिर्फ़ देने वाला, PC या मैनेजर बदल या रद्द कर सकते हैं',
  },
  'delegation.nothingToChange': {
    english: 'Nothing to change',
    hinglish: 'Badalne ko kuch nahi',
    hindi: 'बदलने को कुछ नहीं',
  },
  'delegation.emptyTitle': {
    english: 'Enter what needs to be done',
    hinglish: 'Kya karna hai likho',
    hindi: 'क्या करना है लिखें',
  },
  'delegation.badAssignee': {
    english: 'Choose who does it from the team',
    hinglish: 'Kisko — team se chuno',
    hindi: 'किसे — टीम से चुनें',
  },
  'delegation.badProof': {
    english: 'Invalid proof type',
    hinglish: 'Proof galat',
    hindi: 'प्रमाण ग़लत',
  },
  'notify.taskChanged': {
    english: 'Task changed',
    hinglish: 'Kaam badla',
    hindi: 'काम बदला',
  },
  'notify.taskCancelled': {
    english: 'Task cancelled',
    hinglish: 'Kaam cancel',
    hindi: 'काम रद्द',
  },
  'notify.taskMovedAway': {
    english: 'Given to someone else',
    hinglish: 'Kisi aur ko de diya',
    hindi: 'किसी और को दे दिया',
  },
  'overview.othersNotAllowed': {
    english: "Only the owner, a manager or a PC can see someone else's work",
    hinglish: 'Doosre ka kaam sirf owner, manager ya PC dekh sakte hain',
    hindi: 'किसी और का काम सिर्फ़ मालिक, मैनेजर या PC देख सकते हैं',
  },
  'overview.notInTeam': {
    english: 'This person is not in the team',
    hinglish: 'Yeh vyakti team mein nahi hai',
    hindi: 'यह व्यक्ति टीम में नहीं है',
  },
  'remind.title': {
    english: 'Pending work',
    hinglish: 'Kaam baaki hai',
    hindi: 'काम बाक़ी है',
  },
  'remind.intro': {
    english: '{n} of your tasks are past their date:',
    hinglish: 'Aapke {n} kaam ki date nikal gayi:',
    hindi: 'आपके {n} काम की तारीख़ निकल गई:',
  },
  'remind.outro': {
    english: 'Finish them, or tell the PC a new date.',
    hinglish: 'Poora karo, ya PC ko nayi date batao.',
    hindi: 'पूरा करें, या PC को नई तारीख़ बताएँ।',
  },

  // --- help slips ------------------------------------------------------------
  'helpSlip.sayProblem': {
    english: 'Type or say what the problem is',
    hinglish: 'Kya problem hai — likho ya bolo',
    hindi: 'क्या समस्या है — लिखें या बोलें',
  },
  'helpSlip.problemTooLong': {
    english: 'The problem can be up to 1000 characters',
    hinglish: 'Problem 1000 akshar tak',
    hindi: 'समस्या 1000 अक्षर तक',
  },
  'helpSlip.unknownCategory': {
    english: 'This category is not in Rules setup',
    hinglish: 'Yeh category Rules setup mein nahi hai',
    hindi: 'यह श्रेणी Rules setup में नहीं है',
  },
  'helpSlip.pickRecipient': {
    english: 'Choose who it goes to from the team',
    hinglish: 'Kisko jaaye — team se chuno',
    hindi: 'किसे भेजें — टीम से चुनें',
  },
  'task.notYours': {
    english: 'This task is not assigned to you',
    hinglish: 'Yeh kaam aapke paas nahi hai',
    hindi: 'यह काम आपके पास नहीं है',
  },
  'delegation.badForm': {
    english: 'Task {n}: that form was not found',
    hinglish: 'Task {n}: ye form nahi mila',
    hindi: 'काम {n}: यह फ़ॉर्म नहीं मिला',
  },
  'checklist.badForm': {
    english: 'That form was not found',
    hinglish: 'Ye form nahi mila',
    hindi: 'यह फ़ॉर्म नहीं मिला',
  },
  'task.formGone': {
    english: 'The form of this task was deleted. Ask the owner.',
    hinglish: 'Is kaam ka form delete ho gaya. Owner se poocho.',
    hindi: 'इस काम का फ़ॉर्म हटा दिया गया। मालिक से पूछें।',
  },
  'task.formNotOnTask': {
    english: 'This form is not part of this task',
    hinglish: 'Yeh form is kaam ka nahi hai',
    hindi: 'यह फ़ॉर्म इस काम का नहीं है',
  },
  'task.notOpen': {
    english: 'This task is no longer open',
    hinglish: 'Yeh kaam ab khula nahi hai',
    hindi: 'यह काम अब खुला नहीं है',
  },
  'helpSlip.alreadyOpen': {
    english: 'A help slip is already open on this task',
    hinglish: 'Is kaam pe pehle se help slip khuli hai',
    hindi: 'इस काम पर पहले से हेल्प स्लिप खुली है',
  },
  'helpSlip.notFound': {
    english: 'Help slip not found',
    hinglish: 'Help slip nahi mili',
    hindi: 'हेल्प स्लिप नहीं मिली',
  },
  'helpSlip.notYours': {
    english: 'This help slip is not assigned to you',
    hinglish: 'Yeh help slip aapke paas nahi hai',
    hindi: 'यह हेल्प स्लिप आपके पास नहीं है',
  },
  'helpSlip.alreadyAnswered': {
    english: 'This slip has already been answered',
    hinglish: 'Is slip ka jawab ho chuka hai',
    hindi: 'इस स्लिप का जवाब हो चुका है',
  },
  'helpSlip.oldSlip': {
    english: 'This is an older slip — close it with "Resolved"',
    hinglish: 'Purani slip — "Hal ho gaya" se band karo',
    hindi: 'पुरानी स्लिप — "हल हो गया" से बंद करें',
  },
  'helpSlip.pickSolution': {
    english: 'Choose one solution',
    hinglish: 'Ek solution chuno',
    hindi: 'एक समाधान चुनें',
  },
  'helpSlip.writeAnswer': {
    english: 'Write your answer',
    hinglish: 'Apna jawab likho',
    hindi: 'अपना जवाब लिखें',
  },
  'helpSlip.oneSolution': {
    english: 'Write one solution of your own',
    hinglish: 'Apna ek solution likho',
    hindi: 'अपना एक समाधान लिखें',
  },
  'helpSlip.nSolutions': {
    english: 'Write {n} different solutions ({have} so far)',
    hinglish: 'Apne {n} alag-alag solution likho (abhi {have})',
    hindi: 'अपने {n} अलग-अलग समाधान लिखें (अभी {have})',
  },
  'helpSlip.noIdeaOff': {
    english: 'Write your {n} solutions — "No idea" is turned off',
    hinglish: 'Apne {n} solution likho — "pata nahi" band hai',
    hindi: 'अपने {n} समाधान लिखें — "पता नहीं" बंद है',
  },
  'helpSlip.answerChosen': {
    english: 'Answer: Solution {n} — {solution}',
    hinglish: 'Jawab: Sol. {n} — {solution}',
    hindi: 'जवाब: समाधान {n} — {solution}',
  },
  'helpSlip.answerOwn': {
    english: 'Answer: {note}',
    hinglish: 'Jawab: {note}',
    hindi: 'जवाब: {note}',
  },
  'helpSlip.answeredTitle': {
    english: 'Help slip answered',
    hinglish: 'Help slip ka jawab',
    hindi: 'हेल्प स्लिप का जवाब',
  },
  'helpSlip.digestNoIdea': {
    english: 'the doer has no solution — write your answer',
    hinglish: 'doer ko solution nahi pata — apna jawab likho',
    hindi: 'करने वाले को समाधान नहीं पता — अपना जवाब लिखें',
  },
  'helpSlip.digestTitle': {
    english: 'Help slips — {at} digest ({n})',
    hinglish: 'Help slips — {at} ka digest ({n})',
    hindi: 'हेल्प स्लिप — {at} का सारांश ({n})',
  },
  'helpSlip.digestFooter': {
    english: 'Tick one solution in the app — the doer gets your answer.',
    hinglish: 'App mein ek solution pe tick karo — doer ko jawab chala jayega.',
    hindi: 'ऐप में एक समाधान पर टिक करें — करने वाले को जवाब चला जाएगा।',
  },
  'helpSlip.escalatedTitle': {
    english: 'Help slip not answered',
    hinglish: 'Help slip ka jawab nahi aaya',
    hindi: 'हेल्प स्लिप का जवाब नहीं आया',
  },

  // --- sign-up watch (Leadhood's own sales team: stuck sign-ups, daily summary) ---
  'signupWatch.task.popup.title': {
    english: '{business}: setup questions not finished — call and fill them in together',
    hinglish: '{business}: setup ke sawal adhoore — call karke saath mein bharwao',
    hindi: '{business}: सेटअप के सवाल अधूरे — कॉल करके साथ में भरवाएँ',
  },
  'signupWatch.task.popup.where': {
    english: 'Signed up {ago} ago but has not finished the "Leadhood – Your Business" questions.',
    hinglish: '{ago} pehle sign up kiya, par "Leadhood – Aapka Business" ke sawal abhi tak poore nahi kiye.',
    hindi: '{ago} पहले साइन अप किया, पर "Leadhood – आपका बिज़नेस" के सवाल अभी तक पूरे नहीं किए।',
  },
  'signupWatch.task.popup.say': {
    english:
      'Let us answer the business questions together now. It takes 5 minutes, and then your AI salesperson starts replying to your customers your way.',
    hinglish:
      'Chaliye abhi saath mein business ke sawal bhar lete hain. 5 minute lagenge, phir aapka AI salesperson aapke customers ko aapke tareeke se reply karna shuru kar dega.',
    hindi:
      'चलिए अभी साथ में बिज़नेस के सवाल भर लेते हैं। 5 मिनट लगेंगे, फिर आपका AI सेल्सपर्सन आपके ग्राहकों को आपके तरीके से जवाब देना शुरू कर देगा।',
  },
  'signupWatch.task.whatsapp.title': {
    english: '{business}: WhatsApp not connected — call and get the QR scanned',
    hinglish: '{business}: WhatsApp connect nahi hua — call karke QR scan karwao',
    hindi: '{business}: WhatsApp कनेक्ट नहीं हुआ — कॉल करके QR स्कैन करवाएँ',
  },
  'signupWatch.task.whatsapp.where': {
    english: 'Signed up {ago} ago and WhatsApp is still not connected.',
    hinglish: '{ago} pehle sign up kiya, WhatsApp abhi tak connect nahi hua.',
    hindi: '{ago} पहले साइन अप किया, WhatsApp अभी तक कनेक्ट नहीं हुआ।',
  },
  'signupWatch.task.whatsapp.say': {
    english:
      'Open Leadhood on your computer, tap Connect WhatsApp and scan the QR code with WhatsApp on your business phone. It takes 2 minutes, and then the AI salesperson replies to your customers.',
    hinglish:
      'Computer par Leadhood kholiye, Connect WhatsApp dabaiye aur business wale phone ke WhatsApp se QR code scan kariye. 2 minute lagenge, phir AI salesperson aapke customers ko reply karega.',
    hindi:
      'कंप्यूटर पर Leadhood खोलिए, Connect WhatsApp दबाइए और बिज़नेस वाले फ़ोन के WhatsApp से QR कोड स्कैन कीजिए। 2 मिनट लगेंगे, फिर AI सेल्सपर्सन आपके ग्राहकों को जवाब देगा।',
  },
  'signupWatch.task.products.title': {
    english: '{business}: 0 products — ask for the catalogue PDF',
    hinglish: '{business}: Products 0 — catalogue PDF mangwao',
    hindi: '{business}: प्रोडक्ट 0 — कैटलॉग PDF मँगवाएँ',
  },
  'signupWatch.task.products.where': {
    english: 'Signed up {ago} ago and no product is added yet.',
    hinglish: '{ago} pehle sign up kiya, abhi tak ek bhi product nahi daala.',
    hindi: '{ago} पहले साइन अप किया, अभी तक एक भी प्रोडक्ट नहीं डाला।',
  },
  'signupWatch.task.products.say': {
    english:
      'Send your catalogue PDF, Excel sheet or product photos on WhatsApp and we will add them for you. The AI salesperson needs your products to share rates and photos with customers.',
    hinglish:
      'Apna catalogue PDF, Excel sheet ya product ki photos WhatsApp par bhej dijiye, hum daal denge. AI salesperson ko customers ko rate aur photo bhejne ke liye aapke products chahiye.',
    hindi:
      'अपना कैटलॉग PDF, Excel शीट या प्रोडक्ट की फ़ोटो WhatsApp पर भेज दीजिए, हम डाल देंगे। AI सेल्सपर्सन को ग्राहकों को रेट और फ़ोटो भेजने के लिए आपके प्रोडक्ट चाहिए।',
  },
  'signupWatch.task.trial_end.title': {
    english: '{business}: trial ends in {left} — call to choose a plan',
    hinglish: '{business}: trial {left} mein khatam — call karke plan chunwao',
    hindi: '{business}: ट्रायल {left} में खत्म — कॉल करके प्लान चुनवाएँ',
  },
  'signupWatch.task.trial_end.where': {
    english: 'The free trial ends on {date} and no plan is paid yet.',
    hinglish: 'Free trial {date} ko khatam ho raha hai aur abhi tak koi plan paid nahi hai.',
    hindi: 'फ़्री ट्रायल {date} को खत्म हो रहा है और अभी तक कोई प्लान नहीं लिया।',
  },
  'signupWatch.task.trial_end.say': {
    english:
      'Your free trial ends on {date}. Tell us what you liked, and we will help you choose a plan so your AI salesperson keeps working without a break.',
    hinglish:
      'Aapka free trial {date} ko khatam ho raha hai. Bataiye kya achha laga, hum plan chunne mein madad karenge taaki aapka AI salesperson bina ruke kaam karta rahe.',
    hindi:
      'आपका फ़्री ट्रायल {date} को खत्म हो रहा है। बताइए क्या अच्छा लगा, हम प्लान चुनने में मदद करेंगे ताकि आपका AI सेल्सपर्सन बिना रुके काम करता रहे।',
  },
  'signupWatch.task.body': {
    english: '{where}\n\nWhat to say on the call: "{say}"\n\nSetup so far: {progress}',
    hinglish: '{where}\n\nCall par kya bolna hai: "{say}"\n\nAb tak setup: {progress}',
    hindi: '{where}\n\nकॉल पर क्या बोलना है: "{say}"\n\nअब तक सेटअप: {progress}',
  },
  'signupWatch.progress.popupDone': {
    english: 'Pop-up done',
    hinglish: 'Pop-up ho gaya',
    hindi: 'पॉप-अप हो गया',
  },
  'signupWatch.progress.popupOpen': {
    english: 'Pop-up not finished',
    hinglish: 'Pop-up adhoora',
    hindi: 'पॉप-अप अधूरा',
  },
  'signupWatch.progress.whatsappOn': {
    english: 'WhatsApp connected',
    hinglish: 'WhatsApp connect hai',
    hindi: 'WhatsApp कनेक्ट है',
  },
  'signupWatch.progress.whatsappOff': {
    english: 'WhatsApp not connected',
    hinglish: 'WhatsApp connect nahi',
    hindi: 'WhatsApp कनेक्ट नहीं',
  },
  'signupWatch.progress.products': {
    english: 'Products: {n}',
    hinglish: 'Products: {n}',
    hindi: 'प्रोडक्ट: {n}',
  },
  'signupWatch.summary.title': {
    english: '*Leadhood sign-ups — {date}*',
    hinglish: '*Leadhood sign-ups — {date}*',
    hindi: '*Leadhood साइन-अप — {date}*',
  },
  'signupWatch.summary.counts': {
    english: 'New sign-ups: {n}\nFinished the pop-up: {popup}\nWhatsApp connected: {whatsapp}\nProducts added: {products}',
    hinglish: 'Naye sign-ups: {n}\nPop-up poora kiya: {popup}\nWhatsApp connect kiya: {whatsapp}\nProducts daale: {products}',
    hindi: 'नए साइन-अप: {n}\nपॉप-अप पूरा किया: {popup}\nWhatsApp कनेक्ट किया: {whatsapp}\nप्रोडक्ट डाले: {products}',
  },
  'signupWatch.summary.stuck': {
    english:
      'Stuck now:\n• Pop-up not finished: {popup}\n• WhatsApp not connected: {whatsapp}\n• No products: {products}\n• Trial ending, not paid: {trial}',
    hinglish:
      'Abhi atke hue:\n• Pop-up adhoora: {popup}\n• WhatsApp connect nahi: {whatsapp}\n• Products nahi: {products}\n• Trial khatam hone wala, paid nahi: {trial}',
    hindi:
      'अभी अटके हुए:\n• पॉप-अप अधूरा: {popup}\n• WhatsApp कनेक्ट नहीं: {whatsapp}\n• प्रोडक्ट नहीं: {products}\n• ट्रायल खत्म होने वाला, प्लान नहीं लिया: {trial}',
  },
  'signupWatch.summary.noneStuck': {
    english: 'Nobody is stuck right now.',
    hinglish: 'Abhi koi atka hua nahi hai.',
    hindi: 'अभी कोई अटका हुआ नहीं है।',
  },

  // --- scoreboard ------------------------------------------------------------
  'score.teamNotAllowed': {
    english: 'The team scoreboard is for the owner, PCs and managers',
    hinglish: 'Team scoreboard owner / PC / manager ke liye hai',
    hindi: 'टीम स्कोरबोर्ड मालिक, PC और मैनेजर के लिए है',
  },
  'score.badPercent': {
    english: 'Enter a percentage between 0 and 100',
    hinglish: '% 0 se 100 ke beech likho',
    hindi: '% 0 से 100 के बीच लिखें',
  },
  'score.commitmentEmpty': {
    english: 'Enter at least one target (% not done or % late)',
    hinglish: 'Kam se kam ek vaada likho (% nahi hua ya % late)',
    hindi: 'कम से कम एक लक्ष्य लिखें (% नहीं हुआ या % देर से)',
  },
  'score.otherNotAllowed': {
    english: "Only the owner or a PC can change someone else's target",
    hinglish: 'Dusre ka vaada sirf owner / PC badal sakte hain',
    hindi: 'किसी और का लक्ष्य सिर्फ़ मालिक या PC बदल सकते हैं',
  },
  'team.notMember': {
    english: 'This person is not in the team',
    hinglish: 'Yeh banda team mein nahi hai',
    hindi: 'यह व्यक्ति टीम में नहीं है',
  },
  'score.locked': {
    english: 'This target is signed — only the owner or a PC can change it now',
    hinglish: 'Vaada sign ho chuka hai — ab sirf owner / PC badal sakte hain',
    hindi: 'लक्ष्य पर साइन हो चुका है — अब सिर्फ़ मालिक या PC बदल सकते हैं',
  },
  'score.reasonRequired': {
    english: 'Enter the reason for the change',
    hinglish: 'Badalne ki wajah likho',
    hindi: 'बदलने की वजह लिखें',
  },

  // --- alerts and digests ----------------------------------------------------
  'alert.unassigned': {
    english: 'not assigned to anyone',
    hinglish: 'kisi ko nahi diya',
    hindi: 'किसी को नहीं दिया',
  },
  'alert.lateBy': {
    english: '{late} late',
    hinglish: '{late} late',
    hindi: '{late} देर',
  },
  'alert.reassign': {
    english: 'Reassign?',
    hinglish: 'Reassign karein?',
    hindi: 'किसी और को दें?',
  },
  'alert.oneLate': {
    english: 'Task is late',
    hinglish: 'Kaam late hai',
    hindi: 'काम देर से है',
  },
  'alert.manyLate': {
    english: '{n} tasks are late',
    hinglish: '{n} kaam late hain',
    hindi: '{n} काम देर से हैं',
  },
  'alert.helpSlipUnanswered': {
    english: 'Help slip unanswered for {time}',
    hinglish: 'Help slip {time} se bina jawab',
    hindi: 'हेल्प स्लिप {time} से बिना जवाब',
  },
  'digest.morningTitle': {
    english: "Today's work",
    hinglish: 'Aaj ka kaam',
    hindi: 'आज का काम',
  },
  'digest.morningText': {
    english: '{n} tasks today, {late} late. First: {first}',
    hinglish: 'Aaj {n} kaam, {late} late. Pehle: {first}',
    hindi: 'आज {n} काम, {late} देर से। पहले: {first}',
  },
  'digest.eveningTitle': {
    english: 'Daily summary',
    hinglish: 'Din ka summary',
    hindi: 'दिन का सारांश',
  },
  'digest.eveningDone': {
    english: '{done} tasks done today. {late} late right now',
    hinglish: 'Aaj {done} kaam hue. Abhi {late} late',
    hindi: 'आज {done} काम हुए। अभी {late} देर से',
  },
  'digest.eveningBusiest': {
    english: ', most at {step} ({n})',
    hinglish: ', sabse zyada {step} pe ({n})',
    hindi: ', सबसे ज़्यादा {step} पर ({n})',
  },
  'digest.eveningBlocked': {
    english: '. Blocked (help slips): {n}.',
    hinglish: '. Atke (help slip): {n}.',
    hindi: '। रुके हुए (हेल्प स्लिप): {n}।',
  },

  // --- work ------------------------------------------------------------------
  'task.chainNotFound': {
    english: "This task's process was not found",
    hinglish: 'Is kaam ki chain nahi mili',
    hindi: 'इस काम की प्रक्रिया नहीं मिली',
  },
  'task.stepGone': {
    english: "This task's step no longer exists",
    hinglish: 'Is kaam ka step ab nahi hai',
    hindi: 'इस काम का चरण अब नहीं है',
  },

  // --- board and journey -----------------------------------------------------
  'board.itemNotFound': {
    english: 'Item not found',
    hinglish: 'Nahi mila',
    hindi: 'नहीं मिला',
  },
  'board.goLive': {
    english: 'Started in the app',
    hinglish: 'App shuru hua',
    hindi: 'ऐप शुरू हुआ',
  },
  'board.beforeGoLiveUpTo': {
    english: 'Work up to {step} before this is in the forms',
    hinglish: 'Isse pehle {step} tak ka kaam forms mein hai',
    hindi: 'इससे पहले {step} तक का काम फ़ॉर्म में है',
  },
  'board.beforeGoLive': {
    english: 'Earlier work is in the forms',
    hinglish: 'Isse pehle ka kaam forms mein hai',
    hindi: 'इससे पहले का काम फ़ॉर्म में है',
  },
  'board.notNeeded': {
    english: 'Not needed',
    hinglish: 'Zarurat nahi',
    hindi: 'ज़रूरत नहीं',
  },
  'board.itemArrived': {
    english: '{item} arrived',
    hinglish: '{item} aaya',
    hindi: '{item} आया',
  },
  'board.started': {
    english: 'Started',
    hinglish: 'Shuru hua',
    hindi: 'शुरू हुआ',
  },
  'board.noDeadline': {
    english: 'No deadline',
    hinglish: 'Koi deadline nahi',
    hindi: 'कोई समय सीमा नहीं',
  },
  'board.withinFromStart': {
    english: 'within {span} of the start',
    hinglish: 'Shuru se {span} tak',
    hindi: 'शुरू से {span} तक',
  },
  'board.after': {
    english: '{span} after {step}',
    hinglish: '{step} ke {span} baad',
    hindi: '{step} के {span} बाद',
  },
  'board.notAllowed': {
    english: 'The board is for the owner and PCs only',
    hinglish: 'Board sirf owner / PC ke liye hai',
    hindi: 'बोर्ड सिर्फ़ मालिक और PC के लिए है',
  },

  // --- controller ------------------------------------------------------------
  'goLive.badStaleDays': {
    english: 'staleDays must be between 1 and 3650',
    hinglish: 'staleDays 1 se 3650 ke beech',
    hindi: 'staleDays 1 से 3650 के बीच',
  },
  'helpSlip.useNewSlip': {
    english: 'Send a Help Slip with {n} solutions',
    hinglish: 'Help Slip mein {n} solution ke saath bhejo',
    hindi: 'हेल्प स्लिप में {n} समाधान के साथ भेजें',
  },

  // --- engine ----------------------------------------------------------------
  'nr.pickReason': {
    english: 'Choose why it is not needed',
    hinglish: 'Kyun zarurat nahi — reason chuno',
    hindi: 'ज़रूरत क्यों नहीं — कारण चुनें',
  },
  'nr.pcSaidRequired': {
    english: 'The PC marked this step as required — fill the form',
    hinglish: 'PC ne yeh step zaroori bataya hai — form bharo',
    hindi: 'PC ने यह चरण ज़रूरी बताया है — फ़ॉर्म भरें',
  },
  'nr.alreadyPending': {
    english: "This is already waiting for the PC's OK",
    hinglish: 'Yeh pehle se PC ke OK ke liye gaya hai',
    hindi: 'यह पहले से PC की मंज़ूरी के लिए गया है',
  },
  'nr.off': {
    english: '"Not required" is turned off for this step',
    hinglish: 'Is step pe "Not required" band hai',
    hindi: 'इस चरण पर "ज़रूरी नहीं" बंद है',
  },
  'nr.onlyPc': {
    english: 'Only a PC can approve "Not required"',
    hinglish: 'Not required ka OK sirf PC de sakte hain',
    hindi: '"ज़रूरी नहीं" की मंज़ूरी सिर्फ़ PC दे सकते हैं',
  },
  'nr.nonePending': {
    english: 'Nothing is waiting for "Not required" on this task',
    hinglish: 'Is kaam pe koi Not required baaki nahi',
    hindi: 'इस काम पर कोई "ज़रूरी नहीं" बाक़ी नहीं',
  },
  'engine.pickBlockReason': {
    english: 'Choose what is blocking it',
    hinglish: 'Kya atka hai — reason chuno',
    hindi: 'क्या रुका है — कारण चुनें',
  },
  'hold.pickReason': {
    english: 'Pick a hold reason',
    hinglish: 'Hold ki wajah chuno',
    hindi: 'होल्ड की वजह चुनें',
  },
  'hold.noteRequired': {
    english: 'Write a note for this reason',
    hinglish: 'Is wajah ke saath note likho',
    hindi: 'इस वजह के साथ नोट लिखें',
  },
  'hold.notAllowed': {
    english: "You can't hold or release with this reason",
    hinglish: 'Is wajah se aap hold / release nahi kar sakte',
    hindi: 'इस वजह से आप होल्ड / रिलीज़ नहीं कर सकते',
  },
  'hold.notHeld': {
    english: 'This task is not on hold',
    hinglish: 'Yeh kaam hold par nahi hai',
    hindi: 'यह काम होल्ड पर नहीं है',
  },
  'hold.badUntil': {
    english: 'Pick a date from today on',
    hinglish: 'Aaj ya aage ki date chuno',
    hindi: 'आज या आगे की तारीख चुनें',
  },
  'hold.onlyFms': {
    english: 'Only chain steps can be put on hold',
    hinglish: 'Sirf chain ke steps hold ho sakte hain',
    hindi: 'सिर्फ़ चेन के स्टेप होल्ड हो सकते हैं',
  },
  'hold.heldTitle': {
    english: 'On hold',
    hinglish: 'Hold par',
    hindi: 'होल्ड पर',
  },
  'hold.releasedTitle': {
    english: 'Back to work',
    hinglish: 'Kaam wapas chalu',
    hindi: 'काम फिर शुरू',
  },
  'hold.reminderTitle': {
    english: 'Still on hold',
    hinglish: 'Abhi bhi hold par',
    hindi: 'अभी भी होल्ड पर',
  },
  'engine.alreadyBlocked': {
    english: 'This task is already blocked',
    hinglish: 'Yeh kaam pehle se atka hua hai',
    hindi: 'यह काम पहले से रुका हुआ है',
  },
  'engine.reassignNotAllowed': {
    english: 'Only the owner, an admin or a manager can reassign tasks',
    hinglish: 'Kaam sirf owner / admin / manager de sakte hain',
    hindi: 'काम सिर्फ़ मालिक, एडमिन या मैनेजर दे सकते हैं',
  },
  'task.notTheirs': {
    english: 'This task is not theirs',
    hinglish: 'Yeh kaam unka nahi hai',
    hindi: 'यह काम उनका नहीं है',
  },
  'engine.bulkTooMany': {
    english: 'At most {n} tasks at a time',
    hinglish: 'Ek baar mein zyada se zyada {n} task',
    hindi: 'एक बार में ज़्यादा से ज़्यादा {n} काम',
  },
  'engine.pickPerson': {
    english: 'Choose who gets it',
    hinglish: 'Kisko dena hai — banda chuno',
    hindi: 'किसे देना है — व्यक्ति चुनें',
  },
  'task.chainNotRunning': {
    english: "This task's process is not running",
    hinglish: 'Is kaam ki chain chal nahi rahi',
    hindi: 'इस काम की प्रक्रिया नहीं चल रही',
  },
  'engine.entryChangedKept': {
    english:
      'Entry changed, but the next task had already started — route kept',
    hinglish: 'Entry badli, par agla kaam shuru ho chuka — rasta wahi raha',
    hindi: 'एंट्री बदली, पर अगला काम शुरू हो चुका — रास्ता वही रहा',
  },
  'engine.entryChangedRerouted': {
    english: 'Entry changed — route worked out again',
    hinglish: 'Entry badli — rasta dobara tay hua',
    hindi: 'एंट्री बदली — रास्ता दोबारा तय हुआ',
  },
  'engine.laterFormFilled': {
    english: 'A later form was filled',
    hinglish: 'Aage ka form bhara gaya',
    hindi: 'आगे का फ़ॉर्म भरा गया',
  },
  'engine.verifyNeedsStep': {
    english: 'Saved. Nothing to verify yet: "{step}" is not done',
    hinglish:
      'Save ho gaya. Abhi verify karne ko kuch nahi: "{step}" abhi hua nahi',
    hindi: 'सेव हो गया। अभी जाँचने को कुछ नहीं: "{step}" अभी हुआ नहीं',
  },
  'engine.verifyNotSkipped': {
    english:
      'Saved. The item stays at "{step}": a verify step is never skipped by filling a later form',
    hinglish:
      'Save ho gaya. Item "{step}" par hi rahega: verify step aage ka form bharne se skip nahi hota',
    hindi:
      'सेव हो गया। आइटम "{step}" पर ही रहेगा: जाँच वाला स्टेप आगे का फ़ॉर्म भरने से नहीं छूटता',
  },
  'engine.gateWaiting': {
    english: 'Entry saved; the step stays open until: {what}',
    hinglish: 'Entry save hui; step tab tak khula rahega jab tak: {what}',
    hindi: 'एंट्री सेव हुई; चरण तब तक खुला रहेगा जब तक: {what}',
  },
  'engine.noNextStep': {
    english: 'Next step not decided — the rules have no default',
    hinglish: 'Agla step tay nahi hua — rules mein default nahi hai',
    hindi: 'अगला चरण तय नहीं हुआ — नियमों में डिफ़ॉल्ट नहीं है',
  },
  'engine.rulesLoop': {
    english: 'The rules looped back',
    hinglish: 'Rules ghoom ke wapas aa gaye',
    hindi: 'नियम घूमकर वापस आ गए',
  },
  'engine.stepMissing': {
    english: 'Step "{step}" not found',
    hinglish: '"{step}" step nahi mila',
    hindi: '"{step}" चरण नहीं मिला',
  },
  'engine.stepOff': {
    english: 'Step is turned off',
    hinglish: 'Step band hai',
    hindi: 'चरण बंद है',
  },
  'engine.within': {
    english: 'within {span}',
    hinglish: '{span} mein',
    hindi: '{span} में',
  },
  'engine.taskMovedOn': {
    english: 'The task moved on',
    hinglish: 'Kaam aage badh gaya',
    hindi: 'काम आगे बढ़ गया',
  },
  'nr.needsOkTitle': {
    english: 'Not required — your OK is needed',
    hinglish: 'Not required — aapka OK chahiye',
    hindi: 'ज़रूरी नहीं — आपकी मंज़ूरी चाहिए',
  },
  'nr.chainWaiting': {
    english: 'the process is waiting',
    hinglish: 'chain ruki hai',
    hindi: 'प्रक्रिया रुकी है',
  },
  'nr.autoApproved': {
    english: 'No answer in time — approved automatically',
    hinglish: 'Time par jawab nahi — apne aap OK',
    hindi: 'समय पर जवाब नहीं — अपने आप मंज़ूर',
  },
  'nr.approvedTitle': {
    english: 'Not required — approved',
    hinglish: 'Not required — OK ho gaya',
    hindi: 'ज़रूरी नहीं — मंज़ूर',
  },
  'nr.rejectedTitle': {
    english: 'Not required — rejected',
    hinglish: 'Not required — mana',
    hindi: 'ज़रूरी नहीं — नामंज़ूर',
  },
  'nr.mustDo': {
    english: '{task} has to be done',
    hinglish: '{task} karna hai',
    hindi: '{task} करना है',
  },
  'nr.unanswered': {
    english: 'Not required unanswered for {time}',
    hinglish: 'Not required {time} se bina jawab',
    hindi: 'ज़रूरी नहीं — {time} से बिना जवाब',
  },
  'engine.helpNeeded': {
    english: 'Help needed',
    hinglish: 'Help chahiye',
    hindi: 'मदद चाहिए',
  },
  'engine.etaDays': {
    english: 'within {n} days once material arrives',
    hinglish: 'maal mile to {n} din mein',
    hindi: 'सामान मिलने पर {n} दिन में',
  },
  'engine.assignedToYou': {
    english: 'Task assigned to you',
    hinglish: 'Kaam aapko diya gaya',
    hindi: 'काम आपको दिया गया',
  },
  'engine.helpArrived': {
    english: 'Help arrived',
    hinglish: 'Help mil gayi',
    hindi: 'मदद मिल गई',
  },
  'engine.startNow': {
    english: 'you can start now',
    hinglish: 'ab kaam shuru karo',
    hindi: 'अब काम शुरू करें',
  },
  'engine.entryDeleted': {
    english: 'Form entry deleted',
    hinglish: 'Form ki entry hatayi gayi',
    hindi: 'फ़ॉर्म की एंट्री हटाई गई',
  },
  'engine.badEta': {
    english: 'Days must be 0 to 60',
    hinglish: 'Kitne din — 0 se 60',
    hindi: 'कितने दिन — 0 से 60',
  },
  'engine.noStartForm': {
    english: 'The process start form is not set',
    hinglish: 'Process ka start form set nahi hai',
    hindi: 'प्रक्रिया का शुरुआती फ़ॉर्म सेट नहीं है',
  },

  // --- templates (chain setup) -----------------------------------------------
  'template.badKey': {
    english:
      'Step key: lowercase English letters, numbers and _ (e.g. fiber_alaska)',
    hinglish:
      'Step key: chhote angrezi akshar, number aur _ (jaise fiber_alaska)',
    hindi: 'चरण key: छोटे अंग्रेज़ी अक्षर, नंबर और _ (जैसे fiber_alaska)',
  },
  'template.stepNameRequired': {
    english: 'The step needs a name',
    hinglish: 'Step ka naam chahiye',
    hindi: 'चरण का नाम चाहिए',
  },
  'template.badSla': {
    english: 'Time must be between 0 and 365 days',
    hinglish: 'Time 0 se 365 din ke beech',
    hindi: 'समय 0 से 365 दिन के बीच',
  },
  'template.badSlaFrom': {
    english: 'Invalid "count time from"',
    hinglish: 'Galat "kab se gine"',
    hindi: 'ग़लत "कब से गिनें"',
  },
  'template.rulesNotList': {
    english: 'Rules must be a list',
    hinglish: 'Rules list honi chahiye',
    hindi: 'नियम सूची होनी चाहिए',
  },
  'template.fixedOnePerson': {
    english: '"Always the same person" allows only one person',
    hinglish: '"Hamesha ek hi ko" mein sirf ek banda chuno',
    hindi: '"हमेशा एक ही को" में सिर्फ़ एक व्यक्ति चुनें',
  },
  'template.pickAnchor': {
    english: 'Choose the step the time counts from',
    hinglish: 'Kis step ke baad se time gine, woh step chuno',
    hindi: 'किस चरण के बाद से समय गिनें, वह चरण चुनें',
  },
  'template.nameRequired': {
    english: 'A name is required',
    hinglish: 'Naam chahiye',
    hindi: 'नाम चाहिए',
  },
  'template.keyAndName': {
    english: 'The step needs a key and a name',
    hinglish: 'Step ka key aur naam chahiye',
    hindi: 'चरण का key और नाम चाहिए',
  },
  'template.sendAllSteps': {
    english: 'Send all steps, in the new order',
    hinglish: 'Saare steps bhejo, naye kram mein',
    hindi: 'सारे चरण भेजें, नए क्रम में',
  },
  'template.seedExists': {
    english: 'The production process already exists — change it in Settings',
    hinglish: 'Production process pehle se bana hai — Settings mein badlo',
    hindi: 'प्रोडक्शन प्रक्रिया पहले से बनी है — Settings में बदलें',
  },
  'template.deleteActive': {
    english: 'Switch the chain off before deleting it',
    hinglish: 'Delete karne se pehle chain band karo',
    hindi: 'हटाने से पहले चेन बंद करें',
  },
  'template.deleteRunning': {
    english:
      '{n} items are still running in this chain — let them finish or stop them first',
    hinglish:
      'Is chain mein abhi {n} chal rahe hain — pehle unhe khatam ya band karo',
    hindi: 'इस चेन में अभी {n} चल रहे हैं — पहले उन्हें पूरा या बंद करें',
  },
  'template.nameTaken': {
    english: 'A chain named "{name}" already exists',
    hinglish: '"{name}" naam ki chain pehle se hai',
    hindi: '"{name}" नाम की चेन पहले से है',
  },
  'group.notFound': {
    english: 'Group not found',
    hinglish: 'Group nahi mila',
    hindi: 'ग्रुप नहीं मिला',
  },
  'group.nameRequired': {
    english: 'Give the group a name',
    hinglish: 'Group ka naam do',
    hindi: 'ग्रुप का नाम दें',
  },
  'group.nameTooLong': {
    english: 'Group name can be at most 80 letters',
    hinglish: 'Group ka naam 80 akshar tak ho sakta hai',
    hindi: 'ग्रुप का नाम 80 अक्षर तक हो सकता है',
  },
  'group.nameTaken': {
    english: 'A group named "{name}" is already here',
    hinglish: '"{name}" naam ka group yahan pehle se hai',
    hindi: '"{name}" नाम का ग्रुप यहाँ पहले से है',
  },
  'group.parentLoop': {
    english: 'A group cannot sit inside itself or its own sub-group',
    hinglish: 'Group apne andar ya apne sub-group ke andar nahi ja sakta',
    hindi: 'ग्रुप अपने अंदर या अपने सब-ग्रुप के अंदर नहीं जा सकता',
  },
  'group.badColor': {
    english: 'Unknown colour',
    hinglish: 'Galat rang',
    hindi: 'गलत रंग',
  },
  'group.badOrder': {
    english: 'Order must be a number',
    hinglish: 'Order number hona chahiye',
    hindi: 'क्रम संख्या होनी चाहिए',
  },
  'group.idsNotList': {
    english: 'Groups must be a list',
    hinglish: 'Groups ek list honi chahiye',
    hindi: 'ग्रुप एक सूची होनी चाहिए',
  },
  'group.unknownIds': {
    english: 'These groups do not exist: {list}',
    hinglish: 'Ye groups nahi hain: {list}',
    hindi: 'ये ग्रुप नहीं हैं: {list}',
  },
  'template.formsMissing': {
    english: 'These forms were not found: {list}',
    hinglish: 'Yeh form nahi mile: {list}',
    hindi: 'ये फ़ॉर्म नहीं मिले: {list}',
  },
  'template.peopleMissing': {
    english: 'These people are not in the team: {list}',
    hinglish: 'Yeh log team mein nahi hain: {list}',
    hindi: 'ये लोग टीम में नहीं हैं: {list}',
  },
  'template.anchorMissing': {
    english: 'time counts from step "{step}", which does not exist',
    hinglish: 'time "{step}" step se gina hai, woh step nahi hai',
    hindi: 'समय "{step}" चरण से गिना है, वह चरण नहीं है',
  },
  'common.list': {
    english: '{list}',
    hinglish: '{list}',
    hindi: '{list}',
  },
  'template.stepExists': {
    english: 'A step named "{key}" already exists',
    hinglish: '"{key}" naam ka step pehle se hai',
    hindi: '"{key}" नाम का चरण पहले से है',
  },
  'template.stepHasOpenTasks': {
    english:
      '"{step}" has {n} open tasks. Choose the step they should move to, then delete.',
    hinglish:
      '"{step}" pe {n} kaam khule hain. Pehle chuno ye kaam kis step pe jaayein, phir delete karo.',
    hindi:
      '"{step}" पर {n} काम खुले हैं। पहले चुनें ये काम किस चरण पर जाएँ, फिर हटाएँ।',
  },
  'template.moveTargetMissing': {
    english: 'Choose another step of this chain to move the tasks to',
    hinglish: 'Kaam bhejne ke liye isi chain ka doosra step chuno',
    hindi: 'काम भेजने के लिए इसी श्रृंखला का दूसरा चरण चुनें',
  },
  'template.stepStillExists': {
    english: 'Step "{key}" still exists — its tasks are not lost',
    hinglish: 'Step "{key}" abhi bhi hai — uske kaam khoye nahi hain',
    hindi: 'चरण "{key}" अभी भी है — उसके काम खोए नहीं हैं',
  },
  'template.stepInUse': {
    english:
      'First remove "{step}" from these steps: {list}. Or turn the step off (inactive).',
    hinglish:
      'Pehle in steps se "{step}" hatao: {list}. Ya step ko band (inactive) kar do.',
    hindi:
      'पहले इन चरणों से "{step}" हटाएँ: {list}। या चरण को बंद (inactive) कर दें।',
  },
  'rules.pickNext': {
    english: 'Rule {n}: choose the next step',
    hinglish: 'Rule {n}: agla step chuno',
    hindi: 'नियम {n}: अगला चरण चुनें',
  },
  'rules.unknownStep': {
    english: 'Rule {n}: there is no step named "{step}"',
    hinglish: 'Rule {n}: "{step}" naam ka step nahi hai',
    hindi: 'नियम {n}: "{step}" नाम का चरण नहीं है',
  },
  'rules.afterDefault': {
    english: 'Rule {n}: never runs after the default rule ({d})',
    hinglish: 'Rule {n}: default rule ({d}) ke baad kabhi nahi chalega',
    hindi: 'नियम {n}: डिफ़ॉल्ट नियम ({d}) के बाद कभी नहीं चलेगा',
  },
  'rules.foreignForm': {
    english: 'Rule {n}: this form is not linked to this step',
    hinglish: 'Rule {n}: yeh form is step se juda nahi hai',
    hindi: 'नियम {n}: यह फ़ॉर्म इस चरण से जुड़ा नहीं है',
  },
  'rules.pickCondition': {
    english: 'Rule {n}: choose a form or a question',
    hinglish: 'Rule {n}: form ya sawaal chuno',
    hindi: 'नियम {n}: फ़ॉर्म या सवाल चुनें',
  },

  // --- WhatsApp replies ------------------------------------------------------
  'wa.formatHint': {
    english:
      "Didn't understand. Write like this: 2 DONE (with photo) · 3 DONE 450 · HELP 4 problem · WRONG 2 · LIST",
    hinglish:
      'Samajh nahi aaya. Aise likho: 2 DONE (photo saath) · 3 DONE 450 · HELP 4 problem · GALAT 2 · LIST',
    hindi:
      'समझ नहीं आया। ऐसे लिखें: 2 DONE (फ़ोटो साथ) · 3 DONE 450 · HELP 4 समस्या · GALAT 2 · LIST',
  },
  'wa.photoKept': {
    english: 'Photo received — send the number + DONE within {min} min',
    hinglish: 'Photo mil gayi — {min} min ke andar number + DONE bhejo',
    hindi: 'फ़ोटो मिल गई — {min} मिनट के अंदर नंबर + DONE भेजें',
  },
  'wa.photoFailed': {
    english: 'The photo did not download — please send it again',
    hinglish: 'Photo download nahi hui — dobara bhejo',
    hindi: 'फ़ोटो डाउनलोड नहीं हुई — दोबारा भेजें',
  },
  'wa.notInList': {
    english: '{n} is not in your list — send LIST',
    hinglish: 'List mein {n} nahi hai — LIST bhejo',
    hindi: 'सूची में {n} नहीं है — LIST भेजें',
  },
  'wa.notYours': {
    english: 'this task is not assigned to you',
    hinglish: 'yeh kaam aapke paas nahi',
    hindi: 'यह काम आपके पास नहीं',
  },
  'wa.alreadyDone': {
    english: 'this is already done',
    hinglish: 'yeh pehle hi ho chuka',
    hindi: 'यह पहले ही हो चुका',
  },
  'wa.needsForm': {
    english: 'fill the form: {link}',
    hinglish: 'form bharna hai: {link}',
    hindi: 'फ़ॉर्म भरना है: {link}',
  },
  'wa.done': {
    english: 'done',
    hinglish: 'ho gaya',
    hindi: 'हो गया',
  },
  'wa.needsPhoto': {
    english: 'photo needed: send "{n} DONE" with a photo',
    hinglish: 'photo chahiye: photo ke saath "{n} DONE" bhejo',
    hindi: 'फ़ोटो चाहिए: फ़ोटो के साथ "{n} DONE" भेजें',
  },
  'wa.needsNumber': {
    english: 'number needed: e.g. "{n} DONE 450"',
    hinglish: 'number chahiye: jaise "{n} DONE 450"',
    hindi: 'नंबर चाहिए: जैसे "{n} DONE 450"',
  },
  'wa.failed': {
    english: 'not done: {why}',
    hinglish: 'nahi hua: {why}',
    hindi: 'नहीं हुआ: {why}',
  },
  'wa.nothingToUndo': {
    english:
      'Nothing to undo — a task done on WhatsApp can be undone only within {min} min',
    hinglish:
      'Wapas karne ko kuch nahi — WhatsApp se kiya kaam {min} min tak hi wapas hota hai',
    hindi:
      'वापस करने को कुछ नहीं — WhatsApp से किया काम {min} मिनट तक ही वापस होता है',
  },
  'wa.cannotUndo': {
    english: 'This task can no longer be undone',
    hinglish: 'Yeh kaam ab wapas nahi ho sakta',
    hindi: 'यह काम अब वापस नहीं हो सकता',
  },
  'wa.wrongDoneNote': {
    english: 'Marked done by mistake on WhatsApp',
    hinglish: 'WhatsApp se galat Done',
    hindi: 'WhatsApp से ग़लत Done',
  },
  'wa.reopened': {
    english: 'reopened',
    hinglish: 'wapas khula',
    hindi: 'फिर से खुला',
  },
  'wa.questionSent': {
    english: 'Question sent{task}. The answer will come here.',
    hinglish: 'Sawaal bhej diya{task}. Jawab yahin milega.',
    hindi: 'सवाल भेज दिया{task}। जवाब यहीं मिलेगा।',
  },
  'wa.questionWrite': {
    english:
      'Write your question: Q + task number + question, e.g. "Q 2 what size?" (no number = to the office)',
    hinglish:
      'Sawaal likho: Q + kaam number + sawaal, jaise "Q 2 kis size ka?" (number nahi = office se)',
    hindi:
      'सवाल लिखें: Q + काम नंबर + सवाल, जैसे "Q 2 किस साइज़ का?" (नंबर नहीं = ऑफ़िस से)',
  },
  'wa.questionUseApp': {
    english: 'Please ask this one in the app or on the website',
    hinglish: 'Ye sawaal app ya website se poochho',
    hindi: 'यह सवाल ऐप या वेबसाइट से पूछें',
  },
  'wa.helpWhich': {
    english: 'Which task? Write HELP + number, e.g. "HELP 2 material ran out"',
    hinglish: 'Kis kaam pe? HELP + number likho, jaise "HELP 2 maal khatam"',
    hindi: 'किस काम पर? HELP + नंबर लिखें, जैसे "HELP 2 सामान ख़त्म"',
  },
  'wa.helpWriteProblem': {
    english:
      'Write the problem after HELP {n}, e.g. "HELP {n} material ran out"',
    hinglish: 'HELP {n} ke baad problem likho, jaise "HELP {n} maal khatam"',
    hindi: 'HELP {n} के बाद समस्या लिखें, जैसे "HELP {n} सामान ख़त्म"',
  },
  'wa.helpLink': {
    english: 'Write your solutions here: {link}',
    hinglish: 'Solution yahan likho: {link}',
    hindi: 'समाधान यहाँ लिखें: {link}',
  },
  'wa.noLateTask': {
    english:
      'No late task — which task is this time for? Write the number + DONE when it is done',
    hinglish:
      'Koi late kaam nahi hai — kis kaam ka time hai? Number + DONE likho jab ho jaye',
    hindi:
      'कोई देर वाला काम नहीं — किस काम का समय है? काम होने पर नंबर + DONE लिखें',
  },
  'wa.promisedTitle': {
    english: 'New time given on WhatsApp',
    hinglish: 'WhatsApp pe naya time bataya',
    hindi: 'WhatsApp पर नया समय बताया',
  },
  'wa.promisedText': {
    english: 'if it looks right, set a new date',
    hinglish: 'sahi lage to Nayi date lagao',
    hindi: 'ठीक लगे तो नई तारीख़ लगाएँ',
  },
  'wa.promiseNoted': {
    english: 'Noted ({task}: {text}) — the PC will confirm',
    hinglish: 'Note kar liya ({task}: {text}) — PC confirm karenge',
    hindi: 'नोट कर लिया ({task}: {text}) — PC पुष्टि करेंगे',
  },
  'wa.nothingLeft': {
    english: 'Nothing left for today 👍',
    hinglish: 'Aaj ka koi kaam baaki nahi 👍',
    hindi: 'आज का कोई काम बाक़ी नहीं 👍',
  },
  'wa.photoNeeded': {
    english: 'photo needed',
    hinglish: 'photo chahiye',
    hindi: 'फ़ोटो चाहिए',
  },
  'wa.numberNeeded': {
    english: 'number needed',
    hinglish: 'number chahiye',
    hindi: 'नंबर चाहिए',
  },
  'wa.listHeaderNamed': {
    english: '{name}, your {n} tasks for today',
    hinglish: '{name} ji, aaj ke {n} kaam',
    hindi: '{name} जी, आज के {n} काम',
  },
  'wa.listHeader': {
    english: 'Your {n} tasks for today',
    hinglish: 'Aaj ke {n} kaam',
    hindi: 'आज के {n} काम',
  },
  'wa.listFooter': {
    english:
      'When done, write the number + DONE (send the photo with it). If it was a mistake, WRONG + number.',
    hinglish:
      'Ho jaaye to number + DONE likho (photo saath bhejo). Galti ho to GALAT + number.',
    hindi:
      'काम हो जाए तो नंबर + DONE लिखें (फ़ोटो साथ भेजें)। ग़लती हो तो GALAT + नंबर।',
  },

  // --- checklists ------------------------------------------------------------
  'checklist.doerNotMember': {
    english: 'The doer is not in this team',
    hinglish: 'Doer is team mein nahi hai',
    hindi: 'करने वाला इस टीम में नहीं है',
  },

  // --- chain safety: health, impact, history, decisions, moves -------------
  'health.orphans': {
    english:
      '{n} open tasks are on the deleted step "{step}" — workers cannot open them',
    hinglish:
      'Delete hue step "{step}" pe {n} khule kaam hain — worker inhe khol nahi pa rahe',
    hindi:
      'हटाए गए चरण "{step}" पर {n} खुले काम हैं — कर्मचारी इन्हें खोल नहीं पा रहे',
  },
  'health.offStep': {
    english: '{n} open tasks are on "{step}", which is switched off',
    hinglish: '"{step}" band hai, par uspe {n} khule kaam hain',
    hindi: '"{step}" बंद है, पर उस पर {n} खुले काम हैं',
  },
  'health.onlyTestPeople': {
    english:
      '"{step}": only test accounts are set to do it — real work reaches nobody',
    hinglish:
      '"{step}": sirf test account lage hain — asli kaam kisi ke paas nahi jayega',
    hindi:
      '"{step}": सिर्फ़ टेस्ट अकाउंट लगे हैं — असली काम किसी के पास नहीं जाएगा',
  },
  'health.noWhatsapp': {
    english:
      '"{step}": no WhatsApp number for {list} — late alerts reach them only in the app',
    hinglish:
      '"{step}": {list} ka WhatsApp number nahi hai — late alert sirf app mein milega',
    hindi:
      '"{step}": {list} का WhatsApp नंबर नहीं है — देरी की सूचना सिर्फ़ ऐप में मिलेगी',
  },
  'health.sharedLate': {
    english:
      '"{step}": {n} late tasks while everyone on the step sees them — think about naming one owner',
    hinglish:
      '"{step}": {n} kaam late hain aur sabko dikhte hain — kisi ek ko zimmedar banane ka sochiye',
    hindi:
      '"{step}": {n} काम देर से हैं और सबको दिखते हैं — किसी एक को ज़िम्मेदार बनाने पर सोचिए',
  },
  'health.ladderEmpty': {
    english:
      'Late alert after {hours}h is meant for named people, but nobody is named',
    hinglish:
      '{hours} ghante late ka alert naam wale logon ke liye hai, par koi naam nahi',
    hindi:
      '{hours} घंटे देर की सूचना नाम वाले लोगों के लिए है, पर कोई नाम नहीं',
  },
  'health.noPeople': {
    english: '"{step}": nobody is set to do it',
    hinglish: '"{step}": koi karne wala set nahi hai',
    hindi: '"{step}": कोई करने वाला तय नहीं है',
  },
  'health.noForm': {
    english: '"{step}": no form is linked',
    hinglish: '"{step}": koi form juda nahi hai',
    hindi: '"{step}": कोई फ़ॉर्म जुड़ा नहीं है',
  },
  'health.stalePeople': {
    english:
      '{n} waiting tasks of "{step}" are with people no longer on the step or the team',
    hinglish:
      '"{step}" ke {n} kaam aise logon ke paas hain jo ab step ya team mein nahi',
    hindi: '"{step}" के {n} काम ऐसे लोगों के पास हैं जो अब चरण या टीम में नहीं',
  },
  'health.ruleToOff': {
    english:
      '"{step}" sends work to "{target}", which is off — it passes straight through',
    hinglish:
      '"{step}" kaam "{target}" pe bhejta hai, jo band hai — kaam seedha aage nikal jaata hai',
    hindi:
      '"{step}" काम "{target}" पर भेजता है, जो बंद है — काम सीधे आगे निकल जाता है',
  },
  'health.noDecider': {
    english: '"{step}": decision is on but nobody can decide',
    hinglish: '"{step}": faisla on hai par faisla lene wala koi nahi',
    hindi: '"{step}": फ़ैसला चालू है पर फ़ैसला लेने वाला कोई नहीं',
  },
  'health.decisionOption': {
    english: '"{step}": decision option "{target}" is off or gone',
    hinglish: '"{step}": faisle ka option "{target}" band hai ya hat gaya',
    hindi: '"{step}": फ़ैसले का विकल्प "{target}" बंद है या हट गया',
  },
  'health.unreachable': {
    english: '"{step}": no rule or decision leads here, so no item reaches it',
    hinglish:
      '"{step}": koi rule ya faisla yahan nahi aata, koi item yahan nahi pahunchega',
    hindi:
      '"{step}": कोई नियम या फ़ैसला यहाँ नहीं आता, कोई आइटम यहाँ नहीं पहुँचेगा',
  },
  'health.deadForm': {
    english: '"{step}": form "{form}" is archived or deleted',
    hinglish: '"{step}": form "{form}" archive ya delete ho gaya',
    hindi: '"{step}": फ़ॉर्म "{form}" आर्काइव या हटाया गया',
  },
  'health.gateField': {
    english:
      '"{step}": "done when" reads "{field}", which the start form does not have, so the step can never finish',
    hinglish:
      '"{step}": "done when" "{field}" padhta hai, jo start form mein nahi hai, isliye ye step kabhi poora nahi hoga',
    hindi:
      '"{step}": "पूरा तब" "{field}" पढ़ता है, जो शुरुआती फ़ॉर्म में नहीं है, इसलिए यह स्टेप कभी पूरा नहीं होगा',
  },
  'health.verifyNobody': {
    english: '"{step}": verify step has nobody chosen who may verify',
    hinglish: '"{step}": verify step mein koi verify karne wala nahi chuna',
    hindi: '"{step}": जाँच वाले स्टेप में जाँचने वाला कोई नहीं चुना गया',
  },
  'health.unlinkedForm': {
    english:
      '"{step}": form "{form}" cannot say which item it is about, so it will not move the chain',
    hinglish:
      '"{step}": form "{form}" se pata nahi chalta kaunsa item hai, isse chain aage nahi badhegi',
    hindi:
      '"{step}": फ़ॉर्म "{form}" से पता नहीं चलता कौन-सा आइटम है, इससे श्रृंखला आगे नहीं बढ़ेगी',
  },
  'health.sharedStart': {
    english: 'The start form also starts: {list}',
    hinglish: 'Yahi start form in chains ko bhi shuru karta hai: {list}',
    hindi: 'यही शुरुआती फ़ॉर्म इन श्रृंखलाओं को भी शुरू करता है: {list}',
  },
  'health.checkGone': {
    english: 'This problem is already fixed — refresh',
    hinglish: 'Ye problem pehle hi theek ho gayi — refresh karo',
    hindi: 'यह समस्या पहले ही ठीक हो गई — रीफ़्रेश करें',
  },
  'health.noFix': {
    english: 'This one is fixed in the step or form itself',
    hinglish: 'Ise step ya form mein jaa ke theek karo',
    hindi: 'इसे चरण या फ़ॉर्म में जाकर ठीक करें',
  },
  'health.removedForm': {
    english:
      '{n} entries of "{form}" since it left "{step}" did not close any task',
    hinglish:
      '"{form}" ke {n} entry "{step}" se hatne ke baad aaye, par koi kaam band nahi hua',
    hindi:
      '"{form}" की {n} एंट्री "{step}" से हटने के बाद आईं, पर कोई काम बंद नहीं हुआ',
  },
  'health.hiddenBlockField': {
    english:
      '"{form}" ("{step}"): the question "{field}" can hide itself, so a slip can be saved without a block',
    hinglish:
      '"{form}" ("{step}") mein "{field}" sawal kisi shart se chhup sakta hai, tab slip bina block ke save ho jaati hai',
    hindi:
      '"{form}" ("{step}") में "{field}" सवाल किसी शर्त से छिप सकता है, तब पर्ची बिना ब्लॉक के सेव हो जाती है',
  },
  'health.missedSlips': {
    english:
      '{n} slips of "{form}" ("{step}") in the last 14 days reached no block',
    hinglish:
      '"{form}" ("{step}") ki {n} slip pichhle 14 din mein kisi block tak nahi pahunchi',
    hindi:
      '"{form}" ("{step}") की {n} पर्ची पिछले 14 दिन में किसी ब्लॉक तक नहीं पहुँची',
  },
  'health.endedBlockTasks': {
    english: '{n} tasks are still open on blocks that already ended',
    hinglish: '{n} kaam un blocks pe abhi bhi khule hain jo khatam ho chuke',
    hindi: '{n} काम उन ब्लॉकों पर अभी भी खुले हैं जो ख़त्म हो चुके',
  },
  'health.blockEnded': {
    english: 'Block already ended',
    hinglish: 'Block pehle hi khatam ho chuka',
    hindi: 'ब्लॉक पहले ही ख़त्म हो चुका',
  },
  'decision.end': {
    english: 'Chain done',
    hinglish: 'Chain poori',
    hindi: 'श्रृंखला पूरी',
  },
  'decision.stop': {
    english: 'Stop here',
    hinglish: 'Yahin roko',
    hindi: 'यहीं रोकें',
  },
  'board.decidedTo': {
    english: 'Decided → {step}',
    hinglish: 'Faisla → {step}',
    hindi: 'फ़ैसला → {step}',
  },
  'decision.unknownOption': {
    english: 'decision option "{step}" is not a step of this chain',
    hinglish: 'faisle ka option "{step}" is chain ka step nahi hai',
    hindi: 'फ़ैसले का विकल्प "{step}" इस श्रृंखला का चरण नहीं है',
  },
  'decision.newTitle': {
    english: 'Decide the next step',
    hinglish: 'Agla step chuno',
    hindi: 'अगला चरण चुनें',
  },
  'decision.newText': {
    english: '{task} — choose where it goes next',
    hinglish: '{task} — chuno ab kahan jaayega',
    hindi: '{task} — चुनें अब कहाँ जाएगा',
  },
  'decision.pickStep': {
    english: 'Choose a step',
    hinglish: 'Step chuno',
    hindi: 'चरण चुनें',
  },
  'decision.notDecision': {
    english: 'This task is not a decision',
    hinglish: 'Ye faisle ka kaam nahi hai',
    hindi: 'यह फ़ैसले का काम नहीं है',
  },
  'decision.notAllowed': {
    english: 'This step is not one of the choices here',
    hinglish: 'Ye step yahan ke options mein nahi hai',
    hindi: 'यह चरण यहाँ के विकल्पों में नहीं है',
  },
  'decision.autoNote': {
    english: 'Decided automatically after the waiting time',
    hinglish: 'Samay poora hone pe apne aap faisla hua',
    hindi: 'समय पूरा होने पर अपने आप फ़ैसला हुआ',
  },
  'decision.autoTitle': {
    english: 'Decided automatically',
    hinglish: 'Apne aap faisla hua',
    hindi: 'अपने आप फ़ैसला हुआ',
  },
  'decision.autoText': {
    english: '{task}: nobody decided in time, so it went to {step}',
    hinglish: '{task}: samay pe faisla nahi hua, isliye {step} pe gaya',
    hindi: '{task}: समय पर फ़ैसला नहीं हुआ, इसलिए {step} पर गया',
  },
  'decision.useDecide': {
    english: 'This is a decision — choose the next step instead',
    hinglish: 'Ye faisla hai — iski jagah agla step chuno',
    hindi: 'यह फ़ैसला है — इसकी जगह अगला चरण चुनें',
  },
  'impact.deleteDetail': {
    english: '{n} open tasks are on "{step}" — choose where they go',
    hinglish: '"{step}" pe {n} khule kaam hain — chuno ye kahan jaayein',
    hindi: '"{step}" पर {n} खुले काम हैं — चुनें ये कहाँ जाएँ',
  },
  'impact.deadlineDetail': {
    english: 'Deadline {from} → {to}. {n} open tasks',
    hinglish: 'Deadline {from} → {to}. {n} khule kaam',
    hindi: 'समय-सीमा {from} → {to}। {n} खुले काम',
  },
  'impact.deadlineNewOnly': {
    english: 'Only new tasks',
    hinglish: 'Sirf naye kaam pe',
    hindi: 'सिर्फ़ नए काम पर',
  },
  'impact.deadlineOpenToo': {
    english: 'Also the {n} open tasks',
    hinglish: '{n} khule kaam pe bhi',
    hindi: '{n} खुले काम पर भी',
  },
  'impact.formDetail': {
    english: 'Removing {forms}. {n} open tasks may still be waiting for it',
    hinglish:
      '{forms} hata rahe ho. {n} khule kaam shayad isi ka intezaar kar rahe hain',
    hindi: '{forms} हटा रहे हैं। {n} खुले काम शायद इसी का इंतज़ार कर रहे हैं',
  },
  'impact.formKeepOld': {
    english: 'The old form still closes the {n} open tasks',
    hinglish: 'Purana form bhi {n} khule kaam band kar sake',
    hindi: 'पुराना फ़ॉर्म भी {n} खुले काम बंद कर सके',
  },
  'impact.formRemainingOnly': {
    english: 'Only the remaining forms',
    hinglish: 'Sirf bache hue form',
    hindi: 'सिर्फ़ बचे हुए फ़ॉर्म',
  },
  'impact.peopleDetail': {
    english: '{n} waiting tasks are with people you are removing',
    hinglish: '{n} kaam un logon ke paas hain jinhe hata rahe ho',
    hindi: '{n} काम उन लोगों के पास हैं जिन्हें हटा रहे हैं',
  },
  'impact.peopleHandOver': {
    english: "Give them to the step's people",
    hinglish: 'Step ke logon ko de do',
    hindi: 'चरण के लोगों को दे दें',
  },
  'impact.peopleLeave': {
    english: 'Leave them with the same people',
    hinglish: 'Unhi ke paas rehne do',
    hindi: 'उन्हीं के पास रहने दें',
  },
  'impact.offDetail': {
    english: '{n} open tasks are on this step',
    hinglish: 'Is step pe {n} khule kaam hain',
    hindi: 'इस चरण पर {n} खुले काम हैं',
  },
  'impact.offFinishHere': {
    english: 'Let them finish here',
    hinglish: 'Inhe yahin poora hone do',
    hindi: 'इन्हें यहीं पूरा होने दें',
  },
  'impact.offMoveTo': {
    english: 'Move them to {step}',
    hinglish: '{step} pe bhej do',
    hindi: '{step} पर भेज दें',
  },
  'history.notUndoable': {
    english:
      'Only the latest change of a step (or the latest reorder / chain edit) can be undone',
    hinglish:
      'Sirf step ka aakhri change (ya aakhri order / chain change) wapas ho sakta hai',
    hindi:
      'सिर्फ़ चरण का आख़िरी बदलाव (या आख़िरी क्रम / श्रृंखला बदलाव) वापस हो सकता है',
  },
  'history.stepGone': {
    english: 'That step no longer exists',
    hinglish: 'Wo step ab nahi hai',
    hindi: 'वह चरण अब नहीं है',
  },
  'move.notAllowed': {
    english: 'You may not send blocks to another step',
    hinglish: 'Aap block ko doosre step pe nahi bhej sakte',
    hindi: 'आप ब्लॉक को दूसरे चरण पर नहीं भेज सकते',
  },
  'move.pickReason': {
    english: 'Choose a reason',
    hinglish: 'Kaaran chuno',
    hindi: 'कारण चुनें',
  },
  'pickUp.notPickUpStep': {
    english: 'Items cannot be picked for this step',
    hinglish: 'Is step ke liye item nahi uthaya ja sakta',
    hindi: 'इस चरण के लिए आइटम नहीं उठाया जा सकता',
  },
  'pickUp.notAllowed': {
    english: 'You may not pick items for this step',
    hinglish: 'Aap is step ke liye item nahi utha sakte',
    hindi: 'आप इस चरण के लिए आइटम नहीं उठा सकते',
  },
  'pickUp.notWaiting': {
    english: 'This item is not waiting where it can be picked (now at {step})',
    hinglish: 'Ye item uthane wali jagah par nahi hai (abhi {step} par hai)',
    hindi: 'यह आइटम उठाने वाली जगह पर नहीं है (अभी {step} पर है)',
  },
  'fill.notAllowed': {
    english: 'You may not fill this step for this item',
    hinglish: 'Aap is item ka ye step nahi bhar sakte',
    hindi: 'आप इस आइटम का यह चरण नहीं भर सकते',
  },
  'fill.badForm': {
    english: 'That form is not on this step',
    hinglish: 'Ye form is step par nahi hai',
    hindi: 'यह फ़ॉर्म इस चरण पर नहीं है',
  },
  'move.badStep': {
    english: 'That step is off or not in this chain',
    hinglish: 'Wo step band hai ya is chain mein nahi',
    hindi: 'वह चरण बंद है या इस श्रृंखला में नहीं',
  },
  'engine.retiredFormIgnored': {
    english:
      'This form left the step — counted only for tasks opened before that',
    hinglish:
      'Ye form step se hat gaya — sirf usse pehle ke kaam ke liye gina jaata hai',
    hindi:
      'यह फ़ॉर्म चरण से हट गया — सिर्फ़ उससे पहले के काम के लिए गिना जाता है',
  },

  // --- permissions (groups plan G1) ----------------------------------------
  'access.denied': {
    english: 'The owner has not allowed you to {area}',
    hinglish: 'Owner ne aapko {area} ki permission nahi di',
    hindi: 'मालिक ने आपको {area} की अनुमति नहीं दी',
  },
  'access.ownerOnly': {
    english: 'Only the owner can change who may do what',
    hinglish: 'Kaun kya kar sakta hai, ye sirf owner badal sakta hai',
    hindi: 'कौन क्या कर सकता है, यह सिर्फ़ मालिक बदल सकता है',
  },
  'access.area.chains': {
    english: 'change chains and steps',
    hinglish: 'chain aur step badalne',
    hindi: 'श्रृंखला और चरण बदलने',
  },
  'access.area.groups': {
    english: 'change groups',
    hinglish: 'groups badalne',
    hindi: 'समूह बदलने',
  },
  'access.area.settings': {
    english: 'change Task Engine settings',
    hinglish: 'Task Engine settings badalne',
    hindi: 'टास्क इंजन सेटिंग बदलने',
  },
  'access.area.checklists': {
    english: 'change checklists',
    hinglish: 'checklist badalne',
    hindi: 'चेकलिस्ट बदलने',
  },
  'access.area.forms': {
    english: 'make or change forms',
    hinglish: 'form banane ya badalne',
    hindi: 'फ़ॉर्म बनाने या बदलने',
  },
  'access.area.health': {
    english: 'fix Chain Health or undo changes',
    hinglish: 'Chain Health theek karne ya badlav wapas karne',
    hindi: 'श्रृंखला स्वास्थ्य ठीक करने या बदलाव वापस करने',
  },
  'access.area.delegate': {
    english: 'give or change delegations',
    hinglish: 'kaam dene ya badalne',
    hindi: 'काम देने या बदलने',
  },
  'access.area.followUp': {
    english: "see everyone's follow-up and send reminders",
    hinglish: 'sabka follow-up dekhne aur yaad dilane',
    hindi: 'सबका फ़ॉलो-अप देखने और याद दिलाने',
  },
  'access.area.reassign': {
    english: 'give a task to someone else',
    hinglish: 'kaam doosre ko dene',
    hindi: 'काम दूसरे को देने',
  },
  'questions.pickNotAllowed': {
    english: 'You cannot send a question to this person',
    hinglish: 'Is vyakti ko sawaal nahi bhej sakte',
    hindi: 'इस व्यक्ति को सवाल नहीं भेज सकते',
  },
  'questions.pickSelf': {
    english: 'You cannot ask yourself',
    hinglish: 'Apne aap se nahi pooch sakte',
    hindi: 'अपने आप से नहीं पूछ सकते',
  },
  'questions.routeNotAllowed': {
    english: 'Please choose who to ask',
    hinglish: 'Kisse poochna hai, chuno',
    hindi: 'किससे पूछना है, चुनें',
  },
  'questions.nobodyReachable': {
    english: 'Nobody is available to answer right now',
    hinglish: 'Abhi jawab dene ke liye koi available nahi hai',
    hindi: 'अभी जवाब देने के लिए कोई उपलब्ध नहीं है',
  },
  'questions.inquiryOff': {
    english: 'General questions are switched off',
    hinglish: 'General sawaal band hain',
    hindi: 'सामान्य सवाल बंद हैं',
  },
  'questions.pickNeeded': {
    english: 'Choose who to send it to',
    hinglish: 'Kisko bhejna hai, chuno',
    hindi: 'किसको भेजना है, चुनें',
  },
  'questions.off': {
    english: 'Questions are switched off',
    hinglish: 'Sawaal poochna band hai',
    hindi: 'सवाल पूछना बंद है',
  },
  'questions.channelOff': {
    english: 'You cannot ask from here — the owner has not allowed it',
    hinglish: 'Yahan se sawaal nahi pooch sakte — owner ne allow nahi kiya',
    hindi: 'यहाँ से सवाल नहीं पूछ सकते — ओनर ने अनुमति नहीं दी',
  },
  'questions.empty': {
    english: 'Write your question',
    hinglish: 'Apna sawaal likho',
    hindi: 'अपना सवाल लिखें',
  },
  'questions.attachmentOff': {
    english: 'The owner has not allowed this kind of file',
    hinglish: 'Owner ne is tarah ki file allow nahi ki',
    hindi: 'ओनर ने इस तरह की फ़ाइल की अनुमति नहीं दी',
  },
  'questions.notFound': {
    english: 'Question not found',
    hinglish: 'Sawaal nahi mila',
    hindi: 'सवाल नहीं मिला',
  },
  'questions.closed': {
    english: 'This question is closed',
    hinglish: 'Ye sawaal band ho chuka hai',
    hindi: 'यह सवाल बंद हो चुका है',
  },
  'questions.newTitle': {
    english: 'New question',
    hinglish: 'Naya sawaal',
    hindi: 'नया सवाल',
  },
  'questions.newText': {
    english: '{name}: {text}',
    hinglish: '{name}: {text}',
    hindi: '{name}: {text}',
  },
  'questions.answerTitle': {
    english: 'Answer to your question',
    hinglish: 'Aapke sawaal ka jawab',
    hindi: 'आपके सवाल का जवाब',
  },
  'questions.replyTitle': {
    english: 'Reply on a question',
    hinglish: 'Sawaal par naya message',
    hindi: 'सवाल पर नया संदेश',
  },
  'questions.remindTitle': {
    english: 'Question waiting for your answer',
    hinglish: 'Sawaal aapke jawab ka intezaar kar raha hai',
    hindi: 'सवाल आपके जवाब का इंतज़ार कर रहा है',
  },
  'questions.movedTitle': {
    english: 'Question nobody has answered yet',
    hinglish: 'Sawaal ka abhi tak jawab nahi aaya',
    hindi: 'सवाल का अभी तक जवाब नहीं आया',
  },
  'questions.lateTitle': {
    english: 'Question on a late task',
    hinglish: 'Late kaam par sawaal',
    hindi: 'लेट काम पर सवाल',
  },
  'access.area.questions': {
    english: 'see and answer all worker questions',
    hinglish: 'workers ke sab sawaal dekhne aur jawab dene',
    hindi: 'वर्कर्स के सब सवाल देखने और जवाब देने',
  },
  'slipPrint.item': {
    english: 'Item',
    hinglish: 'Item',
    hindi: 'आइटम',
  },
  'slipPrint.step': {
    english: 'Step',
    hinglish: 'Step',
    hindi: 'स्टेप',
  },
  'slipPrint.due': {
    english: 'Due',
    hinglish: 'Kab tak',
    hindi: 'कब तक',
  },
  'slipPrint.notFound': {
    english: 'This slip was not found',
    hinglish: 'Yeh slip nahi mili',
    hindi: 'यह स्लिप नहीं मिली',
  },
  'slipPrint.notYours': {
    english: 'You cannot print this slip',
    hinglish: 'Aap yeh slip print nahi kar sakte',
    hindi: 'आप यह स्लिप प्रिंट नहीं कर सकते',
  },
  'slipPrint.off': {
    english: 'Slip printing is turned off for your business',
    hinglish: 'Aapke business mein slip print band hai',
    hindi: 'आपके बिज़नेस में स्लिप प्रिंट बंद है',
  },
  'workHistory.oldEditTitle': {
    english: 'Old slip changed',
    hinglish: 'Purani slip badli gayi',
    hindi: 'पुरानी स्लिप बदली गई',
  },
  'workHistory.oldEditText': {
    english: '{name} changed a {days}-day-old {form} slip. See it in History → Edits.',
    hinglish: '{name} ne {days} din purani {form} slip badli. History → Badlav mein dekhein.',
    hindi: '{name} ने {days} दिन पुरानी {form} स्लिप बदली। हिस्ट्री → बदलाव में देखें।',
  },
  'access.area.history': {
    english: 'see your own work history',
    hinglish: 'apna kiya hua kaam (History) dekhne',
    hindi: 'अपना किया हुआ काम (हिस्ट्री) देखने',
  },
  'access.area.historyAll': {
    english: "see everyone's work history and edits",
    hinglish: 'sabka kiya hua kaam aur badlav dekhne',
    hindi: 'सबका किया हुआ काम और बदलाव देखने',
  },
  'history.copyInUse': {
    english:
      'This copy is already on or has run — switch it off and delete it instead',
    hinglish: 'Ye copy chalu hai ya chal chuki hai — band karke delete karo',
    hindi: 'यह कॉपी चालू है या चल चुकी है — बंद करके हटाएँ',
  },
  // --- planning and "I'm doing it" -------------------------------------
  'planning.unknownOption': {
    english: 'planning offers step "{step}", which is not in this chain',
    hinglish: 'planning mein step "{step}" hai jo is chain mein nahi',
    hindi: 'योजना में चरण "{step}" है जो इस श्रृंखला में नहीं है',
  },
  'planning.pickItems': {
    english: 'Pick at least one item to plan',
    hinglish: 'Plan karne ke liye kam se kam ek item chuno',
    hindi: 'योजना के लिए कम से कम एक आइटम चुनें',
  },
  'planning.pickDate': {
    english: 'Pick a valid day',
    hinglish: 'Sahi din chuno',
    hindi: 'सही दिन चुनें',
  },
  'planning.pastDate': {
    english: 'The day cannot be in the past',
    hinglish: 'Beeta hua din nahi chun sakte',
    hindi: 'बीता हुआ दिन नहीं चुन सकते',
  },
  'teams.roleBuiltIn': {
    english: 'Built-in roles can be renamed or changed, not deleted',
    hinglish: 'Built-in role ka naam ya setting badal sakte ho, delete nahi',
    hindi: 'बिल्ट-इन रोल का नाम या सेटिंग बदल सकते हैं, हटा नहीं',
  },
  'teams.lateTitle': {
    english: '{team}: work late',
    hinglish: '{team}: kaam late',
    hindi: '{team}: काम देर से',
  },
  'teams.lateText': {
    english: '{n} jobs of {team} are late: {list}',
    hinglish: '{team} ke {n} kaam late hain: {list}',
    hindi: '{team} के {n} काम देर से हैं: {list}',
  },
  'teams.notAllowed': {
    english: 'Only owner, admin or manager can change teams',
    hinglish: 'Team sirf owner, admin ya manager badal sakte hain',
    hindi: 'टीम सिर्फ मालिक, एडमिन या मैनेजर बदल सकते हैं',
  },
  'teams.nameRequired': {
    english: 'Give the team a name',
    hinglish: 'Team ka naam do',
    hindi: 'टीम का नाम दें',
  },
  'teams.notFound': {
    english: 'Team not found',
    hinglish: 'Team nahi mili',
    hindi: 'टीम नहीं मिली',
  },
  'plan.entryKind': {
    english: 'Pick what to plan',
    hinglish: 'Kya plan karna hai chuno',
    hindi: 'क्या प्लान करना है चुनें',
  },
  'plan.entryDone': {
    english: 'This card already happened',
    hinglish: 'Ye card ho chuka hai',
    hindi: 'यह कार्ड हो चुका है',
  },
  'plan.entryMissing': {
    english: 'Plan card not found',
    hinglish: 'Plan card nahi mila',
    hindi: 'प्लान कार्ड नहीं मिला',
  },
  'plan.pickPeople': {
    english: 'Pick a team or people',
    hinglish: 'Team ya log chuno',
    hindi: 'टीम या लोग चुनें',
  },
  'plan.formMissing': {
    english: 'Pick a form',
    hinglish: 'Form chuno',
    hindi: 'फ़ॉर्म चुनें',
  },
  'planning.noRoom': {
    english: 'No room under the daily limit in the next 180 days',
    hinglish: 'Agle 180 din mein roz ki limit ke andar jagah nahi',
    hindi: 'अगले 180 दिन में रोज़ की सीमा के अंदर जगह नहीं',
  },
  'planning.oneList': {
    english: 'Plan items from one waiting list at a time',
    hinglish: 'Ek baar mein ek hi list ke items plan karo',
    hindi: 'एक बार में एक ही सूची के आइटम की योजना बनाएँ',
  },
  'planning.off': {
    english: 'Planning is off on this step',
    hinglish: 'Is step par planning band hai',
    hindi: 'इस चरण पर योजना बंद है',
  },
  'planning.notPlanner': {
    english: 'You are not a planner for this step',
    hinglish: 'Aap is step ke planner nahi ho',
    hindi: 'आप इस चरण के योजनाकार नहीं हैं',
  },
  'planning.notPlanned': {
    english: 'This task is not a planned task that has yet to start',
    hinglish: 'Ye planned kaam nahi hai ya shuru ho chuka hai',
    hindi: 'यह योजना वाला काम नहीं है या शुरू हो चुका है',
  },
  'planning.todayText': {
    english: '{task} · planned for today',
    hinglish: '{task} · aaj ke liye plan hua',
    hindi: '{task} · आज के लिए योजना',
  },
  'planning.reminderTitle': {
    english: 'Items waiting to be planned',
    hinglish: 'Plan hone ka intezaar',
    hindi: 'योजना की प्रतीक्षा में',
  },
  'planning.reminderText': {
    english: '{step}: {n} waiting for {days}+ days',
    hinglish: '{step}: {n} item {days}+ din se ruke hain',
    hindi: '{step}: {n} आइटम {days}+ दिन से रुके हैं',
  },
  'planning.tomorrowTitle': {
    english: 'Your work tomorrow',
    hinglish: 'Kal ka kaam',
    hindi: 'कल का काम',
  },
  'planning.tomorrowText': {
    english: '{n} planned for tomorrow: {list}',
    hinglish: 'Kal ke liye {n} plan hue: {list}',
    hindi: 'कल के लिए {n} योजना: {list}',
  },
  'claim.off': {
    english: '"I\'m doing it" is off on this step',
    hinglish: 'Is step par "Main kar raha hoon" band hai',
    hindi: 'इस चरण पर "मैं कर रहा हूँ" बंद है',
  },
  'claim.taken': {
    english: '{name} is already doing this',
    hinglish: '{name} ye kaam kar rahe hain',
    hindi: '{name} यह काम कर रहे हैं',
  },
  'slip.alreadyFilled': {
    english: '{step} for {item} was already filled by {name} at {time}',
    hinglish: '{item} ka {step} {name} ne {time} par bhar diya hai',
    hindi: '{item} का {step} {name} ने {time} पर भर दिया है',
  },
  'slip.inOtherSlip': {
    english: '{item} is already in another {step} slip. Edit that slip instead of filling a new one.',
    hinglish: '{item} pehle se {step} ki doosri slip me hai. Nayi slip mat bharo, wahi slip edit karo.',
    hindi: '{item} पहले से {step} की दूसरी स्लिप में है। नई स्लिप मत भरो, वही स्लिप एडिट करो।',
  },
  'slip.notVerifier': {
    english: 'Only the chosen people can verify {step}',
    hinglish: '{step} sirf chune hue log verify kar sakte hain',
    hindi: '{step} सिर्फ़ चुने हुए लोग जाँच सकते हैं',
  },
  'slip.verifySamePerson': {
    english: 'You filled {proof}, so someone else must verify {step}',
    hinglish: '{proof} aapne bhara hai, isliye {step} koi aur verify karega',
    hindi: '{proof} आपने भरा है, इसलिए {step} कोई और जाँचेगा',
  },
  'slip.claimedByOther': {
    english: '{name} is doing {step} for {item}',
    hinglish: '{item} ka {step} {name} kar rahe hain',
    hindi: '{item} का {step} {name} कर रहे हैं',
  },
  // --- Studio agent (video-studio/agent): its fixed chat replies ------------
  'studioAgent.cancelled': {
    english: 'Okay, cancelled. Nothing was spent.',
    hinglish: 'Theek hai, cancel kar diya. Kuch kharch nahi hua.',
    hindi: 'ठीक है, रद्द कर दिया। कुछ खर्च नहीं हुआ।',
  },
  'studioAgent.undone': {
    english: 'Undone: {what}. The video is back to how it was before.',
    hinglish: 'Undo ho gaya: {what}. Video pehle jaisa ho gaya.',
    hindi: 'वापस कर दिया: {what}। वीडियो पहले जैसा हो गया।',
  },
  'studioAgent.nothingToUndo': {
    english: 'There is nothing to undo yet.',
    hinglish: 'Abhi undo karne ke liye kuch nahi hai.',
    hindi: 'अभी वापस करने के लिए कुछ नहीं है।',
  },
  'studioAgent.busy': {
    english: 'The video is being made right now. Give it a few minutes, then tell me what to change.',
    hinglish: 'Video abhi ban raha hai. Kuch minute dijiye, phir bataiye kya badalna hai.',
    hindi: 'वीडियो अभी बन रहा है। कुछ मिनट दीजिए, फिर बताइए क्या बदलना है।',
  },
  'studioAgent.noEditYet': {
    english: 'A version needs the edit: let me make the video first.',
    hinglish: 'Version ke liye edit chahiye: pehle video bana leta hoon.',
    hindi: 'वर्ज़न के लिए एडिट चाहिए: पहले वीडियो बना लेता हूँ।',
  },
  'studioAgent.versionSaved': {
    english: 'Saved as a new version {version}.',
    hinglish: 'Naye version {version} ke roop mein save kar diya.',
    hindi: 'नए वर्ज़न {version} के रूप में सेव कर दिया।',
  },
  'studioAgent.dryRun': {
    english: 'In test mode I can change the language, length, hook, CTA or tone, fix a caption, save a version, undo, or render.',
    hinglish: 'Test mode mein main language, length, hook, CTA ya tone badal sakta hoon, caption theek kar sakta hoon, version save, undo ya render kar sakta hoon.',
    hindi: 'टेस्ट मोड में मैं भाषा, लंबाई, हुक, CTA या टोन बदल सकता हूँ, कैप्शन ठीक कर सकता हूँ, वर्ज़न सेव, वापस या रेंडर कर सकता हूँ।',
  },
  'studioAgent.done': {
    english: 'Done.',
    hinglish: 'Ho gaya.',
    hindi: 'हो गया।',
  },
  'studioAgent.couldNotFinish': {
    english: 'I could not finish: {why}.',
    hinglish: 'Main poora nahi kar paaya: {why}.',
    hindi: 'मैं पूरा नहीं कर पाया: {why}।',
  },
  'studioAgent.planWaits': {
    english: 'Next: {plan} ({credits} credits). Confirm on screen to start.',
    hinglish: 'Agla step: {plan} ({credits} credits). Shuru karne ke liye screen par Confirm karein.',
    hindi: 'अगला कदम: {plan} ({credits} क्रेडिट)। शुरू करने के लिए स्क्रीन पर Confirm करें।',
  },
  'studioAgent.focusChanged': {
    english: '{label}: "{before}" → "{after}".',
    hinglish: '{label}: "{before}" → "{after}".',
    hindi: '{label}: "{before}" → "{after}"।',
  },
  'studioAgent.focusSet': {
    english: '{label} is now {value}.',
    hinglish: '{label} ab {value} hai.',
    hindi: '{label} अब {value} है।',
  },
  'studioAgent.focusDone': {
    english: 'Changed {label}.',
    hinglish: '{label} badal diya.',
    hindi: '{label} बदल दिया।',
  },
  'studioAgent.formFilled': {
    english: 'Filled in: {fields}.',
    hinglish: 'Bhar diya: {fields}.',
    hindi: 'भर दिया: {fields}।',
  },
  'studioAgent.formMissing': {
    english: 'Tell me {fields} too.',
    hinglish: '{fields} bhi bataiye.',
    hindi: '{fields} भी बताइए।',
  },
  'studioAgent.started': {
    english: 'Started: {plan}. It takes a few minutes; I will keep this chat updated.',
    hinglish: 'Shuru ho gaya: {plan}. Kuch minute lagenge; main yahan update deta rahunga.',
    hindi: 'शुरू हो गया: {plan}। कुछ मिनट लगेंगे; मैं यहाँ अपडेट देता रहूँगा।',
  },
  // --- Phone app update push (a new APK was published) -----------------------
  'appUpdate.push.title': {
    english: 'New Leadhood app update',
    hinglish: 'Leadhood app ka naya update',
    hindi: 'Leadhood ऐप का नया अपडेट',
  },
  'appUpdate.push.body': {
    english: 'Open the app and tap "Update now" to get the latest features and fixes.',
    hinglish: 'App kholiye aur "Abhi update karo" dabaiye, naye features aur fixes paane ke liye.',
    hindi: 'नए फ़ीचर और सुधार पाने के लिए ऐप खोलिए और "अभी अपडेट करें" दबाइए।',
  },
  // --- Chat brain v3 P14: hand-over, hot lead, promised times ---------------
  'followupsV3.holding.named': {
    english: 'Thank you {name}. I have passed everything you told us to our team, so nobody will ask it again. A team member will reply here soon.',
    hinglish: 'Dhanyavaad {name} ji. Aapne jo bataya woh sab maine team ko de diya hai, koi dobara nahi poochega. Team se koi yahin jaldi reply karega.',
    hindi: 'धन्यवाद {name} जी। आपने जो बताया वह सब मैंने टीम को दे दिया है, कोई दोबारा नहीं पूछेगा। टीम से कोई यहीं जल्दी जवाब देगा।',
  },
  'followupsV3.holding.plain': {
    english: 'Thank you. I have passed everything you told us to our team, so nobody will ask it again. A team member will reply here soon.',
    hinglish: 'Dhanyavaad ji. Aapne jo bataya woh sab maine team ko de diya hai, koi dobara nahi poochega. Team se koi yahin jaldi reply karega.',
    hindi: 'धन्यवाद जी। आपने जो बताया वह सब मैंने टीम को दे दिया है, कोई दोबारा नहीं पूछेगा। टीम से कोई यहीं जल्दी जवाब देगा।',
  },
  'followupsV3.handover.title': {
    english: '{name} handed to you, with a summary',
    hinglish: '{name} aapko diya gaya, summary ke saath',
    hindi: '{name} आपको सौंपा गया, सारांश के साथ',
  },
  'followupsV3.hot.title': {
    english: 'Hot lead: {name} is ready to close',
    hinglish: 'Hot lead: {name} close hone ke liye tayyar hai',
    hindi: 'हॉट लीड: {name} सौदा पक्का करने को तैयार है',
  },
  'followupsV3.hot.final_rate': {
    english: 'asked for the final rate',
    hinglish: 'final rate poocha',
    hindi: 'अंतिम रेट पूछा',
  },
  'followupsV3.hot.advance_payment': {
    english: 'talked about the advance or payment',
    hinglish: 'advance ya payment ki baat ki',
    hindi: 'एडवांस या भुगतान की बात की',
  },
  'followupsV3.hot.visit_confirmed': {
    english: 'confirmed a visit',
    hinglish: 'visit confirm kiya',
    hindi: 'विज़िट पक्की की',
  },
  'followupsV3.hot.buyer_mind_hot': {
    english: 'reads as ready to buy',
    hinglish: 'kharidne ke liye tayyar lag rahe hain',
    hindi: 'खरीदने के लिए तैयार लग रहे हैं',
  },
  'followupsV3.promise.call': {
    english: 'Call {name} as agreed ({phrase})',
    hinglish: '{name} ko call karein jaisa tay hua ({phrase})',
    hindi: '{name} को तय समय पर कॉल करें ({phrase})',
  },
  'followupsV3.promise.visit': {
    english: 'Visit planned with {name} ({phrase}): confirm it',
    hinglish: '{name} ka visit tay hai ({phrase}): confirm karein',
    hindi: '{name} की विज़िट तय है ({phrase}): पक्की करें',
  },
  'brainV3.rateRequest.group': {
    english: 'Rate needed: {what} (customer: {customer}). The AI keeps the chat; reply with the rate in the chat or on the task.',
    hinglish: 'Rate chahiye: {what} (customer: {customer}). Chat AI ke paas hai; rate chat mein ya task par likh dein.',
    hindi: 'रेट चाहिए: {what} (ग्राहक: {customer})। चैट AI के पास है; रेट चैट में या टास्क पर लिख दें।',
  },
  'followupsV3.promise.any': {
    english: 'Get back to {name} as agreed ({phrase})',
    hinglish: '{name} se tay samay par baat karein ({phrase})',
    hindi: '{name} से तय समय पर बात करें ({phrase})',
  },
});

export type MessageKey = keyof typeof MESSAGES;

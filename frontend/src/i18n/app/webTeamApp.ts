/**
 * Team app (/dashboard/team): People and Calls tabs, the agent's Performance page.
 * Replaces Agent Reports, Agent Health, Calls and Call Report (their own keys stay in webSales).
 */
import { m } from './m';

export const MESSAGES = m({
  'webTeamApp.title': { english: "Team", hinglish: "Team", hindi: "टीम" },
  'webTeamApp.intro': { english: "Each person's work, targets and phone setup, and every call with its recording.", hinglish: "Har member ka kaam, target aur phone setup, aur har call uski recording ke saath.", hindi: "हर सदस्य का काम, टारगेट और फ़ोन सेटअप, और हर कॉल उसकी रिकॉर्डिंग के साथ।" },
  'webTeamApp.introAgent': { english: "Your work and your call recordings.", hinglish: "Aapka kaam aur aapki call recordings.", hindi: "आपका काम और आपकी कॉल रिकॉर्डिंग।" },
  'webTeamApp.people': { english: "People", hinglish: "Log", hindi: "लोग" },
  'webTeamApp.calls': { english: "Calls", hinglish: "Calls", hindi: "कॉल" },
  'webTeamApp.tasksDone': { english: "Tasks done", hinglish: "Tasks done", hindi: "पूरे काम" },
  'webTeamApp.leadsContacted': { english: "Leads contacted", hinglish: "Leads se baat hui", hindi: "जिन लीड से बात हुई" },
  'webTeamApp.sla': { english: "SLA missed", hinglish: "SLA miss", hindi: "SLA चूका" },
  'webTeamApp.overdue': { english: "Overdue", hinglish: "Overdue", hindi: "समय से पीछे" },
  'webTeamApp.phoneSetup': { english: "Phone setup", hinglish: "Phone setup", hindi: "फ़ोन सेटअप" },
  'webTeamApp.ofTarget': { english: "{actual} of {target} target", hinglish: "{target} target mein se {actual}", hindi: "{target} टारगेट में से {actual}" },
  'webTeamApp.noPhoneReport': { english: "No phone report yet", hinglish: "Abhi phone report nahi aayi", hindi: "अभी फ़ोन रिपोर्ट नहीं आई" },
  'webTeamApp.canRecord': { english: "Can record calls", hinglish: "Call record ho sakti hai", hindi: "कॉल रिकॉर्ड हो सकती है" },
  'webTeamApp.cannotRecord': { english: "Cannot record calls", hinglish: "Call record nahi ho sakti", hindi: "कॉल रिकॉर्ड नहीं हो सकती" },
  'webTeamApp.recordingUnknown': { english: "Recording not checked", hinglish: "Recording check nahi hui", hindi: "रिकॉर्डिंग जाँची नहीं गई" },
  'webTeamApp.fromPhone': { english: "From phone", hinglish: "Phone se", hindi: "फ़ोन से" },
  'webTeamApp.fromGroup': { english: "WhatsApp group", hinglish: "WhatsApp group", hindi: "WhatsApp ग्रुप" },
  'webTeamApp.nMoreRecordings': { english: "{n} recordings without a call", hinglish: "{n} recordings bina call ke", hindi: "{n} रिकॉर्डिंग बिना कॉल के" },
  'webTeamApp.performance': { english: "Performance", hinglish: "Performance", hindi: "प्रदर्शन" },
  'webTeamApp.setup': { english: "Setup", hinglish: "Setup", hindi: "सेटअप" },
});

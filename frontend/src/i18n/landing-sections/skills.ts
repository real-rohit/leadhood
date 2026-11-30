/*
 * Skills explorer (#skills, landing spec §3 item 6 / §6). Prefix skl*.
 * Chrome and job names only: the skill titles are English product data in
 * components/marketing/sections/employee/skills-data.ts.
 * `{count}` / `{jobs}` / `{query}` are replaced in the component.
 */

export const skillsEn = {
  sklTitle: '{skillCount} skills. One salary.',
  sklCount: '{count} skills across {jobs} jobs',
  sklLead: 'Search for the work you need done, or pick a job to see all of its skills.',
  sklEvolving:
    'And the list keeps growing. New skills ship every week, most of them asked for by businesses like yours. Need something it doesn’t do yet? Tell us.',
  sklSearchLabel: 'Search skills',
  sklSearchPlaceholder: 'Type what you need: proforma, Status, ads…',
  sklClear: 'Clear search',
  sklJobsLabel: 'Show skills for a job',
  sklAll: 'All',
  sklShowing: 'Showing {count} skills',
  sklShowingOne: 'Showing 1 skill',
  sklGroupCount: '{count} skills',
  sklMore: '+ {count} more',
  sklLess: 'Show fewer',
  sklEmpty: 'No skill matches “{query}”. Ask us on WhatsApp — we may already do it.',
  sklAskWa: 'Ask us on WhatsApp',
  sklJobSales: 'Sales desk',
  sklJobGroups: 'WhatsApp groups',
  sklJobFollowups: 'Follow-ups',
  sklJobSocial: 'Social media',
  sklJobAds: 'Meta ads',
  sklJobStudio: 'Content studio',
  sklJobWebsite: 'Website',
  sklJobOperations: 'Operations & team',
  sklJobManager: "Manager's desk",
  sklJobSourcing: 'Sourcing & vendors',
  sklJobConnect: 'Connect anything',
} as const;

export const skillsHi: Record<keyof typeof skillsEn, string> = {
  sklTitle: '{skillCount} स्किल्स। एक सैलरी।',
  sklCount: '{jobs} कामों में {count} स्किल',
  sklLead: 'जो काम करवाना है उसे खोजें, या कोई काम चुनकर उसकी सारी स्किल देखें।',
  sklEvolving:
    'और यह लिस्ट बढ़ती रहती है। हर हफ़्ते नई स्किल आती हैं, ज़्यादातर आप जैसे कारोबारों के कहने पर। कोई काम जो यह अभी नहीं करता? हमें बताइए।',
  sklSearchLabel: 'स्किल खोजें',
  sklSearchPlaceholder: 'लिखें क्या चाहिए: प्रोफॉर्मा, स्टेटस, विज्ञापन…',
  sklClear: 'खोज मिटाएँ',
  sklJobsLabel: 'किसी काम की स्किल दिखाएँ',
  sklAll: 'सभी',
  sklShowing: '{count} स्किल दिख रही हैं',
  sklShowingOne: '1 स्किल दिख रही है',
  sklGroupCount: '{count} स्किल',
  sklMore: '+ {count} और',
  sklLess: 'कम दिखाएँ',
  sklEmpty: '“{query}” से कोई स्किल नहीं मिली। व्हाट्सऐप पर पूछें — शायद हम यह पहले से करते हों।',
  sklAskWa: 'व्हाट्सऐप पर पूछें',
  sklJobSales: 'सेल्स डेस्क',
  sklJobGroups: 'WhatsApp ग्रुप',
  sklJobFollowups: 'फॉलो-अप',
  sklJobSocial: 'सोशल मीडिया',
  sklJobAds: 'मेटा विज्ञापन',
  sklJobStudio: 'कंटेंट स्टूडियो',
  sklJobWebsite: 'वेबसाइट',
  sklJobOperations: 'ऑपरेशन और टीम',
  sklJobManager: 'मालिक की डेस्क',
  sklJobSourcing: 'सोर्सिंग और वेंडर',
  sklJobConnect: 'कुछ भी जोड़ें',
};

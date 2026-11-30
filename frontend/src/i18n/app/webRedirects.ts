/** Screen text for site redirects (G9.4). Every key starts with `webRedirects.`. */
import { m } from './m';

export const MESSAGES = m({
  'webRedirects.nav': { english: "Redirects", hinglish: "Redirects", hindi: "रीडायरेक्ट" },
  'webRedirects.title': { english: "Redirects", hinglish: "Redirects", hindi: "रीडायरेक्ट" },
  'webRedirects.subtitle': { english: "When an address of your site changes, send visitors and Google on to the new page instead of an error. Old addresses from a site import are added for you. Pages always come first: a redirect is only used when no page has that address.", hinglish: "Jab site ka koi address badle, visitors aur Google ko error ki jagah naye page par bhejein. Site import ke purane address apne aap jud jaate hain. Page hamesha pehle aata hai: redirect tabhi chalta hai jab us address par koi page na ho.", hindi: "जब साइट का कोई पता बदले, विज़िटर और Google को एरर की जगह नए पेज पर भेजें। साइट इम्पोर्ट के पुराने पते अपने आप जुड़ जाते हैं। पेज हमेशा पहले आता है: रीडायरेक्ट तभी चलता है जब उस पते पर कोई पेज न हो।" },
  'webRedirects.from': { english: "Old address", hinglish: "Purana address", hindi: "पुराना पता" },
  'webRedirects.to': { english: "New page", hinglish: "Naya page", hindi: "नया पेज" },
  'webRedirects.add': { english: "Add redirect", hinglish: "Redirect jodein", hindi: "रीडायरेक्ट जोड़ें" },
  'webRedirects.added': { english: "Redirect added", hinglish: "Redirect jud gaya", hindi: "रीडायरेक्ट जुड़ गया" },
  'webRedirects.addedNotLive': { english: "Redirect added, but {to} is not a live page yet: visitors will see \"not found\" until it is published.", hinglish: "Redirect jud gaya, par {to} abhi live page nahi hai: publish hone tak visitors ko \"not found\" dikhega.", hindi: "रीडायरेक्ट जुड़ गया, पर {to} अभी लाइव पेज नहीं है: प्रकाशित होने तक विज़िटर को \"not found\" दिखेगा।" },
  'webRedirects.notFoundTitle': { english: "Addresses visitors asked for that don't exist", hinglish: "Aise address jo visitors ne maange par hain nahi", hindi: "ऐसे पते जो विज़िटर ने मांगे पर हैं नहीं" },
  'webRedirects.notFoundHelp': { english: "Often old links from Google, WhatsApp forwards or printed material. Send each to the page it meant.", hinglish: "Aksar Google, WhatsApp forwards ya printed material ke purane links. Har ek ko sahi page par bhejein.", hindi: "अक्सर Google, WhatsApp फ़ॉरवर्ड या छपी सामग्री के पुराने लिंक। हर एक को सही पेज पर भेजें।" },
  'webRedirects.asked': { english: "Asked {n} time(s), last on {when}", hinglish: "{n} baar maanga, aakhri baar {when}", hindi: "{n} बार मांगा, आख़िरी बार {when}" },
  'webRedirects.redirectTo': { english: "Redirect to {to}", hinglish: "{to} par bhejein", hindi: "{to} पर भेजें" },
  'webRedirects.choose': { english: "Choose a page", hinglish: "Page chunein", hindi: "पेज चुनें" },
  'webRedirects.dismiss': { english: "Ignore", hinglish: "Ignore karein", hindi: "अनदेखा करें" },
  'webRedirects.empty': { english: "No redirects yet.", hinglish: "Abhi koi redirect nahi.", hindi: "अभी कोई रीडायरेक्ट नहीं।" },
  'webRedirects.source': { english: "Added by", hinglish: "Kisne joda", hindi: "किसने जोड़ा" },
  'webRedirects.fromImport': { english: "Site import", hinglish: "Site import", hindi: "साइट इम्पोर्ट" },
  'webRedirects.manual': { english: "You", hinglish: "Aap", hindi: "आप" },
  'webRedirects.hits': { english: "Visits sent on", hinglish: "Bheje gaye visits", hindi: "भेजी गई विज़िट" },
  'webRedirects.remove': { english: "Remove redirect", hinglish: "Redirect hatayein", hindi: "रीडायरेक्ट हटाएं" },
});

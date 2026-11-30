/** Screen text for sending blog drafts to the business's own website (G9.7). Keys start with `webBlogExport.`. */
import { m } from './m';

export const MESSAGES = m({
  'webBlogExport.title': { english: "Your own website", hinglish: "Aapki apni website", hindi: "आपकी अपनी वेबसाइट" },
  'webBlogExport.help': { english: "Save this post as a draft on {site} ({platform}), with its tracked WhatsApp button. It is not published there: you check it and publish it in {platform}.", hinglish: "Is post ko {site} ({platform}) par draft ke roop mein save karein, apne tracked WhatsApp button ke saath. Wahan ye publish nahi hota: aap {platform} mein check karke publish karein.", hindi: "इस पोस्ट को {site} ({platform}) पर ड्राफ़्ट के रूप में सेव करें, अपने ट्रैक किए गए WhatsApp बटन के साथ। वहाँ यह प्रकाशित नहीं होता: आप {platform} में जांचकर प्रकाशित करें।" },
  'webBlogExport.send': { english: "Send as a draft to {platform}", hinglish: "{platform} par draft bhejein", hindi: "{platform} पर ड्राफ़्ट भेजें" },
  'webBlogExport.sent': { english: "Saved as a draft in {platform}. Open it there to check and publish.", hinglish: "{platform} mein draft save ho gaya. Wahan kholkar check aur publish karein.", hindi: "{platform} में ड्राफ़्ट सेव हो गया। वहाँ खोलकर जांचें और प्रकाशित करें।" },
  'webBlogExport.sentOn': { english: "Draft sent {when}.", hinglish: "Draft bheja {when}.", hindi: "ड्राफ़्ट भेजा {when}।" },
  'webBlogExport.open': { english: "Open it there", hinglish: "Wahan kholein", hindi: "वहाँ खोलें" },
  // G10.6
  'webBlogExport.update': { english: "Update it on {platform}", hinglish: "{platform} par update karein", hindi: "{platform} पर अपडेट करें" },
  'webBlogExport.updated': { english: "Updated on {platform}.", hinglish: "{platform} par update ho gaya.", hindi: "{platform} पर अपडेट हो गया।" },
  'webBlogExport.liveThere': { english: "Published on your site", hinglish: "Aapki site par published", hindi: "आपकी साइट पर प्रकाशित" },
  'webBlogExport.draftThere': { english: "Draft on your site", hinglish: "Aapki site par draft", hindi: "आपकी साइट पर ड्राफ़्ट" },
  'webBlogExport.goneThere': { english: "Deleted on your site: sending makes a new draft", hinglish: "Aapki site par delete ho gaya: bhejne se naya draft banega", hindi: "आपकी साइट पर हटा दिया गया: भेजने से नया ड्राफ़्ट बनेगा" },
  'webBlogExport.viewThere': { english: "View it", hinglish: "Dekhein", hindi: "देखें" },
  'webBlogExport.liveConfirm': { english: "This post is published on your website. Sending now changes the live post there. Go ahead?", hinglish: "Ye post aapki website par published hai. Abhi bhejne se wahan ki live post badal jayegi. Aage badhein?", hindi: "यह पोस्ट आपकी वेबसाइट पर प्रकाशित है। अभी भेजने से वहाँ की लाइव पोस्ट बदल जाएगी। आगे बढ़ें?" },
  'webBlogExport.seoSent': { english: "SEO sent: {fields}", hinglish: "SEO bheja gaya: {fields}", hindi: "SEO भेजा गया: {fields}" },
  'webBlogExport.seoHelp': { english: "Also goes: the address (slug), category, tags and SEO fields (Yoast or Rank Math on WordPress; title and description on Shopify).", hinglish: "Saath mein jaata hai: address (slug), category, tags aur SEO fields (WordPress par Yoast ya Rank Math; Shopify par title aur description).", hindi: "साथ में जाता है: पता (slug), श्रेणी, टैग और SEO फ़ील्ड (WordPress पर Yoast या Rank Math; Shopify पर शीर्षक और विवरण)।" },
  'webBlogExport.f.title': { english: "SEO title", hinglish: "SEO title", hindi: "SEO शीर्षक" },
  'webBlogExport.f.description': { english: "meta description", hinglish: "meta description", hindi: "मेटा विवरण" },
  'webBlogExport.f.keyphrase': { english: "focus keyphrase", hinglish: "focus keyphrase", hindi: "मुख्य कीफ़्रेज़" },
  'webBlogExport.f.canonical': { english: "main address", hinglish: "main address", hindi: "मुख्य पता" },
  'webBlogExport.f.ogTitle': { english: "share title", hinglish: "share title", hindi: "शेयर शीर्षक" },
  'webBlogExport.f.ogDescription': { english: "share description", hinglish: "share description", hindi: "शेयर विवरण" },
  'webBlogExport.f.robots': { english: "noindex/nofollow", hinglish: "noindex/nofollow", hindi: "noindex/nofollow" },
});

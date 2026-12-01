/** Screen text for the app's Tenants screen (Leadhood team only). Every key starts with `mobileTenants.`. The rest of its words are the web page's `webTenants.` keys. */
import { m } from './m';

export const MESSAGES = m({
  'mobileTenants.menu': { english: "Tenants", hinglish: "Tenants", hindi: "टेनेंट्स" },
  'mobileTenants.menuSub': { english: "Trial and plan requests", hinglish: "Trial aur plan ki requests", hindi: "ट्रायल और प्लान के अनुरोध" },
  'mobileTenants.signedUp': { english: "Signed up {date}", hinglish: "{date} ko sign up", hindi: "{date} को साइन अप" },
  'mobileTenants.count': { english: "{n} workspace(s)", hinglish: "{n} workspace", hindi: "{n} वर्कस्पेस" },
  'mobileTenants.daysInvalid': { english: "Enter 0.5 to 90 days.", hinglish: "0.5 se 90 din daalo.", hindi: "0.5 से 90 दिन डालें।" },
  'mobileTenants.planInvalid': { english: "Enter a plan name and a price of at least ₹1.", hinglish: "Plan ka naam aur kam se kam ₹1 price daalo.", hindi: "प्लान का नाम और कम से कम ₹1 कीमत डालें।" },
  'mobileTenants.planMade': { english: "Plan made", hinglish: "Plan ban gaya", hindi: "प्लान बन गया" },
  'mobileTenants.amountWithGst': { english: "Amount with GST: ₹{amount}", hinglish: "GST ke saath amount: ₹{amount}", hindi: "GST के साथ राशि: ₹{amount}" },
  'mobileTenants.noLink': { english: "No payment link yet. The workspace sees the plan with a Pay button.", hinglish: "Abhi payment link nahi hai. Workspace ko plan Pay button ke saath dikhega.", hindi: "अभी भुगतान लिंक नहीं है। वर्कस्पेस को प्लान Pay बटन के साथ दिखेगा।" },
  'mobileTenants.copyLink': { english: "Copy link", hinglish: "Link copy karo", hindi: "लिंक कॉपी करें" },
  'mobileTenants.linkCopied': { english: "Payment link copied.", hinglish: "Payment link copy ho gaya.", hindi: "भुगतान लिंक कॉपी हो गया।" },
  'mobileTenants.closed': { english: "Request marked done.", hinglish: "Request done ho gayi.", hindi: "अनुरोध पूरा हो गया।" },
  'mobileTenants.whatsappFailed': { english: "Could not open WhatsApp.", hinglish: "WhatsApp nahi khula.", hindi: "WhatsApp नहीं खुला।" },
});

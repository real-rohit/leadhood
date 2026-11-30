import {
  isAutoReplyMessage,
  isAutoReplyMetadata,
  looksLikeAutoReply,
  notAutoReplySql,
  validateSaysNoReplyNeeded,
} from './auto-reply.util.js';

describe('looksLikeAutoReply', () => {
  it('matches WhatsApp Business greeting / away messages seen on prod', () => {
    for (const text of [
      'Thank you for contacting Tirupati Marbles And Granites! Please let us know how we can help you.',
      "Thank you for your message. We're unavailable right now, but will respond as soon as possible.",
      'Thank you for your message. We’re unavailable right now, but will respond as soon as possible.',
      'Thankyou for Contacting Unnati Trading Co Haresh Kumar Gupta',
      'Thank you for your call or message. We\'re unavailable right now, but will respond as soon as possible.',
      'Thanks For Messaging MOHAMMEDIA stone Company we’ll respond to you shortly',
      "We'll get back to you soon",
      'Welcome to HIMGIRI TILE HOUSE. How can we help you.',
      '🌟 Welcome 🌟 SANWRIYA STONES – KISHANGARH We are a leading manufacturer and supplier',
      '*Welcome to Greenspace Design😊* We\'re passionate about creating stunning spaces',
      'Namaskar 🙏 Agrawat Marbles mein aapka swagat hai. Kripya batayein, hum aapki kis prakar sahayata kar sakte hai',
      'आपने मैसेज किया इसके लिए मै आपका धन्यवाद एवं आभार प्रेषित करता हूँ मै जल्द से जल्द आपसे संपर्क करुॅगा',
      'हमें मैसेज भेजने के लिए धन्यवाद. हम अभी उपलब्ध नहीं हैं लेकिन जल्द ही आपसे संपर्क करेंगे.',
      'This is an automated message.',
      '\u200eBabaramdev Marblebmurti Handicraft से संपर्क करने के लिए धन्\u200dयवाद! कृपया हमें बताएँ',
      'thanks for choosing ali & sons sales, deals in all types of building material',
      "👋 Hello! You've reached Studio 82 — Bespokes Interior Design Studio",
      'Greetings from Business Bench!!! We are providing Interior and Exterior',
      'Hello, How May I help you? Kunal Mevcha From Vibrant Designs Pvt Ltd',
      'Namaste abhi busy hu apko jaldi reply mil jayega',
      'Hii..welcome to ♡♡Ishu marble and tiles♡♡ Harsher. Goraul .Vaishali',
      'I will reply u soon Thank for contact to Suncity Stone Creation',
      'Thank for contact Shree Balaji Granites',
      "We'll reply you shortly. Team Kalinga Stones",
    ]) {
      expect({ text, hit: looksLikeAutoReply(text) }).toEqual({ text, hit: true });
    }
  });

  it('leaves real customer messages alone', () => {
    for (const text of [
      'Hi',
      'Ok',
      'Thank you',
      'Thanks, send the price',
      'Price',
      'Do u have option of fluting on italian',
      'Sir kota ka kaam hai apna to',
      'Mujhe kam chahiye Ager h to bta dijiye',
      'I will get back to you after checking with my architect',
      'STOP',
      '[Image]',
      '',
      'Hi need marble granite 5000sq please share photo',
      'Bhaiya Alaska White kya rate mein hai',
      'Ok thank you. Send your address. Good morning 🌄',
      'Hello! Can I get more info on this?',
      'Auto generated reply?',
      'Greetings from V.B. Overseas. We are looking for Norwegian Granite (monument quality) material. Kindly confirm',
      'Greetings from **V.B. Overseas**. We have an urgent requirement for granite material',
      'Hello! I filled out your form and would like to know more about your business.',
      'Namaste Shree Ram Stones ji! Viraj Stonex mein aapka swagat hai. Aapne 13,000 sq ft *Mansoon Black Slab* ke liye pucha tha.',
    ]) {
      expect({ text, hit: looksLikeAutoReply(text) }).toEqual({ text, hit: false });
    }
    expect(looksLikeAutoReply(null)).toBe(false);
  });
});

describe('isAutoReplyMetadata / notAutoReplySql', () => {
  it('reads the flag', () => {
    expect(isAutoReplyMetadata({ isAutoReply: true })).toBe(true);
    expect(isAutoReplyMetadata({ isAutoReply: 'true' })).toBe(false);
    expect(isAutoReplyMetadata(null)).toBe(false);
  });

  it('builds the SQL filter for an alias', () => {
    expect(notAutoReplySql('m')).toBeDefined();
  });
});

describe('isAutoReplyMessage', () => {
  it('trusts the ingest flag', () => {
    expect(isAutoReplyMessage({ metadata: { isAutoReply: true }, content: 'Hi' })).toBe(true);
  });

  it('catches old, unflagged bot messages by their text', () => {
    expect(
      isAutoReplyMessage({
        metadata: {},
        content: "Thank you for your message. We're unavailable right now, but will respond as soon as possible.",
      }),
    ).toBe(true);
  });

  it('leaves real, unflagged customer messages alone', () => {
    for (const content of ['Rate', 'Hi need marble granite 5000sq please share photo', 'I will get back to you after checking with my architect']) {
      expect(isAutoReplyMessage({ metadata: {}, content })).toBe(false);
    }
    expect(isAutoReplyMessage({ metadata: null, content: null })).toBe(false);
  });
});

describe('validateSaysNoReplyNeeded', () => {
  it('is true for the "no reply needed" verdicts that paused the AI on prod (13–14 Oct 2026)', () => {
    const cases: Array<[string, string]> = [
      ["The customer's message 'Ok thanks' is an acknowledgement that does not require a reply, and the draft reply uses the generic address word 'Sir'.", 'Ok thanks'],
      ["The customer's last message is empty, so per the rule, no reply should have been sent.", ''],
      ["The customer's message consists only of emojis ('👍'), which falls under the rule requiring no response.", '👍'],
      ["The customer sent an emoji ('🙏') which falls under the rule, meaning no response should be sent.", '🙏'],
      ["The customer's message 'Okay' is a simple acknowledgement, and per the rule, I should not have sent a reply.", 'Okay'],
    ];
    for (const [reason, message] of cases) {
      expect(validateSaysNoReplyNeeded(reason, message)).toBe(true);
    }
  });

  it('is false for other violations', () => {
    expect(validateSaysNoReplyNeeded('The reply quotes a price not in the catalogue.', 'Ok')).toBe(false);
    expect(validateSaysNoReplyNeeded(null, 'Ok')).toBe(false);
  });

  it('never stays silent on a question or a real message, whatever the verdict says', () => {
    const reason = 'This is an acknowledgement and needs no reply.';
    expect(validateSaysNoReplyNeeded(reason, 'Ok thanks, what is the rate?')).toBe(false);
    expect(
      validateSaysNoReplyNeeded(reason, 'Thanks, please send photos of white marble lots for my 3000 sqft project'),
    ).toBe(false);
  });
});

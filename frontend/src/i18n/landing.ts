'use client';

import { useCallback, useLayoutEffect, useState } from 'react';
import { SKILLS, SKILL_JOBS } from '@/components/marketing/sections/employee/skills-data';
import { employeeEn, employeeHi } from './landing-sections/employee';
import { skillsEn, skillsHi } from './landing-sections/skills';
import { creditPricingEn, creditPricingHi } from './landing-sections/creditPricing';
import { APP_LANGUAGE_OPTIONS, LANDING_TO_APP, cachedSiteLocale, fromLocale, useLocaleFile, type AppLanguage } from './languages';

/** The website's languages: the same as the app's (Hinglish is app-only). */
export const LANDING_LOCALES = ['en', 'hi', 'ar', 'zh', 'ru', 'vi', 'tr', 'es', 'pt', 'fr', 'id'] as const;

export type LandingLocale = (typeof LANDING_LOCALES)[number];

const appLanguageOf = (l: LandingLocale): AppLanguage => LANDING_TO_APP[l] ?? 'english';

/** Each language in its own script, same labels as the app's picker. */
export const LANDING_LOCALE_LABELS = Object.fromEntries(
  LANDING_LOCALES.map((l) => [l, APP_LANGUAGE_OPTIONS.find((o) => o.value === appLanguageOf(l))?.label ?? l]),
) as Record<LandingLocale, string>;

const STORAGE_KEY = 'ventaiq.landing-locale';

const en = {
  ...employeeEn,
  ...skillsEn,
  ...creditPricingEn,
  navPricing: 'Pricing',
  navFaq: 'FAQ',
  login: 'Login',
  planYearly: 'or {price} a year + GST',
  planYearlyUsd: 'or {price} a year',
  planMonthsFree: '({n} months free)',
  planSeats: '{users} users · {numbers} WhatsApp numbers',
  planSeatsOneNumber: '{users} users · 1 WhatsApp number',
  planStarter: 'Starter',
  planStarterTag: 'Owner or small shop',
  planGrowth: 'Growth',
  planGrowthTag: 'Sales team of up to {users}',
  planTeam: 'Business',
  planTeamTag: 'Factories and multi-branch teams',
  getStarted: 'Get started',
  pricePerMonth: '/month',
  planGst: '+ 18% GST, so {total} a month in all',
  pricingNote:
    'Prices in Indian Rupees, plus 18% GST. WhatsApp message charges from Meta are billed at actual cost. Cancel any time; payments are not refundable. Bigger team? Talk to us for a custom plan.',
  pricingNoteUsd:
    'Prices in US dollars for businesses outside India; no GST is added. WhatsApp message charges from Meta are billed at actual cost. Cancel any time; payments are not refundable. Bigger team? Talk to us for a custom plan.',
  whatsappUs: 'WhatsApp us',
  footerProduct: 'Product',
  footerCompany: 'Company',
  footerPrivacy: 'Privacy policy',
  footerTerms: 'Terms of service',
  footerDataDeletion: 'Data deletion',
  footerRefund: 'Refund & cancellation',
  footerShipping: 'Shipping & delivery',
  footerContactPage: 'Contact us',
  footerIndustries: 'Industries',
  footerBlog: 'Blog',
  footerTools: 'Free tools',
  // ── Desktop app card (QR code to the Android app) ──
  appPopupEyebrow: 'Mobile app',
  appPopupTitle: 'Take Leadhood with you',
  appPopupBody: 'Scan with your phone to install the Leadhood app. Replies, follow-ups and AI summaries, wherever you are.',
  appPopupScan: 'Scan to install',
  appPopupPlay: 'Get it on Google Play',
  appPopupAppStore: 'Download on the App Store',
  appPopupClose: 'Close',
  language: 'Language',
  // ── Gold Hour homepage (DESIGN_SPEC §3.10.1) ──
  skipToContent: 'Skip to content',
  navLabel: 'Primary',
  brandHome: 'Leadhood home',
  menuOpen: 'Open menu',
  menuClose: 'Close menu',
  quickActions: 'Quick actions',
  whatsappShort: 'WhatsApp',
  footerNavLabel: 'Footer',
  footerApps: 'Apps',
  footerWebApp: 'Web app',
  footerAndroid: 'Android app',
  realScreens: 'Real product screens · demo workspace',
  agentFilmPlay: 'Play the AI Agent film (with sound)',
  agentFilmDuration: '1 min 52 s',
  agentFilmDesc: "A 1 min 52 s film with voice-over. Each person starts the day with a ready morning brief; the AI works leads one at a time, prepares replies, follow-ups, calls and reminders for one-tap approval, turns a photo of a paper slip into a filled form, and lets owners give instructions by voice.",
  agentFilmChaptersLabel: 'Jump to a moment in the AI Agent film',
  agentFilmChEdition: 'Morning Edition',
  agentFilmChThinking: 'Live thinking',
  agentFilmChOneLead: 'One lead at a time',
  agentFilmChAutopilot: 'Autopilot',
  agentFilmChDrafts: 'Reply drafts',
  agentFilmChSlip: 'Slip to form',
  agentFilmChOwners: 'For owners',
  agentFilmChImpact: 'Impact',
  faqMoreTitle: 'Still deciding?',
  faqMoreBody: 'Ask us anything on WhatsApp.',
} as const;

export type LandingKey = keyof typeof en;
type Dict = Record<LandingKey, string>;

const hi: Dict = {
  ...employeeHi,
  ...skillsHi,
  ...creditPricingHi,
  navPricing: 'कीमत',
  navFaq: 'सवाल',
  login: 'लॉगिन',
  planYearly: 'या {price} सालाना + GST',
  planYearlyUsd: 'या {price} सालाना',
  planMonthsFree: '({n} महीने मुफ़्त)',
  planSeats: '{users} यूज़र · {numbers} व्हाट्सऐप नंबर',
  planSeatsOneNumber: '{users} यूज़र · 1 व्हाट्सऐप नंबर',
  planStarter: 'स्टार्टर',
  planStarterTag: 'मालिक या छोटी दुकान',
  planGrowth: 'ग्रोथ',
  planGrowthTag: '{users} लोगों तक की सेल्स टीम',
  planTeam: 'बिज़नेस',
  planTeamTag: 'फ़ैक्टरी और कई ब्रांच वाली टीमें',
  getStarted: 'शुरू करें',
  pricePerMonth: '/महीना',
  planGst: '+ 18% GST, यानी कुल {total} महीना',
  pricingNote:
    'कीमतें भारतीय रुपये में, 18% GST अलग से। Meta के व्हाट्सऐप मैसेज चार्ज असली लागत पर। कभी भी कैंसल करें; भुगतान वापस नहीं होता। बड़ी टीम? कस्टम प्लान के लिए बात करें।',
  pricingNoteUsd:
    'भारत के बाहर के कारोबार के लिए कीमतें अमेरिकी डॉलर में; GST नहीं जुड़ता। Meta के व्हाट्सऐप मैसेज चार्ज असली लागत पर। कभी भी कैंसल करें; भुगतान वापस नहीं होता। बड़ी टीम? कस्टम प्लान के लिए बात करें।',
  whatsappUs: 'व्हाट्सऐप करें',
  footerProduct: 'प्रोडक्ट',
  footerCompany: 'कंपनी',
  footerPrivacy: 'प्राइवेसी नीति',
  footerTerms: 'सेवा की शर्तें',
  footerDataDeletion: 'डेटा डिलीट करें',
  footerRefund: 'रिफंड और कैंसलेशन',
  footerShipping: 'शिपिंग और डिलीवरी',
  footerContactPage: 'संपर्क करें',
  footerIndustries: 'उद्योग',
  footerBlog: 'ब्लॉग',
  footerTools: 'मुफ़्त टूल',
  // ── Desktop app card (QR code to the Android app) ──
  appPopupEyebrow: 'मोबाइल ऐप',
  appPopupTitle: 'Leadhood अपने साथ ले जाएँ',
  appPopupBody: 'फ़ोन से स्कैन करके Leadhood ऐप इंस्टॉल करें। जवाब, फ़ॉलो-अप और AI सारांश, कहीं भी।',
  appPopupScan: 'इंस्टॉल के लिए स्कैन करें',
  appPopupPlay: 'Google Play पर पाएँ',
  appPopupAppStore: 'App Store पर डाउनलोड करें',
  appPopupClose: 'बंद करें',
  language: 'भाषा',
  // ── Gold Hour homepage (DESIGN_SPEC §3.10.1) ──
  skipToContent: 'मुख्य सामग्री पर जाएँ',
  navLabel: 'मुख्य मेनू',
  brandHome: 'Leadhood होम',
  menuOpen: 'मेनू खोलें',
  menuClose: 'मेनू बंद करें',
  quickActions: 'तुरंत करें',
  whatsappShort: 'व्हाट्सऐप',
  footerNavLabel: 'फ़ुटर',
  footerApps: 'ऐप्स',
  footerWebApp: 'वेब ऐप',
  footerAndroid: 'एंड्रॉइड ऐप',
  realScreens: 'असली प्रोडक्ट स्क्रीन · डेमो वर्कस्पेस',
  agentFilmPlay: 'एआई एजेंट फ़िल्म चलाएँ (आवाज़ के साथ)',
  agentFilmDuration: '1 मिनट 52 सेकंड',
  agentFilmDesc: "1 मिनट 52 सेकंड की फ़िल्म, वॉइस-ओवर के साथ। हर व्यक्ति का दिन तैयार मॉर्निंग ब्रीफ़ से शुरू होता है; AI एक-एक करके लीड पर काम करता है, जवाब, फ़ॉलो-अप, कॉल और रिमाइंडर एक टैप में मंज़ूरी के लिए तैयार करता है, कागज़ की पर्ची की फ़ोटो से फ़ॉर्म भर देता है, और मालिक आवाज़ से निर्देश दे सकते हैं।",
  agentFilmChaptersLabel: 'एआई एजेंट फ़िल्म के किसी हिस्से पर जाएँ',
  agentFilmChEdition: 'मॉर्निंग एडिशन',
  agentFilmChThinking: 'सोचते हुए लाइव',
  agentFilmChOneLead: 'एक बार में एक लीड',
  agentFilmChAutopilot: 'ऑटोपायलट',
  agentFilmChDrafts: 'जवाब के ड्राफ़्ट',
  agentFilmChSlip: 'पर्ची से फ़ॉर्म',
  agentFilmChOwners: 'मालिकों के लिए',
  agentFilmChImpact: 'असर',
  faqMoreTitle: 'अभी सोच रहे हैं?',
  faqMoreBody: 'व्हाट्सऐप पर हमसे कुछ भी पूछें।',
};

// Hindi is written above; every other language comes from public/i18n/<language>.json
// (English text → translation), the same files the app uses.
const extras: Partial<Record<LandingLocale, Partial<Dict>>> = { hi };

function isLocale(value: string | null): value is LandingLocale {
  return !!value && (LANDING_LOCALES as readonly string[]).includes(value);
}

function detectLocale(): LandingLocale {
  if (typeof navigator === 'undefined') return 'en';
  const code = navigator.language.slice(0, 2).toLowerCase();
  return isLocale(code) ? code : 'en';
}

export function readLandingLocale(): LandingLocale {
  if (typeof window === 'undefined') return 'en';
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (isLocale(stored)) return stored;
  } catch {
    /* ignore */
  }
  return detectLocale();
}

/** Skill and job counts come from the skills list, so they grow as skills are added. */
function withCounts(text: string): string {
  return text.replace(/\{skillCount\}/g, String(SKILLS.length)).replace(/\{jobCount\}/g, String(SKILL_JOBS.length));
}

export function useLandingI18n() {
  const [locale, setLocaleState] = useState<LandingLocale>('en');

  // The visitor's saved choice (localStorage), applied before the first paint so a refresh keeps it.
  useLayoutEffect(() => {
    setLocaleState(readLandingLocale());
  }, []);

  const setLocale = useCallback((next: LandingLocale) => {
    setLocaleState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* ignore */
    }
  }, []);

  // Loads the language file and sets the page's lang/dir (Arabic → right to left).
  const ready = useLocaleFile(appLanguageOf(locale), 'site');

  const t = useCallback(
    (key: LandingKey) => {
      // Words kept in the browser from the last visit show at once; the fresh file follows.
      if (locale !== 'en') cachedSiteLocale(appLanguageOf(locale));
      const own = extras[locale]?.[key] ?? (locale === 'en' ? undefined : fromLocale(appLanguageOf(locale), en[key]));
      if (own !== undefined && (locale === 'hi' || own !== en[key])) return withCounts(own);
      // English fallback inside an RTL page: wrap in a first-strong isolate (FSI…PDI, like <bdi>)
      // so edge punctuation stays put ("Close." not ".Close") while the block stays RTL-aligned.
      return withCounts(locale === 'ar' ? `⁨${en[key]}⁩` : en[key]);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [locale, ready],
  );

  return { t, locale, setLocale, appLanguage: appLanguageOf(locale) };
}

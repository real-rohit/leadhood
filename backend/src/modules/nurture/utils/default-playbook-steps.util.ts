import { randomUUID } from 'crypto';
import type { NurturePlaybookStep } from '../../../core/database/schema/nurture.js';

type HintSet = {
  newLead: string;
  photoSilent: string;
  priceSilent: string;
  visitPending: string;
  waitingCustomer: string;
  nurturing: string;
  futureIntent: string;
  deadCold: string;
  catchAll: string;
};

const CATALOG_CFG = {
  max_items: 3,
  match_from: 'last_interest',
  fallback_strategy: 'soft_checkin',
} as const;

/**
 * Segment-specific Hinglish hints — same engagement ladder as Home Buyer.
 */
const DETAILED_HINTS: Record<string, HintSet> = {
  home_buyer: {
    newLead:
      'Lead ke material_type aur requirement_sqft ke hisaab se ready stock dikhao. Quantity confirm karo. Sqft ya timeline dobara mat poocho - already pata hai.',
    photoSilent:
      'Same material_type ka installed-in-home real photo bhejo. Unke sqft mein kitni slab lagegi wo batao.',
    priceSilent:
      'Italian select kiya hai to Indian marble ka same-look option dikhao. Finish aur quantity compare karo, rate repeat mat karo.',
    visitPending:
      'Visit ka din aur time confirm karo. Unke sqft ka poora lot ready rakhwa denge ye batao.',
    waitingCustomer:
      'Do option do - factory visit ya video call. Choice do, force mat karo. Unke sqft ka lot ek jagah ready hai ye batao.',
    nurturing:
      'Matching slab select karna zaroori hai - unke poore sqft ka lot ek saath dikha denge. Is week ya agle week poocho.',
    futureIntent:
      'Sirf naya lot update. Pressure nahi. Unka material_type mention karo taaki yaad rahe. Project_stage poocho light tarike se.',
    deadCold:
      'Unke material_type ka naya lot aaya hai - wahi dikhao jo pehle select kiya tha.',
    catchAll: 'Halka check-in. Unke material aur sqft ka reference do.',
  },
  architect_designer: {
    newLead:
      'Architect/ID ke project type (floor/wall/facade) ke hisaab se 2–3 material + finish options dikhao. Spec sheet / thickness soft confirm. Drawing pehle se hai to dobara mat maango.',
    photoSilent:
      'Same look ke installed project / showroom photos bhejo. Drawing ke basis pe kitna lot lagega approx batao — pressure mat daalo.',
    priceSilent:
      'Spec ke andar Indian vs Italian same-look compare karo. Finish/grade difference clear bolo, rate spam mat karo. Sample slab offer lightly.',
    visitPending:
      'Factory/showroom visit ya sample dispatch ka slot poocho. Unke drawing ke hisaab se matching lot ek jagah ready rakhwa denge ye batao.',
    waitingCustomer:
      'Do option do — site sample visit ya video call pe slab shortlist. Force mat karo. Spec freeze karne mein help offer karo.',
    nurturing:
      'Project timeline lightly poocho. Matching lot reserve / hold kitne din possible hai wo soft batao. Is week ya next week decision window.',
    futureIntent:
      'Sirf naya lot / finish update. Unka project type mention karo. Tender/stage soft poocho — pressure nahi.',
    deadCold:
      'Pehle discuss hue material_type ka naya lot aaya hai — wahi dikhao. Short, useful, no hard sell.',
    catchAll:
      'Halka check-in. Project type + last material reference do. Koi update chahiye to help ready hai.',
  },
  builder_project: {
    newLead:
      'Builder/project ke site type ke hisaab se bulk-friendly 2–3 options dikhao. Approx quantity / tower-floor soft confirm. Rate pehle se diya ho to repeat mat karo.',
    photoSilent:
      'Bulk lot / block photos bhejo. Delivery window aur loading readiness briefly batao. Site pe kitna buffer stock chahiye soft poocho.',
    priceSilent:
      'Bulk slab/tile compare — grade aur wastage clear bolo. Package deal soft hint, rate bomb mat daalo. Alternate Indian lot dikhao agar Italian mehengi pad rahi ho.',
    visitPending:
      'Site visit / factory visit ka din confirm karo. Unke quantity ka lot ek jagah ready rakhwa denge ye batao.',
    waitingCustomer:
      'Do option — site sample dispatch ya factory lot inspection. Decision unka. Delivery SLA soft remind.',
    nurturing:
      'Project phase / next PO window lightly poocho. Matching lot hold possible hai ye batao. Is fortnight mein quantity freeze help offer karo.',
    futureIntent:
      'Naya bulk lot update only. Project name/material mention. Next phase kab start — soft poocho.',
    deadCold:
      'Pehle wale material ka naya bulk lot ready hai — short photo + availability. No pressure.',
    catchAll:
      'Halka project check-in. Last material + approx qty reference. Koi site update?',
  },
  indian_exporter: {
    newLead:
      'Exporter ke material_type pe export-ready stock + packing readiness dikhao. Container / FOV interest lightly confirm. Destination pehle pata ho to dobara mat poocho.',
    photoSilent:
      'Comparable grades / lots ke container-style photos bhejo. Packing (crates/bundles) aur ready-to-ship timeline briefly batao.',
    priceSilent:
      'Grade/finish compare karo — export vs domestic difference clear. FOB feeling soft, rate spam mat karo. Alternate lot dikhao.',
    visitPending:
      'Sample dispatch ya factory inspection slot confirm karo. Unke order qty ka lot ready rakhwa denge ye batao.',
    waitingCustomer:
      'Do option — sample air/courier ya video lot inspection. Destination + qty soft confirm. Force mat karo.',
    nurturing:
      'Next container window / booking lightly poocho. Matching lot hold kitne din possible — soft batao.',
    futureIntent:
      'Sirf naya export lot update. Material + last destination mention. Season/demand soft poocho.',
    deadCold:
      'Pehle select material ka naya export lot aaya — short photos + packing ready note.',
    catchAll:
      'Halka exporter check-in. Material + last qty/destination reference. Koi update?',
  },
  international_buyer: {
    newLead:
      'Mirror their language. Show 2–3 export-ready options matching their material interest. Soft-confirm container vs sample. Do not re-ask known destination/qty.',
    photoSilent:
      'Send container / lot photos of the same material. Briefly mention packing and ready-to-ship timeline. Soft ask if they want a small sample first.',
    priceSilent:
      'Compare grades/finishes (premium vs value). Keep pricing light — no rate spam. Offer an alternate lot if budget seems tight.',
    visitPending:
      'Offer factory video tour or sample dispatch date. Confirm we can hold a matching lot for their qty.',
    waitingCustomer:
      'Give two options: sample courier or live video lot check. No pressure. Soft confirm next decision window.',
    nurturing:
      'Ask lightly about next container booking window. Mention how long we can hold matching stock.',
    futureIntent:
      'Only share a new lot update for their material. Soft ask when their next buying season starts.',
    deadCold:
      'New lot arrived for the material they liked earlier — short photos, ready-to-ship note, no hard sell.',
    catchAll:
      'Light check-in. Reference their material and last qty/destination. Happy to help when ready.',
  },
  marble_fitter: {
    newLead:
      'Fitter/partner ke recent job type ke hisaab se ready stock dikhao. Size/finish soft confirm. Rate pressure mat daalo — availability + pickup speed pe focus.',
    photoSilent:
      'Same material ke alternate sizes/finishes dikhao. Client ke approx sqft pe slab count hint do. Wastage tip lightly.',
    priceSilent:
      'Job margin friendly Indian same-look option dikhao. Finish compare clear. Rate spam nahi — partner pricing soft hint.',
    visitPending:
      'Factory pickup / loading time confirm karo. Unke client ke sqft ka lot ek jagah ready rakhwa denge.',
    waitingCustomer:
      'Do option — aaj/kal pickup ya next morning loading. Client visit ke saath factory walk optional. Force mat karo.',
    nurturing:
      'Next job pipeline lightly poocho. Matching lot short hold possible hai batao. Is week ka koi site?',
    futureIntent:
      'Naya lot update only. Last material mention. Koi upcoming society/project job — soft poocho.',
    deadCold:
      'Pehle wale material ka naya lot aaya — short photo + ready for pickup. No pressure.',
    catchAll:
      'Halka partner check-in. Last material + job type reference. Koi nayi requirement?',
  },
  reseller_dealer: {
    newLead:
      'Dealer ke moving SKUs ke hisaab se wholesale-friendly 2–3 lots dikhao. Stock depth + reorder speed batao. Pehle se rate diya ho to spam mat karo.',
    photoSilent:
      'Stock / new arrival photos bhejo. MOQ aur dispatch window briefly. Shelf-moving finishes soft suggest.',
    priceSilent:
      'Dealer margin friendly compare — grade clear. Bundle/lot deal soft hint, rate bomb nahi. Alternate fast-moving Indian lot.',
    visitPending:
      'Godown/factory visit ya pickup slot confirm. Unke reorder qty ka stock reserve soft offer.',
    waitingCustomer:
      'Do option — today dispatch partial ya full lot hold till weekend. Unka call. Pressure nahi.',
    nurturing:
      'Next reorder cycle lightly poocho. Fast movers ka fresh lot hold possible — soft batao.',
    futureIntent:
      'Sirf naya wholesale lot update. Last SKU mention. Season demand soft poocho.',
    deadCold:
      'Pehle chal rahe material ka naya lot — short photos + ready stock note for dealers.',
    catchAll:
      'Halka dealer check-in. Last SKU/material reference. Stock refresh chahiye to bolna.',
  },
  tiles_upgrade: {
    newLead:
      'Tiles se marble/upgrade interest pe 2–3 comparable looks dikhao. Budget band soft confirm. Jo tiles pehle discuss hue unka reference do — dobara mat poocho.',
    photoSilent:
      'Installed-home marble photos + same-look Indian/Italian options. Approx sqft upgrade estimate lightly. Maintenance tip short.',
    priceSilent:
      'Tiles budget ke near Indian marble same-look dikhao. Finish/thickness compare. Rate spam mat karo — value framing.',
    visitPending:
      'Showroom/factory visit ka din confirm. Unke room/sqft ka lot ready rakhwa denge ye batao.',
    waitingCustomer:
      'Do option — factory visit ya video pe slab shortlist. Upgrade decision unka. Force mat karo.',
    nurturing:
      'Renovation timeline lightly poocho. Matching lot hold soft offer. Is week / next week visit window.',
    futureIntent:
      'Naya look-alike lot update only. Last tiles/marble preference mention. Kab renovate — soft.',
    deadCold:
      'Pehle pasand look ka naya lot aaya — short installed + slab photos. No hard sell.',
    catchAll:
      'Halka upgrade check-in. Last look/material reference. Ready jab aap decide karo.',
  },
};

const GENERIC_DETAILED: HintSet = {
  newLead:
    'Lead ke last interest / material ke hisaab se 2–3 ready options dikhao. Quantity soft confirm. Jo pehle pata hai dobara mat poocho.',
  photoSilent:
    'Related real photos / catalog bhejo. Approx qty ya next step lightly guide karo.',
  priceSilent:
    'Same-look alternate (value option) dikhao. Finish compare clear, rate spam mat karo.',
  visitPending:
    'Visit / call / sample ka slot confirm karo. Matching lot ready rakhwa denge ye batao.',
  waitingCustomer:
    'Do clear options do — visit ya video call. Force mat karo. Decision window soft remind.',
  nurturing:
    'Next step lightly poocho. Matching stock hold soft mention. Is week / next week.',
  futureIntent:
    'Sirf naya lot/update. Last material mention. Timeline soft poocho — pressure nahi.',
  deadCold:
    'Pehle wale material ka naya lot — short useful update, no hard sell.',
  catchAll: 'Halka check-in. Last material reference. Help ready hai.',
};

function step(
  partial: Omit<NurturePlaybookStep, 'id'> & { id?: string },
): NurturePlaybookStep {
  return {
    id: partial.id || randomUUID(),
    order: partial.order,
    after_silent_hours: partial.after_silent_hours,
    match_engagement_status_slugs: partial.match_engagement_status_slugs,
    match_attempt_min: partial.match_attempt_min,
    match_attempt_max: partial.match_attempt_max,
    strategy: partial.strategy,
    strategy_config: partial.strategy_config || {},
    caption_hint: partial.caption_hint ?? null,
  };
}

/**
 * Home Buyer–style detailed playbook for any segment:
 * engagement-aware ladder + 2h first touch + catch-all fallback.
 */
export function buildDefaultPlaybookSteps(
  segmentSlug: string,
  _segmentLabel?: string,
): NurturePlaybookStep[] {
  const h = DETAILED_HINTS[segmentSlug] || GENERIC_DETAILED;
  const prefix = segmentSlug.slice(0, 2);

  return [
    step({
      id: `${prefix}1`,
      order: 1,
      after_silent_hours: 2,
      match_engagement_status_slugs: ['new_lead', 'cold_new'],
      match_attempt_min: 0,
      match_attempt_max: 0,
      strategy: 'send_related_catalog',
      strategy_config: { ...CATALOG_CFG },
      caption_hint: h.newLead,
    }),
    step({
      id: `${prefix}2`,
      order: 2,
      after_silent_hours: 24,
      match_engagement_status_slugs: ['photo_silent'],
      match_attempt_min: 1,
      match_attempt_max: 2,
      strategy: 'send_related_catalog',
      strategy_config: { ...CATALOG_CFG },
      caption_hint: h.photoSilent,
    }),
    step({
      id: `${prefix}3`,
      order: 3,
      after_silent_hours: 72,
      match_engagement_status_slugs: ['price_silent'],
      match_attempt_min: 1,
      match_attempt_max: 2,
      strategy: 'send_related_catalog',
      strategy_config: { ...CATALOG_CFG },
      caption_hint: h.priceSilent,
    }),
    step({
      id: `${prefix}4`,
      order: 4,
      after_silent_hours: 48,
      match_engagement_status_slugs: ['visit_pending'],
      match_attempt_min: 0,
      match_attempt_max: 3,
      strategy: 'ask_meeting',
      strategy_config: {},
      caption_hint: h.visitPending,
    }),
    step({
      id: `${prefix}5`,
      order: 5,
      after_silent_hours: 96,
      match_engagement_status_slugs: ['waiting_customer'],
      match_attempt_min: 2,
      match_attempt_max: 5,
      strategy: 'ask_meeting',
      strategy_config: {},
      caption_hint: h.waitingCustomer,
    }),
    step({
      id: `${prefix}6`,
      order: 6,
      after_silent_hours: 72,
      match_engagement_status_slugs: ['nurturing', 'hot_negotiation'],
      match_attempt_min: 2,
      match_attempt_max: 4,
      strategy: 'ask_meeting',
      strategy_config: {},
      caption_hint: h.nurturing,
    }),
    step({
      id: `${prefix}7`,
      order: 7,
      after_silent_hours: 720,
      match_engagement_status_slugs: ['future_intent', 'dormant'],
      match_attempt_min: 0,
      match_attempt_max: null,
      strategy: 'soft_checkin',
      strategy_config: {},
      caption_hint: h.futureIntent,
    }),
    step({
      id: `${prefix}8`,
      order: 8,
      after_silent_hours: 360,
      match_engagement_status_slugs: ['dead_cold'],
      match_attempt_min: 4,
      match_attempt_max: null,
      strategy: 'send_related_catalog',
      strategy_config: { ...CATALOG_CFG },
      caption_hint: h.deadCold,
    }),
    step({
      id: `${prefix}9`,
      order: 9,
      after_silent_hours: 168,
      match_engagement_status_slugs: [],
      match_attempt_min: 0,
      match_attempt_max: null,
      strategy: 'soft_checkin',
      strategy_config: {},
      caption_hint: h.catchAll,
    }),
  ];
}

export function defaultPlaybookName(segmentLabel: string): string {
  return `${segmentLabel} nurture`;
}

/**
 * Golden set for the product search: real customer asks (anonymised) with what a good answer is.
 * Written against one marble and granite catalog; the runner needs that catalog as a JSON file.
 * Honest answers count: for a stone we do not stock, "closest" or "no match" is correct.
 */
export type GoldenCase = {
  id: number;
  type: string;
  q: string;
  category?: string;
  color?: string;
  price?: { maxPrice?: number; minPrice?: number; cheapest?: boolean };
  memory?: string[];
  /** At least one of the top 3 must match each of these product-name patterns. */
  names?: RegExp[];
  /** The first result must match. */
  top1?: RegExp;
  /** Every one of the top 3 must be in these categories. */
  onlyCats?: string[];
  /** Every one of the top 3 must match this name / colour pattern. */
  allMatch?: RegExp;
  /** None of the top 3 may match. */
  none?: RegExp;
  outcome?: string[];
  notOutcome?: string[];
};

const HONEST = ['closest', 'no_match'];
const CLAIMS = ['exact_name', 'exact_code', 'choice_met'];

export const GOLDEN: GoldenCase[] = [
  { id: 1, type: 'named', q: 'Alaska white', top1: /^alaska white/i, outcome: ['exact_name'] },
  { id: 2, type: 'named', q: 'Alaska gold I need 18mm polished', top1: /^alaska gold/i, outcome: ['exact_name'] },
  { id: 3, type: 'named', q: 'Alaska pink granite ki photo bhejiye', top1: /^alaska pink/i },
  { id: 4, type: 'named', q: 'Bhaiya apne pass alaska red hai kya', top1: /^alaska red/i },
  { id: 5, type: 'named', q: 'Alaska ka kya rate hai', onlyCats: ['Alaska granite'] },
  { id: 6, type: 'named', q: 'michel angelo', top1: /^michael angelo/i, outcome: ['exact_name'] },
  { id: 7, type: 'named', q: 'Bulgari grey, share pictures', top1: /^bulgar/i, outcome: ['exact_name'] },
  { id: 8, type: 'named', q: 'Bottochino hoga appke pass', top1: /^bottochino/i },
  { id: 9, type: 'named', q: 'botticino', top1: /^bottochino/i },
  { id: 10, type: 'named', q: 'Patagonia white can i see', top1: /^p[ae]tagonia/i, outcome: ['exact_name'] },
  { id: 11, type: 'named', q: 'Do we have ottoman beige Italian marble', top1: /^ottoman/i },
  { id: 12, type: 'named', q: 'Looking for monalisa white granite for floor around 3000 sqfeet', top1: /^monalis/i },
  { id: 13, type: 'named', q: 'Titanium Gold lot 2 cm', top1: /^(titanium|taitnium)/i },
  { id: 14, type: 'typo', q: 'mem p whaite or chima', names: [/^p white/i, /^cheema/i] },
  { id: 15, type: 'typo', q: 'Chma granite 800sqft', top1: /^cheema/i },
  { id: 16, type: 'hindi', q: 'South Black ka rate', top1: /^south.*black/i },
  { id: 17, type: 'named', q: 'Do you have a black Galaxy granite', top1: /^black galaxy/i },
  { id: 18, type: 'named', q: '2,600 sq ft of travertine, photos and pricing', allMatch: /^trav/i },
  { id: 19, type: 'named', q: 'Tan brown from Telangana', top1: /^ten brown/i },
  { id: 20, type: 'family', q: 'Need onyx slabs', allMatch: /onyx/i },
  { id: 21, type: 'typo', q: 'calcutta volacas and satvario', names: [/volakas/i, /statuario/i] },
  { id: 22, type: 'named', q: 'P white 18mm+ polish material price', top1: /^p white/i },
  { id: 23, type: 'named', q: 'Do u have veitnam white', top1: /^vietnam white/i },
  { id: 24, type: 'missing', q: 'Makrana', outcome: HONEST },
  { id: 25, type: 'missing', q: 'White makrana marble', notOutcome: CLAIMS },
  { id: 26, type: 'missing', q: 'Wonder katni bege colour', notOutcome: CLAIMS },
  { id: 27, type: 'missing', q: 'Price for kota stone', notOutcome: CLAIMS },
  { id: 28, type: 'missing', q: 'Kadappa bhi hai kya', notOutcome: CLAIMS },
  { id: 29, type: 'missing', q: 'Kashmiri white available', notOutcome: CLAIMS },
  { id: 30, type: 'missing', q: 'Golden Galaxy South', notOutcome: CLAIMS },
  { id: 31, type: 'missing', q: 'Black perl rate', notOutcome: CLAIMS },
  { id: 32, type: 'missing', q: 'Adhunik grey, steel grey', notOutcome: CLAIMS },
  { id: 33, type: 'missing', q: 'Armani brown', notOutcome: CLAIMS },
  { id: 34, type: 'material', q: 'I want Italian marbal for home flooring', onlyCats: ['Italian marble'] },
  { id: 35, type: 'material', q: 'Kya rate he Indian marble ka', onlyCats: ['Indian Marble'] },
  { id: 36, type: 'material', q: 'Italian marble needed', price: { cheapest: true }, onlyCats: ['Italian marble'], outcome: ['choice_met'] },
  { id: 37, type: 'colour', q: 'White marble kya ret h', allMatch: /white|statuario|bianco/i, none: /blue|grey/i },
  { id: 38, type: 'colour', q: 'Pl share pics of Grey granite', top1: /^grey granite/i, none: /white|red/i },
  { id: 39, type: 'colour', q: 'black granite', allMatch: /black/i },
  { id: 40, type: 'colour', q: 'black marble', category: 'Italian marble', allMatch: /black/i },
  { id: 41, type: 'colour', q: 'white italian marble', none: /blue|grey|black/i, onlyCats: ['Italian marble'] },
  { id: 42, type: 'colour', q: 'Kitchen Green Marble', none: /white/i },
  { id: 43, type: 'colour', q: 'plain grey', category: 'Indian Marble', outcome: ['choice_relaxed', 'choice_met'] },
  { id: 44, type: 'colour', q: '6 slabs of 2 x 8 ft ka pure white granite slabs chahiye', allMatch: /white/i, notOutcome: ['exact_code'] },
  { id: 45, type: 'budget', q: 'white granite', price: { maxPrice: 100 }, allMatch: /white/i },
  { id: 46, type: 'budget', q: '', price: { maxPrice: 100 }, notOutcome: ['no_match', 'budget_none'] },
  { id: 47, type: 'budget', q: 'grey', price: { maxPrice: 250 }, allMatch: /gr[ae]y/i },
  { id: 48, type: 'budget', q: 'Italian marble', price: { minPrice: 200, maxPrice: 250 }, onlyCats: ['Italian marble'] },
  { id: 49, type: 'budget', q: 'white', price: { cheapest: true }, top1: /^p white/i },
  { id: 50, type: 'budget', q: 'Alaska White', price: { maxPrice: 160 }, outcome: ['budget_nearest', 'exact_name'], allMatch: /^alaska white/i },
  { id: 51, type: 'budget', q: '490 wala', top1: /^lava gold/i },
  { id: 52, type: 'budget', q: 'Indian marble white', price: { cheapest: true }, top1: /^venatino white/i },
  { id: 53, type: 'budget', q: 'Italian marble', price: { maxPrice: 100 }, onlyCats: ['Italian marble'], outcome: ['budget_nearest'] },
  { id: 54, type: 'use', q: 'Flooring', memory: ['Alaska granite'], names: [/./] },
  { id: 55, type: 'use', q: 'flooring', notOutcome: ['no_match'] },
  { id: 56, type: 'code', q: 'Block 682', outcome: ['exact_code'] },
  { id: 57, type: 'code', q: '3/1371', top1: /^caraman/i, outcome: ['exact_code'] },
  { id: 58, type: 'code', q: 'white granite 20 mm', notOutcome: ['exact_code'], allMatch: /white/i },
  { id: 59, type: 'mixed', q: 'All grenite and marble photo with rate', none: /zzz/, notOutcome: ['no_match'] },
  { id: 60, type: 'mixed', q: 'beige', allMatch: /./, notOutcome: ['no_match'] },
];

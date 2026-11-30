/**
 * Lists every org starts with. Cities: only well-known renamed / double-spelled places, so a value such
 * as "Bangalore" lands on the same item as "Bengaluru". Every other city comes from the org's own data
 * ("Propose from my data") or from the model for leftovers, and waits for a person as `proposed`.
 * Lead sources: the app's fixed lead sources. Customer types: the org's own customer types (segments),
 * added at run time.
 */
import {
  LEAD_SOURCE_LABELS,
  LEAD_SOURCES,
} from '../../leads/utils/lead-source.util.js';
import { OTHER_KEY } from '../contracts.js';
import type { ListItem } from './value-resolver.util.js';

type City = [
  key: string,
  label: string,
  region: string,
  country: string,
  aliases: string[],
];

const CITIES: City[] = [
  [
    'bengaluru',
    'Bengaluru',
    'Karnataka',
    'IN',
    ['bangalore', 'banglore', 'bengalore', 'bangaluru', 'blr'],
  ],
  [
    'mumbai',
    'Mumbai',
    'Maharashtra',
    'IN',
    ['bombay', 'mumbay', 'navi mumbai'],
  ],
  ['kolkata', 'Kolkata', 'West Bengal', 'IN', ['calcutta', 'kolkatta']],
  ['chennai', 'Chennai', 'Tamil Nadu', 'IN', ['madras']],
  ['delhi', 'Delhi', 'Delhi', 'IN', ['new delhi', 'dilli', 'delhi ncr', 'ncr']],
  ['gurugram', 'Gurugram', 'Haryana', 'IN', ['gurgaon', 'gurgoan']],
  ['pune', 'Pune', 'Maharashtra', 'IN', ['poona']],
  ['vadodara', 'Vadodara', 'Gujarat', 'IN', ['baroda']],
  ['mysuru', 'Mysuru', 'Karnataka', 'IN', ['mysore']],
  ['kochi', 'Kochi', 'Kerala', 'IN', ['cochin', 'ernakulam']],
  ['thiruvananthapuram', 'Thiruvananthapuram', 'Kerala', 'IN', ['trivandrum']],
  [
    'visakhapatnam',
    'Visakhapatnam',
    'Andhra Pradesh',
    'IN',
    ['vizag', 'vishakhapatnam', 'vishakapatnam'],
  ],
  [
    'varanasi',
    'Varanasi',
    'Uttar Pradesh',
    'IN',
    ['banaras', 'benaras', 'benares', 'kashi'],
  ],
  ['prayagraj', 'Prayagraj', 'Uttar Pradesh', 'IN', ['allahabad']],
  ['puducherry', 'Puducherry', 'Puducherry', 'IN', ['pondicherry', 'pondy']],
  ['kozhikode', 'Kozhikode', 'Kerala', 'IN', ['calicut']],
  ['mangaluru', 'Mangaluru', 'Karnataka', 'IN', ['mangalore']],
  ['belagavi', 'Belagavi', 'Karnataka', 'IN', ['belgaum']],
  ['hubballi', 'Hubballi', 'Karnataka', 'IN', ['hubli', 'hubli dharwad']],
  ['kalaburagi', 'Kalaburagi', 'Karnataka', 'IN', ['gulbarga']],
  [
    'hyderabad',
    'Hyderabad',
    'Telangana',
    'IN',
    ['hydrabad', 'secunderabad', 'hyd'],
  ],
  ['ahmedabad', 'Ahmedabad', 'Gujarat', 'IN', ['ahmadabad', 'amdavad']],
  ['noida', 'Noida', 'Uttar Pradesh', 'IN', ['greater noida']],
  ['kanpur', 'Kanpur', 'Uttar Pradesh', 'IN', ['cawnpore']],
  ['cuttack', 'Cuttack', 'Odisha', 'IN', []],
  ['dubai', 'Dubai', 'Dubai', 'AE', []],
];

export function builtInItems(kind: string): ListItem[] {
  if (kind === 'city')
    return [
      ...CITIES.map(([key, label, region, country, aliases]) => ({
        key,
        label,
        region,
        country,
        aliases,
      })),
      { key: OTHER_KEY, label: 'Other', isOther: true },
    ];
  if (kind === 'lead_source')
    return [
      ...LEAD_SOURCES.map((s) => ({
        key: s,
        label: LEAD_SOURCE_LABELS[s],
        aliases: [] as string[],
      })),
      { key: OTHER_KEY, label: 'Other', isOther: true },
    ];
  if (kind === 'customer_type')
    return [{ key: OTHER_KEY, label: 'Other', isOther: true }];
  return [{ key: OTHER_KEY, label: 'Other', isOther: true }];
}

export const MISSING_FILTER_VALUE = '__na__';

/** Keep in sync with backend/src/modules/leads/utils/phone-country.util.ts */
const CALLING_CODE_LABELS: Record<string, string> = {
  '1': 'US / Canada',
  '7': 'Russia / Kazakhstan',
  '20': 'Egypt',
  '27': 'South Africa',
  '30': 'Greece',
  '31': 'Netherlands',
  '32': 'Belgium',
  '33': 'France',
  '34': 'Spain',
  '36': 'Hungary',
  '39': 'Italy',
  '40': 'Romania',
  '41': 'Switzerland',
  '43': 'Austria',
  '44': 'United Kingdom',
  '45': 'Denmark',
  '46': 'Sweden',
  '47': 'Norway',
  '48': 'Poland',
  '49': 'Germany',
  '51': 'Peru',
  '52': 'Mexico',
  '53': 'Cuba',
  '54': 'Argentina',
  '55': 'Brazil',
  '56': 'Chile',
  '57': 'Colombia',
  '58': 'Venezuela',
  '60': 'Malaysia',
  '61': 'Australia',
  '62': 'Indonesia',
  '63': 'Philippines',
  '64': 'New Zealand',
  '65': 'Singapore',
  '66': 'Thailand',
  '81': 'Japan',
  '82': 'South Korea',
  '84': 'Vietnam',
  '86': 'China',
  '90': 'Turkey',
  '91': 'India',
  '92': 'Pakistan',
  '93': 'Afghanistan',
  '94': 'Sri Lanka',
  '95': 'Myanmar',
  '98': 'Iran',
  '212': 'Morocco',
  '213': 'Algeria',
  '216': 'Tunisia',
  '218': 'Libya',
  '221': 'Senegal',
  '225': "Côte d'Ivoire",
  '233': 'Ghana',
  '234': 'Nigeria',
  '237': 'Cameroon',
  '243': 'DR Congo',
  '244': 'Angola',
  '249': 'Sudan',
  '250': 'Rwanda',
  '251': 'Ethiopia',
  '254': 'Kenya',
  '255': 'Tanzania',
  '256': 'Uganda',
  '258': 'Mozambique',
  '260': 'Zambia',
  '263': 'Zimbabwe',
  '267': 'Botswana',
  '269': 'Comoros',
  '291': 'Eritrea',
  '297': 'Aruba',
  '298': 'Faroe Islands',
  '299': 'Greenland',
  '350': 'Gibraltar',
  '351': 'Portugal',
  '352': 'Luxembourg',
  '353': 'Ireland',
  '354': 'Iceland',
  '355': 'Albania',
  '356': 'Malta',
  '357': 'Cyprus',
  '358': 'Finland',
  '359': 'Bulgaria',
  '370': 'Lithuania',
  '371': 'Latvia',
  '372': 'Estonia',
  '373': 'Moldova',
  '374': 'Armenia',
  '375': 'Belarus',
  '376': 'Andorra',
  '377': 'Monaco',
  '378': 'San Marino',
  '380': 'Ukraine',
  '381': 'Serbia',
  '382': 'Montenegro',
  '383': 'Kosovo',
  '385': 'Croatia',
  '386': 'Slovenia',
  '387': 'Bosnia and Herzegovina',
  '389': 'North Macedonia',
  '420': 'Czechia',
  '421': 'Slovakia',
  '423': 'Liechtenstein',
  '500': 'Falkland Islands',
  '501': 'Belize',
  '502': 'Guatemala',
  '503': 'El Salvador',
  '504': 'Honduras',
  '505': 'Nicaragua',
  '506': 'Costa Rica',
  '507': 'Panama',
  '508': 'Saint Pierre and Miquelon',
  '509': 'Haiti',
  '590': 'Guadeloupe',
  '591': 'Bolivia',
  '592': 'Guyana',
  '593': 'Ecuador',
  '594': 'French Guiana',
  '595': 'Paraguay',
  '596': 'Martinique',
  '597': 'Suriname',
  '598': 'Uruguay',
  '599': 'Curaçao',
  '670': 'Timor-Leste',
  '672': 'Norfolk Island',
  '673': 'Brunei',
  '674': 'Nauru',
  '675': 'Papua New Guinea',
  '676': 'Tonga',
  '677': 'Solomon Islands',
  '678': 'Vanuatu',
  '679': 'Fiji',
  '680': 'Palau',
  '681': 'Wallis and Futuna',
  '682': 'Cook Islands',
  '683': 'Niue',
  '685': 'Samoa',
  '686': 'Kiribati',
  '687': 'New Caledonia',
  '688': 'Tuvalu',
  '689': 'French Polynesia',
  '690': 'Tokelau',
  '691': 'Micronesia',
  '692': 'Marshall Islands',
  '850': 'North Korea',
  '852': 'Hong Kong',
  '853': 'Macau',
  '855': 'Cambodia',
  '856': 'Laos',
  '880': 'Bangladesh',
  '886': 'Taiwan',
  '960': 'Maldives',
  '961': 'Lebanon',
  '962': 'Jordan',
  '963': 'Syria',
  '964': 'Iraq',
  '965': 'Kuwait',
  '966': 'Saudi Arabia',
  '967': 'Yemen',
  '968': 'Oman',
  '970': 'Palestine',
  '971': 'UAE',
  '972': 'Israel',
  '973': 'Bahrain',
  '974': 'Qatar',
  '975': 'Bhutan',
  '976': 'Mongolia',
  '977': 'Nepal',
  '992': 'Tajikistan',
  '993': 'Turkmenistan',
  '994': 'Azerbaijan',
  '995': 'Georgia',
  '996': 'Kyrgyzstan',
  '998': 'Uzbekistan',
  '1242': 'Bahamas',
  '1246': 'Barbados',
  '1268': 'Antigua and Barbuda',
  '1345': 'Cayman Islands',
  '1441': 'Bermuda',
  '1473': 'Grenada',
  '1664': 'Montserrat',
  '1671': 'Guam',
  '1684': 'American Samoa',
  '1758': 'Saint Lucia',
  '1784': 'Saint Vincent',
  '1787': 'Puerto Rico',
  '1809': 'Dominican Republic',
  '1829': 'Dominican Republic',
  '1849': 'Dominican Republic',
  '1868': 'Trinidad and Tobago',
  '1869': 'Saint Kitts and Nevis',
  '1876': 'Jamaica',
  '1939': 'Puerto Rico',
};

export function callingCodeSelectData(): { value: string; label: string }[] {
  const rest = Object.entries(CALLING_CODE_LABELS)
    .filter(([code]) => code !== '91')
    .sort((a, b) => a[1].localeCompare(b[1]))
    .map(([code, name]) => ({ value: code, label: `${name} (+${code})` }));
  return [{ value: '91', label: 'India (+91)' }, ...rest];
}

export function splitOpsPhone(raw: string): { code: string; national: string } {
  const digits = String(raw ?? '').replace(/\D/g, '').replace(/^00/, '');
  if (!digits) return { code: '91', national: '' };
  if (/^\d{10}$/.test(digits)) return { code: '91', national: digits };
  const codes = Object.keys(CALLING_CODE_LABELS).sort(
    (a, b) => b.length - a.length || b.localeCompare(a),
  );
  for (const code of codes) {
    if (digits.startsWith(code) && digits.length > code.length) {
      return { code, national: digits.slice(code.length) };
    }
  }
  return { code: '91', national: digits };
}

export function composeOpsPhone(code: string, national: string): string {
  const n = String(national ?? '').replace(/\D/g, '');
  if (!n) return '';
  const cc = String(code || '91').replace(/\D/g, '') || '91';
  if (cc === '91') return n;
  return `+${cc}${n}`;
}

const CALLING_CODES_BY_LENGTH = Object.keys(CALLING_CODE_LABELS).sort(
  (a, b) => b.length - a.length,
);

export function formatCallingCodeLabel(code: string): string {
  if (code === MISSING_FILTER_VALUE) return 'NA (no phone)';
  if (code === 'unknown') return 'Unknown code';
  const digits = String(code).replace(/^\+/, '').replace(/[^0-9]/g, '');
  const name = CALLING_CODE_LABELS[digits];
  if (name) return `${name} (+${digits})`;
  return digits ? `+${digits}` : `+${code}`;
}

/** Longest-prefix calling code from E.164 digits (e.g. 97150… → 971). */
export function callingCodeFromDigits(
  digits: string | null | undefined,
): string | null {
  if (!digits) return null;
  const clean = String(digits).replace(/\D/g, '');
  if (!clean) return null;
  for (const code of CALLING_CODES_BY_LENGTH) {
    if (clean.startsWith(code)) return code;
  }
  return null;
}

/** Compact country name for inbox chips — "India", "UAE", "US". */
export function countryShortLabelFromDigits(
  digits: string | null | undefined,
): string | null {
  const code = callingCodeFromDigits(digits);
  if (!code) return null;
  const name = CALLING_CODE_LABELS[code];
  return name ? name.split(' / ')[0] : `+${code}`;
}

/** Available even while aggregate counts are loading or unavailable. */
export function phoneCountryOptions(
  counts: Record<string, number> = {},
  selected: string[] = [],
) {
  const codes = [...new Set([
    ...Object.keys(CALLING_CODE_LABELS),
    'unknown',
    MISSING_FILTER_VALUE,
    ...Object.keys(counts),
    ...selected,
  ])];
  return codes
    .sort((a, b) =>
      (counts[b] ?? 0) - (counts[a] ?? 0) ||
      formatCallingCodeLabel(a).localeCompare(formatCallingCodeLabel(b)),
    )
    .map((value) => ({
      value,
      label: typeof counts[value] === 'number'
        ? `${formatCallingCodeLabel(value)} (${counts[value]})`
        : formatCallingCodeLabel(value),
    }));
}

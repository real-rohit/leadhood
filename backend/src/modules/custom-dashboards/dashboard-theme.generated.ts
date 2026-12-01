// GENERATED — edit design/tokens.json, then run `npm run tokens:gen`. Do not edit by hand.
/* eslint-disable */

/** Palette ramps saved dashboards are recolored to (index 0 lightest … 9 darkest). */
export const DASHBOARD_RAMPS = {
  stone: ['#FBFAF6', '#F1EEE7', '#E8E3D8', '#D9D3C6', '#BDB8AE', '#9A9AA0', '#757A8C', '#5E657B', '#3A4260', '#16203F'],
  navy: ['#EEF1F9', '#E3E8F6', '#C3CDEA', '#97A6D6', '#6479BC', '#3A519C', '#16296B', '#112159', '#0D1A47', '#0A1336'],
  gold: ['#FBF6EA', '#F4E7C6', '#EBD49C', '#E2BF72', '#D5A852', '#C99536', '#A97B26', '#8A621C', '#7A5714', '#5A400E'],
  jade: ['#EAF2EF', '#D5E5DE', '#B0CFC3', '#86B5A4', '#5F9A86', '#3E7F6A', '#1D5747', '#174A3C', '#123C31', '#0D2F26'],
  brick: ['#FBEDEA', '#F4D5CF', '#E8AEA3', '#DB8576', '#CF6352', '#C24D3B', '#A93F30', '#8C3428', '#712A21', '#57211A'],
  terracotta: ['#FBF0E6', '#F5DCC5', '#EBBE93', '#E09F62', '#D5843B', '#C87228', '#AD601F', '#8F4F1A', '#733F15', '#583011'],
  rose: ['#F9EEF0', '#F0D6DB', '#E2B0BA', '#D38898', '#C5687C', '#B65468', '#9C4457', '#803848', '#652C39', '#4B212A'],
} as const;

/** Every color the app itself uses; these are kept as they are. */
export const THEME_COLORS: readonly string[] = ['#FBFAF6', '#F1EEE7', '#E8E3D8', '#D9D3C6', '#BDB8AE', '#9A9AA0', '#757A8C', '#5E657B', '#3A4260', '#16203F', '#C9C2B5', '#ADA595', '#918A7C', '#777064', '#5E584F', '#4A453D', '#3A362F', '#2E2B25', '#26231F', '#1C1A17', '#EEF1F9', '#E3E8F6', '#C3CDEA', '#97A6D6', '#6479BC', '#3A519C', '#16296B', '#112159', '#0D1A47', '#0A1336', '#FBF6EA', '#F4E7C6', '#EBD49C', '#E2BF72', '#D5A852', '#C99536', '#A97B26', '#8A621C', '#7A5714', '#5A400E', '#EAF2EF', '#D5E5DE', '#B0CFC3', '#86B5A4', '#5F9A86', '#3E7F6A', '#1D5747', '#174A3C', '#123C31', '#0D2F26', '#F7F1E3', '#EBDDBE', '#DCC594', '#C9A968', '#B38F45', '#9E7C30', '#8A6B22', '#73591C', '#5E4816', '#493810', '#FBEDEA', '#F4D5CF', '#E8AEA3', '#DB8576', '#CF6352', '#C24D3B', '#A93F30', '#8C3428', '#712A21', '#57211A', '#FBF0E6', '#F5DCC5', '#EBBE93', '#E09F62', '#D5843B', '#C87228', '#AD601F', '#8F4F1A', '#733F15', '#583011', '#FBF5E3', '#F4E6BC', '#EBD38D', '#E0BE5E', '#D4AA38', '#C49A22', '#A9821A', '#8A6A16', '#6D5412', '#51400E', '#EEF2F6', '#D7E0EA', '#B1C3D6', '#89A4C0', '#6787AB', '#4F7197', '#3F5E80', '#334D69', '#283D53', '#1E2E3F', '#EBF3F4', '#CFE3E5', '#A3CACE', '#76AFB5', '#52979E', '#3C838B', '#2F6E75', '#265A60', '#1E474C', '#163538', '#F9EEF0', '#F0D6DB', '#E2B0BA', '#D38898', '#C5687C', '#B65468', '#9C4457', '#803848', '#652C39', '#4B212A', '#F3F4E6', '#E3E6C6', '#CBD199', '#B1B96B', '#9AA448', '#899236', '#737C2B', '#5E6624', '#4A501D', '#363A15', '#E7FEFF', '#D2FBFF', '#B3F5FD', '#8DEFFB', '#5FE6F7', '#34DCF3', '#09D0EF', '#07A9C2', '#087C8F', '#0A5664', '#D9EEF1', '#F1FDFE', '#B6D8DD', '#646A7E', '#000000', '#FFFFFF', '#06303A', '#060C24', '#EDE5D8', '#C9C1B6', '#CFE3F0', '#2E3136', '#45403A', '#3D4148', '#25D366', '#E1306C', '#0084FF', '#1877F2', '#0A66C2', '#FF0000', '#070B14', '#14304D', '#22D3EE', '#A5F3FC', '#F43F5E', '#FECDD3', '#F59E0B', '#FDE68A', '#334155', '#64748B', '#2A0712', '#2A1A05', '#0B1220', '#071A2A', '#0F1E32', '#FFD60A', '#2EE86B', '#5CF2FF', '#FF4FA3', '#FF8A1F', '#FF3B30', '#C6FF3D', '#3DA9FF', '#A66BFF', '#FFF3D6', '#FF6F61', '#7DFFD1', '#111111', '#FFE97A', '#B8F0C2', '#FFC2D6', '#BFE3FF', '#D93025', '#2B2B2B', '#F6FEFF'];

/** What each part of a dashboard should use. */
export const DASHBOARD_THEME = {
  pageBackground: '#F6FEFF',
  card: '#FFFFFF',
  subtle: '#E7FEFF',
  border: '#D9EEF1',
  borderStrong: '#B6D8DD',
  text: '#16203F',
  textSecondary: '#5E657B',
  textMuted: '#646A7E',
  primary: '#087C8F',
  primaryHover: '#0A5664',
  primarySoft: '#D2FBFF',
  onPrimary: '#FBFAF6',
  accent: '#A97B26',
  accentSoft: '#F4E7C6',
  success: '#1D5747',
  successSoft: '#D5E5DE',
  danger: '#A93F30',
  dangerSoft: '#FBEDEA',
  warning: '#8F4F1A',
  warningSoft: '#FBF0E6',
  info: '#3F5E80',
  infoSoft: '#EEF2F6',
} as const;

export const DASHBOARD_SERIES = ['#09D0EF', '#16296B', '#A97B26', '#1D5747', '#AD601F', '#2F6E75', '#9C4457', '#737C2B', '#A93F30'] as const;

export const DASHBOARD_FONTS = { heading: 'Fraunces', body: 'Inter', mono: 'Geist Mono' } as const;

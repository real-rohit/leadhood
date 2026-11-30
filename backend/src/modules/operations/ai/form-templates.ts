import type { OpsFieldDefinition, OpsFormSettings } from '../../../core/database/schema/operations.js';

/**
 * Ready forms by industry, already set up for AI (purpose, hints, other names, rules).
 * Static data: making a form from one costs no AI credits.
 */
export type FormTemplate = {
  id: string;
  industries: string[];
  name: string;
  description: string;
  fields: OpsFieldDefinition[];
  settings: Partial<OpsFormSettings>;
};

const f = (field: OpsFieldDefinition): OpsFieldDefinition => field;

export const FORM_TEMPLATES: FormTemplate[] = [
  {
    id: 'gate_pass',
    industries: ['manufacturing', 'trading', 'warehouse', 'stone'],
    name: 'Gate pass',
    description: 'Every vehicle or material that goes in or out of the gate.',
    fields: [
      f({ key: 'direction', label: 'In or out', type: 'select', options: ['In', 'Out'], required: true, optionAliases: { In: ['inward', 'aaya', 'andar'], Out: ['outward', 'gaya', 'bahar', 'dispatch'] }, aiHint: 'Did the vehicle come in or go out.' }),
      f({ key: 'vehicle_no', label: 'Vehicle number', type: 'text', required: true, aliases: ['gaadi', 'truck no', 'vehicle'], aiHint: 'Indian number plate like GJ01AB1234.', example: 'GJ01AB1234' }),
      f({ key: 'party', label: 'Party', type: 'text', aliases: ['customer', 'supplier', 'firm'], aiHint: 'Company the material is for or from.' }),
      f({ key: 'material', label: 'Material', type: 'text', aliases: ['maal', 'item', 'goods'], aiHint: 'What is loaded.' }),
      f({ key: 'qty', label: 'Quantity', type: 'number', aliases: ['nag', 'pcs', 'qty'], parse: 'k_lakh' }),
      f({ key: 'time', label: 'Time', type: 'time', defaultValue: 'now' }),
    ],
    settings: { aiPurpose: 'A guard posts the vehicle number and material when a truck enters or leaves.', duplicateCheck: { keys: ['vehicle_no', 'direction'], windowDays: 1 } },
  },
  {
    id: 'job_card',
    industries: ['manufacturing', 'service', 'repair', 'garage'],
    name: 'Job card',
    description: 'One job for a machine or customer item: what was done, by whom, how long.',
    fields: [
      f({ key: 'job_no', label: 'Job number', type: 'autonumber', autoNumber: { prefix: 'JOB-' } }),
      f({ key: 'customer', label: 'Customer', type: 'text', required: true, aliases: ['party', 'client'] }),
      f({ key: 'item', label: 'Item', type: 'text', aliases: ['machine', 'product', 'maal'], aiHint: 'The machine or item worked on.' }),
      f({ key: 'work', label: 'Work done', type: 'textarea', aiHint: 'Short list of what was done.' }),
      f({ key: 'start_date', label: 'Start date', type: 'date', defaultValue: 'today', parse: 'date_dmy' }),
      f({ key: 'end_date', label: 'End date', type: 'date', parse: 'date_dmy' }),
      f({ key: 'status', label: 'Status', type: 'select', options: ['Open', 'Done'], optionAliases: { Done: ['ho gaya', 'complete', 'finished', 'pakka'] } }),
    ],
    settings: { aiPurpose: 'A worker reports a job started or finished on a machine or customer item.', rules: [{ left: 'end_date', op: 'gte', right: '@start_date', message: 'End date cannot be before the start date' }] },
  },
  {
    id: 'quality_check',
    industries: ['manufacturing', 'stone', 'textile', 'food'],
    name: 'Quality check',
    description: 'Check of a lot or batch with pass / fail and photos.',
    fields: [
      f({ key: 'lot', label: 'Lot / batch', type: 'text', required: true, aliases: ['batch', 'lot no', 'block'] }),
      f({ key: 'result', label: 'Result', type: 'select', options: ['Pass', 'Fail', 'Rework'], required: true, optionAliases: { Pass: ['ok', 'theek', 'sahi'], Fail: ['reject', 'kharab', 'not ok'] } }),
      f({ key: 'defect', label: 'Defect', type: 'text', showIf: { field: 'result', op: 'neq', value: 'Pass' }, aiHint: 'What is wrong, only when not passed.' }),
      f({ key: 'rating', label: 'Grade', type: 'rating', max: 5 }),
      f({ key: 'photos', label: 'Photos', type: 'file', accept: 'image', maxFiles: 5 }),
    ],
    settings: { aiPurpose: 'QC person posts the lot number, pass or fail and photos.', rules: [{ left: 'defect', op: 'required_if', right: '@result', message: 'Write the defect when the lot is not passed' }] },
  },
  {
    id: 'dispatch',
    industries: ['trading', 'manufacturing', 'distribution'],
    name: 'Dispatch',
    description: 'Goods sent to a customer with vehicle and quantity.',
    fields: [
      f({ key: 'customer', label: 'Customer', type: 'text', required: true, aliases: ['party', 'buyer'] }),
      f({ key: 'invoice', label: 'Invoice number', type: 'text', aliases: ['bill no', 'bill'] }),
      f({ key: 'item', label: 'Item', type: 'text', aliases: ['maal', 'goods', 'particular'] }),
      f({ key: 'qty', label: 'Quantity', type: 'number', parse: 'k_lakh', aliases: ['nag', 'pcs'] }),
      f({ key: 'vehicle_no', label: 'Vehicle number', type: 'text', aliases: ['gaadi', 'truck'] }),
      f({ key: 'date', label: 'Date', type: 'date', defaultValue: 'today', parse: 'date_dmy' }),
    ],
    settings: { aiPurpose: 'Someone posts that goods left for a customer, often with a bill or LR photo.', duplicateCheck: { keys: ['invoice'], windowDays: 30 } },
  },
  {
    id: 'attendance',
    industries: ['any'],
    name: 'Attendance',
    description: 'Daily check-in with place.',
    fields: [
      f({ key: 'status', label: 'Status', type: 'select', options: ['Present', 'Half day', 'Leave'], required: true, optionAliases: { Present: ['p', 'aa gaya', 'in'], Leave: ['chutti', 'off', 'absent'] } }),
      f({ key: 'in_time', label: 'In time', type: 'time', defaultValue: 'now' }),
      f({ key: 'place', label: 'Place', type: 'location' }),
    ],
    settings: { aiPurpose: 'A team member marks the day as present, half day or leave.' },
  },
  {
    id: 'site_visit',
    industries: ['sales', 'construction', 'service'],
    name: 'Site visit',
    description: 'A visit to a customer or site with notes and next step.',
    fields: [
      f({ key: 'customer', label: 'Customer', type: 'text', required: true, aliases: ['party', 'client'] }),
      f({ key: 'phone', label: 'Phone', type: 'phone' }),
      f({ key: 'notes', label: 'Notes', type: 'textarea', aiHint: 'What was discussed, in short.' }),
      f({ key: 'next_step', label: 'Next step', type: 'select', options: ['Call again', 'Send quote', 'Closed', 'Lost'], optionAliases: { 'Send quote': ['quotation', 'rate bhejo'], Lost: ['nahi chahiye', 'not interested'] } }),
      f({ key: 'place', label: 'Place', type: 'location' }),
    ],
    settings: { aiPurpose: 'A salesperson reports a visit, often as a voice note.' },
  },
];

export function listTemplates(industry?: string) {
  const want = industry?.trim().toLowerCase();
  return FORM_TEMPLATES.filter((t) => !want || t.industries.includes(want) || t.industries.includes('any')).map((t) => ({
    id: t.id,
    name: t.name,
    description: t.description,
    industries: t.industries,
    questions: t.fields.map((q) => q.label),
  }));
}

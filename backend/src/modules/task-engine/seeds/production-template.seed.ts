import type {
  ProcessAssigneeMode,
  ProcessNextRule,
  ProcessProof,
  ProcessSlaFrom,
} from '../../../core/database/schema/task_engine.js';

/**
 * Starting point for the Production chain, taken from Ankit sir's spec (sections 3
 * and 17). Only a first draft: the owner edits every step, person and timing from
 * Settings → Task Engine. Forms resolve by id first, then by name pattern, so the
 * seed also works on copies of the org whose form ids differ.
 */
export interface SeedForm {
  ref: string;
  id?: string;
  namePattern: RegExp;
}

export interface SeedStep {
  key: string;
  name: string;
  forms: SeedForm[];
  /** First names as the spec writes them; matched against org members. */
  people: string[];
  assigneeMode?: ProcessAssigneeMode;
  slaHours: number | null;
  slaFrom: ProcessSlaFrom;
  slaAnchorStepKeys?: string[];
  proof: ProcessProof;
  kittingItems?: string[];
  /** formRef in a rule is swapped for the resolved form id. */
  nextRules: (Omit<ProcessNextRule, 'when'> & {
    when: (ProcessNextRule['when'] & { formRef?: string }) | null;
  })[];
}

export const PRODUCTION_START_FORM: SeedForm = {
  ref: 'block_form',
  id: '6498356d-89ba-41c4-9a33-bcbffd29f765',
  namePattern: /^block form$/i,
};

export const PRODUCTION_TEMPLATE = {
  name: 'Production',
  subjectKeyField: 'block_number',
  subjectLabel: 'Block',
  infoFields: [
    'block_quality',
    'marka',
    'mines_number',
    'weight',
    'block_arrival_date',
    'factory_name',
  ],
};

const DAY = 24;

export const PRODUCTION_STEPS: SeedStep[] = [
  {
    key: 'gantry',
    name: 'Gantry',
    forms: [
      {
        ref: 'gantry',
        id: '647da63f-eb7d-4c6c-93b3-ee1bf650fb63',
        namePattern: /gantry/i,
      },
    ],
    people: ['Ganesh'],
    slaHours: 2 * DAY,
    slaFrom: 'chain_start',
    proof: 'form',
    nextRules: [
      { when: { field: 'next_action', op: 'eq', value: 'Tenex' }, go: 'tenex' },
      {
        when: { field: 'next_action', op: 'eq', value: 'Vaccum' },
        go: 'vacuum',
      },
      {
        when: { field: 'next_action', op: 'eq', value: 'Dressing' },
        go: 'dressing',
      },
      {
        when: { field: 'next_action', op: 'eq', value: 'Cutting' },
        go: 'cutting',
      },
      { when: null, go: 'tenex' },
    ],
  },
  {
    key: 'tenex',
    name: 'Tenex',
    forms: [
      {
        ref: 'tenex',
        id: '935ec10b-d46c-448c-b639-2961198a133c',
        namePattern: /^tenex$/i,
      },
    ],
    people: ['Ganesh'],
    slaHours: 10 * DAY,
    slaFrom: 'chain_start',
    proof: 'form',
    kittingItems: [
      'Resin / Regzine stock mein hai',
      'Hardner stock mein hai',
      'Stone powder stock mein hai',
    ],
    nextRules: [{ when: null, go: 'dressing' }],
  },
  {
    key: 'vacuum',
    name: 'Vacuum',
    forms: [
      {
        ref: 'vacuum',
        id: '059e7dc6-622a-456c-883d-3896daa77c91',
        namePattern: /vacuum|vaccum/i,
      },
    ],
    people: ['Ganesh'],
    slaHours: 10 * DAY,
    slaFrom: 'chain_start',
    proof: 'form',
    kittingItems: [
      'Net stock mein hai',
      'Plastic panni stock mein hai',
      'Tape stock mein hai',
    ],
    nextRules: [{ when: null, go: 'dressing' }],
  },
  {
    key: 'dressing',
    name: 'Dressing',
    forms: [
      {
        ref: 'dressing',
        id: '0e1de882-ff02-4f9b-aa66-16f81623882d',
        namePattern: /^dressing$/i,
      },
    ],
    people: ['Sonu'],
    slaHours: 2 * DAY,
    slaFrom: 'prev_done',
    proof: 'form',
    nextRules: [{ when: null, go: 'cutting' }],
  },
  {
    key: 'cutting',
    name: 'Cutting',
    forms: [
      {
        ref: 'cutting_blade',
        id: '98d8003e-8923-4dc2-8ade-34b6ec950af5',
        namePattern: /cutting.*blade/i,
      },
      {
        ref: 'cutting_wire',
        id: '106f01d0-8228-46f8-b6b3-0b71f8385d74',
        namePattern: /thin wire cutting/i,
      },
    ],
    people: ['Ajay', 'Ganesh'],
    slaHours: 10 * DAY,
    slaFrom: 'step_done',
    slaAnchorStepKeys: ['tenex', 'vacuum'],
    proof: 'form',
    kittingItems: ['Blade / wire reel ready', 'Trolly number pata hai'],
    nextRules: [
      { when: { formRef: 'cutting_wire' }, go: 'fiber_italian' },
      { when: { formRef: 'cutting_blade' }, go: 'fiber_alaska' },
      { when: null, go: 'fiber_alaska' },
    ],
  },
  {
    key: 'fiber_alaska',
    name: 'Fiber Alaska',
    forms: [
      {
        ref: 'fiber_alaska',
        id: '11e29531-813a-4208-ac26-cfef975e7d2d',
        namePattern: /fyber alaska|fiber alaska/i,
      },
    ],
    people: ['Ajay'],
    slaHours: 2 * DAY,
    slaFrom: 'prev_done',
    proof: 'form',
    kittingItems: [
      'GP stock mein hai',
      'Fiber stock mein hai',
      'Hardner stock mein hai',
      'Colour stock mein hai',
    ],
    nextRules: [{ when: null, go: 'grinding' }],
  },
  {
    key: 'fiber_italian',
    name: 'Fiber Italian',
    forms: [
      { ref: 'fiber_italian', namePattern: /fyber italian|fiber italian/i },
    ],
    people: ['Sukhdev'],
    slaHours: 2 * DAY,
    slaFrom: 'prev_done',
    proof: 'form',
    kittingItems: [
      'GP stock mein hai',
      'Fiber stock mein hai',
      'Hardner stock mein hai',
      'Colour stock mein hai',
    ],
    nextRules: [{ when: null, go: 'sample_pic' }],
  },
  {
    key: 'grinding',
    name: 'Grinding',
    forms: [
      {
        ref: 'grinding',
        id: 'd0315291-5119-4beb-9e77-5af0ad2f0746',
        namePattern: /^grinding$/i,
      },
    ],
    people: ['Ajay'],
    slaHours: 2 * DAY,
    slaFrom: 'prev_done',
    proof: 'photo',
    nextRules: [{ when: null, go: 'resin' }],
  },
  {
    key: 'sample_pic',
    name: 'Sample pic',
    forms: [
      {
        ref: 'sample_pic',
        id: '224222f0-cf31-48c5-98c2-1b18f9c715aa',
        namePattern: /sample slab/i,
      },
    ],
    people: ['Mohsin', 'Ganesh', 'Sonu'],
    slaHours: 2 * DAY,
    slaFrom: 'prev_done',
    proof: 'photo',
    nextRules: [{ when: null, go: 'sample_polish' }],
  },
  {
    key: 'sample_polish',
    name: 'Sample polish',
    forms: [{ ref: 'sample_polish', namePattern: /sample polish/i }],
    people: ['Mohsin', 'Ganesh', 'Sonu'],
    slaHours: 2 * DAY,
    slaFrom: 'prev_done',
    proof: 'photo',
    nextRules: [{ when: null, go: 'resin' }],
  },
  {
    key: 'resin',
    name: 'Resin',
    forms: [
      {
        ref: 'resin_rexzine',
        id: '42394a5c-5617-4117-86e9-0542f819751d',
        namePattern: /^rexzine$/i,
      },
      {
        ref: 'resin_ajay',
        id: '8dc54d3d-950f-4df6-a71e-923eeff80b11',
        namePattern: /rexine ajay/i,
      },
    ],
    people: ['Ganesh', 'Ajay'],
    slaHours: 2 * DAY,
    slaFrom: 'prev_done',
    proof: 'form',
    kittingItems: [
      'Resin stock mein hai',
      'Hardner stock mein hai',
      'Pigment stock mein hai',
    ],
    nextRules: [{ when: null, go: 'polish' }],
  },
  {
    key: 'polish',
    name: 'Polish',
    forms: [
      {
        ref: 'polish',
        id: '10cd7df8-2784-4f73-bb66-283450874360',
        namePattern: /slab polish/i,
      },
    ],
    people: ['Mohsin'],
    slaHours: 2 * DAY,
    slaFrom: 'prev_done',
    proof: 'photo',
    nextRules: [{ when: null, go: 'challan' }],
  },
  {
    key: 'challan',
    name: 'Challan',
    forms: [
      {
        ref: 'challan',
        id: '0d6ac435-3f32-4af4-acbb-2337d8156816',
        namePattern: /chalaan|challan|gate pass/i,
      },
    ],
    people: ['Vikram'],
    slaHours: 2 * DAY,
    slaFrom: 'prev_done',
    proof: 'form',
    kittingItems: ['Gaadi number pata hai', 'Party / destination pata hai'],
    nextRules: [
      {
        when: { field: 'destination', op: 'eq', value: 'Customer' },
        go: 'dispatch',
      },
      {
        when: { field: 'destination', op: 'eq', value: 'Dusri factory' },
        go: '@stop',
      },
      { when: null, go: 'warehouse' },
    ],
  },
  {
    key: 'warehouse',
    name: 'Warehouse',
    forms: [
      {
        ref: 'warehouse',
        id: 'f84bdb0a-761b-4b4f-94d1-085dd2a0af4d',
        namePattern: /warehouse/i,
      },
    ],
    people: [],
    slaHours: 2 * DAY,
    slaFrom: 'prev_done',
    proof: 'photo',
    nextRules: [{ when: null, go: 'dispatch' }],
  },
  {
    key: 'dispatch',
    name: 'Dispatch',
    forms: [
      {
        ref: 'dispatch',
        id: 'cf32612a-b3f6-464c-89c5-6a05ba6b5ee7',
        namePattern: /dispatch to customer/i,
      },
    ],
    people: ['Ratan', 'Mohsin'],
    slaHours: null,
    slaFrom: 'prev_done',
    proof: 'form',
    nextRules: [{ when: null, go: '@end' }],
  },
];

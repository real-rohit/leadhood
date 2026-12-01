/**
 * "Order to Dispatch" starter: plain config built only from generic pieces
 * (autonumber, rollup, record lookups, done-when gates, verify step, child chain).
 * Nothing in the engine knows about orders; an owner can change every part of it
 * after installing, or build the same thing by hand.
 *
 * Form refs (`@order`, `@sourcing`…) are replaced by the new form ids on install.
 */
import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';
import type {
  ProcessStepGate,
  ProcessStepVerify,
} from '../../../core/database/schema/task_engine.js';

export interface StarterForm {
  ref: string;
  name: string;
  description: string;
  fields: OpsFieldDefinition[];
  /** Assignee question naming the entry's owner (own-records access). */
  ownerFieldKey?: string;
}

export interface StarterStep {
  key: string;
  name: string;
  formRef: string;
  /** More forms that also count on this step (e.g. market lot or own production). */
  extraFormRefs?: string[];
  instructions: string;
  next: string;
  gate?: ProcessStepGate;
  verify?: ProcessStepVerify;
}

export interface StarterChain {
  ref: string;
  name: string;
  startFormRef: string;
  subjectKeyField: string;
  subjectLabel: string;
  infoFields: string[];
  boardColumns: string[];
  steps: StarterStep[];
  /** formRef → chain ref started per linked entry. */
  childChains: { formRef: string; chainRef: string }[];
}

export interface StarterTemplate {
  key: string;
  name: string;
  description: string;
  forms: StarterForm[];
  chains: StarterChain[];
}

const orderLink = (label = 'Order'): OpsFieldDefinition => ({
  key: 'order',
  label,
  type: 'lookup',
  required: true,
  referenceFormId: '@order',
  lookupSearch: true,
});

export const ORDER_TO_DISPATCH: StarterTemplate = {
  key: 'order_to_dispatch',
  name: 'Order to Dispatch',
  description:
    'Order entry, stock check, market sourcing over many vendor lots and/or making it in company (block cutting, fiber, finishing), sample approval per lot, measurement, customer PO, advance proof and verify, partial dispatch and delivery close.',
  forms: [
    {
      ref: '@order',
      name: 'Order',
      description:
        'One customer order. Totals below fill themselves from the linked entries.',
      ownerFieldKey: 'salesperson',
      fields: [
        {
          key: 'order_no',
          label: 'Order number',
          type: 'autonumber',
          autoNumber: { prefix: 'ORD-', pad: 4 },
        },
        {
          key: 'customer',
          label: 'Customer',
          type: 'lookup',
          referenceKind: 'lead',
          required: true,
        },
        {
          key: 'salesperson',
          label: 'Salesperson',
          type: 'assignee',
          assigneeMode: 'all',
        },
        { key: 'product', label: 'Product', type: 'text', required: true },
        {
          key: 'qty',
          label: 'Ordered quantity',
          type: 'number',
          unit: 'sq ft',
          required: true,
          min: 0,
        },
        {
          key: 'own_stock',
          label: 'From own stock',
          type: 'number',
          unit: 'sq ft',
          min: 0,
          helpText: 'What our own stock covers (0 if none).',
        },
        {
          key: 'source_plan',
          label: 'How we get it',
          type: 'select',
          options: ['Market', 'Make in company', 'Both'],
          required: true,
          helpText:
            'Market lots, our own production, or both. Totals below count both.',
        },
        {
          key: 'to_source',
          label: 'To get (market or make)',
          type: 'formula',
          expression: '{qty} - {own_stock}',
          unit: 'sq ft',
        },
        {
          key: 'sourced',
          label: 'Sourced (purchased)',
          type: 'rollup',
          rollup: {
            formId: '@sourcing',
            linkKey: 'order',
            op: 'sum',
            valueKey: 'qty',
            filter: { field: 'status', op: 'eq', value: 'Purchased' },
          },
        },
        {
          key: 'lots_found',
          label: 'Lots found',
          type: 'rollup',
          rollup: { formId: '@sourcing', linkKey: 'order', op: 'count' },
        },
        {
          key: 'produced',
          label: 'Made in company (finished)',
          type: 'rollup',
          rollup: {
            formId: '@production',
            linkKey: 'order',
            op: 'sum',
            valueKey: 'finished',
          },
        },
        {
          key: 'left_to_source',
          label: 'Left to source',
          type: 'formula',
          expression: '{to_source} - {sourced} - {produced}',
          unit: 'sq ft',
        },
        {
          key: 'advance_status',
          label: 'Advance status',
          type: 'rollup',
          rollup: {
            formId: '@advance_verify',
            linkKey: 'order',
            op: 'latest',
            valueKey: 'result',
          },
        },
        {
          key: 'dispatched',
          label: 'Dispatched',
          type: 'rollup',
          rollup: {
            formId: '@dispatch',
            linkKey: 'order',
            op: 'sum',
            valueKey: 'qty',
          },
        },
        {
          key: 'left_to_dispatch',
          label: 'Left to dispatch',
          type: 'formula',
          expression: '{qty} - {dispatched}',
          unit: 'sq ft',
        },
        {
          key: 'delivered',
          label: 'Delivered',
          type: 'rollup',
          rollup: {
            formId: '@delivery',
            linkKey: 'order',
            op: 'sum',
            valueKey: 'qty',
          },
        },
        { key: 'notes', label: 'Notes', type: 'textarea' },
      ],
    },
    {
      ref: '@sourcing',
      name: 'Sourcing Entry',
      description: 'One vendor lot found for an order. Add as many as needed.',
      fields: [
        orderLink(),
        {
          key: 'vendor',
          label: 'Vendor',
          type: 'lookup',
          referenceKind: 'vendor',
          required: true,
        },
        { key: 'lot_no', label: 'Lot number', type: 'text', required: true },
        {
          key: 'qty',
          label: 'Quantity',
          type: 'number',
          unit: 'sq ft',
          required: true,
          min: 0,
        },
        { key: 'rate', label: 'Rate', type: 'number', min: 0 },
        {
          key: 'status',
          label: 'Status',
          type: 'select',
          options: ['Discovered', 'Reserved', 'Purchased'],
          required: true,
        },
        {
          key: 'photos',
          label: 'Lot photos',
          type: 'file',
          accept: 'image',
          maxFiles: 5,
        },
      ],
    },
    {
      ref: '@production',
      name: 'Production Order',
      description:
        'Make part or all of an order in our own unit (block cutting, fiber, finishing).',
      fields: [
        {
          key: 'prod_no',
          label: 'Production number',
          type: 'autonumber',
          autoNumber: { prefix: 'MFG-', pad: 4 },
        },
        orderLink(),
        {
          key: 'qty',
          label: 'Quantity to make',
          type: 'number',
          unit: 'sq ft',
          required: true,
          min: 0,
        },
        { key: 'block', label: 'Block / material', type: 'text' },
        {
          key: 'finished',
          label: 'Finished',
          type: 'rollup',
          rollup: {
            formId: '@finishing',
            linkKey: 'production',
            op: 'sum',
            valueKey: 'qty',
          },
        },
        {
          key: 'left_to_make',
          label: 'Left to make',
          type: 'formula',
          expression: '{qty} - {finished}',
          unit: 'sq ft',
        },
      ],
    },
    {
      ref: '@cutting',
      name: 'Block Cutting',
      description: 'Cutting done for a production order.',
      fields: [
        {
          key: 'production',
          label: 'Production order',
          type: 'lookup',
          required: true,
          referenceFormId: '@production',
          lookupSearch: true,
        },
        { key: 'slabs', label: 'Slabs cut', type: 'integer', min: 0 },
        {
          key: 'photos',
          label: 'Photos',
          type: 'file',
          accept: 'image',
          maxFiles: 5,
        },
      ],
    },
    {
      ref: '@fiber',
      name: 'Fiber',
      description: 'Fiber / resin work for a production order.',
      fields: [
        {
          key: 'production',
          label: 'Production order',
          type: 'lookup',
          required: true,
          referenceFormId: '@production',
          lookupSearch: true,
        },
        { key: 'remarks', label: 'Remarks', type: 'textarea' },
      ],
    },
    {
      ref: '@finishing',
      name: 'Finishing',
      description:
        'Finished quantity. Add one per batch; the order counts it as made.',
      fields: [
        {
          key: 'production',
          label: 'Production order',
          type: 'lookup',
          required: true,
          referenceFormId: '@production',
          lookupSearch: true,
        },
        {
          key: 'qty',
          label: 'Quantity finished',
          type: 'number',
          unit: 'sq ft',
          required: true,
          min: 0,
        },
        {
          key: 'photos',
          label: 'Photos',
          type: 'file',
          accept: 'image',
          maxFiles: 5,
        },
      ],
    },
    {
      ref: '@sample',
      name: 'Sample Approval',
      description: 'Customer decision on one lot sample.',
      fields: [
        {
          key: 'lot',
          label: 'Lot',
          type: 'lookup',
          required: true,
          referenceFormId: '@sourcing',
          lookupSearch: true,
        },
        {
          key: 'decision',
          label: 'Decision',
          type: 'select',
          options: ['Approved', 'Rejected'],
          required: true,
        },
        {
          key: 'photos',
          label: 'Sample photos',
          type: 'file',
          accept: 'image',
          maxFiles: 5,
        },
        { key: 'remarks', label: 'Remarks', type: 'textarea' },
      ],
    },
    {
      ref: '@measurement',
      name: 'Measurement',
      description: 'Measured quantity for the order.',
      fields: [
        orderLink(),
        {
          key: 'measured_qty',
          label: 'Measured quantity',
          type: 'number',
          unit: 'sq ft',
          required: true,
          min: 0,
        },
        { key: 'sheet', label: 'Measurement sheet', type: 'file', maxFiles: 3 },
      ],
    },
    {
      ref: '@po',
      name: 'Customer PO',
      description: "The customer's purchase order.",
      fields: [
        orderLink(),
        { key: 'po_no', label: 'PO number', type: 'text', required: true },
        { key: 'po_file', label: 'PO copy', type: 'file', maxFiles: 3 },
      ],
    },
    {
      ref: '@advance_proof',
      name: 'Advance Proof',
      description: 'Proof of the advance payment.',
      fields: [
        orderLink(),
        {
          key: 'amount',
          label: 'Amount',
          type: 'number',
          required: true,
          min: 0,
        },
        {
          key: 'proof',
          label: 'Payment proof',
          type: 'file',
          required: true,
          maxFiles: 3,
        },
      ],
    },
    {
      ref: '@advance_verify',
      name: 'Advance Verify',
      description:
        'An authorised person checks the advance reached the account.',
      fields: [
        orderLink(),
        {
          key: 'result',
          label: 'Result',
          type: 'select',
          options: ['Verified', 'Not received'],
          required: true,
        },
        { key: 'remarks', label: 'Remarks', type: 'textarea' },
      ],
    },
    {
      ref: '@dispatch',
      name: 'Dispatch',
      description: 'One truck or part dispatch. Add one per dispatch.',
      fields: [
        orderLink(),
        {
          key: 'qty',
          label: 'Quantity dispatched',
          type: 'number',
          unit: 'sq ft',
          required: true,
          min: 0,
        },
        { key: 'vehicle', label: 'Vehicle number', type: 'text' },
        { key: 'challan', label: 'Challan', type: 'file', maxFiles: 3 },
      ],
    },
    {
      ref: '@delivery',
      name: 'Delivery',
      description: 'Delivery confirmation for a dispatch.',
      fields: [
        orderLink(),
        {
          key: 'qty',
          label: 'Quantity delivered',
          type: 'number',
          unit: 'sq ft',
          required: true,
          min: 0,
        },
        { key: 'pod', label: 'Proof of delivery', type: 'file', maxFiles: 3 },
      ],
    },
  ],
  chains: [
    {
      ref: '@make_chain',
      name: 'Make in Company',
      startFormRef: '@production',
      subjectKeyField: 'prod_no',
      subjectLabel: 'Production',
      infoFields: ['prod_no', 'qty', 'left_to_make'],
      boardColumns: ['prod_no', 'order', 'qty', 'finished', 'left_to_make'],
      childChains: [],
      steps: [
        {
          key: 'block_cutting',
          name: 'Block cutting',
          formRef: '@cutting',
          instructions: 'Cut the block and add photos.',
          next: 'fiber',
        },
        {
          key: 'fiber',
          name: 'Fiber',
          formRef: '@fiber',
          instructions: 'Do the fiber / resin work.',
          next: 'finishing',
        },
        {
          key: 'finishing',
          name: 'Finishing',
          formRef: '@finishing',
          instructions:
            'Add one Finishing entry per batch. Closes when everything is finished.',
          next: '@end',
          gate: {
            on: true,
            all: [{ field: 'finished', op: 'gte', valueField: 'qty' }],
          },
        },
      ],
    },
    {
      ref: '@sample_chain',
      name: 'Sample Approval',
      startFormRef: '@sourcing',
      subjectKeyField: 'lot_no',
      subjectLabel: 'Lot',
      infoFields: ['lot_no', 'qty', 'status'],
      boardColumns: ['lot_no', 'vendor', 'qty', 'status'],
      childChains: [],
      steps: [
        {
          key: 'sample_approval',
          name: 'Sample approval',
          formRef: '@sample',
          instructions:
            'Send the lot sample photos to the customer and record the decision.',
          next: '@end',
        },
      ],
    },
    {
      ref: '@order_chain',
      name: 'Order to Dispatch',
      startFormRef: '@order',
      subjectKeyField: 'order_no',
      subjectLabel: 'Order',
      infoFields: [
        'order_no',
        'customer',
        'qty',
        'left_to_source',
        'left_to_dispatch',
      ],
      boardColumns: [
        'order_no',
        'customer',
        'product',
        'qty',
        'to_source',
        'left_to_source',
        'dispatched',
        'left_to_dispatch',
      ],
      childChains: [
        { formRef: '@sourcing', chainRef: '@sample_chain' },
        { formRef: '@production', chainRef: '@make_chain' },
      ],
      steps: [
        {
          key: 'sourcing',
          name: 'Get the stock (market or make)',
          formRef: '@sourcing',
          extraFormRefs: ['@production'],
          instructions:
            'Add one Sourcing Entry per vendor lot and/or a Production Order to make it in company. The step closes when nothing is left to get.',
          next: 'measurement',
          gate: {
            on: true,
            all: [{ field: 'left_to_source', op: 'lte', value: 0 }],
          },
        },
        {
          key: 'measurement',
          name: 'Measurement',
          formRef: '@measurement',
          instructions: 'Measure and attach the sheet.',
          next: 'customer_po',
        },
        {
          key: 'customer_po',
          name: 'Customer PO',
          formRef: '@po',
          instructions: "Upload the customer's PO.",
          next: 'advance_proof',
        },
        {
          key: 'advance_proof',
          name: 'Advance proof',
          formRef: '@advance_proof',
          instructions: 'Upload the payment proof.',
          next: 'advance_verify',
        },
        {
          key: 'advance_verify',
          name: 'Advance verify',
          formRef: '@advance_verify',
          instructions:
            'Check the bank account. Someone other than the person who uploaded the proof must verify.',
          next: 'dispatch',
          gate: {
            on: true,
            all: [{ field: 'advance_status', op: 'eq', value: 'Verified' }],
          },
          verify: {
            on: true,
            userIds: [],
            roles: ['owner', 'admin'],
            notSameAsStepKey: 'advance_proof',
          },
        },
        {
          key: 'dispatch',
          name: 'Dispatch',
          formRef: '@dispatch',
          instructions:
            'Add one Dispatch entry per truck. The step closes when everything is dispatched.',
          next: 'delivery',
          gate: {
            on: true,
            all: [{ field: 'dispatched', op: 'gte', valueField: 'qty' }],
          },
        },
        {
          key: 'delivery',
          name: 'Delivery close',
          formRef: '@delivery',
          instructions:
            'Confirm each delivery. The order closes with the last one.',
          next: '@end',
          gate: {
            on: true,
            all: [{ field: 'delivered', op: 'gte', valueField: 'qty' }],
          },
        },
      ],
    },
  ],
};

export const STARTER_TEMPLATES: StarterTemplate[] = [ORDER_TO_DISPATCH];

/** Replace `@ref` form ids in a field list (lookups, subforms, rollups). */
export function resolveFormRefs(
  fields: OpsFieldDefinition[],
  ids: Map<string, string>,
): OpsFieldDefinition[] {
  const fix = (v: string | undefined) => (v && ids.has(v) ? ids.get(v)! : v);
  return fields.map((f) => ({
    ...f,
    ...(f.referenceFormId ? { referenceFormId: fix(f.referenceFormId) } : {}),
    ...(f.rollup
      ? { rollup: { ...f.rollup, formId: fix(f.rollup.formId)! } }
      : {}),
    ...(f.fields ? { fields: resolveFormRefs(f.fields, ids) } : {}),
  }));
}

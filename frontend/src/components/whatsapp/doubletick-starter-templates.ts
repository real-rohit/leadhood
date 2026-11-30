/**
 * Starter utility templates for window-closed follow-ups. Each one points at something the
 * customer already did (enquiry, quote, visit, order) — Meta moves generic "still interested?"
 * nudges to the pricier marketing category. Edit the text before submitting.
 */
export type StarterTemplate = {
  key: string;
  label: string;
  name: string;
  purpose: string;
  bodyText: string;
  quickReplies: string[];
};

export const STARTER_TEMPLATES: StarterTemplate[] = [
  {
    key: 'enquiry',
    label: 'Enquiry follow-up',
    name: 'enquiry_followup_v1',
    purpose: 'enquiry_followup',
    bodyText:
      'Hello {{customer_name}}, this is regarding your enquiry for {{product}} with {{business_name}}. Please reply to this message to continue, and our team will share the details you asked for.',
    quickReplies: ['Share details', 'Call me'],
  },
  {
    key: 'quote',
    label: 'Quotation follow-up',
    name: 'quotation_followup_v1',
    purpose: 'quote_reminder',
    bodyText:
      'Hello {{customer_name}}, the quotation for {{product}} you requested from {{business_name}} has been shared. Please reply here if you would like any change in quantity, size or finish.',
    quickReplies: ['Quote is fine', 'Need changes', 'Call me'],
  },
  {
    key: 'visit',
    label: 'Visit reminder',
    name: 'visit_confirmation_v1',
    purpose: 'visit_reminder',
    bodyText:
      'Hello {{customer_name}}, this is about your planned visit to {{business_name}} to see {{product}}. Please reply with a convenient date and time so we can keep the material ready.',
    quickReplies: ['Share location', 'Call me'],
  },
  {
    key: 'catalogue',
    label: 'Catalogue / photos follow-up',
    name: 'catalogue_followup_v1',
    purpose: 'catalogue_followup',
    bodyText:
      'Hello {{customer_name}}, the photos and details for {{product}} that you asked for have been shared by {{business_name}}. Please reply here with the designs you liked.',
    quickReplies: ['Send more designs', 'Call me'],
  },
  {
    key: 'sample',
    label: 'Sample follow-up',
    name: 'sample_followup_v1',
    purpose: 'sample_followup',
    bodyText:
      'Hello {{customer_name}}, regarding the sample of {{product}} from {{business_name}}: please reply here to confirm it reached you and share your feedback.',
    quickReplies: ['Received', 'Not received'],
  },
  {
    key: 'order',
    label: 'Order update',
    name: 'order_update_v1',
    purpose: 'order_update',
    bodyText:
      'Hello {{customer_name}}, there is an update on your order for {{product}} with {{business_name}}. Please reply to this message to receive the details.',
    quickReplies: ['Send update'],
  },
  {
    key: 'payment',
    label: 'Payment reminder',
    name: 'payment_reminder_v1',
    purpose: 'payment_reminder',
    bodyText:
      'Hello {{customer_name}}, this is a reminder about the pending payment for your order of {{product}} with {{business_name}}. Please reply here if you need the invoice or account details.',
    quickReplies: ['Send invoice', 'Payment done'],
  },
];

/** Example values Meta sees during review, per variable source. */
export const EXAMPLE_VALUES: Record<string, string> = {
  customer_name: 'Rahul Sharma',
  first_name: 'Rahul',
  company: 'Sharma Builders',
  product: 'Italian marble',
  agent_name: 'Priya',
  business_name: 'Stone Gallery',
};

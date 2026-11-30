import type { Playbook } from '../playbook.types.js';
import {
  evolutionNumberAdded,
  evolutionNumberConnected,
  str,
} from './checks.js';

/** #1 by value: a personal WhatsApp number on the phone, by QR or pairing code. No extension. */
export const EVOLUTION_QR: Playbook = {
  key: 'evolution_qr',
  title: 'Connect a WhatsApp number (QR)',
  summary:
    'Add a WhatsApp Web number and link it from the phone by QR code or pairing code.',
  surface: 'phone',
  roles: ['owner', 'admin', 'manager'],
  startUrl: '/dashboard/social?tab=whatsapp',
  settingsPage: '/dashboard/social?tab=whatsapp',
  order: 1,
  steps: [
    {
      id: 'add_number',
      title: 'Add the number to Leadhood',
      help: 'Give the number a name your team will recognise, for example Sales 1.',
      kind: 'action',
      fields: [
        {
          key: 'name',
          label: 'Name for the number',
          kind: 'text',
          placeholder: 'Sales 1',
          maxLength: 80,
        },
      ],
      action: {
        calls: (ctx) => [
          {
            tool: 'create_whatsapp_instance',
            args: () => ({
              name: str(ctx.input.name) || 'WhatsApp 1',
              provider: 'evolution',
            }),
            label: () =>
              `Add WhatsApp number "${str(ctx.input.name) || 'WhatsApp 1'}"`,
          },
        ],
        collect: (r) => (r?.instance?.id ? { instanceId: r.instance.id } : {}),
      },
      check: evolutionNumberAdded,
    },
    {
      id: 'scan_qr',
      title: 'Link it from the phone',
      help: 'On the phone with this number: WhatsApp → Linked devices → Link a device, then scan the code. No second screen? Type the phone number to get a pairing code instead.',
      kind: 'human',
      humanOnly: 'scan_qr',
      fields: [
        {
          key: 'number',
          label: 'Phone number with country code (for a pairing code)',
          kind: 'phone',
          placeholder: '919876543210',
        },
      ],
      show: {
        tool: 'get_whatsapp_qr',
        args: (ctx) =>
          str(ctx.collected.instanceId)
            ? {
                instanceId: ctx.collected.instanceId,
                ...(str(ctx.input.number)
                  ? { number: str(ctx.input.number).replace(/\D/g, '') }
                  : {}),
              }
            : null,
      },
      check: evolutionNumberConnected,
    },
  ],
  finalCheck: evolutionNumberConnected,
};

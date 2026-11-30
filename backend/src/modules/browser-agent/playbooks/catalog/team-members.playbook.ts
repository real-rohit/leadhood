import type { Playbook } from '../playbook.types.js';
import {
  invitedEmails,
  invitedMembersJoined,
  items,
  planPaid,
  str,
} from './checks.js';

const ROLES = new Set(['admin', 'manager', 'agent']);

/** Members typed by the person or drafted by an AI: [{ email, role, name? }], at most 20. */
function membersOf(input: Record<string, unknown>) {
  const raw = Array.isArray(input.members) ? input.members : [];
  return raw
    .slice(0, 20)
    .map((m: any) => ({
      email: str(m?.email).toLowerCase(),
      role: ROLES.has(str(m?.role)) ? str(m.role) : 'agent',
      name: str(m?.name).slice(0, 80),
    }))
    .filter((m) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(m.email));
}

/**
 * #4 by value: the team. Owner decision 2026-11-10: the AI may create accounts, set roles and pages
 * and start a plan upgrade, each as an owner hold. The owner pressing the buttons themselves is the
 * approval.
 */
export const TEAM_MEMBERS: Playbook = {
  key: 'team_members',
  title: 'Add your team',
  summary:
    'Invite members with their roles, set what each one sees, and upgrade the plan if more seats are needed.',
  surface: 'phone',
  roles: ['owner', 'admin'],
  startUrl: '/dashboard/settings/organization/team',
  settingsPage: '/dashboard/settings/organization/team',
  order: 4,
  steps: [
    {
      id: 'plan_upgrade',
      title: 'Upgrade the plan (only if seats run out)',
      help: 'Pick the plan; the payment link opens and the owner pays. Skip this if the plan already has room.',
      kind: 'action',
      optional: true,
      fields: [
        {
          key: 'plan',
          label: 'Plan',
          kind: 'select',
          options: ['starter', 'growth', 'business'],
        },
        {
          key: 'interval',
          label: 'Billing',
          kind: 'select',
          options: ['monthly', 'yearly'],
        },
      ],
      action: {
        ownerHold: true,
        calls: (ctx) => [
          {
            tool: 'create_billing_payment_link',
            args: () =>
              str(ctx.input.plan)
                ? {
                    plan: str(ctx.input.plan),
                    interval: str(ctx.input.interval) || 'monthly',
                  }
                : null,
            label: () =>
              `Start the ${str(ctx.input.plan)} plan (${str(ctx.input.interval) || 'monthly'})`,
          },
        ],
        collect: (r, _call, ctx) => ({
          plan: str(ctx.input.plan),
          ...(str(r?.paymentLink) ? { paymentLink: r.paymentLink } : {}),
        }),
      },
    },
    {
      id: 'pay',
      title: 'Pay for the plan',
      help: 'Open the payment link and pay with UPI Autopay or a card. The plan switches on when the payment is confirmed.',
      kind: 'human',
      humanOnly: 'pay',
      optional: true,
      linkFrom: 'paymentLink',
      check: planPaid,
    },
    {
      id: 'invite',
      title: 'Invite the members',
      help: 'One line per person: email and role (admin, manager or agent).',
      kind: 'action',
      fields: [
        { key: 'members', label: 'Members', kind: 'members', required: true },
      ],
      action: {
        ownerHold: true,
        calls: (ctx) =>
          membersOf(ctx.input).map((m) => ({
            tool: 'invite_team_member',
            args: () => ({ email: m.email, role: m.role }),
            label: () => `Invite ${m.name || m.email} as ${m.role}`,
          })),
        collect: (r, call, ctx) => {
          const args = call.args(ctx) ?? {};
          const prev = Array.isArray(ctx.collected.invited)
            ? ctx.collected.invited
            : [];
          const entry = {
            email: str(args.email).toLowerCase(),
            role: str(args.role),
            inviteUrl: str(r?.inviteUrl) || null,
          };
          return {
            invited: [
              ...prev.filter((p: any) => p?.email !== entry.email),
              entry,
            ],
          };
        },
      },
      check: {
        tool: 'list_members',
        passed: (_r, ctx) => invitedEmails(ctx).length > 0,
      },
    },
    {
      id: 'share_links',
      title: 'Send each person their invite link',
      help: 'Share the links on WhatsApp. Each person opens the link and signs in; this step turns green when all of them have joined.',
      kind: 'human',
      check: invitedMembersJoined,
    },
    {
      id: 'pages',
      title: 'Set what each member sees',
      help: 'Pick a member setup template (side menu, tabs, landing page) for the new members.',
      kind: 'action',
      optional: true,
      fields: [
        { key: 'templateId', label: 'Member setup template', kind: 'text' },
      ],
      action: {
        ownerHold: true,
        calls: (ctx) => {
          const ids = Array.isArray(ctx.collected.joinedUserIds)
            ? (ctx.collected.joinedUserIds as string[])
            : [];
          return str(ctx.input.templateId) && ids.length
            ? [
                {
                  tool: 'apply_member_template',
                  args: () => ({
                    templateId: str(ctx.input.templateId),
                    userIds: ids,
                  }),
                  label: () =>
                    `Apply a member setup template to ${ids.length} new member(s)`,
                },
              ]
            : [];
        },
      },
      check: {
        tool: 'list_members',
        // Remember who joined so the template can be applied to them.
        collect: (r, ctx) => {
          const want = new Set(invitedEmails(ctx));
          const ids = items(r)
            .filter((m) =>
              want.has(str(m?.email ?? m?.user?.email).toLowerCase()),
            )
            .map((m) => m?.userId ?? m?.id)
            .filter(Boolean);
          return ids.length ? { joinedUserIds: ids } : {};
        },
        passed: () => false,
      },
    },
  ],
  finalCheck: invitedMembersJoined,
};

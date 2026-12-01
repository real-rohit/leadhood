import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import {
  Permission,
  hasEffectivePermission,
} from '../../core/auth/rbac/permissions.js';
import { DocumentSettingsService } from '../documents/document-settings.service.js';
import type { BankAccount } from '../documents/document.types.js';
import {
  checkGstin,
  daysBetween,
  isUpiId,
  reminderText,
  summarizeDues,
  upiPayLink,
  type ReminderTone,
} from '../documents/payment-dues.util.js';
import { todayIst } from '../documents/proforma-calc.util.js';
import { ProformaService } from '../documents/proforma.service.js';
import { MCP_COLLECTIONS_TOOLS } from './mcp-collections.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_COLLECTIONS_TOOLS.map((t) => t.name));
const PAGE = 200;
const MAX_ROWS = 1000;

type Bank = BankAccount | null | undefined;

/** First bank account with a usable UPI ID: the one printed on the PI, then the PI's seller, then the org's firms. */
export function pickUpiAccount(
  ...lists: Array<Bank[] | null | undefined>
): BankAccount | null {
  for (const list of lists)
    for (const b of list ?? []) if (b && isUpiId(b.upiId)) return b;
  return null;
}

const day = (v: unknown) =>
  v instanceof Date
    ? v.toISOString().slice(0, 10)
    : typeof v === 'string' && v
      ? v.slice(0, 10)
      : null;

/** Payment Collector tools: same proforma permission and agent scope as list_proformas / get_proforma. */
@Injectable()
export class McpCollectionsExecutor {
  constructor(
    private readonly proformas: ProformaService,
    private readonly documentSettings: DocumentSettingsService,
  ) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    if (!NAMES.has(name))
      throw new BadRequestException(`Unknown tool: ${name}`);
    if (
      actor.role !== 'owner' &&
      !hasEffectivePermission(
        actor.role,
        actor.grantedPermissions,
        Permission.MANAGE_LEADS,
      )
    ) {
      throw new ForbiddenException(
        `Your role (${actor.role}) cannot do this in Leadhood either`,
      );
    }
    const org = actor.organizationId;
    const who = { userId: actor.userId, role: actor.role };
    if (name === 'check_gstin') {
      if (typeof args.gstin !== 'string' || !args.gstin.trim())
        throw new BadRequestException('gstin is required');
      return checkGstin(args.gstin);
    }
    if (name === 'get_payment_dues') {
      const rows: Record<string, unknown>[] = [];
      for (let offset = 0; offset < MAX_ROWS; offset += PAGE) {
        const page = await this.proformas.list(org, who, {
          kind: 'proforma',
          limit: PAGE,
          offset,
        });
        rows.push(...(page as Record<string, unknown>[]));
        if (page.length < PAGE) break;
      }
      const limit = Math.min(Math.max(Number(args.limit) || 50, 1), 200);
      const s = summarizeDues(rows as never, todayIst(), {
        minAgeDays: Number(args.minAgeDays) || 0,
      });
      return {
        ...s,
        owed: s.owed.slice(0, limit),
        waiting: s.waiting.slice(0, limit),
        counts: { owed: s.owed.length, waiting: s.waiting.length },
        scanned: rows.length,
        truncated: rows.length >= MAX_ROWS,
      };
    }
    // draft_payment_reminder
    const id =
      typeof args.proformaId === 'string' ? args.proformaId.trim() : '';
    if (!id) throw new BadRequestException('proformaId is required');
    const pi = (await this.proformas.get(org, id, who)) as Record<string, any>;
    const balance = Math.max(0, Number(pi.balance) || 0);
    const asked = Number(args.amount);
    const amount = asked > 0 ? Math.min(asked, balance) : balance;
    if (!(amount > 0))
      throw new BadRequestException('Nothing is pending on this proforma');
    const settings = (await this.documentSettings
      .getSettings(org)
      .catch(() => null)) as {
      firms?: Array<{ bankAccounts?: BankAccount[] }>;
    } | null;
    const snap = (pi.snapshot ?? null) as {
      bank?: Bank;
      seller?: { companyName?: string; bankAccounts?: BankAccount[] };
    } | null;
    const upiBank = pickUpiAccount(
      [snap?.bank],
      snap?.seller?.bankAccounts,
      ...(settings?.firms ?? []).map((f) => f.bankAccounts),
    );
    const bank = snap?.bank ?? null;
    const currency = String(pi.currency || 'INR').toUpperCase();
    const firmName = snap?.seller?.companyName || null;
    const since = day(pi.acceptedAt) ?? day(pi.sentAt) ?? day(pi.issueDate);
    const ageDays = since ? daysBetween(since, todayIst()) : 0;
    const upiLink = upiPayLink({
      upiId: upiBank?.upiId,
      payeeName: upiBank?.accountName || firmName,
      amount,
      currency,
      note: pi.number || undefined,
    });
    const bankLine = bank?.accountNumber
      ? [
          bank.accountName,
          bank.bankName,
          `A/c ${bank.accountNumber}`,
          bank.ifsc ? `IFSC ${bank.ifsc}` : null,
        ]
          .filter(Boolean)
          .join(', ')
      : null;
    const tone: ReminderTone = args.tone === 'firm' ? 'firm' : 'gentle';
    const customer = String(pi.data?.buyer?.name || 'Customer');
    return {
      proformaId: pi.id,
      leadId: pi.leadId ?? null,
      number: pi.number ?? null,
      status: pi.status,
      customer,
      phone: pi.data?.buyer?.phone ?? null,
      amount,
      balance,
      currency,
      ageDays,
      upiLink,
      upiMissing:
        !upiLink && currency === 'INR'
          ? 'No UPI ID on a seller bank account: add one in Settings → Proforma to put a UPI pay link in reminders.'
          : null,
      text: reminderText({
        customer,
        number: pi.number ?? null,
        balance: amount,
        currency,
        ageDays,
        firmName,
        upiLink,
        publicUrl: pi.publicUrl ?? null,
        bankLine,
        tone,
      }),
      next: "Show this to the user first. To send: send_message on the lead's chat. When money comes in: add_proforma_payment.",
    };
  }
}

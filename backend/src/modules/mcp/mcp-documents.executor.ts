import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { Permission, hasEffectivePermission } from '../../core/auth/rbac/permissions.js';
import { DocumentSettingsService } from '../documents/document-settings.service.js';
import { ProformaService } from '../documents/proforma.service.js';
import { MCP_DOCUMENTS_TOOLS } from './mcp-documents.tools.js';
import { requireConfirm, type McpActor } from './mcp-tool.util.js';
import { fieldKey, listReplaceRequested, listTouched, mergeListArg, textKey } from './mcp-list-merge.util.js';

const NAMES = new Set(MCP_DOCUMENTS_TOOLS.map((t) => t.name));

/*
 * update_document_settings lists merge by key (mcp-list-merge.util.ts): firms by id, identifiers by
 * label, bank accounts by id (a sent account without id matches a saved one by account number).
 */
type Row = Record<string, any>;
const labelKey = fieldKey<Row>('label');
const idKey = (item: Row) => textKey(item?.id);

/** Sent bank accounts without an id take the saved account's id when the number matches; listRemove may name numbers. */
function withBankIds(args: Record<string, unknown>, saved: Row[]): Record<string, unknown> {
  const byNumber = new Map<string, Row>();
  for (const b of saved) if (textKey(b?.accountNumber)) byNumber.set(textKey(b.accountNumber), b);
  const out: Record<string, unknown> = { ...args };
  if (Array.isArray(args.bankAccounts)) {
    out.bankAccounts = (args.bankAccounts as Row[]).map((b) => {
      const match = b && !textKey(b.id) ? byNumber.get(textKey(b.accountNumber)) : undefined;
      return match ? { ...b, id: match.id } : b;
    });
  }
  const rm = args.listRemove as Record<string, unknown> | undefined;
  if (rm && typeof rm === 'object' && !Array.isArray(rm) && Array.isArray(rm.bankAccounts)) {
    out.listRemove = { ...rm, bankAccounts: rm.bankAccounts.map((k) => byNumber.get(textKey(k))?.id ?? k) };
  }
  return out;
}

function mergeBankAccounts(args: Record<string, unknown>, saved: Row[] | undefined) {
  const list = saved || [];
  return mergeListArg(withBankIds(args, list), 'bankAccounts', list, idKey);
}

/** A sent firm that matches a saved one: its identifiers / bank accounts merge into the saved ones. */
function mergeFirmLists(sent: Row, saved: Row): Row {
  const out: Row = { ...sent };
  if (Array.isArray(sent.identifiers)) {
    out.identifiers = mergeListArg({ identifiers: sent.identifiers }, 'identifiers', saved.identifiers || [], labelKey);
  }
  if (Array.isArray(sent.bankAccounts)) out.bankAccounts = mergeBankAccounts({ bankAccounts: sent.bankAccounts }, saved.bankAccounts);
  return out;
}

/** Same permission each app route requires (documents.controller.ts). */
const PERMISSIONS: Record<string, Permission> = {
  get_document_settings: Permission.MANAGE_LEADS,
  update_document_settings: Permission.MANAGE_SETTINGS,
  list_document_templates: Permission.MANAGE_LEADS,
  create_document_template: Permission.MANAGE_SETTINGS,
  update_document_template: Permission.MANAGE_SETTINGS,
  delete_document_template: Permission.MANAGE_SETTINGS,
  list_document_chains: Permission.MANAGE_SETTINGS,
  search_hsn: Permission.MANAGE_LEADS,
  list_hsn_rates: Permission.MANAGE_LEADS,
  set_hsn_rate: Permission.MANAGE_SETTINGS,
  delete_hsn_rate: Permission.MANAGE_SETTINGS,
  list_proformas: Permission.MANAGE_LEADS,
  get_proforma: Permission.MANAGE_LEADS,
  prefill_proforma: Permission.MANAGE_LEADS,
  create_proforma: Permission.MANAGE_LEADS,
  update_proforma: Permission.MANAGE_LEADS,
  generate_proforma: Permission.MANAGE_LEADS,
  approve_proforma: Permission.MANAGE_LEADS,
  get_proforma_report: Permission.MANAGE_LEADS,
  get_packing_source: Permission.MANAGE_LEADS,
  import_packing_rows: Permission.MANAGE_LEADS,
  send_proforma: Permission.WRITE_INBOX,
  update_proforma_status: Permission.MANAGE_LEADS,
  add_proforma_payment: Permission.MANAGE_LEADS,
  delete_proforma_payment: Permission.MANAGE_SETTINGS,
  create_packing_list: Permission.MANAGE_LEADS,
  link_packing_customer: Permission.MANAGE_LEADS,
  preview_document_format: Permission.MANAGE_LEADS,
  preview_proforma: Permission.MANAGE_LEADS,
  get_packing_csv: Permission.MANAGE_LEADS,
  get_proforma_pdf_link: Permission.MANAGE_LEADS,
  delete_proforma: Permission.MANAGE_LEADS,
};

@Injectable()
export class McpDocumentsExecutor {
  constructor(
    private readonly documentSettings: DocumentSettingsService,
    private readonly proformas: ProformaService,
  ) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const needs = PERMISSIONS[name];
    if (needs && actor.role !== 'owner' && !hasEffectivePermission(actor.role, actor.grantedPermissions, needs)) {
      throw new ForbiddenException(`Your role (${actor.role}) cannot do this in Leadhood either`);
    }
    const org = actor.organizationId;
    const who = { userId: actor.userId, role: actor.role };
    const str = (k: string) =>
      typeof args[k] === 'string' && (args[k] as string).trim() ? (args[k] as string).trim() : undefined;
    const need = (k: string) => {
      const v = str(k);
      if (!v) throw new BadRequestException(`${k} is required`);
      return v;
    };
    const object = (k: string) =>
      args[k] && typeof args[k] === 'object' && !Array.isArray(args[k]) ? (args[k] as Record<string, any>) : undefined;

    switch (name) {
      case 'get_document_settings':
        return {
          ...(await this.documentSettings.getSettings(org)),
          hsnDirectoryCodes: await this.documentSettings.masterCount(),
        };
      case 'update_document_settings': {
        const keys = ['companyName', 'address', 'gstin', 'stateCode', 'phone', 'email', 'website', 'identifiers', 'bankAccounts', 'code', 'firmId', 'firms', 'defaultFirmId'];
        const input: Record<string, unknown> = {};
        for (const k of keys) if (args[k] !== undefined) input[k] = args[k];
        if (['firms', 'identifiers', 'bankAccounts'].some((k) => listTouched(args, k))) {
          const saved = await this.documentSettings.getOrgSettings(org);
          const firms = saved.firms as unknown as Row[];
          if (listTouched(args, 'firms')) {
            let firmArgs = args;
            if (Array.isArray(args.firms) && !listReplaceRequested(args, 'firms')) {
              firmArgs = {
                ...args,
                firms: (args.firms as Row[]).map((f) => {
                  const current = f && idKey(f) ? firms.find((c) => idKey(c) === idKey(f)) : undefined;
                  return current ? mergeFirmLists(f, current) : f;
                }),
              };
            }
            input.firms = mergeListArg(firmArgs, 'firms', firms, idKey);
          } else {
            // Same firm the service changes: firmId, else the default firm, else the first.
            const firmId = str('firmId');
            const target =
              (firmId && firms.find((f) => f.id === firmId)) ||
              firms.find((f) => f.id === saved.defaultFirmId) ||
              firms[0];
            if (listTouched(args, 'identifiers')) {
              input.identifiers = mergeListArg(args, 'identifiers', target?.identifiers || [], labelKey);
            }
            if (listTouched(args, 'bankAccounts')) input.bankAccounts = mergeBankAccounts(args, target?.bankAccounts);
          }
        }
        return this.documentSettings.updateSettings(org, actor.userId, input as any);
      }
      case 'list_document_templates': {
        if (str('templateId')) return this.documentSettings.getTemplate(org, str('templateId')!);
        const kind = str('kind') === 'packing_list' ? 'packing_list' : str('kind') === 'proforma' ? 'proforma' : undefined;
        return { templates: await this.documentSettings.listTemplates(org, { kind }), presets: this.documentSettings.presets() };
      }
      case 'create_document_template':
        return this.documentSettings.createTemplate(org, actor.userId, {
          name: need('name'),
          preset: str('preset') as any,
          config: object('config') as any,
          isDefault: typeof args.isDefault === 'boolean' ? args.isDefault : undefined,
        });
      case 'update_document_template':
        return this.documentSettings.updateTemplate(org, need('templateId'), {
          name: str('name'),
          config: object('config') as any,
          isDefault: typeof args.isDefault === 'boolean' ? args.isDefault : undefined,
          isActive: typeof args.isActive === 'boolean' ? args.isActive : undefined,
        });
      case 'delete_document_template':
        requireConfirm(args, 'delete_document_template');
        return this.documentSettings.deleteTemplate(org, need('templateId'));
      case 'list_document_chains':
        return this.documentSettings.listChains(org);
      case 'search_hsn':
        return this.documentSettings.searchHsn(org, need('q'), Number(args.limit) || 20);
      case 'list_hsn_rates':
        return this.documentSettings.listHsnRates(org);
      case 'set_hsn_rate':
        return this.documentSettings.setHsnRate(org, actor.userId, {
          code: need('code'),
          taxRatePct: Number(args.taxRatePct),
          effectiveFrom: str('effectiveFrom'),
          note: str('note'),
        });
      case 'delete_hsn_rate':
        requireConfirm(args, 'delete_hsn_rate');
        return this.documentSettings.deleteHsnRate(org, need('rateId'));
      case 'list_proformas':
        return this.proformas.list(org, who, {
          leadId: str('leadId'),
          status: str('status'),
          kind: str('kind') as any,
          q: str('q'),
          unlinked: args.unlinked === true,
          limit: Number(args.limit) || undefined,
          offset: Number(args.offset) || undefined,
        });
      case 'get_proforma':
        return this.proformas.get(org, need('proformaId'), who);
      case 'get_packing_csv':
        return this.proformas.packingCsv(org, need('proformaId'), who);
      case 'preview_proforma':
        return { html: await this.proformas.previewHtml(org, need('proformaId'), who) };
      case 'get_proforma_pdf_link':
        return this.proformas.pdfLink(org, need('proformaId'), who);
      case 'prefill_proforma':
        return this.proformas.prefill(org, need('leadId'), str('templateId'), who);
      case 'create_proforma':
        return this.proformas.create(org, who, { leadId: need('leadId'), templateId: str('templateId'), data: object('data') as any });
      case 'update_proforma':
        return this.proformas.update(org, need('proformaId'), who, { templateId: str('templateId'), data: object('data') as any });
      case 'generate_proforma':
        return this.proformas.generate(org, need('proformaId'), who);
      case 'approve_proforma': {
        const decision = need('decision');
        if (decision === 'approve') return this.proformas.approve(org, need('proformaId'), who);
        if (decision === 'reject') return this.proformas.rejectApproval(org, need('proformaId'), who, str('reason'));
        throw new BadRequestException('decision must be approve or reject');
      }
      case 'send_proforma':
        return this.proformas.send(org, need('proformaId'), who, {
          conversationId: str('conversationId'),
          message: str('message'),
        }, { source: 'mcp' });
      case 'update_proforma_status': {
        const id = need('proformaId');
        switch (need('action')) {
          case 'mark_sent':
            return this.proformas.markSent(org, id, who);
          case 'accepted':
            return this.proformas.accept(org, id, who, { via: 'agent', name: str('name'), note: str('reason') });
          case 'rejected':
            return this.proformas.reject(org, id, who, str('reason'));
          case 'revise':
            return this.proformas.revise(org, id, who);
          case 'cancel':
            return this.proformas.cancel(org, id, who, str('reason'));
          default:
            throw new BadRequestException('action must be mark_sent, accepted, rejected, revise or cancel');
        }
      }
      case 'add_proforma_payment':
        return this.proformas.addPayment(org, need('proformaId'), who, {
          amount: Number(args.amount),
          receivedOn: str('receivedOn'),
          mode: str('mode'),
          reference: str('reference'),
          note: str('note'),
        });
      case 'delete_proforma_payment':
        requireConfirm(args, 'delete_proforma_payment');
        return this.proformas.deletePayment(org, need('proformaId'), need('paymentId'), who);
      case 'create_packing_list':
        return this.proformas.createPackingList(org, who, {
          proformaId: str('proformaId'),
          leadId: str('leadId'),
          templateId: str('templateId'),
          data: object('data') as any,
        });
      case 'preview_document_format':
        return this.proformas.previewFormat(org, { kind: str('kind'), name: str('name'), config: object('config') as any });
      case 'link_packing_customer':
        return this.proformas.linkPackingCustomer(org, need('proformaId'), who, {
          phone: str('phone'),
          leadId: str('leadId'),
          name: str('name'),
          create: args.create === true,
        });
      case 'get_proforma_report':
        return this.proformas.report(org, who, str('from'), str('to'));
      case 'get_packing_source':
        return this.proformas.packingSource(org, need('proformaId'), who, str('q'));
      case 'import_packing_rows':
        return this.proformas.importPackingRows(
          org,
          need('proformaId'),
          who,
          Array.isArray(args.submissionIds) ? (args.submissionIds as string[]) : [],
        );
      case 'delete_proforma':
        requireConfirm(args, 'delete_proforma');
        return this.proformas.remove(org, need('proformaId'), who);
      default:
        throw new BadRequestException(`Unknown tool ${name}`);
    }
  }
}

import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { DatabaseService } from '../../core/database/database.service.js';
import type { OpsFieldDefinition, OpsFormSettings } from '../../core/database/schema/operations.js';
import { WhatsappGroupsService } from '../evolution/services/whatsapp-groups.service.js';
import { OpsFormsService } from '../operations/forms/forms.service.js';
import {
  applyDefaults,
  brokenRules,
  checkFormSetup,
  formCard,
  parseFormValues,
  pickFormForText,
  validateFieldAiMeta,
  validateFormAiSettings,
} from '../operations/ai/form-ai.util.js';
import { FORM_TEMPLATES, listTemplates } from '../operations/ai/form-templates.js';
import { readOpsAi, writeOpsAi, type OpsAiSettings } from '../operations/ai/ops-ai-settings.js';
import { MCP_FORMS_AI_TOOLS } from './mcp-forms-ai.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_FORMS_AI_TOOLS.map((t) => t.name));
const OWNERS = ['owner', 'admin', 'super_admin'];
const FIELD_AI_KEYS = [
  'aiHint',
  'helpText',
  'aliases',
  'optionAliases',
  'example',
  'parse',
  'defaultValue',
  'helpTextI18n',
  'optionsFrom',
] as const;
const FORM_AI_KEYS = ['aiPurpose', 'aiExamples', 'rules', 'duplicateCheck', 'howToVideoUrl'] as const;

const GUIDE = `Forms + WhatsApp groups, cheapest path (most steps cost no AI):
1. Read groups: get_whatsapp_groups_digest (all groups, one call) → get_whatsapp_group_messages with from/to, search, sender, messageType, onlyUnlinked=true, compact=true.
2. Photos: use photoText on a message when present (free). Else get_whatsapp_group_message_images (max 10 per call), read them yourself, then save_group_photo_text so nobody pays again.
3. Pick the form: pick_form_for_message (keywords; if unsure choose from its top 5). Read its describe_form_for_ai card once.
4. Answers: parse_form_values to clean numbers, dates and option words; show guessed answers to the person.
5. Save: messages_to_form_entries (preview, then confirm=true) — it links the messages so onlyUnlinked skips them later.
Setting a form up for AI: check_form_setup → suggest_form_ai_setup → update_form_ai_setup (preview, then confirm=true). New form: list_form_templates → create_form_from_template.
Tool list too big? update_ops_ai_settings mcpToolMode=compact, then use find_tools / use_tool or list_capabilities module=<name>.`;

type Form = {
  id: string;
  name: string;
  description: string | null;
  fields: OpsFieldDefinition[];
  settings: OpsFormSettings;
  status: string;
};

/** AI-native forms and group reading over MCP. Plain code: no tool here spends AI credits. */
@Injectable()
export class McpFormsAiExecutor {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly forms: OpsFormsService,
    private readonly groups: WhatsappGroupsService,
  ) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  private str(args: Record<string, unknown>, k: string) {
    const v = args[k];
    return typeof v === 'string' && v.trim() ? v.trim() : undefined;
  }

  private strs(args: Record<string, unknown>, k: string, max: number) {
    const v = args[k];
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()).slice(0, max) : [];
  }

  private rec(args: Record<string, unknown>, k: string) {
    const v = args[k];
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
  }

  private async form(org: string, formId: string | undefined): Promise<Form> {
    if (!formId) throw new BadRequestException('formId is required');
    return (await this.forms.getForm(org, formId)) as unknown as Form;
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>): Promise<unknown> {
    const org = actor.organizationId;
    const scope = { userId: actor.userId, role: actor.role };
    switch (name) {
      case 'get_forms_ai_guide':
        return { guide: GUIDE };

      case 'get_ops_ai_settings': {
        return readOpsAi(this.dbService.db, org);
      }

      case 'update_ops_ai_settings': {
        if (!OWNERS.includes(String(actor.role || '').toLowerCase()))
          throw new ForbiddenException('Only the owner or an admin can change Operations AI settings');
        const patch: Partial<OpsAiSettings> = {};
        const mode = this.str(args, 'mcpToolMode');
        if (mode === 'full' || mode === 'compact') patch.mcpToolMode = mode;
        return writeOpsAi(this.dbService.db, org, patch);
      }

      case 'describe_form_for_ai':
        return formCard(await this.form(org, this.str(args, 'formId')));

      case 'check_form_setup':
        return checkFormSetup(await this.form(org, this.str(args, 'formId')));

      case 'suggest_form_ai_setup': {
        const form = await this.form(org, this.str(args, 'formId'));
        const card = formCard(form);
        const check = checkFormSetup(form);
        const shape = {
          formId: form.id,
          aiPurpose: '<when this form is used>',
          fields: { '<question key>': { aiHint: '<what goes here>', aliases: ['<other names>'], optionAliases: { '<option>': ['<other words>'] } } },
        };
        return { card, issues: check.issues, next: 'Write the hints yourself and send them with update_form_ai_setup (preview first).', shape };
      }

      case 'update_form_ai_setup': {
        const form = await this.form(org, this.str(args, 'formId'));
        await this.forms.assertCanEditForms(org, actor.userId, actor.role);
        const fieldPatch = this.rec(args, 'fields') ?? {};
        const changes: Array<{ key: string; set: Record<string, unknown> }> = [];
        const apply = (list: OpsFieldDefinition[]): OpsFieldDefinition[] =>
          list.map((f) => {
            const p = f.key ? (fieldPatch[f.key] as Record<string, unknown> | undefined) : undefined;
            let next: OpsFieldDefinition = f;
            if (p && typeof p === 'object') {
              const set: Record<string, unknown> = {};
              const copy: Record<string, unknown> = { ...f };
              for (const k of FIELD_AI_KEYS) {
                if (!(k in p)) continue;
                if (p[k] === null) delete copy[k];
                else copy[k] = p[k];
                set[k] = p[k];
              }
              if (Object.keys(set).length) changes.push({ key: f.key, set });
              next = copy as unknown as OpsFieldDefinition;
            }
            return next.fields?.length ? { ...next, fields: apply(next.fields) } : next;
          });
        const unknownKeys = Object.keys(fieldPatch).filter(
          (k) => !JSON.stringify(form.fields).includes(`"key":"${k}"`),
        );
        if (unknownKeys.length) throw new BadRequestException('Some question keys are not on this form');
        const fields = apply(form.fields);
        const settingsPatch: Record<string, unknown> = {};
        for (const k of FORM_AI_KEYS) if (k in args) settingsPatch[k] = args[k] === null ? undefined : args[k];
        const settings = { ...form.settings, ...settingsPatch } as OpsFormSettings;
        validateFieldAiMeta(fields);
        validateFormAiSettings(settings, fields);
        const preview = { formId: form.id, form: settingsPatch, questions: changes };
        if (args.confirm !== true) return { preview, saved: false, next: 'Show this to the owner; send again with confirm=true to save.' };
        await this.forms.updateForm(org, actor.userId, form.id, {
          ...(changes.length ? { fields } : {}),
          ...(Object.keys(settingsPatch).length ? { settings: settingsPatch as never } : {}),
        });
        return { preview, saved: true, check: checkFormSetup({ ...form, fields, settings }) };
      }

      case 'list_form_templates':
        return { templates: listTemplates(this.str(args, 'industry')) };

      case 'create_form_from_template': {
        const t = FORM_TEMPLATES.find((x) => x.id === this.str(args, 'templateId'));
        if (!t) throw new BadRequestException('Unknown form template');
        await this.forms.assertCanEditForms(org, actor.userId, actor.role);
        const created = await this.forms.createForm(org, actor.userId, {
          name: this.str(args, 'name') ?? t.name,
          description: t.description,
          fields: t.fields,
          settings: t.settings as never,
        });
        return { formId: created.id, name: created.name, status: created.status, next: 'Publish it with publish_ops_form when the owner says.' };
      }

      case 'parse_form_values': {
        const form = await this.form(org, this.str(args, 'formId'));
        const parsed = parseFormValues(form.fields, this.rec(args, 'values') ?? {});
        const values = applyDefaults(form.fields, parsed.values);
        return { ...parsed, values, broken: brokenRules(form.settings?.rules, values) };
      }

      case 'pick_form_for_message': {
        const text = this.str(args, 'text');
        if (!text) throw new BadRequestException('text is required');
        const list = (await this.forms.listForms(org, actor.userId)) as unknown as Array<Form & { deletedAt?: unknown }>;
        const live = list.filter((f) => f.status === 'published' && !f.deletedAt);
        return pickFormForText(live, text);
      }

      case 'messages_to_form_entries':
        return this.messagesToEntries(actor, args, scope);

      case 'get_whatsapp_group_message_images':
        return this.groups.getMessageImages(org, this.str(args, 'groupId')!, this.strs(args, 'messageIds', 10), scope);

      case 'save_group_photo_text': {
        const groupId = this.str(args, 'groupId')!;
        const messageId = this.str(args, 'messageId')!;
        const [msg] = await this.groups.getMessagesByIds(org, groupId, [messageId], scope);
        if (!msg) throw new BadRequestException('WhatsApp group message not found');
        await this.groups.saveExtractedText(org, messageId, this.str(args, 'text') ?? '');
        return { ok: true };
      }
    }
    throw new BadRequestException('Unknown tool');
  }

  private async messagesToEntries(
    actor: McpActor,
    args: Record<string, unknown>,
    scope: { userId: string; role: string },
  ) {
    const org = actor.organizationId;
    const groupId = this.str(args, 'groupId');
    if (!groupId) throw new BadRequestException('groupId is required');
    const form = await this.form(org, this.str(args, 'formId'));
    const entries: Array<{ messageIds: string[]; values: Record<string, unknown> }> = Array.isArray(args.entries)
      ? (args.entries as Array<Record<string, unknown>>).slice(0, 50).map((e) => ({
          messageIds: Array.isArray(e?.messageIds) ? (e.messageIds as unknown[]).filter((x): x is string => typeof x === 'string') : [],
          values: e?.values && typeof e.values === 'object' ? (e.values as Record<string, unknown>) : {},
        }))
      : [];
    if (!entries.length) throw new BadRequestException('Send entries with their message ids and values');
    // The messages must belong to this group (and the caller must see the group).
    const allIds = [...new Set(entries.flatMap((e) => e.messageIds))];
    const found = new Set((await this.groups.getMessagesByIds(org, groupId, allIds, scope)).map((m) => m.id));
    const cleaned = entries.map((e) => {
      const parsed = parseFormValues(form.fields, e.values);
      const values = applyDefaults(form.fields, parsed.values);
      return {
        messageIds: e.messageIds.filter((id) => found.has(id)),
        values,
        problems: parsed.problems,
        guessed: parsed.guessed,
        broken: brokenRules(form.settings?.rules, values),
      };
    });
    if (args.confirm !== true)
      return { formId: form.id, entries: cleaned, saved: false, next: 'Show these to the person; send again with confirm=true to save.' };
    const saved: Array<{ submissionId?: string; error?: string; messageIds: string[] }> = [];
    for (const e of cleaned) {
      if (e.broken.length) {
        saved.push({ error: e.broken[0], messageIds: e.messageIds });
        continue;
      }
      try {
        const sub = await this.forms.submitForm(org, actor.userId, form.id, {
          payload: e.values,
          allowDuplicate: args.allowDuplicate === true,
        });
        const id = (sub as { id: string }).id;
        await this.groups.linkMessagesToSubmission(org, e.messageIds, id);
        saved.push({ submissionId: id, messageIds: e.messageIds });
      } catch (err) {
        saved.push({ error: err instanceof Error ? err.message : 'Could not save', messageIds: e.messageIds });
      }
    }
    return { formId: form.id, saved: true, results: saved };
  }
}

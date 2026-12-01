import 'reflect-metadata';
import { IMPORT_LEAD_PRIORITIES } from '../leads/dto/import-leads.dto.js';
import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate, type ValidationError } from 'class-validator';

const str = (description: string, extra: Record<string, unknown> = {}) => ({
  type: 'string',
  description,
  ...extra,
});
const uuid = (description: string) => str(description, { format: 'uuid' });
export const PRODUCT_FILE_SCHEMA = {
  type: 'object',
  properties: {
    fileName: str('Original photo/video filename'),
    mimeType: str('Image/video MIME type'),
    fileData: str('Base64 file bytes; photo up to 20 MB, video up to 100 MB'),
  },
  required: ['fileName', 'mimeType', 'fileData'],
  additionalProperties: false,
};

/**
 * A photo/video given with create_product: a public link OR base64. Either way the file is
 * stored in our storage; the link / base64 text itself is never saved.
 */
export const PRODUCT_CREATE_FILE_SCHEMA = {
  type: 'object',
  properties: {
    fileUrl: str(
      'Public http(s) link to the photo/video. We download it and store the FILE (the link is not kept). Use this OR fileData.',
    ),
    fileData: str(
      'Base64 file bytes (a data: URL prefix is fine). Stored as a FILE (the base64 text is not kept). Needs fileName + mimeType. Use this OR fileUrl.',
    ),
    fileName: str('File name, e.g. "front.jpg" — required with fileData, optional with fileUrl'),
    mimeType: str('e.g. image/jpeg, image/png, video/mp4 — required with fileData, optional with fileUrl'),
    kind: str(
      'Photo type key: omit (or "product") for the product\'s own photos — the first one becomes the cover. Or a key from get_product_media_settings.',
    ),
    tags: { type: 'array', items: { type: 'string' }, description: 'Scenes/tags for a typed photo (optional)' },
    caption: str('Caption sent with the photo (optional)'),
    aiGenerated: { type: 'boolean', description: 'true if the image was made by AI' },
  },
  additionalProperties: false,
};
export const BROADCAST_CHANNEL_SCHEMA = {
  type: 'object',
  properties: {
    whatsappInstanceId: uuid('Evolution or DoubleTick instance UUID'),
    startTime: str('Local HH:MM send window start'),
    endTime: str('Local HH:MM send window end'),
    gapMinSeconds: { type: 'integer', minimum: 0, maximum: 300 },
    gapMaxSeconds: { type: 'integer', minimum: 0, maximum: 300 },
    maxPerDay: { type: 'integer', minimum: 1, maximum: 50000 },
  },
  required: ['whatsappInstanceId'],
  additionalProperties: false,
};
export const IMPORT_LEADS_DESCRIPTION = `Bulk import phone-based leads from any industry, CSV/Excel/JSON or pasted records, including mixed lead types and Won customers. Parse the source in the client and send rows as JSON; this tool does not accept a file URL or raw CSV. Call get_lead_import_options FIRST to fetch the organization’s configured segments, stages, permitted assignees and field choices; then read the field descriptions before mapping. Reuse existing configured segment labels whenever they match the source meaning; do not create new labels without the user requesting a new type. Only phone is required per row; never invent missing phones or business facts. Match source column meanings, including Hindi/local-language headers, to supported row fields. Preserve all other supplied information in extraFields using the original column labels and string values (serialize arrays/objects as JSON text). Use row.facts for CURRENT configured qualification keys from get_lead_import_options.orchestration (native strings/numbers/booleans/string arrays, exact enum choices). Exact extraFields key/label matches are also mapped to these configured facts; other extra columns remain supplemental. Both are saved in lead_states.facts. extraFields does not set native tags/stages/assignments. Each row permits at most 40 extra fields, keys up to 80 characters and values up to 2000; do not silently drop or truncate information to fit.
Lead types are flexible labels, e.g. Dealer, Architect, Builder, Retail buyer, Distributor, Exporter, SaaS prospect or the user's own labels. Use segment OR leadType for the row's nurture segment; segment wins if both are present. Labels match existing org segments; an unmatched label creates a new one on actual import, so resolve against get_lead_import_options first and only use unmatched labels when a new type is intended; preview does not save segments. Legacy compatibility mirrors remain internal; current facts do not receive the old hardcoded customerSegment mapping. Do not infer a type the source/user did not supply. Pipeline stage is separate from lead type. Discover stage/segment/user UUIDs using list_lead_stages, list_nurture_segments and list_team; never invent IDs.
Batch options apply to every row. For different stage, assignment or lead/customer status, group rows into separate calls. Agent roles are assigned to themselves by the app. Existing phone duplicates are skipped, not updated: normal imports may create a new open lead for a phone whose earlier leads are Won/Lost; customer imports skip any existing nondeleted lead with the phone. Repeated phones within a batch are skipped. Do not pass skipDuplicates=false; update-on-import is unsupported.
Start with dryRun=true, inspect summary.invalid/duplicate/duplicateInFile/willCreate and preview reasons, correct mappings, then use dryRun=false for the same batches. Preview shows at most 200 rows; actual import shows at most 50 preview rows and createdLeadIds. Counts describe the whole batch, not just the preview. At most 10000 rows per call; prefer 500–1000 for 70000+ leads and continue through all batches with aggregate counts. Keep reassignDuplicates=false unless explicitly wanted. Check saved data after an uncertain response before retrying.
Example row: {"phone":"+919876543210","name":"Asha Sharma","company":"Sharma Traders","city":"Jaipur","state":"Rajasthan","leadType":"Dealer","product":"White marble, 2000 sqft","businessType":"Wholesale","extraFields":{"GST":"08ABCDE1234F1Z5","Budget":"₹5 lakh","Source":"Trade fair","Notes":"Call after 4 pm","Preferred language":"Hindi"}}. A software lead can instead use product="Leadhood subscription", leadType="SaaS prospect", extraFields={"Seats":"25","Renewal date":"2026-12-01"}. Omitting optional fields is valid; unknown fields must not be placed directly on the row.`;

export const IMPORT_LEADS_SCHEMA = {
  type: 'object',
  description:
    'Structured bulk-import request. Row fields describe the contact; batch fields control Leadhood stage, ownership and customer status. All unknown source columns belong in rows[].extraFields.',
  properties: {
    rows: {
      type: 'array',
      minItems: 1,
      maxItems: 10000,
      description:
        'One object per source contact, in source order. Do not discard columns or manufacture missing values. Prefer 500–1000 rows per request; continue remaining batches until the full file is handled.',
      items: {
        type: 'object',
        required: ['phone'],
        additionalProperties: false,
        properties: {
          facts: {
            type: 'object',
            description:
              'Current orchestration qualification facts. Call get_lead_import_options with this batch stage/asCustomer; use exact keys from the matching segment fields or stageFields. Values use the reported type: string, number, boolean, enum string or string array. Unknown/legacy-only keys are rejected. Explicit values override matching extraFields columns. Do not supply customerSegment to classify a lead; use configured segment/leadType labels instead. Only source-supplied facts; unknown optional facts may be omitted.',
            additionalProperties: true,
          },
          priority: str(
            'Native Leadhood priority for this row: low, medium, high or urgent. Overrides the batch priority; default medium. Map user-supplied priority to these choices; never invent a priority from incomplete information.',
            { enum: [...IMPORT_LEAD_PRIORITIES] },
          ),
          phone: str(
            'Required contact phone/mobile/WhatsApp number as a STRING, e.g. "+919876543210". Keep country code and leading zeros when parsing spreadsheets; never treat as numeric/scientific notation. Backend strips punctuation and applies defaultCountryCode to local-looking numbers; resulting phone must have 8–15 digits. No email-only/phone-less import; report missing phones rather than inventing them.',
            { maxLength: 50 },
          ),
          name: str(
            'Contact/person name (Name, Customer name, नाम), e.g. "Asha Sharma". Optional; leave absent if unknown. Saved on the lead and as contact_name in confirmed imported facts.',
            { maxLength: 255 },
          ),
          email: str(
            'Contact email address (Email, ईमेल), e.g. "asha@example.com". Optional profile field; preserve source spelling and do not invent an address.',
            { maxLength: 255 },
          ),
          company: str(
            'Organization/business/shop name (Company, Firm, Business name), e.g. "Sharma Traders". Use name for the person and company for the business.',
            { maxLength: 255 },
          ),
          city: str(
            'City/town (City, शहर), e.g. "Jaipur". Stored as confirmed city and combined with state into location. Full address/postcode/country may be retained in extraFields.',
            { maxLength: 255 },
          ),
          state: str(
            'State/province/region (State, राज्य), e.g. "Rajasthan". Stored as confirmed state and combined with city into location.',
            { maxLength: 255 },
          ),
          product: str(
            'Product/service/category of interest or supplied requirement text, from any industry, e.g. "White marble, 2000 sqft" or "Software subscription for 25 seats". Stored as current material_type and mirrored as productTypeInterest for compatibility; not a catalog product ID or linked line item.',
            { maxLength: 2000 },
          ),
          businessType: str(
            'Business activity/model (Business type, Industry, व्यवसाय), e.g. "Wholesale", "Retail", "Construction", "Software consultancy". Stored as confirmed business_type. Separate from nurture segment and pipeline stage.',
            { maxLength: 2000 },
          ),
          segment: str(
            'Per-row nurture segment/lead-type LABEL, not UUID, e.g. "Architect", "Dealer", "SaaS prospect". Reuse an existing label from get_lead_import_options. Unmatched labels create new segments on actual import; use them only when a new type is intended. Overrides leadType and batch segmentId when supplied. Use either segment or leadType to avoid conflicting labels.',
            { maxLength: 255 },
          ),
          leadType: str(
            'Alias of segment: any source-supplied lead-type LABEL (Lead type, Customer category), e.g. "Builder", "Retail buyer". segment takes precedence. Classification is the current configured nurture segment; no hardcoded legacy customerSegment value is required from the client.',
            { maxLength: 255 },
          ),
          extraFields: {
            type: 'object',
            description:
              'All remaining supplied columns: budget, quantity, GST, source, notes, address, postcode, language, dates, custom business fields, etc. Keep original labels and STRING values. Serialize structured values/arrays as JSON text. Preserved under facts.unmapped (also mirrored into legacy extractedData.unmapped). Exact current configured field key/label matches additionally populate typed qualification facts; no fuzzy inference. Invalid typed values are rejected. Unmatched columns do not populate native Leadhood fields. Up to 40 keys, each 1–80 chars; values up to 2000 chars. Blank/placeholder values such as N/A are ignored by the importer. Do not silently truncate/discard oversized source data.',
            maxProperties: 40,
            propertyNames: { minLength: 1, maxLength: 80 },
            additionalProperties: { type: 'string', maxLength: 2000 },
            examples: [
              {
                Budget: '₹5 lakh',
                Quantity: '2000 sqft',
                Source: 'Trade fair',
                Notes: 'Call after 4 pm',
                'Preferred language': 'Hindi',
              },
            ],
          },
        },
      },
    },
    priority: str(
      'Default native Leadhood priority for every row lacking its own priority. Allowed low, medium, high, urgent; default medium. Row priority wins.',
      { enum: [...IMPORT_LEAD_PRIORITIES] },
    ),
    segmentId: uuid(
      'Optional default nurture segment UUID from list_nurture_segments, used only for rows without segment/leadType. Labels belong in row fields; never pass a label as this UUID.',
    ),
    stageId: uuid(
      'Pipeline stage UUID from list_lead_stages, applied to all rows. Default: first open stage, otherwise first configured stage. Different stages require separate batches. asCustomer=true uses the Won stage instead.',
    ),
    assignedUserId: uuid(
      'One assignee UUID from list_team. Required for assignmentMode="single". Must be permitted in this organization. Different individual assignees require separate batches.',
    ),
    assignmentMode: str(
      'unassigned = shared pool (default without assignee IDs); single = assignedUserId; auto = distribute across at least two assigneeUserIds. If omitted, assignedUserId implies single, an assigneeUserIds pool implies single/auto according to its size. Agent-role callers are assigned to themselves.',
      { enum: ['unassigned', 'single', 'auto'] },
    ),
    assigneeUserIds: {
      type: 'array',
      description:
        'Permitted agent UUIDs from list_team for auto distribution; at least two distinct agents when assignmentMode=auto. Explicit single uses assignedUserId instead.',
      items: uuid('Sales agent UUID'),
    },
    assignStrategy: str(
      'Auto-assignment strategy: round_robin (default) rotates through the sorted agent pool within this batch; least_open favors fewer open leads. Relevant to auto assignment only.',
      { enum: ['round_robin', 'least_open'] },
    ),
    reassignDuplicates: {
      type: 'boolean',
      description:
        'Default false. If explicitly true, also reassign existing duplicate leads to the chosen assignment targets. Does not update their source/imported facts. Ignored for agent-role callers. In unassigned mode this CLEARS existing duplicate lead ownership, so enable only when that is intended.',
    },
    keepExistingChatOwner: {
      type: 'boolean',
      description:
        'Default false: unassigned imports remain unassigned even if an existing chat has an owner. true inherits the reused chat owner for newly created unassigned leads; no effect on single/auto modes.',
    },
    defaultCountryCode: str(
      'Digits-only calling code for local-looking phones, e.g. "91" (default India) or "44". Preserve explicit international country codes in each row; confirm source country for local numbers in mixed-country files.',
      { maxLength: 5, pattern: '^[0-9]{1,5}$' },
    ),
    dryRun: {
      type: 'boolean',
      description:
        'true validates, previews duplicates, new segment labels and assignments without saving leads or segments. false/omitted performs the import. Preview first and inspect all-batch summary; preview rows are capped at 200.',
    },
    asCustomer: {
      type: 'boolean',
      description:
        'false/omitted imports open pipeline leads. true imports all rows as Won customers; requires a configured Won stage and overrides stageId. Split mixed prospects/customers into separate batches.',
    },
  },
  required: ['rows'],
  additionalProperties: false,
};

/** Match the storage limits before the importer can silently truncate custom facts. */
export function validateImportExtraFields(
  rows: Array<{ extraFields?: Record<string, unknown> }>,
): void {
  rows.forEach((row, index) => {
    if (!row.extraFields) return;
    const entries = Object.entries(row.extraFields);
    if (entries.length > 40)
      throw new BadRequestException(
        `rows[${index}].extraFields: at most 40 custom fields; source data was not imported`,
      );
    for (const [key, value] of entries) {
      if (!key.trim() || key.length > 80)
        throw new BadRequestException(
          `rows[${index}].extraFields: keys must contain 1–80 characters`,
        );
      if (typeof value !== 'string' || value.length > 2000)
        throw new BadRequestException(
          `rows[${index}].extraFields.${key}: use a string of at most 2000 characters; serialize structured values explicitly`,
        );
    }
  });
}

/** MCP dispatch bypasses Nest's HTTP ValidationPipe; validate at this boundary too. */
export async function validateMcpDto<T extends object>(
  cls: new () => T,
  args: Record<string, unknown>,
): Promise<T> {
  const dto = plainToInstance(cls, args);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
    forbidUnknownValues: true,
  });
  const messages = (list: ValidationError[], prefix = ''): string[] =>
    list.flatMap((e) => [
      ...Object.values(e.constraints || {}).map(
        (m) => `${prefix}${e.property}: ${m}`,
      ),
      ...messages(e.children || [], `${prefix}${e.property}.`),
    ]);
  if (errors.length)
    throw new BadRequestException(messages(errors).slice(0, 20).join('; '));
  return dto;
}

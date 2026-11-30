/**
 * Sale values over MCP (package S3): settings, the confirm list, one-tap confirm, re-estimate, the
 * "add rate and amount questions" helper for sale forms, the reminder preview. Same rules as the REST
 * API (sales/value/sales-value.controller.ts). Dispatched by McpSalesValueExecutor.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string, extra: Record<string, unknown> = {}) => ({
  type: 'string',
  description,
  ...extra,
});
const N = (description: string) => ({ type: 'number', description });
const B = (description: string) => ({ type: 'boolean', description });
const READ = {
  openWorldHint: false,
  readOnlyHint: true,
  destructiveHint: false,
};
const WRITE = {
  openWorldHint: false,
  readOnlyHint: false,
  destructiveHint: false,
};

export const MCP_SALES_VALUE_TOOLS: McpToolDef[] = [
  {
    name: 'get_sale_value_settings',
    scope: 'leads.read',
    description:
      'Sale value settings: estimateMissing (estimate a sale with no value from quantity × product or last proforma price), askInGroup (the group bot asks the salesperson once for the rate or total), digest (off / daily / weekly reminder of sales to confirm) with digestToSalesperson / digestToOwner, reportingCurrency and fxRates (1 unit of a currency = rate units of the reporting currency).',
    inputSchema: { type: 'object', properties: {}, required: [] },
    annotations: READ,
  },
  {
    name: 'update_sale_value_settings',
    scope: 'team.write',
    description:
      'Change sale value settings (owner / admin). Only the fields given change; fxRates add or update by currency, fxRatesRemove removes. Show the user the current and new values and ask first.',
    inputSchema: {
      type: 'object',
      properties: {
        estimateMissing: B('Estimate sales that have no value'),
        askInGroup: B(
          'The group bot asks once for the rate or total of a sale entry without one',
        ),
        digest: S('Reminder of sales to confirm', {
          enum: ['off', 'daily', 'weekly'],
        }),
        digestToSalesperson: B(
          'The reminder goes to each salesperson for their sales',
        ),
        digestToOwner: B(
          'The reminder goes to the owner and admins for all sales',
        ),
        reportingCurrency: S(
          'Three-letter code, or empty to turn conversion off',
        ),
        fxRates: {
          type: 'object',
          description:
            'Currency → rate in the reporting currency, e.g. {"USD": 84.2}',
        },
        fxRatesRemove: {
          type: 'array',
          items: { type: 'string' },
          description: 'Currencies whose rate is removed',
        },
      },
      required: [],
    },
    annotations: WRITE,
  },
  {
    name: 'list_sales_to_confirm',
    scope: 'leads.read',
    description:
      'Sales whose value is estimated (with the basis) or missing (with the reason), newest first, with counts. Same visibility as the lead list.',
    inputSchema: {
      type: 'object',
      properties: {
        standing: S('Only estimated or only missing (default both)', {
          enum: ['estimated', 'missing'],
        }),
        salespersonId: S('Only this salesperson (member id)'),
        from: S('From sale date YYYY-MM-DD'),
        to: S('To sale date YYYY-MM-DD'),
        limit: N('Up to 200 (default 50)'),
        offset: N('Skip this many'),
      },
      required: [],
    },
    annotations: READ,
  },
  {
    name: 'confirm_sale_value',
    scope: 'leads.write',
    description:
      'Confirm a sale value: without value the estimate is accepted as it is; with value that amount is saved. The value becomes exact and locked against re-syncs. Show the user the sale and the amount and ask first.',
    inputSchema: {
      type: 'object',
      properties: {
        saleId: S('Sale id'),
        value: N('Sale amount, more than 0 (leave out to accept the estimate)'),
        currency: S('Three-letter currency code (optional)'),
      },
      required: ['saleId'],
    },
    annotations: WRITE,
  },
  {
    name: 'estimate_sale_value',
    scope: 'leads.write',
    description:
      'Work out the estimate of a sale with no value (quantity × the product price at the sale date or the last proforma rate to that customer). dryRun: true only shows it. Never estimates when the price is on request or the quantity is unknown.',
    inputSchema: {
      type: 'object',
      properties: {
        saleId: S('Sale id'),
        dryRun: B('Show the estimate without saving it'),
      },
      required: ['saleId'],
    },
    annotations: WRITE,
  },
  {
    name: 'preview_sale_form_amount_questions',
    scope: 'leads.read',
    description:
      'For a form that records a sale: the rate and amount questions the helper would add (amount = quantity × rate when left empty) and the sale mapping after. Owner / admin.',
    inputSchema: {
      type: 'object',
      properties: { formId: S('Form id') },
      required: ['formId'],
    },
    annotations: READ,
  },
  {
    name: 'add_sale_form_amount_questions',
    scope: 'team.write',
    description:
      'Add the rate and amount questions to a form that records a sale and point its sale mapping at them, with the org currency (owner / admin). Show the user preview_sale_form_amount_questions first and ask.',
    inputSchema: {
      type: 'object',
      properties: { formId: S('Form id') },
      required: ['formId'],
    },
    annotations: WRITE,
  },
  {
    name: 'get_sales_value_reminder',
    scope: 'leads.read',
    description:
      'What the confirm reminder holds now: sales with estimated or missing value per salesperson (last 90 days) and the reminder settings. Owner / admin. Sends nothing.',
    inputSchema: { type: 'object', properties: {}, required: [] },
    annotations: READ,
  },
];

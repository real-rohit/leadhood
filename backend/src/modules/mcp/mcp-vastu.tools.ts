/**
 * Vastu Map tools — house plans on the map with their vastu report.
 * Dispatched by McpVastuExecutor (mcp-vastu.executor.ts). Hidden for organizations without the Vastu module.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
const N = (description: string) => ({ type: 'number', description });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});
const READ = { openWorldHint: false, readOnlyHint: true, destructiveHint: false };
const WRITE = { openWorldHint: false, readOnlyHint: false, destructiveHint: false };

const tool = (
  name: string,
  scope: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({ name, scope, description, inputSchema, annotations });

export const MCP_VASTU_TOOLS: McpToolDef[] = [
  tool(
    'list_vastu_projects',
    'vastu.read',
    'Vastu Map projects (house plans placed on the satellite map): name, plan uploaded or house designed, facing direction and degrees, vastu score out of 100, number of issues, plot sq ft, BHK, link to open it. Newest first; pass nextCursor back as cursor for more.',
    obj({ search: S('Part of the project name'), cursor: S('nextCursor from the previous page') }),
    READ,
  ),
  tool(
    'get_vastu_project',
    'vastu.read',
    "One Vastu project's report: facing (8-way + degrees), score, main door (bearing, zone, pada and its effect), every room with its 16-zone, verdict, ideal zones and a tip, and the issues to fix with how. The report is saved each time the project is edited in Leadhood; an older project shows report=null until it is opened once.",
    obj({ projectId: S('Id from list_vastu_projects') }, ['projectId']),
    READ,
  ),
  tool(
    'create_vastu_project',
    'vastu.write',
    'Start a Vastu project. flow "have" = the customer has a house plan to check; "build" = design a house for a plot. Give an address (searched on Google Maps) or lat / lng so the map opens there; the plan upload, plot corners and front side are then done in Leadhood (link in the result).',
    obj(
      {
        name: S('Project name, e.g. "Sharma ji house, Ajmer"'),
        flow: { type: 'string', enum: ['have', 'build'], description: '"have" = has a plan, "build" = design for a plot' },
        address: S('Address or place to open the map at (optional)'),
        lat: N('Latitude (optional, instead of address)'),
        lng: N('Longitude (optional, instead of address)'),
      },
      ['name', 'flow'],
    ),
    WRITE,
  ),
  tool(
    'read_vastu_plan',
    'vastu.read',
    "AI reads a house plan photo (uses the organization's AI key and its Vastu AI model): plot width / depth and unit, floor area, north arrow, road side, main door and every room with its type and box (positions are 0-1000 of the image). Reading only: nothing is saved. Uploading the plan into a project is done in Leadhood.",
    obj(
      {
        fileData: S('The plan image as base64 (JPEG / PNG / WebP), with or without a data: prefix'),
        floor: { type: 'string', enum: ['ground', 'first', 'second', 'third', 'terrace', 'basement'], description: 'Which floor to read when the sheet has several (default ground)' },
      },
      ['fileData'],
    ),
    READ,
  ),
];

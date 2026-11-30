import 'reflect-metadata';
import { McpAiEmployeesExecutor } from './mcp-ai-employees.executor.js';
import { MCP_AI_EMPLOYEES_TOOLS } from './mcp-ai-employees.tools.js';
import { MCP_COVERAGE_TOOLS } from './mcp-coverage.tools.js';
import { TOOL_PACK_KEYS } from '../ai-employees/engine/tool-packs.js';

const actor = {
  organizationId: 'org',
  userId: 'u1',
  role: 'owner',
  grantedPermissions: ['*'],
} as any;

function setup() {
  const employees = {
    update: jest.fn(() => Promise.resolve({ ok: true })),
    assertManager: jest.fn(),
  };
  const v2 = {
    createEmployee: jest.fn(() => Promise.resolve({ ok: true })),
    decidingKind: jest.fn(() => true),
  };
  const ex = new McpAiEmployeesExecutor(
    employees as any,
    {} as any,
    v2 as any,
    {} as any,
  );
  return { ex, employees, v2 };
}

describe('update_ai_employee / create_ai_employee tool pack over MCP', () => {
  it('passes toolPack to the service', async () => {
    const t = setup();
    await t.ex.dispatch(actor, 'update_ai_employee', {
      employeeId: 'e1',
      toolPack: 'bot_quality',
    });
    expect(t.employees.update).toHaveBeenCalledWith(expect.anything(), 'e1', {
      toolPack: 'bot_quality',
    });
  });

  it('passes tools.pack through (the service reads it as the pack)', async () => {
    const t = setup();
    await t.ex.dispatch(actor, 'update_ai_employee', {
      employeeId: 'e1',
      tools: { suggest: true, act: false, pack: 'bot_quality' },
    });
    expect(t.employees.update).toHaveBeenCalledWith(expect.anything(), 'e1', {
      tools: { suggest: true, act: false, pack: 'bot_quality' },
    });
  });

  it('an update without toolPack sends no pack key (the saved pack stays)', async () => {
    const t = setup();
    await t.ex.dispatch(actor, 'update_ai_employee', {
      employeeId: 'e1',
      name: 'Bot Auditor',
    });
    expect(t.employees.update).toHaveBeenCalledWith(expect.anything(), 'e1', {
      name: 'Bot Auditor',
    });
  });

  it('create_ai_employee passes toolPack', async () => {
    const t = setup();
    await t.ex.dispatch(actor, 'create_ai_employee', {
      name: 'Fixer',
      toolPack: 'bot_quality',
      preset: 'bot_quality',
    });
    expect(t.v2.createEmployee).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        toolPack: 'bot_quality',
        preset: 'bot_quality',
      }),
    );
  });

  it('the schema lists every valid pack (toolPack and tools.pack) in its enum and description', () => {
    for (const name of ['create_ai_employee', 'update_ai_employee']) {
      const props = (
        MCP_AI_EMPLOYEES_TOOLS.find((x) => x.name === name)!.inputSchema as any
      ).properties;
      expect(props.toolPack.enum).toEqual([...TOOL_PACK_KEYS, '']);
      expect(props.tools.properties.pack.enum).toEqual([...TOOL_PACK_KEYS, '']);
      for (const k of TOOL_PACK_KEYS)
        expect(props.toolPack.description).toContain(k);
    }
  });
});

describe('list_ai_reply_samples schema', () => {
  it('offers the customer type filter next to the category filter', () => {
    const props = (
      MCP_COVERAGE_TOOLS.find((x) => x.name === 'list_ai_reply_samples')!
        .inputSchema as any
    ).properties;
    expect(props.customerTypes.type).toBe('array');
    expect(props.customerType.type).toBe('string');
    expect(props.noCustomerType.type).toBe('boolean');
    expect(props.customerTypes.description).toContain('list_customer_types');
  });
});

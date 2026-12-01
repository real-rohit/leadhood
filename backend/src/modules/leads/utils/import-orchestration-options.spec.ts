import 'reflect-metadata';
import { LeadsService } from '../leads.service.js';
import { leadStages } from '../../../core/database/schema/leads.js';
const stages = [
  {
    id: 'initial',
    kind: 'open',
    exitCriteria: [{ key: 'area', label: 'Area' }],
  },
  {
    id: 'qualified',
    kind: 'open',
    exitCriteria: [{ key: 'budget', label: 'Budget' }],
  },
  {
    id: 'won',
    kind: 'won',
    exitCriteria: [{ key: 'delivery', label: 'Delivery' }],
  },
];
function setup() {
  const service = Object.create(LeadsService.prototype) as LeadsService;
  const select = jest.fn(() => ({
    from: (table: any) => ({
      where: () =>
        table === leadStages
          ? { orderBy: async () => stages }
          : Promise.resolve([
              {
                segmentId: 'dealer',
                requiredFields: [
                  { key: 'area', label: 'Area in sqft', type: 'number' },
                ],
              },
            ]),
    }),
  }));
  (service as any).databaseService = { db: { select } };
  return { service, select };
}
describe('current import orchestration configuration', () => {
  it('resolves default stage and per-segment types using the current shared resolver', async () => {
    const { service } = setup();
    const result = await service.getImportOrchestrationOptions('org');
    expect(result.selectedStageId).toBe('initial');
    expect(result.fieldsBySegment[0].fields).toEqual([
      {
        key: 'area',
        label: 'Area in sqft',
        type: 'number',
        source: 'stage+segment',
      },
    ]);
    expect(result.factsStore).toBe('lead_states.facts');
  });
  it('uses the selected stage or Won stage instead of old goal/process schemas', async () => {
    const { service } = setup();
    expect(
      (await service.getImportOrchestrationOptions('org', 'qualified'))
        .stageFields[0].key,
    ).toBe('budget');
    expect(
      (await service.getImportOrchestrationOptions('org', 'qualified', true))
        .selectedStageId,
    ).toBe('won');
    await expect(
      service.getImportOrchestrationOptions('org', 'wrong'),
    ).rejects.toThrow('Pipeline stage not found');
  });
  it('does not query segment playbooks when that section is not permitted', async () => {
    const { service, select } = setup();
    expect(
      (
        await service.getImportOrchestrationOptions(
          'org',
          undefined,
          false,
          false,
        )
      ).fieldsBySegment,
    ).toEqual([]);
    expect(select).toHaveBeenCalledTimes(1);
  });
});

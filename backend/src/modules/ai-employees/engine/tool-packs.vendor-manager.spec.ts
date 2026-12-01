import { TOOL_PACKS, TOOL_PACK_KEYS, toolPackFor } from './tool-packs.js';
import { toolTierInfo } from '../policy/tiers.js';

describe('vendor_manager tool pack', () => {
  const pack = TOOL_PACKS.vendor_manager;

  it('is a pick-able pack', () => {
    expect(TOOL_PACK_KEYS).toContain('vendor_manager');
    expect(toolPackFor({ template: 'blank', tools: { pack: 'vendor_manager' } })).toBe(pack);
  });

  it('every tool is tiered T0–T2 and none is bulk', () => {
    for (const tool of pack) {
      const info = toolTierInfo(tool);
      expect([tool, info !== null && info.tier <= 2 && !info.bulk]).toEqual([tool, true]);
    }
  });

  it('cannot message anyone, delete, merge or decide a vendor', () => {
    for (const tool of [
      'send_message',
      'send_vendor_outreach_request',
      'create_vendor_outreach',
      'delete_vendor',
      'delete_vendor_photo',
      'delete_vendor_offering',
      'merge_vendors',
      'decide_vendor_verdict',
      'bulk_vendor_action',
      'add_vendor_offering',
      'update_vendor_offering',
    ])
      expect(pack).not.toContain(tool);
  });

  it('has the tools the vendor cleanup needs', () => {
    expect(pack).toEqual(
      expect.arrayContaining(['list_vendors', 'get_vendor', 'update_vendor', 'update_vendor_photo', 'create_category', 'reprofile_vendor', 'update_lead']),
    );
  });
});

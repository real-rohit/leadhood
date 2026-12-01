import { cleanFacade } from './vastu-facade.js';

describe('cleanFacade', () => {
  it('clamps numbers, keeps floors inside the house and fixes colours', () => {
    const f = cleanFacade({
      floors: 3, roof: 'flat', parapet: true, plaster_color: '#FFFFFF', accent_color: 'grey', wood_color: '',
      cladding_stone: 'granite_dark', cladding_where: 'ground_front',
      frames: [{ floor: 1, depth_m: 9, width_ratio: 0.1 }], balconies: [{ floor: 7, depth_m: 1.4, railing: 'glass' }],
      louvers: [{ side: 'left', from_floor: 2, to_floor: 0, width_m: 2 }], overhangs: [{ floor: 2, depth_m: 1, soffit: 'wood' }],
      towers: [{ side: 'right', from_floor: 0, to_floor: 2, width_m: 1, color: '#5B6066' }],
      stone_panels: [{ floor: 1, side: 'center', width_m: 2, stone: 'nope' }], planters: true, lights: true,
      glazing: 'large', gate: 'louver', boundary: 'louver', paving: 'stone', external_stair: true, description: 'Modern G+2',
    });
    expect(f.plaster).toBe('#ffffff');
    expect(f.accent).toBe('#3d4148');
    expect(f.frames[0]).toEqual({ floor: 1, depth: 2.5, width: 0.3 });
    expect(f.balconies[0].floor).toBe(2);
    expect(f.louvers[0]).toMatchObject({ from: 0, to: 2 });
    expect(f.towers[0].color).toBe('#5b6066');
    expect(f.stonePanels[0].stone).toBe('sandstone');
    expect(f).toMatchObject({ planters: true, lights: true, glazing: 'large', gate: 'louver', paving: 'stone', externalStair: true });
  });

  it('gives a plain two-storey house for an empty answer', () => {
    const f = cleanFacade({});
    expect(f).toMatchObject({ floors: 2, roof: 'flat', frames: [], louvers: [], gate: 'solid', boundary: 'wall', paving: 'grass' });
  });
});

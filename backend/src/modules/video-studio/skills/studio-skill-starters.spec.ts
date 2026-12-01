import {
  EXPLAINER_SKILL_ID,
  starterSkill,
  starterSkills,
  usesExplainerLayout,
} from './studio-skill-starters';
import { skillIdsOrDefault } from '../studio-guidance.service';
import { buildGuidance } from '../studio-guidance.util';

describe('explainer recipe (default skill of every organisation)', () => {
  it('is a starter every org sees, first in the list', () => {
    expect(starterSkills()[0].id).toBe(EXPLAINER_SKILL_ID);
    expect(starterSkill(EXPLAINER_SKILL_ID)?.instructions).toMatch(/this organisation's own brand/);
  });

  it('is used when a project picked no skill, never over a picked one', () => {
    expect(skillIdsOrDefault(undefined)).toEqual([EXPLAINER_SKILL_ID]);
    expect(skillIdsOrDefault([])).toEqual([EXPLAINER_SKILL_ID]);
    expect(skillIdsOrDefault(['', ' '])).toEqual([EXPLAINER_SKILL_ID]);
    expect(skillIdsOrDefault(['starter:product-showcase'])).toEqual(['starter:product-showcase']);
  });

  it('switches the explainer layout on for the starter or an org copy of it', () => {
    expect(usesExplainerLayout([{ id: EXPLAINER_SKILL_ID, slug: 'presenter-explainer' }])).toBe(true);
    expect(usesExplainerLayout([{ id: '0b0b0b0b-0000-4000-8000-000000000000', slug: 'presenter-explainer' }])).toBe(true);
    expect(usesExplainerLayout([{ id: 'starter:product-showcase', slug: 'product-showcase' }])).toBe(false);
  });

  it('feeds the brand rules and the panel scene prompt to the AI steps', () => {
    const g = buildGuidance({ skills: [starterSkill(EXPLAINER_SKILL_ID)!], references: [] });
    expect(g.active).toBe(true);
    expect(g.sceneTemplate).toMatch(/floating glass panel/);
    expect(g.scriptRules.join(' ')).toMatch(/presenter is cut out/);
  });
});

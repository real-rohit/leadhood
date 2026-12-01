import { MCP_TOOLS } from '../mcp/mcp-tools.catalog.js';
import { AI_ORCHESTRATION_SETTINGS } from '../mcp/ai-orchestration-guide.js';
import {
  ONBOARDING_SECTIONS,
  buildSectionPrompt,
} from './onboarding-sections.js';

describe('onboarding sections', () => {
  const toolNames = new Set(MCP_TOOLS.map((t) => t.name));
  const guideAreas = new Set(AI_ORCHESTRATION_SETTINGS.map((a) => a.area));

  it('only tells the AI to use MCP tools and guide areas that exist', () => {
    for (const section of ONBOARDING_SECTIONS) {
      for (const tool of [...section.readTools, ...section.writeTools]) {
        expect({
          section: section.id,
          tool,
          exists: toolNames.has(tool),
        }).toEqual({
          section: section.id,
          tool,
          exists: true,
        });
      }
      for (const area of section.guideAreas || []) {
        expect({
          section: section.id,
          area,
          exists: guideAreas.has(area),
        }).toEqual({
          section: section.id,
          area,
          exists: true,
        });
      }
    }
    expect(toolNames.has('get_ai_orchestration_guide')).toBe(true);
  });

  it('asks before saving and names the tools in every prompt', () => {
    const ids = ONBOARDING_SECTIONS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const section of ONBOARDING_SECTIONS) {
      const prompt = buildSectionPrompt(section);
      expect(prompt).toContain('wait for my OK');
      for (const tool of section.writeTools) expect(prompt).toContain(tool);
    }
  });
});

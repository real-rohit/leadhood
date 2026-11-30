import { STUDIO_AI_LABEL_TEXT, STUDIO_WATERMARK_TEXT, aiLabelArgs, aiLabelAss, studioWatermarkRemoveUsd, watermarkRemoved } from './studio-ai-label.util';

describe('studio watermark', () => {
  it('draws the mark bottom-right; on an AI video the label takes its place, as plain text', () => {
    const both = aiLabelAss(1080, 1920, 10_000, 'Arial', { label: true, watermark: true });
    expect(both).not.toContain(`Watermark,,0,0,0,,${STUDIO_WATERMARK_TEXT}`);
    expect(both).toContain(`AiLabel,,0,0,0,,${STUDIO_AI_LABEL_TEXT}`);
    // Bottom-right (alignment 3), outline only (border style 1, no dark box).
    expect(both).toMatch(/Style: AiLabel,Arial,\d+,.*,1,\d+,0,3,\d+,\d+,\d+,1/);
    const markOnly = aiLabelAss(1080, 1920, 10_000, 'Arial', { label: false, watermark: true });
    expect(markOnly).toContain(STUDIO_WATERMARK_TEXT);
    expect(markOnly).not.toContain(`AiLabel,,0,0,0,,${STUDIO_AI_LABEL_TEXT}`);
    // Alignment 3 = bottom-right.
    expect(markOnly).toMatch(/Style: Watermark,Arial,\d+,.*,3,\d+,\d+,\d+,1/);
  });

  it('keeps the old call (label only) the same', () => {
    expect(aiLabelAss(1080, 1920, 10_000)).not.toContain(STUDIO_WATERMARK_TEXT);
  });

  it('writes AI metadata only when the video holds AI parts', () => {
    const plain = aiLabelArgs({ input: 'a.mp4', output: 'b.mp4', generationId: 'g', parts: [] });
    expect(plain.join(' ')).not.toContain('synthetic_content');
    const ai = aiLabelArgs({ input: 'a.mp4', output: 'b.mp4', generationId: 'g', parts: ['ai_voice'] });
    expect(ai.join(' ')).toContain('synthetic_content=true');
  });

  it('reads the paid flag and the price', () => {
    expect(watermarkRemoved({ watermarkRemoved: true })).toBe(true);
    expect(watermarkRemoved({})).toBe(false);
    expect(studioWatermarkRemoveUsd()).toBeGreaterThan(0);
  });
});

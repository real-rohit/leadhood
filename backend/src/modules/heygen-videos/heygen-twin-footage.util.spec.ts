import {
  HEYGEN_FOOTAGE_LINK_MAX_BYTES,
  TWIN_FOOTAGE_TARGET_BYTES,
  planTwinShrink,
  twinShrinkArgs,
} from './heygen-twin-footage.util.js';

describe('planTwinShrink', () => {
  it('leaves footage that fits the 32 MB link limit alone', () => {
    expect(planTwinShrink(HEYGEN_FOOTAGE_LINK_MAX_BYTES, 120)).toBeNull();
    expect(planTwinShrink(5_000_000, 120)).toBeNull();
  });

  it('picks a bitrate whose output fits under the target', () => {
    for (const secs of [15, 60, 120, 300, 600]) {
      const plan = planTwinShrink(400_000_000, secs)!;
      const bytes = ((plan.videoKbps + plan.audioKbps) * 1000 * secs) / 8;
      if (plan.videoKbps > 250) expect(bytes).toBeLessThanOrEqual(TWIN_FOOTAGE_TARGET_BYTES);
    }
  });

  it('keeps 1080p for a 2-minute video and drops to 720p for long ones', () => {
    expect(planTwinShrink(300_000_000, 60)!.longEdge).toBe(1080);
    expect(planTwinShrink(300_000_000, 600)!.longEdge).toBe(720);
  });

  it('builds an H.264/AAC encode capped at the bitrate', () => {
    const args = twinShrinkArgs('in', 'out.mp4', { videoKbps: 1500, audioKbps: 96, longEdge: 720 });
    expect(args).toEqual(expect.arrayContaining(['libx264', '1500k', 'aac', 'out.mp4']));
    expect(args.join(' ')).toContain('min(720,iw)');
  });
});

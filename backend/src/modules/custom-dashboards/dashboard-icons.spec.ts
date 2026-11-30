import { dashboardDisplay, stripLeadingEmoji } from './dashboard-icons.js';

describe('dashboardDisplay', () => {
  it('turns a leading emoji into a theme icon and drops it from the name', () => {
    expect(dashboardDisplay({ name: '🏭 Block Arrival' })).toEqual({
      displayName: 'Block Arrival',
      displayIcon: 'building-factory',
    });
    expect(dashboardDisplay({ name: '📞 Calling Dashboard' }).displayIcon).toBe('phone');
    expect(dashboardDisplay({ name: '👑 Calling Team' }).displayIcon).toBe('crown');
    expect(dashboardDisplay({ name: '🤝 Meeting & Sudhar' }).displayIcon).toBe('heart-handshake');
    expect(dashboardDisplay({ name: '⭐️ Palak Daily Control' })).toEqual({
      displayName: 'Palak Daily Control',
      displayIcon: 'star',
    });
  });

  it('prefers the saved icon and falls back to the default', () => {
    expect(dashboardDisplay({ name: '🏭 Block Arrival', icon: 'truck' }).displayIcon).toBe('truck');
    expect(dashboardDisplay({ name: 'Sales', icon: null })).toEqual({
      displayName: 'Sales',
      displayIcon: 'chart-pie',
    });
    expect(dashboardDisplay({ name: '🦄 Odd one' }).displayIcon).toBe('chart-pie');
    expect(dashboardDisplay({ name: 'Sales', icon: 'not-an-icon' }).displayIcon).toBe('chart-pie');
  });

  it('keeps emoji in the middle and never empties the name', () => {
    expect(stripLeadingEmoji('Sales 🚀 board')).toBe('Sales 🚀 board');
    expect(stripLeadingEmoji('👨‍👩‍👧 Family')).toBe('Family');
    expect(stripLeadingEmoji('🔥')).toBe('🔥');
  });
});

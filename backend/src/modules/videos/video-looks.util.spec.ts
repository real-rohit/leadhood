import { LOOK_SPECS, VIDEO_LOOKS, calmBackground, lookForContent, luminance, resolveLook } from './video-plan.util.js';
import { buildComposition } from './video-composition.util.js';

describe('video looks', () => {
  it('has five ready-made looks plus my brand', () => {
    expect(VIDEO_LOOKS).toHaveLength(6);
    expect(Object.keys(LOOK_SPECS)).toHaveLength(5);
  });

  it('tones down a very bright brand colour for my brand', () => {
    const calm = calmBackground('#1900ff');
    expect(calm).not.toBe('#1900ff');
    expect(luminance(calm)).toBeLessThan(luminance('#1900ff'));
    const mine = resolveLook('my_brand', { primary: '#1900ff', accent: '#94b7d8' });
    expect(mine.bg1).toBe(calm);
    expect(mine.accent).toBe('#94b7d8');
    // Saved custom colours win.
    expect(resolveLook('my_brand', { primary: '#1900ff', accent: '#94b7d8' }, { bg1: '#222222', bg2: '#000000', accent: '#ff0000' }))
      .toMatchObject({ bg1: '#222222', bg2: '#000000', accent: '#ff0000' });
  });

  it('paints cards with the look colours and keeps text readable', () => {
    const look = LOOK_SPECS.clean_white;
    const out = buildComposition({
      template: 'product_spotlight',
      aspect: '9:16',
      brand: { name: 'Stone eXpert', primary: look.bg1, accent: look.accent },
      style: look.style,
      transition: look.transition,
      palette: { bg2: look.bg2, ink: look.ink },
      scenes: [{ backgroundColor: look.bg1, overlay: { layout: 'outro', title: 'Stone eXpert', subtitle: 'Visit us' }, seconds: 3 }],
      gsap: { src: 'gsap.min.js' },
    } as any);
    expect(out.html).toContain(`linear-gradient(160deg, ${look.bg1}, ${look.bg2}); color: ${look.ink}`);
    // Dark accent → white text on the button.
    expect(out.html).toMatch(/\.cta \{ background: #1f2937; color: #fff;/);
  });

  it('matches the look to the content, only among the chosen looks', () => {
    const all = Object.keys(LOOK_SPECS) as any[];
    expect(lookForContent('offer', 'Diwali offer on granite', all)).toBe('bold_pop');
    expect(lookForContent('product_spotlight', 'Statuario – Italian Marble', all)).toBe('marble_luxe');
    expect(lookForContent('product_spotlight', 'Alaska Pink – Exotic Granite', all)).toBe('earth_stone');
    expect(lookForContent('catalogue', 'Our range', all)).toBe('clean_white');
    expect(lookForContent('testimonial', 'Mehta family', all)).toBe('showroom_night');
    expect(lookForContent('new_arrivals', 'Naya stock Italian', all)).toBe('bold_pop');
    // Not chosen → next match, else nothing (the rotation decides).
    expect(lookForContent('product_spotlight', 'Italian marble', ['earth_stone', 'clean_white'])).toBeNull();
    expect(lookForContent('offer', 'Italian marble sale', ['marble_luxe'])).toBe('marble_luxe');
    expect(lookForContent('product_spotlight', 'Something', all)).toBeNull();
  });
});

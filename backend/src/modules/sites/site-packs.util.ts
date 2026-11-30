/**
 * G3.3 industry packs: ready sections for a kind of business, pre-filled only with what's true
 * for any such business (where stone is used, how ordering works). Specifics — finishes,
 * sizes, projects — come from the owner. Rows of the specs table start from the products.
 */

export type PackId = 'stone' | 'manufacturing' | 'food' | 'general';

const PACK_WORDS: { pack: PackId; words: RegExp }[] = [
  {
    pack: 'stone',
    words:
      /\b(marble|granite|quartz|onyx|stone|slab|sandstone|limestone|kota|tiles?)/i,
  },
  {
    pack: 'manufacturing',
    words:
      /\b(factory|manufactur|steel|metal|machin|engineering|fabricat|plastic|packaging|chemical|industrial)/i,
  },
  {
    pack: 'food',
    words:
      /\b(sweets?|mithai|bakery|restaurant|cafe|food|catering|namkeen|snacks)/i,
  },
];

/** Which pack fits: industry first, then description, then the business name. */
export function packFor(
  industry: string | null,
  description: string | null,
  name: string | null,
): PackId {
  for (const text of [industry, description, name]) {
    if (!text) continue;
    const hit = PACK_WORDS.find((p) => p.words.test(text));
    if (hit) return hit.pack;
  }
  return 'general';
}

export interface PackMaterial {
  id: string;
  name: string;
  tags: string[];
}

/** A library photo whose name or tags mention one of the words, not already used. */
function photoFor(
  words: RegExp,
  materials: PackMaterial[],
  used: Set<string>,
): string | undefined {
  const hit = materials.find(
    (m) => !used.has(m.id) && words.test(`${m.name} ${m.tags.join(' ')}`),
  );
  if (hit) used.add(hit.id);
  return hit?.id;
}

const STONE_USES: { title: string; text: string; words: RegExp }[] = [
  {
    title: 'Flooring',
    text: 'Living rooms, lobbies and courtyards.',
    words: /floor/i,
  },
  {
    title: 'Kitchen tops',
    text: 'Counters, islands and backsplashes.',
    words: /kitchen|counter/i,
  },
  {
    title: 'Bathrooms',
    text: 'Vanities, walls and floors.',
    words: /bath|vanity|wash/i,
  },
  {
    title: 'Staircases',
    text: 'Steps, risers and landings.',
    words: /stair|step/i,
  },
  {
    title: 'Facades',
    text: 'Cladding and elevations.',
    words: /facade|fa[cç]ade|cladding|elevation|exterior/i,
  },
];

const HOW_IT_WORKS: Record<
  PackId,
  { label: string; title: string; text: string }[]
> = {
  stone: [
    {
      label: '1',
      title: 'Choose your stone',
      text: 'See the slabs in person, or ask for photos and videos on WhatsApp.',
    },
    {
      label: '2',
      title: 'Get a quote',
      text: 'Tell us the area, thickness and finish; we send the price.',
    },
    {
      label: '3',
      title: 'Confirm the order',
      text: 'We confirm availability and agree a delivery date.',
    },
    {
      label: '4',
      title: 'Delivered to your site',
      text: 'Packed for the road and delivered as agreed.',
    },
  ],
  manufacturing: [
    {
      label: '1',
      title: 'Send your requirement',
      text: 'Drawing, size, material and quantity.',
    },
    {
      label: '2',
      title: 'Quote and sample',
      text: 'We confirm the price and lead time, with a sample if needed.',
    },
    {
      label: '3',
      title: 'Production',
      text: 'Made to the agreed specification.',
    },
    {
      label: '4',
      title: 'Dispatch',
      text: 'Packed and shipped with the invoice and documents.',
    },
  ],
  food: [
    {
      label: '1',
      title: 'Choose',
      text: 'Pick from the menu or ask us what is ready today.',
    },
    {
      label: '2',
      title: 'Order on WhatsApp',
      text: 'Send the items and quantity.',
    },
    {
      label: '3',
      title: 'Pick up or delivery',
      text: 'Collect it or have it delivered.',
    },
  ],
  general: [
    {
      label: '1',
      title: 'Tell us what you need',
      text: 'Message us on WhatsApp or fill in the form.',
    },
    {
      label: '2',
      title: 'Get a clear quote',
      text: 'Price and timing, before anything starts.',
    },
    {
      label: '3',
      title: 'We get it done',
      text: 'And keep you posted on WhatsApp along the way.',
    },
  ],
};

const SPEC_COLUMNS: Partial<Record<PackId, string[]>> = {
  stone: ['Stone', 'Finish', 'Thickness', 'Sizes'],
  manufacturing: ['Product', 'Material', 'Sizes', 'Minimum order'],
};

export interface PackBlocks {
  pack: PackId;
  /** Raw blocks; the caller normalises them like any other write. */
  home: Record<string, unknown>[];
  /** For the products page when there is one, else appended to home. */
  products: Record<string, unknown>[];
}

export function packBlocks(
  pack: PackId,
  productNames: string[],
  materials: PackMaterial[],
): PackBlocks {
  const used = new Set<string>();
  const home: Record<string, unknown>[] = [];
  const products: Record<string, unknown>[] = [];

  if (pack === 'stone') {
    home.push({
      type: 'applications',
      heading: 'Where our stone goes',
      items: STONE_USES.map((u) => ({
        title: u.title,
        text: u.text,
        materialId: photoFor(u.words, materials, used),
      })),
    });
  }
  home.push({
    type: 'story',
    heading: 'How it works',
    items: HOW_IT_WORKS[pack],
  });
  const columns = SPEC_COLUMNS[pack];
  if (columns && productNames.length) {
    products.push({
      type: 'specs',
      heading:
        pack === 'stone'
          ? 'Stones, finishes and sizes'
          : 'Products and specifications',
      columns,
      rows: productNames.slice(0, 20).map((n) => [n]),
      note: 'Ask us for current stock, sizes and prices.',
    });
  }
  return { pack, home, products };
}

'use client';

import React, { createContext, useContext } from 'react';
import type { ComponentConfig, Config, Data, Field, Fields } from '@puckeditor/core';
import { MultiSelect } from '@mantine/core';
import styles from '@/components/site/site.module.css';
import { siteFontVars } from '@/components/site/site-fonts';
import { LAYOUT_OPTIONS, type SectionLayouts } from '@/components/site/site-styles';
import { blockRenderer } from '@/components/site/SiteRenderer';
import type { PublicPageResponse, SiteBlock } from '@/lib/site-public';
import { BLOCK_LABELS } from '@/services/sites.service';
import { SpecsTable } from '@/components/website/BlockEditor';

/**
 * Visual editor (G3.4): Puck components for the website's typed sections. Each one renders with
 * the public site's own renderer, so the canvas is the real page. What gets saved goes through
 * the same server-side cleaning as the form editor.
 */

type Option = { value: string; label: string };
type Props = Record<string, unknown> & { id: string };

/** The latest server render of the draft (products, reviews and photos resolved). */
export const PreviewContext = createContext<{ page: PublicPageResponse | null }>({ page: null });

/** Sections whose content comes from the server (CRM data or picked photos). */
const RESOLVED = new Set(['hero', 'products', 'gallery', 'testimonials', 'projects', 'applications', 'portfolio', 'story']);
/** Plain text the owner types: shown straight away, before the server render catches up. */
const LIVE_TEXT = ['heading', 'subheading', 'body', 'text', 'note', 'variant'];

// ---- stored section <-> Puck item ---------------------------------------------------------

export function toPuck(blocks: SiteBlock[], title: string): Data {
  return {
    root: { props: { title } },
    content: blocks.map((b) => {
      const { type, ...rest } = b;
      const props: Props = { ...rest, id: b.id };
      if (type === 'specs') {
        props.table = { columns: b.columns ?? [], rows: b.rows ?? [] };
        delete props.columns;
        delete props.rows;
      }
      if (!props.variant) props.variant = 'auto';
      return { type, props };
    }),
  };
}

export function fromPuck(data: Data): SiteBlock[] {
  return data.content.map((item) => {
    const { variant, table, ...rest } = item.props as Props & { table?: { columns: string[]; rows: string[][] } };
    return {
      ...rest,
      type: item.type,
      ...(variant && variant !== 'auto' ? { variant } : {}),
      ...(table ? { columns: table.columns, rows: table.rows } : {}),
    } as SiteBlock;
  });
}

// ---- fields -------------------------------------------------------------------------------

const text = (label: string): Field => ({ type: 'text', label });
const area = (label: string): Field => ({ type: 'textarea', label });
const ctaField = (label: string): Field => ({
  type: 'object',
  label,
  objectFields: {
    label: { type: 'text', label: 'Button text' },
    action: {
      type: 'select',
      label: 'Opens',
      options: [
        { value: 'whatsapp', label: 'WhatsApp chat' },
        { value: 'call', label: 'Phone call' },
        { value: 'form', label: 'Contact form' },
        { value: 'link', label: 'A page or link' },
        { value: 'download', label: 'Download a file' },
      ],
    },
    href: { type: 'text', label: 'Link (for "A page or link" / "Download a file")' },
  },
});
const variantField = (type: string): Field | null => {
  const options = LAYOUT_OPTIONS[type as keyof SectionLayouts] as string[] | undefined;
  if (!options) return null;
  return {
    type: 'select',
    label: 'Layout',
    options: [{ value: 'auto', label: "Style's choice" }, ...options.map((o) => ({ value: o, label: o[0].toUpperCase() + o.slice(1) }))],
  };
};
const photoSelect = (photos: Option[], label = 'Photo'): Field => ({
  type: 'select',
  label,
  options: [{ value: '', label: 'No photo' }, ...photos],
});
const photosField = (photos: Option[], label: string, max: number): Field<string[]> => ({
  type: 'custom',
  label,
  render: ({ value, onChange, readOnly }) => (
    <MultiSelect size="xs" data={photos} value={Array.isArray(value) ? value : []} onChange={onChange} searchable maxValues={max} disabled={readOnly} />
  ),
});
const tableField: Field<{ columns: string[]; rows: string[][] }> = {
  type: 'custom',
  label: 'Table',
  render: ({ value, onChange }) => {
    const v = value ?? { columns: [], rows: [] };
    return <SpecsTable columns={v.columns} rows={v.rows} onChange={(p) => onChange({ ...v, ...p })} />;
  },
};

function fieldsFor(type: string, photos: Option[], categories: Option[], forms: Option[] = []): Fields {
  const heading = text('Heading');
  const f: Record<string, Field> = {};
  switch (type) {
    case 'hero':
      Object.assign(f, {
        heading,
        subheading: area('Sub-heading'),
        materialId: photoSelect(photos),
        primaryCta: ctaField('Main button'),
        secondaryCta: ctaField('Second button'),
      });
      break;
    case 'text':
      Object.assign(f, { heading, body: area('Text') });
      break;
    case 'features':
      Object.assign(f, {
        heading,
        items: { type: 'array', label: 'Highlights', max: 8, arrayFields: { title: text('Title'), text: area('Short description') }, getItemSummary: (i: { title?: string }) => i.title || 'Highlight' },
      });
      break;
    case 'products':
      Object.assign(f, {
        heading,
        source: { type: 'select', label: 'Show', options: [{ value: 'featured', label: 'Latest products' }, { value: 'category', label: 'One category' }, { value: 'pick', label: 'Picked products (set in the form editor)' }] },
        categoryId: { type: 'select', label: 'Category', options: [{ value: '', label: '—' }, ...categories] },
        limit: { type: 'number', label: 'How many', min: 1, max: 24 },
        showPrices: { type: 'radio', label: 'Prices', options: [{ value: true, label: 'Show' }, { value: false, label: 'Hide' }] },
      });
      break;
    case 'gallery':
      Object.assign(f, { heading, materialIds: photosField(photos, 'Photos (empty = latest)', 24), limit: { type: 'number', label: 'How many', min: 1, max: 24 } });
      break;
    case 'testimonials':
    case 'projects':
      Object.assign(f, { heading, limit: { type: 'number', label: 'How many', min: 1, max: 12 } });
      break;
    case 'faq':
      Object.assign(f, {
        heading,
        items: { type: 'array', label: 'Questions', max: 20, arrayFields: { q: text('Question'), a: area('Answer') }, getItemSummary: (i: { q?: string }) => i.q || 'Question' },
      });
      break;
    case 'stats':
      Object.assign(f, {
        items: { type: 'array', label: 'Numbers', max: 6, arrayFields: { value: text('Number'), label: text('Label') }, getItemSummary: (i: { value?: string; label?: string }) => `${i.value ?? ''} ${i.label ?? ''}`.trim() || 'Number' },
      });
      break;
    case 'cta':
      Object.assign(f, { heading, text: area('Text'), cta: ctaField('Button') });
      break;
    case 'form':
      Object.assign(f, {
        formId: { type: 'select', label: 'Form', options: [{ value: '', label: 'Pick a form' }, ...forms] },
        heading,
        text: area('Text'),
        variant: { type: 'select', label: 'Layout', options: [{ value: 'auto', label: 'Card' }, { value: 'split', label: 'Text beside the form' }] },
      });
      break;
    case 'cta_buttons':
      Object.assign(f, {
        heading,
        text: area('Text'),
        buttons: { type: 'array', label: 'Buttons', max: 4, arrayFields: (ctaField('Button') as { objectFields: Fields }).objectFields, getItemSummary: (i: { label?: string }) => i.label || 'Button' },
        variant: { type: 'select', label: 'Layout', options: [{ value: 'auto', label: 'Row' }, { value: 'stacked', label: 'Stacked' }, { value: 'sticky', label: 'Stuck to the bottom on phones' }] },
      });
      break;
    case 'contact':
      Object.assign(f, {
        heading,
        showForm: { type: 'radio', label: 'Contact form', options: [{ value: true, label: 'Show' }, { value: false, label: 'Hide' }] },
        showMap: { type: 'radio', label: 'Map link', options: [{ value: true, label: 'Show' }, { value: false, label: 'Hide' }] },
        showHours: { type: 'radio', label: 'Opening hours', options: [{ value: true, label: 'Show' }, { value: false, label: 'Hide' }] },
      });
      break;
    case 'specs':
      Object.assign(f, { heading, table: tableField, note: text('Note under the table') });
      break;
    case 'applications':
      Object.assign(f, {
        heading,
        items: { type: 'array', label: 'Uses', max: 8, arrayFields: { title: text('Title'), text: text('Short description'), materialId: photoSelect(photos) }, getItemSummary: (i: { title?: string }) => i.title || 'Use' },
      });
      break;
    case 'portfolio':
      Object.assign(f, {
        heading,
        items: {
          type: 'array',
          label: 'Projects',
          max: 12,
          arrayFields: { title: text('Project name'), location: text('Place'), text: area('What was done'), materialIds: photosField(photos, 'Photos (up to 6)', 6) },
          getItemSummary: (i: { title?: string }) => i.title || 'Project',
        },
      });
      break;
    case 'story':
      Object.assign(f, {
        heading,
        items: {
          type: 'array',
          label: 'Steps',
          max: 8,
          arrayFields: { label: text('Step or year'), title: text('Title'), text: area('Short description'), materialId: photoSelect(photos) },
          getItemSummary: (i: { title?: string }) => i.title || 'Step',
        },
      });
      break;
  }
  const variant = variantField(type);
  if (variant) f.variant = variant;
  return f as Fields;
}

/** New sections start like the form editor's. */
const DEFAULTS: Record<string, Record<string, unknown>> = {
  hero: { heading: 'Your headline', subheading: '', primaryCta: { label: 'Chat on WhatsApp', action: 'whatsapp' } },
  text: { heading: '', body: 'Write something about your business.' },
  features: { heading: 'Why choose us', items: [{ title: 'Highlight', text: '' }] },
  products: { heading: 'Our products', source: 'featured', limit: 8, showPrices: true },
  gallery: { heading: 'Gallery', materialIds: [], limit: 8 },
  testimonials: { heading: 'What customers say', limit: 6 },
  projects: { heading: 'Recent work', limit: 4 },
  faq: { heading: 'Questions we get asked', items: [{ q: 'A question customers ask', a: 'The answer.' }] },
  stats: { items: [{ value: '25+', label: 'Years' }] },
  cta: { heading: 'Have a question?', text: '', cta: { label: 'Chat on WhatsApp', action: 'whatsapp' } },
  contact: { heading: 'Get in touch', showForm: true, showMap: true, showHours: true },
  form: { heading: 'Get a quote', text: '', formId: '' },
  cta_buttons: { heading: 'Talk to us', text: '', buttons: [{ label: 'Call us', action: 'call' }, { label: 'Chat on WhatsApp', action: 'whatsapp' }] },
  specs: { heading: 'Specifications', table: { columns: ['Product', 'Finish', 'Sizes'], rows: [['Product name', '', '']] }, note: '' },
  applications: { heading: 'Where it is used', items: [{ title: 'Flooring', text: '' }] },
  portfolio: { heading: 'Our projects', items: [{ title: 'Project name', location: '', text: '', materialIds: [] }] },
  story: { heading: 'How it works', items: [{ label: '1', title: 'First step', text: '' }] },
};

// ---- rendering ----------------------------------------------------------------------------

function SectionView({ type, props }: { type: string; props: Props }) {
  const { page } = useContext(PreviewContext);
  if (!page) return null;
  const local = fromPuck({ root: {}, content: [{ type, props }] } as Data)[0];
  const server = page.page.blocks.find((b) => b.id === props.id);
  // Server-resolved data (products, photos), with what the owner is typing laid on top.
  const block: SiteBlock =
    RESOLVED.has(type) && server
      ? { ...server, ...Object.fromEntries(LIVE_TEXT.filter((k) => k in local).map((k) => [k, local[k]])), variant: local.variant }
      : local;
  const { renderBlock } = blockRenderer(page, '');
  return <>{renderBlock(block) ?? <EmptySection type={type} />}</>;
}

/** A section with nothing to show yet (e.g. no reviews) still needs something to click. */
function EmptySection({ type }: { type: string }) {
  return (
    <section className={styles.section}>
      <div className={`${styles.container} ${styles.muted}`}>{BLOCK_LABELS[type] ?? type}: nothing to show yet. Visitors won’t see this section until it has content.</div>
    </section>
  );
}

function SiteShell({ children }: { children: React.ReactNode }) {
  const { page } = useContext(PreviewContext);
  if (!page) return <>{children}</>;
  const { brandStyle } = blockRenderer(page, '');
  return (
    <div className={`${styles.site} ${siteFontVars}`} data-theme={page.site.theme} style={brandStyle}>
      <main>{children}</main>
    </div>
  );
}

export function buildConfig(photos: Option[], categories: Option[], forms: Option[] = []): Config {
  const components: Record<string, ComponentConfig> = {};
  for (const [type, label] of Object.entries(BLOCK_LABELS)) {
    components[type] = {
      label,
      fields: fieldsFor(type, photos, categories, forms),
      defaultProps: { ...DEFAULTS[type], variant: 'auto' },
      render: (props) => <SectionView type={type} props={props as unknown as Props} />,
    };
  }
  return {
    components,
    categories: {
      page: { title: 'Page', components: ['hero', 'text', 'features', 'stats', 'cta', 'cta_buttons', 'form', 'contact', 'faq'] },
      business: { title: 'From your Leadhood data', components: ['products', 'gallery', 'testimonials', 'projects'] },
      industry: { title: 'Industry sections', components: ['specs', 'applications', 'portfolio', 'story'] },
    },
    // No page-level fields here: the page name and address are edited on the Website screen.
    root: { fields: {}, render: ({ children }: { children: React.ReactNode }) => <SiteShell>{children}</SiteShell> },
  } as Config;
}

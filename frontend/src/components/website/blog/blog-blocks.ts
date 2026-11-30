import { Node, mergeAttributes } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { ProductCardView } from './ProductCardView';

/**
 * G10.3: the blog's own blocks. Each saves as plain HTML the server's cleaner allows
 * (backend site-blog.util.ts), so the site shows them without any script.
 */

export type CalloutKind = 'tip' | 'warning' | 'note' | 'takeaways';
export const CALLOUT_KINDS: CalloutKind[] = ['tip', 'warning', 'note', 'takeaways'];

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    blogBlocks: {
      insertCallout: (kind: CalloutKind) => ReturnType;
      setCalloutKind: (kind: CalloutKind) => ReturnType;
      insertFaq: () => ReturnType;
      addFaqQuestion: () => ReturnType;
      insertWaButton: (label: string) => ReturnType;
      insertProductCard: (product: { id: string; name: string }) => ReturnType;
      insertGallery: (images: GalleryImage[]) => ReturnType;
      insertSource: (source: { url: string; title: string }) => ReturnType;
    };
  }
}

/** A tip, warning, note or key-takeaways box around paragraphs and lists. */
export const Callout = Node.create({
  name: 'callout',
  group: 'block',
  content: '(paragraph | bulletList | orderedList)+',
  defining: true,
  addAttributes() {
    return {
      kind: {
        default: 'tip',
        parseHTML: (el) => {
          const k = (el as HTMLElement).getAttribute('data-callout') as CalloutKind;
          return CALLOUT_KINDS.includes(k) ? k : 'note';
        },
        renderHTML: (attrs) => ({ 'data-callout': attrs.kind as string }),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'aside[data-callout]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['aside', HTMLAttributes, 0];
  },
  addCommands() {
    return {
      insertCallout:
        (kind) =>
        ({ commands }) =>
          commands.insertContent(
            kind === 'takeaways'
              ? // The box's title is the owner's text: the site is written in their words.
                `<aside data-callout="takeaways"><p><strong>Key takeaways</strong></p><ul><li><p></p></li></ul></aside>`
              : `<aside data-callout="${kind}"><p></p></aside>`,
          ),
      setCalloutKind:
        (kind) =>
        ({ commands }) =>
          commands.updateAttributes('callout', { kind }),
    };
  },
});

/** FAQ: questions (H3) with answers; the site sends them to Google as FAQ data. */
export const FaqBlock = Node.create({
  name: 'faqBlock',
  group: 'block',
  content: 'faqItem+',
  defining: true,
  parseHTML() {
    return [{ tag: 'section[data-faq]' }];
  },
  renderHTML() {
    return ['section', { 'data-faq': '' }, 0];
  },
  addCommands() {
    return {
      insertFaq:
        () =>
        ({ tr, commands }) => {
          const from = tr.selection.from;
          if (
            !commands.insertContent(
              '<h2>Frequently asked questions</h2><section data-faq=""><div data-faq-item=""><h3 data-faq-question=""></h3><div data-faq-answer=""><p></p></div></div></section>',
            )
          )
            return false;
          // The cursor goes to the first question, ready to type.
          let at: number | null = null;
          tr.doc.nodesBetween(Math.max(0, from - 2), tr.doc.content.size, (node, pos) => {
            if (at === null && node.type.name === 'faqQuestion') at = pos + 1;
            return at === null;
          });
          if (at !== null) tr.setSelection(TextSelection.create(tr.doc, at));
          return true;
        },
      addFaqQuestion:
        () =>
        ({ tr, state, dispatch }) => {
          const { $from } = state.selection;
          for (let d = $from.depth; d > 0; d--) {
            if ($from.node(d).type.name !== 'faqBlock') continue;
            if (dispatch) {
              const { faqItem, faqQuestion, faqAnswer, paragraph } = state.schema.nodes;
              const end = $from.end(d);
              tr.insert(end, faqItem.create(null, [faqQuestion.create(), faqAnswer.create(null, paragraph.create())]));
              tr.setSelection(TextSelection.create(tr.doc, end + 2)).scrollIntoView();
            }
            return true;
          }
          return false;
        },
    };
  },
  addKeyboardShortcuts() {
    return { 'Mod-Enter': () => this.editor.commands.addFaqQuestion() };
  },
});

export const FaqItem = Node.create({
  name: 'faqItem',
  content: 'faqQuestion faqAnswer',
  defining: true,
  parseHTML() {
    return [{ tag: 'div[data-faq-item]' }];
  },
  renderHTML() {
    return ['div', { 'data-faq-item': '' }, 0];
  },
});

export const FaqQuestion = Node.create({
  name: 'faqQuestion',
  content: 'text*',
  marks: '',
  defining: true,
  parseHTML() {
    // Before the ordinary H3.
    return [{ tag: 'h3[data-faq-question]', priority: 100 }];
  },
  renderHTML() {
    return ['h3', { 'data-faq-question': '' }, 0];
  },
});

export const FaqAnswer = Node.create({
  name: 'faqAnswer',
  content: '(paragraph | bulletList | orderedList)+',
  defining: true,
  parseHTML() {
    return [{ tag: 'div[data-faq-answer]' }];
  },
  renderHTML() {
    return ['div', { 'data-faq-answer': '' }, 0];
  },
});

/** A "Chat on WhatsApp" button: the site points it at the post's tracked WhatsApp link. */
export const WaButton = Node.create({
  name: 'waButton',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() {
    return { label: { default: 'Chat on WhatsApp' } };
  },
  parseHTML() {
    return [
      {
        tag: 'p[data-wa-button]',
        priority: 100,
        getAttrs: (el) => ({ label: (el as HTMLElement).textContent?.trim() || 'Chat on WhatsApp' }),
      },
    ];
  },
  renderHTML({ node }) {
    return ['p', { 'data-wa-button': '' }, ['a', { href: '#whatsapp' }, String(node.attrs.label || 'Chat on WhatsApp')]];
  },
  addCommands() {
    return {
      insertWaButton:
        (label) =>
        ({ commands }) =>
          commands.insertContent({ type: this.name, attrs: { label } }),
    };
  },
});

/** A product from the CRM; the site shows its live price and photo. */
export const ProductCard = Node.create({
  name: 'productCard',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() {
    return {
      productId: { default: null, parseHTML: (el) => (el as HTMLElement).getAttribute('data-product-id') },
      name: { default: '', parseHTML: (el) => (el as HTMLElement).getAttribute('data-product-name') ?? '' },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-product-id]' }];
  },
  renderHTML({ node }) {
    return ['div', { 'data-product-id': node.attrs.productId as string, 'data-product-name': node.attrs.name as string }];
  },
  addNodeView() {
    return ReactNodeViewRenderer(ProductCardView);
  },
  addCommands() {
    return {
      insertProductCard:
        (product) =>
        ({ commands }) =>
          commands.insertContent({ type: this.name, attrs: { productId: product.id, name: product.name } }),
    };
  },
});

export type GalleryImage = { src: string; alt: string; materialId: string | null };

/** Two or three photos side by side. */
export const Gallery = Node.create({
  name: 'gallery',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() {
    return {
      images: { default: [] as GalleryImage[] },
      columns: { default: '3' },
    };
  },
  parseHTML() {
    return [
      {
        tag: 'div[data-gallery]',
        priority: 100,
        getAttrs: (el) => {
          const node = el as HTMLElement;
          const images = Array.from(node.querySelectorAll('img'))
            .filter((img) => img.getAttribute('src'))
            .map((img) => ({ src: img.getAttribute('src')!, alt: img.getAttribute('alt') ?? '', materialId: img.getAttribute('data-material-id') }));
          return { images, columns: node.getAttribute('data-gallery') === '2' ? '2' : '3' };
        },
      },
    ];
  },
  renderHTML({ node }) {
    const images = (node.attrs.images as GalleryImage[]) ?? [];
    return [
      'div',
      mergeAttributes({ 'data-gallery': node.attrs.columns === '2' ? '2' : '3' }),
      ...images.map((i) => ['figure', {}, ['img', { src: i.src, alt: i.alt || '', ...(i.materialId ? { 'data-material-id': i.materialId } : {}) }]]),
    ] as never;
  },
  addCommands() {
    return {
      insertGallery:
        (images) =>
        ({ commands }) =>
          commands.insertContent({ type: this.name, attrs: { images, columns: images.length === 2 || images.length === 4 ? '2' : '3' } }),
    };
  },
});

/**
 * G11.2: a source for a claim, put after the selected words. The site numbers sources ([1], [2]…)
 * and lists them at the end of the post; the editor numbers them the same way (CSS counter).
 */
export const SourceRef = Node.create({
  name: 'sourceRef',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      url: { default: '', parseHTML: (el) => (el as HTMLElement).getAttribute('data-source') ?? '' },
      title: { default: '', parseHTML: (el) => (el as HTMLElement).getAttribute('data-title') ?? '' },
    };
  },
  parseHTML() {
    return [{ tag: 'sup[data-source]' }];
  },
  renderHTML({ node }) {
    const { url, title } = node.attrs as { url: string; title: string };
    return ['sup', { 'data-source': url, ...(title ? { 'data-title': title } : {}), title: title || url }];
  },
  addCommands() {
    return {
      insertSource:
        (source) =>
        ({ state, chain }) =>
          chain()
            .insertContentAt(state.selection.to, { type: this.name, attrs: source })
            .run(),
    };
  },
});

export const BLOG_BLOCKS = [Callout, FaqBlock, FaqItem, FaqQuestion, FaqAnswer, WaButton, ProductCard, Gallery, SourceRef];

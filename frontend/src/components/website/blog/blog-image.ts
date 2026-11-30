import Image from '@tiptap/extension-image';
import { MarketingMaterialsService, type MarketingMaterial } from '@/services/marketing-materials.service';

export type PhotoSize = 'normal' | 'wide' | 'full';
export type PhotoAlign = 'center' | 'left' | 'right';

/**
 * G10.1: a photo in a blog post, saved as <figure><img><figcaption></figure>. It keeps its alt
 * text, title, caption, description, size and alignment, and which library photo it is, so the
 * same details reach WordPress when the post is sent there.
 */
export const BlogImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      caption: { default: '' },
      description: { default: '' },
      size: { default: 'normal' },
      align: { default: 'center' },
      materialId: { default: null },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'figure',
        getAttrs: (el) => {
          const node = el as HTMLElement;
          const img = node.querySelector('img');
          if (!img?.getAttribute('src')) return false;
          return {
            src: img.getAttribute('src'),
            alt: img.getAttribute('alt') ?? '',
            title: img.getAttribute('title') ?? '',
            caption: node.querySelector('figcaption')?.textContent?.trim() ?? '',
            description: img.getAttribute('data-description') ?? '',
            materialId: img.getAttribute('data-material-id'),
            size: node.getAttribute('data-size') ?? 'normal',
            align: node.getAttribute('data-align') ?? 'center',
          };
        },
      },
      {
        tag: 'img[src]',
        getAttrs: (el) => {
          const img = el as HTMLElement;
          return {
            src: img.getAttribute('src'),
            alt: img.getAttribute('alt') ?? '',
            title: img.getAttribute('title') ?? '',
            description: img.getAttribute('data-description') ?? '',
            materialId: img.getAttribute('data-material-id'),
          };
        },
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    const { src, alt, title, caption, description, size, align, materialId } = HTMLAttributes as Record<string, string | null>;
    const img = [
      'img',
      {
        src,
        alt: alt || '',
        ...(title ? { title } : {}),
        ...(materialId ? { 'data-material-id': materialId } : {}),
        ...(description ? { 'data-description': description } : {}),
      },
    ];
    return [
      'figure',
      { 'data-size': size || 'normal', 'data-align': align || 'center' },
      img,
      ...(caption ? [['figcaption', {}, caption]] : []),
    ] as never;
  },
});

export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

const readAsDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the file'));
    reader.readAsDataURL(file);
  });

/** Puts a photo from the computer or phone into the marketing library, so it can be reused. */
export async function uploadPhoto(file: File): Promise<MarketingMaterial> {
  if (!PHOTO_TYPES.includes(file.type)) throw new Error('Use a JPG, PNG, WebP or GIF photo.');
  if (file.size > MAX_PHOTO_BYTES) throw new Error('This photo is larger than 10 MB. Make it smaller and try again.');
  const name = file.name.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ').trim() || 'Blog photo';
  return MarketingMaterialsService.create({
    name: name.slice(0, 200),
    tags: ['blog'],
    fileName: file.name,
    mimeType: file.type,
    fileData: await readAsDataUrl(file),
  });
}

export type DoubletickTemplateHeader = {
  type: 'TEXT' | 'IMAGE' | 'VIDEO' | 'DOCUMENT';
  placeholder?: string;
  mediaUrl?: string;
  filename?: string;
};

export function extractDoubletickTemplateHeader(item: any) {
  const components = item?.components || item?.template?.components;
  const header = Array.isArray(components)
    ? components.find((c: any) => String(c?.type).toUpperCase() === 'HEADER')
    : components?.header || item?.header;
  const type = String(
    header?.format || header?.type || item?.headerType || '',
  ).toUpperCase();
  const candidates = [
    header?.mediaUrl,
    header?.url,
    header?.example?.url,
    header?.example?.link,
    header?.example?.header_handle?.[0],
    item?.headerMediaUrl,
  ];
  const mediaUrl = candidates.find((value) => {
    try {
      return typeof value === 'string' && new URL(value).protocol === 'https:';
    } catch {
      return false;
    }
  });
  const footer = Array.isArray(components)
    ? components.find(
        (component: any) => String(component?.type).toUpperCase() === 'FOOTER',
      )
    : components?.footer;
  return {
    headerType: ['TEXT', 'IMAGE', 'VIDEO', 'DOCUMENT'].includes(type)
      ? type
      : null,
    headerText: header?.text || item?.headerText || null,
    headerMediaUrl: mediaUrl || null,
    footerText: footer?.text || item?.footerText || null,
  };
}

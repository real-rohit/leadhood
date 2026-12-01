/** A product's first photo (not a video), as stored. */
export function firstImage(images: unknown): string | null {
  if (!Array.isArray(images)) return null;
  for (const item of images) {
    const url =
      typeof item === 'string'
        ? item
        : item &&
            typeof item === 'object' &&
            typeof (item as { url?: unknown }).url === 'string'
          ? (item as { url: string }).url
          : '';
    if (url && !/\.(mp4|mov|webm)(\?|$)/i.test(url)) return url;
  }
  return null;
}

export function formatPrice(
  amount: number,
  currency: string,
  unit: string | null,
  pricingType: string,
): string {
  const shown = Number.isInteger(amount)
    ? amount.toLocaleString('en-IN')
    : amount.toFixed(2);
  const per =
    pricingType === 'unit' && unit
      ? ` / ${unit}`
      : pricingType === 'recurring' && unit
        ? ` / ${unit}`
        : '';
  return `${currency} ${shown}${per}`;
}

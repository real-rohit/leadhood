'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Title,
  Text,
  Group,
  Stack,
  TextInput,
  Badge,
  Card,
  SimpleGrid,
  Box,
  Image as MantineImage,
  Container,
  Paper,
  Avatar,
  UnstyledButton,
} from '@mantine/core';
import { IconPlayerPlay } from '@tabler/icons-react';
import {
  catalogShareMessage,
  catalogChipStyle,
  catalogOnColor,
  formatCatalogPrice,
  mergeCatalogTheme,
  type PublicCatalog,
  type CatalogProduct,
} from './catalog-theme';
import {
  collectProductMedia,
  productThumbnailUrl,
  resolvePublicMediaUrl,
  type ProductMediaItem,
} from '@/utils/product-media';
import { CatalogMediaLightbox } from './CatalogMediaLightbox';
import { useCatalogTracker } from './catalog-tracker';
import { SitePixel } from '@/components/site-pixel/SitePixel';
import { trackPixel } from '@/lib/site-pixel';

function CatalogThemeChip({
  label,
  selected,
  theme,
  onClick,
}: {
  label: string;
  selected: boolean;
  theme: ReturnType<typeof mergeCatalogTheme>;
  onClick: () => void;
}) {
  const chip = catalogChipStyle(theme, selected);
  return (
    <UnstyledButton
      onClick={onClick}
      style={{
        borderRadius: 999,
        minHeight: 40,
        padding: '8px 14px',
        fontWeight: 600,
        fontSize: 14,
        lineHeight: 1.35,
        whiteSpace: 'normal',
        textAlign: 'center',
        ...chip,
      }}
    >
      {label}
    </UnstyledButton>
  );
}

function CatalogThemeButton({
  label,
  theme,
  filled,
  fullWidth,
  onClick,
}: {
  label: string;
  theme: ReturnType<typeof mergeCatalogTheme>;
  filled?: boolean;
  fullWidth?: boolean;
  onClick: () => void;
}) {
  return (
    <UnstyledButton
      onClick={onClick}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: fullWidth ? '100%' : undefined,
        minHeight: 42,
        padding: '10px 18px',
        borderRadius: 999,
        fontWeight: 700,
        fontSize: 15,
        background: filled ? theme.accentColor : 'transparent',
        color: filled ? catalogOnColor(theme.accentColor) : theme.textColor,
        border: filled
          ? `1px solid ${theme.accentColor}`
          : `1.5px solid ${theme.mutedTextColor}99`,
      }}
    >
      {label}
    </UnstyledButton>
  );
}

function CatalogProductCard({
  product,
  featured,
  theme,
  showPrices,
  onOpenMedia,
  watchRef,
}: {
  product: CatalogProduct;
  featured: boolean;
  theme: ReturnType<typeof mergeCatalogTheme>;
  showPrices: boolean;
  onOpenMedia: (product: CatalogProduct, media: ProductMediaItem[]) => void;
  /** Measures how long this card is on screen (public visits only). */
  watchRef?: (el: Element | null) => void;
}) {
  const media = collectProductMedia(product.images, product.videos);
  const imageSrc =
    resolvePublicMediaUrl(
      productThumbnailUrl(product.images, product.videos),
    ) || 'https://placehold.co/400x250?text=No+Image';
  const photoCount = media.filter((m) => m.type === 'image').length;
  const videoCount = media.filter((m) => m.type === 'video').length;
  const firstIsVideo = media[0]?.type === 'video';

  return (
    <Card
      ref={watchRef}
      className="print-card"
      padding="md"
      radius="lg"
      styles={{
        root: {
          background: featured ? `${theme.accentColor}22` : theme.surfaceColor,
          border: featured
            ? `1px solid ${theme.accentColor}66`
            : `1px solid ${theme.mutedTextColor}33`,
          color: theme.textColor,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          backdropFilter: 'none',
        },
      }}
    >
      <Card.Section>
        <UnstyledButton
          onClick={() => media.length > 0 && onOpenMedia(product, media)}
          disabled={media.length === 0}
          style={{ display: 'block', width: '100%', cursor: media.length ? 'zoom-in' : 'default' }}
          aria-label={`View photos and videos of ${product.name}`}
        >
          <Box pos="relative">
            {firstIsVideo ? (
              <video
                src={media[0].url}
                muted
                playsInline
                preload="metadata"
                style={{
                  width: '100%',
                  height: 280,
                  objectFit: 'cover',
                  display: 'block',
                  background: 'var(--color-overlay-media)',
                }}
              />
            ) : (
              <MantineImage
                src={imageSrc}
                h={280}
                alt={product.name}
                fallbackSrc="https://placehold.co/400x250?text=No+Image"
              />
            )}
            {firstIsVideo && (
              <Box
                style={{
                  position: 'absolute',
                  inset: 0,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: 'color-mix(in srgb, var(--color-overlay-media) 28%, transparent)',
                }}
              >
                <IconPlayerPlay size={36} color="var(--color-overlay-on-media)" />
              </Box>
            )}
            {media.length > 1 && (
              <Badge
                size="lg"
                variant="filled"
                color="ink"
                style={{
                  position: 'absolute',
                  right: 10,
                  bottom: 10,
                  background: 'color-mix(in srgb, var(--color-overlay-media) 82%, transparent)',
                  fontSize: 14,
                  padding: '8px 12px',
                  textTransform: 'none',
                }}
              >
                {photoCount > 0 ? `${photoCount} photo${photoCount === 1 ? '' : 's'}` : ''}
                {photoCount > 0 && videoCount > 0 ? ' · ' : ''}
                {videoCount > 0 ? `${videoCount} video${videoCount === 1 ? '' : 's'}` : ''}
              </Badge>
            )}
          </Box>
        </UnstyledButton>
      </Card.Section>

      <Stack gap={10} mt="md" style={{ flexGrow: 1 }}>
          <Text
            fw={700}
            className="print-text"
            style={{
              lineHeight: 1.35,
              color: theme.textColor,
              fontSize: 18,
            }}
          >
            {product.name}
          </Text>
          {featured ? (
            <Text
              component="span"
              fw={700}
              style={{
                alignSelf: 'flex-start',
                background: 'var(--color-money-bg)',
                color: 'var(--color-money-text)',
                borderRadius: 999,
                padding: '5px 12px',
                fontSize: 13,
                lineHeight: 1.35,
              }}
            >
              Featured
            </Text>
          ) : product.categoryName ? (
            <Text
              component="span"
              fw={600}
              style={{
                alignSelf: 'flex-start',
                maxWidth: '100%',
                background: `${theme.accentColor}1f`,
                color: theme.textColor,
                border: `1px solid ${theme.mutedTextColor}55`,
                borderRadius: 999,
                padding: '5px 12px',
                fontSize: 13,
                lineHeight: 1.35,
                whiteSpace: 'normal',
                wordBreak: 'break-word',
              }}
            >
              {product.categoryName}
            </Text>
          ) : null}
        <Text
          style={{
            color: theme.mutedTextColor,
            fontSize: 16,
            lineHeight: 1.45,
          }}
        >
          {product.description || 'No description provided.'}
        </Text>
      </Stack>

      {showPrices && (
        <Text
          fw={800}
          mt="md"
          className="print-text"
          style={{ color: theme.accentColor, fontSize: 20 }}
        >
          {formatCatalogPrice(
            product.basePrice,
            product.currency,
            product.unit,
          )}
        </Text>
      )}
    </Card>
  );
}

export function PublicCatalogView({
  catalog,
  embedded = false,
  trackVisits = false,
}: {
  catalog: PublicCatalog;
  embedded?: boolean;
  /** Record this visit (public page only; never in previews). */
  trackVisits?: boolean;
}) {
  const tracker = useCatalogTracker(catalog.slug, trackVisits && !embedded);
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [printMode, setPrintMode] = useState(false);
  const [lightbox, setLightbox] = useState<{
    productId: string;
    title: string;
    items: ProductMediaItem[];
  } | null>(null);

  const theme = mergeCatalogTheme(catalog.settings?.theme);
  const showPrices = catalog.settings?.showPrices !== false;
  const companyName =
    catalog.companyName || catalog.organizationName || 'Company';
  const logoSrc = resolvePublicMediaUrl(catalog.logoUrl);

  useEffect(() => {
    if (!printMode || embedded) return;
    window.print();
    setPrintMode(false);
  }, [printMode, embedded]);

  useEffect(() => {
    if (embedded || typeof document === 'undefined') return;
    const prev = document.title;
    document.title = `${catalog.name} · ${companyName}`;
    return () => {
      document.title = prev;
    };
  }, [embedded, catalog.name, companyName]);

  const productList = useMemo(() => catalog.products || [], [catalog.products]);
  const pixelProductIds = useMemo(() => productList.slice(0, 20).map((p) => p.id), [productList]);
  const catalogCategories = useMemo(() => {
    const categoriesMap = new Map<string, string>();
    productList.forEach((p) => {
      if (p.categoryId && p.categoryName) {
        categoriesMap.set(p.categoryId, p.categoryName);
      }
    });
    return Array.from(categoriesMap.entries()).map(([id, name]) => ({
      id,
      name,
    }));
  }, [productList]);

  const filteredProducts = productList.filter((p) => {
    const matchesSearch =
      p.name.toLowerCase().includes(search.toLowerCase()) ||
      (p.description || '').toLowerCase().includes(search.toLowerCase());
    const matchesCategory =
      selectedCategory === 'all' || p.categoryId === selectedCategory;
    return matchesSearch && matchesCategory;
  });

  const featuredProducts = filteredProducts.filter((p) => p.isFeatured);
  const regularProducts = filteredProducts.filter((p) => !p.isFeatured);

  const handleShareCatalog = async () => {
    const link = typeof window !== 'undefined' ? window.location.href : '';
    const message = catalogShareMessage(catalog.name, link);
    if (navigator.share) {
      try {
        await navigator.share({ title: catalog.name, text: message, url: link });
        return;
      } catch {
        /* user cancelled or share unsupported */
      }
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, '_blank');
  };
  const shareCatalog = () => {
    tracker.action('share');
    void handleShareCatalog();
  };
  const printCatalog = () => {
    tracker.action('print');
    setPrintMode(true);
  };

  const openMedia = (product: CatalogProduct, media: ProductMediaItem[]) => {
    if (media.length === 0) return;
    tracker.opened(product.id);
    // M5: a product looked at closely = ViewContent with the Meta catalog's item id (the product id).
    trackPixel('ViewContent', { once: `vc:${product.id}`, contentIds: [product.id] });
    setLightbox({ productId: product.id, title: product.name, items: media });
  };

  return (
    <Box
      style={{
        background: theme.backgroundColor,
        minHeight: embedded ? '100%' : '100dvh',
        color: theme.textColor,
        paddingBottom: embedded
          ? 24
          : 'max(24px, env(safe-area-inset-bottom))',
      }}
    >
      {!embedded && (
        <style>{`
          @media print {
            body { background: white !important; color: black !important; }
            .no-print { display: none !important; }
            .print-full-width { width: 100% !important; max-width: 100% !important; padding: 0 !important; margin: 0 !important; }
            .print-card { background: white !important; color: black !important; border: 1px solid var(--color-border-strong) !important; page-break-inside: avoid; box-shadow: none !important; }
            .print-text { color: black !important; }
            .print-only { display: block !important; border-bottom: 2px solid black !important; padding-bottom: 20px !important; margin-bottom: 20px !important; }
          }
        `}</style>
      )}

      <Box
        className="no-print"
        style={{
          background: theme.headerBackground,
          borderBottom: `1px solid ${theme.mutedTextColor}33`,
          padding: embedded ? '20px 12px' : '28px 12px 24px',
          textAlign: 'center',
        }}
      >
        <Container size="md" px="xs">
          <Stack align="center" gap="sm">
            {logoSrc ? (
              <MantineImage
                src={logoSrc}
                alt={companyName}
                h={64}
                w="auto"
                fit="contain"
                fallbackSrc=""
                style={{ maxWidth: 160 }}
              />
            ) : (
              <Avatar
                size={56}
                radius="xl"
                styles={{
                  placeholder: {
                    background: theme.accentColor,
                    color: catalogOnColor(theme.accentColor),
                    fontWeight: 700,
                  },
                }}
              >
                {companyName.slice(0, 2).toUpperCase()}
              </Avatar>
            )}
            <Text
              size="sm"
              fw={700}
              tt="uppercase"
              style={{ letterSpacing: '0.12em', color: theme.accentColor }}
            >
              {companyName}
            </Text>
            <Title
              order={1} style={{ letterSpacing: '-0.02em',
                color: theme.textColor,
                fontSize: 'clamp(1.45rem, 6vw, 2.5rem)',
                lineHeight: 1.15 }}
            >
              {catalog.name}
            </Title>
            {catalog.description && (
              <Text
                size="sm"
                mt={4}
                style={{
                  fontFamily: 'inherit',
                  maxWidth: 600,
                  color: theme.mutedTextColor,
                }}
              >
                {catalog.description}
              </Text>
            )}
          </Stack>

          {!embedded && (
            <Stack mt="lg" gap="sm" hiddenFrom="sm">
              <CatalogThemeButton
                label="Share Catalog Link"
                theme={theme}
                filled
                fullWidth
                onClick={shareCatalog}
              />
              <CatalogThemeButton
                label="Download PDF Catalog"
                theme={theme}
                fullWidth
                onClick={printCatalog}
              />
            </Stack>
          )}
          {!embedded && (
            <Group justify="center" mt="xl" gap="md" visibleFrom="sm">
              <CatalogThemeButton
                label="Share Catalog Link"
                theme={theme}
                filled
                onClick={shareCatalog}
              />
              <CatalogThemeButton
                label="Download PDF Catalog"
                theme={theme}
                onClick={printCatalog}
              />
            </Group>
          )}
        </Container>
      </Box>

      <Box
        className="print-full-width print-only"
        style={{ display: 'none' }}
      >
        <Title order={1}>{catalog.name}</Title>
        <Text>Presented by: {companyName}</Text>
        <Text>{catalog.description}</Text>
      </Box>

      <Container size="lg" py="lg" px="sm" className="print-full-width">
        <Stack gap="md" className="no-print" mb="lg">
          <TextInput
            placeholder="Search products in catalog..."
            value={search}
            onChange={(e) => {
              setSearch(e.currentTarget.value);
              tracker.searched(e.currentTarget.value);
            }}
            size="md"
            styles={{
              input: {
                background: theme.surfaceColor,
                color: theme.textColor,
                borderColor: `${theme.mutedTextColor}66`,
                '::placeholder': { color: theme.mutedTextColor },
              },
            }}
          />

          <Group gap="xs" style={{ flexWrap: 'wrap' }}>
            <CatalogThemeChip
              label="All items"
              selected={selectedCategory === 'all'}
              theme={theme}
              onClick={() => setSelectedCategory('all')}
            />
            {catalogCategories.map((cat) => (
              <CatalogThemeChip
                key={cat.id}
                label={cat.name}
                selected={selectedCategory === cat.id}
                theme={theme}
                onClick={() => {
                  setSelectedCategory(cat.id);
                  tracker.category(cat.name);
                }}
              />
            ))}
          </Group>
        </Stack>

        {featuredProducts.length > 0 && (
          <Box mb="xl">
            <Title
              order={3}
              mb="md" style={{ color: theme.textColor,
                fontSize: 'clamp(1.1rem, 4vw, 1.5rem)' }}
            >
              <span style={{ color: 'var(--color-money-fg)' }}>★</span> Featured Deals
            </Title>
            <SimpleGrid cols={{ base: 1, md: 2, lg: 3 }} spacing="md">
              {featuredProducts.map((product) => (
                <CatalogProductCard
                  key={product.id}
                  product={product}
                  featured
                  theme={theme}
                  showPrices={showPrices}
                  onOpenMedia={openMedia}
                  watchRef={tracker.watch(product.id)}
                />
              ))}
            </SimpleGrid>
          </Box>
        )}

        <Box>
          {featuredProducts.length > 0 && regularProducts.length > 0 && (
            <Title
              order={3}
              mb="md" style={{ color: theme.textColor,
                fontSize: 'clamp(1.1rem, 4vw, 1.5rem)' }}
            >
              All Products & Services
            </Title>
          )}

          {filteredProducts.length === 0 ? (
            <Paper
              p="xl"
              style={{
                background: theme.surfaceColor,
                border: `1px solid ${theme.mutedTextColor}33`,
                textAlign: 'center',
              }}
            >
              <Text size="sm" style={{ color: theme.mutedTextColor }}>
                No products match your search/filter criteria.
              </Text>
            </Paper>
          ) : (
            <SimpleGrid cols={{ base: 1, md: 2, lg: 3 }} spacing="md">
              {regularProducts.map((product) => (
                <CatalogProductCard
                  key={product.id}
                  product={product}
                  featured={false}
                  theme={theme}
                  showPrices={showPrices}
                  onOpenMedia={openMedia}
                  watchRef={tracker.watch(product.id)}
                />
              ))}
            </SimpleGrid>
          )}
        </Box>
      </Container>

      <CatalogMediaLightbox
        opened={Boolean(lightbox)}
        onClose={() => setLightbox(null)}
        title={lightbox?.title || ''}
        items={lightbox?.items || []}
        onMediaView={() => lightbox && tracker.media(lightbox.productId)}
      />

      {trackVisits && !embedded && (
        <Text
          className="no-print"
          ta="center"
          size="xs"
          mt="xl"
          px="md"
          style={{ color: theme.mutedTextColor }}
        >
          This page records which products are viewed to help us assist you.
        </Text>
      )}
      {/* M5: Meta pixel, only when the business switched it on, after consent. Never in previews. */}
      <SitePixel
        kind="catalog"
        pageRef={catalog.slug}
        disabled={!trackVisits || embedded}
        viewContentIds={pixelProductIds}
        theme={{ bg: theme.surfaceColor, text: theme.textColor, primary: theme.accentColor }}
      />
    </Box>
  );
}

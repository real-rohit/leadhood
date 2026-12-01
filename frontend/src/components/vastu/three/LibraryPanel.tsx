'use client';

import { useMemo, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { ActionIcon, CloseButton, FileButton, Loader, ScrollArea, Switch, Text, TextInput, Tooltip, UnstyledButton } from '@mantine/core';
import {
  IconArmchair2, IconBath, IconBed, IconBox, IconBulb, IconCamera, IconCandle, IconChevronDown, IconChevronUp, IconDesk, IconDeviceTv, IconFlame, IconFrame,
  IconLayoutGrid, IconPhoto, IconPlant2, IconSearch, IconSofa, IconSparkles, IconTable, IconToolsKitchen2, IconTrees, IconWand, type Icon,
} from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { CATALOG_CATEGORIES, FURNITURE_CATALOG, type CatalogCategory, type CatalogItem, type CustomModel, type FurnitureKind } from '../lib';
import { filledCategories, suits } from '../lib/studio';
import './library.css';

// Interior library: every catalog piece by category, search and "suits this room", as a docked panel (a bottom
// sheet on phones). Drag a card onto the 3D floor, or tap it and then tap the floor.

export const CATEGORY_ICON: Record<CatalogCategory, Icon> = {
  sofas: IconSofa, chairs: IconArmchair2, tables: IconTable, beds: IconBed, storage: IconBox, dining: IconToolsKitchen2, kitchen: IconFlame,
  appliances: IconDeviceTv, lighting: IconBulb, decor: IconFrame, rugs: IconLayoutGrid, plants: IconPlant2, bath: IconBath, office: IconDesk,
  pooja: IconCandle, outdoor: IconTrees,
};

/** Library key of a photo-made object (catalog items use their own id). */
export const photoKey = (id: string) => `photo:${id}`;

type Tab = CatalogCategory | 'all' | 'photos';

type Props = {
  /** The card that is armed for tap-to-place (catalog id or photoKey). */
  armed: string | null;
  onArm: (key: string | null) => void;
  /** Pointer pressed on a card: the 3D view starts a drag once it moves. */
  onCardDown: (key: string, e: ReactPointerEvent<HTMLElement>) => void;
  /** Room you are in / the selection is in (for "suits this room"). */
  room: { type: string; name: string } | null;
  customs: { id: string; kind: FurnitureKind; model: CustomModel }[];
  onFurnishAll: () => void;
  onPhoto: (f: File) => void;
  photoBusy: boolean;
  aiAvailable: boolean;
  hasPhoto: (id: string) => boolean;
  texturing: string | null;
  onTextures: (id: string, f?: File) => void;
  onClose: () => void;
};

const metres = (v: number) => (Math.round(v * 100) / 100).toString();

export function LibraryPanel({ armed, onArm, onCardDown, room, customs, onFurnishAll, onPhoto, photoBusy, aiAvailable, hasPhoto, texturing, onTextures, onClose }: Props) {
  const { t } = useT();
  const [tab, setTab] = useState<Tab>('all');
  const [q, setQ] = useState('');
  const [fit, setFit] = useState(true);
  /** Phones: the sheet shows the tabs only, or the cards too. */
  const [open, setOpen] = useState(true);
  const cats = useMemo(() => filledCategories(CATALOG_CATEGORIES), []);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const items = tab === 'photos' ? [] : FURNITURE_CATALOG.filter(c => (tab === 'all' || c.category === tab)
    && (!fit || !room || suits(c, room.type))
    && words.every(w => c.name.toLowerCase().includes(w) || c.tags.some(x => x.includes(w)) || c.category.includes(w)));
  const photos = tab === 'photos' || tab === 'all' ? customs.filter(c => words.every(w => c.model.label.toLowerCase().includes(w))) : [];

  const card = (key: string, name: string, size: { w: number; d: number }, art: ReactNode, extra?: ReactNode) => (
    <div key={key} className="vastu-lib-cell">
      <UnstyledButton className="vastu-lib-card" data-armed={armed === key || undefined} aria-pressed={armed === key}
        onPointerDown={e => onCardDown(key, e)} onClick={() => onArm(armed === key ? null : key)}>
        <span className="vastu-lib-art">{art}</span>
        <span className="vastu-lib-name">{name}</span>
        <span className="vastu-lib-size">{t('webVastu.lib.size', { w: metres(size.w), d: metres(size.d) })}</span>
      </UnstyledButton>
      {extra}
    </div>
  );
  const art = (c: CatalogItem) => {
    if (c.thumb) return <img src={c.thumb} alt="" loading="lazy" draggable={false} />;
    const I = CATEGORY_ICON[c.category];
    return <I size={30} stroke={1.4} />;
  };

  return (
    <section className="vastu-lib" data-open={open || undefined} aria-label={t('webVastu.lib.title')}>
      <button type="button" className="vastu-lib-grip" onClick={() => setOpen(o => !o)} aria-label={open ? t('webVastu.lib.less') : t('webVastu.lib.more')}>
        {open ? <IconChevronDown size={16} /> : <IconChevronUp size={16} />}
      </button>
      <header className="vastu-lib-head">
        <Text fw={700} size="sm">{t('webVastu.lib.title')}</Text>
        <div className="vastu-lib-actions">
          <Tooltip label={t('webVastu.ed.furnAll')}>
            <ActionIcon variant="subtle" onClick={onFurnishAll} aria-label={t('webVastu.ed.furnAll')}><IconWand size={18} /></ActionIcon>
          </Tooltip>
          {aiAvailable && (
            <FileButton onChange={f => f && onPhoto(f)} accept="image/*">
              {props => (
                <Tooltip label={t('webVastu.ed.furnFromPhoto')}>
                  <ActionIcon {...props} variant="subtle" loading={photoBusy} aria-label={t('webVastu.ed.furnFromPhoto')}><IconCamera size={18} /></ActionIcon>
                </Tooltip>
              )}
            </FileButton>
          )}
          <CloseButton onClick={onClose} aria-label={t('webVastu.lib.close')} />
        </div>
      </header>
      <TextInput className="vastu-lib-search" size="xs" value={q} onChange={e => setQ(e.currentTarget.value)} placeholder={t('webVastu.lib.search')}
        leftSection={<IconSearch size={14} />} aria-label={t('webVastu.lib.search')} />
      <ScrollArea type="never" className="vastu-lib-tabs-wrap">
        <div className="vastu-lib-tabs" role="tablist">
          {(['all', ...(customs.length ? ['photos' as const] : []), ...cats] as Tab[]).map(c => {
            const I = c === 'all' ? IconSparkles : c === 'photos' ? IconPhoto : CATEGORY_ICON[c];
            return (
              <UnstyledButton key={c} role="tab" aria-selected={tab === c} className="vastu-lib-tab" data-on={tab === c || undefined} onClick={() => setTab(c)}>
                <I size={16} stroke={1.6} />
                <span>{t(`webVastu.lib.cat_${c}` as never)}</span>
              </UnstyledButton>
            );
          })}
        </div>
      </ScrollArea>
      {room && tab !== 'photos' && (
        <Switch className="vastu-lib-fit" size="xs" checked={fit} onChange={e => setFit(e.currentTarget.checked)} label={t('webVastu.lib.suits', { room: room.name })} />
      )}
      <ScrollArea className="vastu-lib-body" type="auto" offsetScrollbars>
        <div className="vastu-lib-grid">
          {photos.map(c => card(photoKey(c.id), c.model.label, c.model.size, <IconPhoto size={30} stroke={1.4} />,
            aiAvailable && (
              <FileButton onChange={f => f && onTextures(c.id, f)} accept="image/*">
                {props => (
                  <Tooltip label={t('webVastu.lib.textures')}>
                    <ActionIcon {...props} className="vastu-lib-extra" size="sm" variant="default" loading={texturing === c.id} aria-label={t('webVastu.lib.textures')}
                      onClick={hasPhoto(c.id) ? () => onTextures(c.id) : props.onClick}>
                      {texturing === c.id ? <Loader size={10} /> : <IconSparkles size={14} />}
                    </ActionIcon>
                  </Tooltip>
                )}
              </FileButton>
            )))}
          {items.map(c => card(c.id, c.name, c.size, art(c)))}
        </div>
        {!items.length && !photos.length && <Text size="xs" c="dimmed" ta="center" py="md">{t('webVastu.lib.empty')}</Text>}
      </ScrollArea>
      <Text className="vastu-lib-hint" size="xs" c="dimmed">{armed ? t('webVastu.lib.armedHint') : t('webVastu.lib.hint')}</Text>
    </section>
  );
}

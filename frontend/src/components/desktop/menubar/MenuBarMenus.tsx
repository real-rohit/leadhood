'use client';

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { announcePopover, useCloseOnOtherPopover } from './trayExclusive';
import { IconCheck, IconChevronRight } from '@tabler/icons-react';
import classes from './menubar.module.css';
import type { MenuBarItem, MenuBarMenu } from './types';

interface Props {
  menus: MenuBarMenu[];
  /** What the top button shows for a menu (defaults to its label). */
  renderTrigger?: (menu: MenuBarMenu, index: number) => ReactNode;
  ariaLabel: string;
}

const isPickable = (it: MenuBarItem | undefined) => !!it && !it.divider && !it.section && !it.disabled;
const selectable = (items: MenuBarItem[]) => items.map((it, i) => (isPickable(it) ? i : -1)).filter((i) => i >= 0);
/** Longest a closing menu waits for its fade before it is removed (reduced motion = no animation event). */
const LEAVE_FALLBACK_MS = 400;

/**
 * macOS-style menus: open on mouse press (no open animation, like macOS), hover another top item
 * while one is open switches to it, ←/→ move between menus (→ on a ▸ row opens its submenu,
 * ← closes it), ↑/↓/Home/End move in a menu, Enter/Space picks, Esc closes. Closing fades out.
 * WAI-ARIA menubar pattern (roving tabindex on the top items).
 */
export function MenuBarMenus({ menus, renderTrigger, ariaLabel }: Props) {
  const [open, setOpen] = useState<number | null>(null);
  const [active, setActive] = useState<number>(-1);
  const [sub, setSub] = useState<number | null>(null);
  const [subActive, setSubActive] = useState<number>(-1);
  const [subTop, setSubTop] = useState(0);
  const [focusIdx, setFocusIdx] = useState(0);
  /** The menu that is fading out (index + the row that was picked, which stays lit). */
  const [leaving, setLeaving] = useState<{ menu: number; picked: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const subRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const close = useCallback((refocus = false, picked = -1) => {
    setOpen((cur) => {
      if (cur !== null) {
        setLeaving({ menu: cur, picked });
        if (refocus) triggerRefs.current[cur]?.focus();
      }
      return null;
    });
    setActive(-1);
    setSub(null);
    setSubActive(-1);
  }, []);

  useEffect(() => {
    if (!leaving) return;
    const id = window.setTimeout(() => setLeaving(null), LEAVE_FALLBACK_MS);
    return () => window.clearTimeout(id);
  }, [leaving]);

  const openMenu = useCallback(
    (index: number, focusFirst: 'first' | 'last' | 'none' = 'none') => {
      const n = menus.length;
      const i = ((index % n) + n) % n;
      setLeaving(null);
      setOpen(i);
      announcePopover('menus');
      setFocusIdx(i);
      setSub(null);
      setSubActive(-1);
      const sel = selectable(menus[i].items);
      setActive(focusFirst === 'first' ? sel[0] ?? -1 : focusFirst === 'last' ? sel[sel.length - 1] ?? -1 : -1);
      if (focusFirst === 'none') triggerRefs.current[i]?.focus();
    },
    [menus],
  );

  // Another tray / menu-bar popover opening closes this menu (one popover at a time).
  useCloseOnOtherPopover('menus', open !== null, close);

  // Click outside closes.
  useEffect(() => {
    if (open === null) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) close();
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open, close]);

  // Keep DOM focus on the active row (submenu row first).
  useEffect(() => {
    if (open === null) return;
    if (sub !== null && subActive >= 0) subRefs.current[subActive]?.focus();
    else if (active >= 0) itemRefs.current[active]?.focus();
  }, [open, active, sub, subActive]);

  const run = (item: MenuBarItem | undefined, picked: number) => {
    if (!isPickable(item) || item?.submenu) return;
    close(true, picked);
    item?.onSelect?.();
  };

  const openSub = (j: number, focusFirst: boolean) => {
    const item = open !== null ? menus[open].items[j] : undefined;
    if (!item?.submenu || item.disabled) return;
    setActive(j);
    // Submenu's first row lines up with its parent row: row top − the panel's padding and border.
    const row = itemRefs.current[j];
    const panel = row?.offsetParent as HTMLElement | null;
    const pad = panel ? parseFloat(getComputedStyle(panel).paddingTop) + panel.clientTop : 5;
    setSubTop((row?.offsetTop ?? 0) - pad);
    setSub(j);
    setSubActive(focusFirst ? selectable(item.submenu)[0] ?? -1 : -1);
  };

  const step = (items: MenuBarItem[], cur: number, dir: 1 | -1) => {
    const sel = selectable(items);
    if (!sel.length) return cur;
    const pos = sel.indexOf(cur);
    return pos < 0 ? (dir > 0 ? sel[0] : sel[sel.length - 1]) : sel[(pos + dir + sel.length) % sel.length];
  };

  const onTriggerKey = (e: KeyboardEvent, i: number) => {
    switch (e.key) {
      case 'ArrowRight':
      case 'ArrowLeft': {
        e.preventDefault();
        const d = e.key === 'ArrowRight' ? 1 : -1;
        if (open !== null) openMenu(i + d, 'first');
        else {
          const n = (i + d + menus.length) % menus.length;
          setFocusIdx(n);
          triggerRefs.current[n]?.focus();
        }
        break;
      }
      case 'ArrowDown':
      case 'Enter':
      case ' ':
        e.preventDefault();
        openMenu(i, 'first');
        break;
      case 'ArrowUp':
        e.preventDefault();
        openMenu(i, 'last');
        break;
      case 'Escape':
        if (open !== null) {
          e.preventDefault();
          close(true);
        }
        break;
    }
  };

  const onMenuKey = (e: KeyboardEvent) => {
    if (open === null) return;
    const items = menus[open].items;
    const subItems = sub !== null ? items[sub]?.submenu ?? null : null;
    switch (e.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        e.preventDefault();
        const d = e.key === 'ArrowDown' ? 1 : -1;
        if (subItems) setSubActive((cur) => step(subItems, cur, d));
        else setActive((cur) => step(items, cur, d));
        break;
      }
      case 'ArrowRight':
        e.preventDefault();
        if (!subItems && items[active]?.submenu) openSub(active, true);
        else openMenu(open + 1, 'first');
        break;
      case 'ArrowLeft':
        e.preventDefault();
        if (subItems) {
          setSub(null);
          setSubActive(-1);
        } else openMenu(open - 1, 'first');
        break;
      case 'Home':
      case 'End': {
        e.preventDefault();
        const sel = selectable(subItems ?? items);
        const v = (e.key === 'Home' ? sel[0] : sel[sel.length - 1]) ?? -1;
        if (subItems) setSubActive(v);
        else setActive(v);
        break;
      }
      case 'Enter':
      case ' ':
        e.preventDefault();
        if (subItems) run(subItems[subActive], active);
        else if (items[active]?.submenu) openSub(active, true);
        else run(items[active], active);
        break;
      case 'Escape':
        e.preventDefault();
        close(true);
        break;
      case 'Tab':
        close();
        break;
    }
  };

  return (
    <div ref={rootRef} role="menubar" aria-label={ariaLabel} className={classes.menus}>
      {menus.map((menu, i) => {
        const isOpen = open === i;
        const isLeaving = !isOpen && leaving?.menu === i;
        const subItems = isOpen && sub !== null ? menu.items[sub]?.submenu : undefined;
        return (
          <div key={menu.id} className={classes.menuWrap}>
            <button
              ref={(el) => {
                triggerRefs.current[i] = el;
              }}
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={isOpen}
              tabIndex={focusIdx === i ? 0 : -1}
              data-testid={`menubar-trigger-${menu.id}`}
              className={classes.trigger}
              data-open={isOpen || undefined}
              data-first={i === 0 || undefined}
              onMouseDown={(e) => {
                // Instant like macOS: open on press, not on release.
                e.preventDefault();
                if (isOpen) close();
                else openMenu(i);
              }}
              onClick={(e) => {
                // Keyboard / assistive "click" (no mousedown before it).
                if (e.detail === 0) {
                  if (isOpen) close();
                  else openMenu(i, 'first');
                }
              }}
              onMouseEnter={() => {
                if (open !== null && open !== i) openMenu(i);
              }}
              onKeyDown={(e) => onTriggerKey(e, i)}
            >
              {renderTrigger ? renderTrigger(menu, i) : menu.label}
            </button>
            {isOpen || isLeaving ? (
              <div
                role="menu"
                aria-label={menu.label}
                className={classes.dropdown}
                data-leaving={isLeaving || undefined}
                data-testid={isOpen ? `menubar-menu-${menu.id}` : undefined}
                onKeyDown={onMenuKey}
                onAnimationEnd={() => isLeaving && setLeaving(null)}
                onMouseLeave={() => sub === null && setActive(-1)}
              >
                {menu.items.map((item, j) => (
                  <MenuRow
                    key={item.id}
                    ref={(el) => {
                      itemRefs.current[j] = el;
                    }}
                    item={item}
                    lit={isOpen ? active === j : leaving?.picked === j}
                    expanded={item.submenu ? sub === j : undefined}
                    onEnter={() => {
                      if (!isOpen) return;
                      if (item.submenu && !item.disabled) openSub(j, false);
                      else {
                        setSub(null);
                        setActive(isPickable(item) ? j : -1);
                      }
                    }}
                    onPick={() => (item.submenu ? openSub(j, true) : run(item, j))}
                  />
                ))}
                {subItems ? (
                  <div
                    role="menu"
                    aria-label={menu.items[sub!]?.label}
                    className={`${classes.dropdown} ${classes.submenu}`}
                    style={{ top: subTop }}
                    data-testid={`menubar-submenu-${menu.items[sub!]?.id}`}
                  >
                    {subItems.map((item, k) => (
                      <MenuRow
                        key={item.id}
                        ref={(el) => {
                          subRefs.current[k] = el;
                        }}
                        item={item}
                        lit={subActive === k}
                        onEnter={() => setSubActive(isPickable(item) ? k : -1)}
                        onPick={() => run(item, sub!)}
                      />
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

/** One menu row: a separator, a grey section title, or an item (check column · icon · label · shortcut · ▸). */
function MenuRow({
  item,
  lit,
  expanded,
  onEnter,
  onPick,
  ref,
}: {
  item: MenuBarItem;
  lit: boolean;
  expanded?: boolean;
  onEnter: () => void;
  onPick: () => void;
  ref?: Ref<HTMLButtonElement>;
}) {
  if (item.divider) return <div role="separator" className={classes.separator} />;
  if (item.section)
    return (
      <div role="presentation" className={classes.section}>
        {item.label}
      </div>
    );
  return (
    <button
      ref={ref}
      type="button"
      role={item.checked !== undefined ? 'menuitemcheckbox' : 'menuitem'}
      aria-checked={item.checked !== undefined ? item.checked : undefined}
      aria-haspopup={item.submenu ? 'menu' : undefined}
      aria-expanded={expanded}
      tabIndex={-1}
      aria-disabled={item.disabled || undefined}
      className={classes.item}
      data-active={lit || undefined}
      data-testid={`menubar-item-${item.id}`}
      onMouseEnter={onEnter}
      onClick={onPick}
    >
      <span className={classes.itemCheck}>{item.checked ? <IconCheck size={12} stroke={2.5} /> : null}</span>
      {item.icon ? <span className={classes.itemIcon}>{item.icon}</span> : null}
      <span className={classes.itemLabel}>{item.label}</span>
      {item.shortcut ? <kbd className={classes.shortcut}>{item.shortcut}</kbd> : null}
      {item.submenu ? <IconChevronRight size={12} stroke={2.25} className={classes.subChevron} aria-hidden /> : null}
    </button>
  );
}

// Popovers, menus and dialogs. Anything can open one from an event handler:
//   openMenu(e.currentTarget, [{ label: 'Delete', onSelect: … }])
// They stack; Escape or a click outside closes the top one.

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronRight } from 'lucide-react';

type Anchor = Element | { x: number; y: number };

interface Layer {
  id: number;
  kind: 'popover' | 'dialog';
  anchor?: Anchor;
  align?: 'start' | 'end' | 'side';
  label?: string;
  wide?: boolean;
  render: (close: () => void) => ReactNode;
  onClose?: () => void;
}

let layers: Layer[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());

function close(id: number): void {
  const gone = layers.filter((l) => l.id >= id);
  layers = layers.filter((l) => l.id < id);
  emit();
  gone.forEach((l) => l.onClose?.());
}

export function closeAll(): void {
  if (layers.length) close(layers[0]!.id);
}

export function openPopover(
  anchor: Anchor,
  render: (close: () => void) => ReactNode,
  opts: { align?: Layer['align']; onClose?: () => void } = {},
): () => void {
  const id = nextId++;
  layers = [...layers, { id, kind: 'popover', anchor, render, ...opts }];
  emit();
  return () => close(id);
}

export function openDialog(render: (close: () => void) => ReactNode, opts: { label?: string; wide?: boolean; onClose?: () => void } = {}): () => void {
  const id = nextId++;
  layers = [...layers, { id, kind: 'dialog', render, ...opts }];
  emit();
  return () => close(id);
}

function rectOf(a: Anchor): DOMRect {
  return a instanceof Element ? a.getBoundingClientRect() : new DOMRect(a.x, a.y, 0, 0);
}

function PopoverLayer({ layer }: { layer: Layer }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; maxHeight: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const place = () => {
      const a = rectOf(layer.anchor!);
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const gap = 6;
      let left = layer.align === 'side' ? a.right + gap : layer.align === 'end' ? a.right - w : a.left;
      let top = layer.align === 'side' ? a.top : a.bottom + gap;
      if (layer.align === 'side' && left + w > vw - 8) left = a.left - w - gap;
      // Not enough room below: go above if that is the larger side.
      if (layer.align !== 'side' && top + h > vh - 8 && a.top > vh - a.bottom) top = Math.max(8, a.top - gap - h);
      left = Math.min(Math.max(8, left), Math.max(8, vw - w - 8));
      top = Math.min(Math.max(8, top), Math.max(8, vh - Math.min(h, vh - 16) - 8));
      setPos({ left, top, maxHeight: vh - top - 8 });
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    window.addEventListener('resize', place);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [layer]);
  return (
    <div
      ref={ref}
      className="popover"
      data-layer={layer.id}
      style={pos ? { left: pos.left, top: pos.top, maxHeight: pos.maxHeight } : { left: 0, top: 0, visibility: 'hidden' }}
    >
      {layer.render(() => close(layer.id))}
    </div>
  );
}

function DialogLayer({ layer }: { layer: Layer }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const el = ref.current;
    const first = el?.querySelector<HTMLElement>('[autofocus], input, textarea, select, button');
    (first ?? el)?.focus();
    return () => prev?.focus?.();
  }, []);
  return (
    <div className="dialog-backdrop" data-layer={layer.id} onPointerDown={(e) => e.target === e.currentTarget && close(layer.id)}>
      <div ref={ref} className={`dialog${layer.wide ? ' dialog-wide' : ''}`} role="dialog" aria-modal="true" aria-label={layer.label} tabIndex={-1}>
        {layer.render(() => close(layer.id))}
      </div>
    </div>
  );
}

export function Overlays() {
  const list = useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => layers,
  );
  useEffect(() => {
    if (!list.length) return;
    const top = list[list.length - 1]!;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close(top.id);
      }
    };
    const onDown = (e: PointerEvent) => {
      // A click inside a layer closes the popovers above it, not itself.
      const host = (e.target as Element).closest?.('[data-layer]');
      const hostId = host ? Number(host.getAttribute('data-layer')) : 0;
      const above = layers.find((l) => l.id > hostId && l.kind === 'popover');
      if (above) close(above.id);
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onDown, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onDown, true);
    };
  }, [list]);
  if (!list.length) return null;
  return createPortal(
    <>{list.map((l) => (l.kind === 'popover' ? <PopoverLayer key={l.id} layer={l} /> : <DialogLayer key={l.id} layer={l} />))}</>,
    document.body,
  );
}

// ---- menus ---------------------------------------------------------------------

export type MenuItem =
  | { label: string; icon?: ReactNode; hint?: string; danger?: boolean; checked?: boolean; disabled?: boolean; onSelect?: () => void; submenu?: MenuItem[] }
  | 'separator'
  /** A line of quiet text, for a short note under related items. */
  | { note: string };

export function Menu({ items, close: closeMenu }: { items: MenuItem[]; close: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
  }, []);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const buttons = [...(ref.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])];
    const i = buttons.indexOf(document.activeElement as HTMLElement);
    buttons[(i + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
  };
  return (
    <div className="menu" role="menu" ref={ref} onKeyDown={onKey}>
      {items.map((it, i) =>
        it === 'separator' ? (
          <div key={i} className="menu-sep" role="separator" />
        ) : 'note' in it ? (
          <p key={i} className="menu-note">{it.note}</p>
        ) : (
          <button
            key={i}
            role="menuitem"
            className={`menu-item${it.danger ? ' danger' : ''}`}
            disabled={it.disabled}
            onClick={(e) => {
              if (it.submenu) {
                openPopover(e.currentTarget, (c) => <Menu items={it.submenu!} close={() => { c(); closeMenu(); }} />, { align: 'side' });
                return;
              }
              closeMenu();
              it.onSelect?.();
            }}
          >
            <span className="menu-icon">{it.checked ? <Check size={16} /> : it.icon}</span>
            <span className="menu-label">{it.label}</span>
            {it.hint && <span className="menu-hint">{it.hint}</span>}
            {it.submenu && <ChevronRight size={14} className="menu-chevron" />}
          </button>
        ),
      )}
    </div>
  );
}

export function openMenu(anchor: Anchor, items: MenuItem[], align: Layer['align'] = 'start'): void {
  openPopover(anchor, (c) => <Menu items={items} close={c} />, { align });
}

/** Ask a yes/no question. Resolves true when confirmed. */
export function confirm(opts: { title: string; body?: string; action: string; danger?: boolean }): Promise<boolean> {
  return new Promise((resolve) => {
    let answered = false;
    const done = (v: boolean, c: () => void) => {
      answered = true;
      c();
      resolve(v);
    };
    openDialog(
      (c) => (
        <div className="confirm">
          <h2>{opts.title}</h2>
          {opts.body && <p>{opts.body}</p>}
          <div className="dialog-actions">
            <button className="btn" onClick={() => done(false, c)}>Cancel</button>
            <button className={`btn ${opts.danger ? 'btn-danger' : 'btn-primary'}`} autoFocus onClick={() => done(true, c)}>
              {opts.action}
            </button>
          </div>
        </div>
      ),
      { label: opts.title, onClose: () => !answered && resolve(false) },
    );
  });
}

/** Ask for one line of text. Resolves null when canceled. */
export function prompt(opts: { title: string; label?: string; initial?: string; action: string; placeholder?: string }): Promise<string | null> {
  return new Promise((resolve) => {
    let answered = false;
    openDialog(
      (c) => {
        const submit = (v: string) => {
          if (!v.trim()) return;
          answered = true;
          c();
          resolve(v.trim());
        };
        return (
          <form
            className="confirm"
            onSubmit={(e) => {
              e.preventDefault();
              submit(new FormData(e.currentTarget).get('value') as string);
            }}
          >
            <h2>{opts.title}</h2>
            <label className="field">
              {opts.label && <span>{opts.label}</span>}
              <input name="value" defaultValue={opts.initial} placeholder={opts.placeholder} autoFocus autoComplete="off" />
            </label>
            <div className="dialog-actions">
              <button type="button" className="btn" onClick={c}>Cancel</button>
              <button className="btn btn-primary">{opts.action}</button>
            </div>
          </form>
        );
      },
      { label: opts.title, onClose: () => !answered && resolve(null) },
    );
  });
}

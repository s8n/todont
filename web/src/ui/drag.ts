// What drags have in common, whichever library or handler runs them.

import { MouseSensor, TouchSensor, useSensor } from '@dnd-kit/core';

export interface Point { x: number; y: number }

/** Where a mouse or touch event happened; null for the keyboard. */
export function pointOf(e: Event): Point | null {
  const touch = (e as TouchEvent).touches?.[0] ?? (e as TouchEvent).changedTouches?.[0];
  const at = touch ?? (e as MouseEvent);
  return typeof at.clientX === 'number' ? { x: at.clientX, y: at.clientY } : null;
}

/** How long a finger holds still before it drags instead of scrolling, and how far it may stray meanwhile. */
export const HOLD = { delay: 220, tolerance: 8 };

/**
 * A mouse drags at once, a finger after holding still. Not the library's
 * PointerSensor: it also answers to touch, gets in first, and then loses the
 * drag as the browser starts to scroll.
 */
export function useDragSensors() {
  return [useSensor(MouseSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: HOLD })] as const;
}

let watching = 0;
/** Whether something is being dragged. Android browsers send `contextmenu` on a long press, also while it drags: menus stay closed then. */
export function isDragging(): boolean {
  return watching > 0;
}

export interface DragWatch {
  /** Where the pointer is in the window; null when the keyboard does the dragging. */
  point(): Point | null;
  stop(): void;
}

/** How close to a scrolling area's top or bottom a drag starts to scroll it, in px. */
const EDGE = 64;
/** px per second right at the edge; it builds up from nothing at EDGE. */
const TOP_SPEED = 900;

function scrolls(el: Element): boolean {
  return el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY);
}

/** The scrolling areas `from` is in, innermost first. On the board, the column under the pointer counts instead of the one the card came from. */
function scrollersAt(from: Element, x: number): Element[] {
  const out: Element[] = [];
  const board = from.closest('.board');
  if (board) {
    const body = [...board.querySelectorAll('.column-body')].find((c) => { const b = c.getBoundingClientRect(); return x >= b.left && x <= b.right; });
    if (body && scrolls(body)) out.push(body);
  }
  for (let el: Element | null = board ?? from; el; el = el.parentElement) if (scrolls(el)) out.push(el);
  return out;
}

/**
 * Follows the pointer from the start of a drag until `stop`, and scrolls what
 * `from` is in while the pointer is near the top or bottom. The drag library's
 * own scrolling is off everywhere: it starts far from the edge and is too fast
 * to aim with. `onScroll` runs after each step.
 */
export function watchDrag(start: Event, from: Element | null, onScroll?: () => void): DragWatch {
  // An edge only scrolls once the pointer has been away from it, so picking something up there moves nothing.
  let upArmed = false;
  let downArmed = false;
  let last = 0;
  let owed = 0;
  let frame = 0;
  const tick = (now: number) => {
    frame = requestAnimationFrame(tick);
    const dt = Math.min(now - last, 50) / 1000;
    last = now;
    if (!at || !from?.isConnected) return;
    let speed = 0;
    let target: Element | null = null;
    let nearTop = false;
    let nearBottom = false;
    for (const el of scrollersAt(from, at.x)) {
      const box = el.getBoundingClientRect();
      const up = (box.top + EDGE - at.y) / EDGE;
      const down = (at.y - Math.min(box.bottom, window.innerHeight) + EDGE) / EDGE;
      nearTop ||= up > 0;
      nearBottom ||= down > 0;
      if (target) continue;
      if (up > 0 && upArmed && el.scrollTop > 0) { target = el; speed = -(Math.min(up, 1) ** 2); }
      else if (down > 0 && downArmed && el.scrollTop < el.scrollHeight - el.clientHeight - 1) { target = el; speed = Math.min(down, 1) ** 2; }
    }
    if (!nearTop) upArmed = true;
    if (!nearBottom) downArmed = true;
    if (!target) { owed = 0; return; }
    // Browsers may round scrollTop, so what is less than a pixel is kept for the next frame.
    owed += speed * TOP_SPEED * dt;
    const whole = Math.trunc(owed);
    if (!whole) return;
    owed -= whole;
    target.scrollTop += whole;
    onScroll?.();
  };
  frame = requestAnimationFrame((now) => { last = now; tick(now); });
  let at = pointOf(start);
  const move = (e: Event) => { if (at) at = pointOf(e) ?? at; };
  // Capturing on the window: the position is up to date before the drag library's own listeners run.
  window.addEventListener('pointermove', move, true);
  window.addEventListener('touchmove', move, true);
  watching++;
  let stopped = false;
  return {
    point: () => at,
    stop: () => {
      if (stopped) return;
      stopped = true;
      watching--;
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('touchmove', move, true);
    },
  };
}

/**
 * Browsers send a click after the drag of a link or button. The drag library
 * hides it from the page but not from the browser, which would follow the
 * link. Call when the drag ends.
 */
export function swallowClick(): void {
  const stop = (e: Event) => { e.preventDefault(); e.stopPropagation(); };
  window.addEventListener('click', stop, true);
  setTimeout(() => window.removeEventListener('click', stop, true), 50);
}

// What drags have in common, whichever library or handler runs them.

export interface Point { x: number; y: number }

/** Where a mouse or touch event happened; null for the keyboard. */
export function pointOf(e: Event): Point | null {
  const touch = (e as TouchEvent).touches?.[0] ?? (e as TouchEvent).changedTouches?.[0];
  const at = touch ?? (e as MouseEvent);
  return typeof at.clientX === 'number' ? { x: at.clientX, y: at.clientY } : null;
}

export interface DragWatch {
  /** Where the pointer is in the window; null when the keyboard does the dragging. */
  point(): Point | null;
  stop(): void;
}

/** Follows the pointer from the start of a drag until `stop`. */
export function watchDrag(start: Event): DragWatch {
  let at = pointOf(start);
  const move = (e: Event) => { if (at) at = pointOf(e) ?? at; };
  // Capturing on the window: the position is up to date before the drag library's own listeners run.
  window.addEventListener('pointermove', move, true);
  window.addEventListener('touchmove', move, true);
  return {
    point: () => at,
    stop: () => {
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

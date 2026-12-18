export const DRAG_THRESHOLD = 5;

export type AnchorPreview = (card: HTMLElement) => (event: PointerEvent) => void;

interface DragSession {
  move: (event: PointerEvent) => HTMLElement | null;
  finish: (event?: PointerEvent) => void;
}

// Capture on the shell so the source can leave the layout without losing the gesture.
export function trackPointerDrag(
  initial: PointerEvent,
  handle: HTMLElement,
  shell: HTMLElement,
  start: (anchor: AnchorPreview) => DragSession,
  cleanup: () => void,
) {
  const { pointerId } = initial;
  // Sample both coordinates at pointerdown. Scrolling or a running animation
  // can move the handle before the pointer crosses the drag threshold.
  const rect = handle.getBoundingClientRect();
  const grabX = initial.clientX - rect.left;
  const grabY = (initial.clientY - rect.top) / rect.height;

  let session: DragSession | undefined;
  let position = initial;
  let frame = 0;

  const anchor: AnchorPreview = card => {
    card.style.setProperty('--grab-x', `clamp(8px, ${grabX}px, 100% - 12px)`);
    const ratio = grabY >= 0 && grabY <= 1 ? grabY : 0.5;
    card.style.setProperty('--grab-y', `${ratio * 100}%`);
    const follow = ({ clientX, clientY }: PointerEvent) => {
      card.style.setProperty('--pointer-x', `${clientX}px`);
      card.style.setProperty('--pointer-y', `${clientY}px`);
    };
    follow(position);
    return follow;
  };

  function update() {
    frame = 0;
    const region = session?.move(position);
    if (!region) return;
    const { top, bottom } = region.getBoundingClientRect();
    const edge = Math.min(region.matches('.quick-drop-chips') ? 12 : 30, (bottom - top) / 2);
    if (edge <= 0) return;
    const speed = Math.max(0, edge - (bottom - position.clientY)) -
      Math.max(0, edge - (position.clientY - top));
    if (speed === 0) return;
    const before = region.scrollTop;
    region.scrollTop += Math.sign(speed) * Math.max(1, Math.round(Math.abs(speed) / 2));
    if (region.scrollTop !== before) frame = requestAnimationFrame(update);
  }

  function finish(event?: PointerEvent) {
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', release, true);
    window.removeEventListener('pointercancel', cancelPointer, true);
    window.removeEventListener('keydown', keyDown, true);
    window.removeEventListener('blur', cancel);
    window.removeEventListener('dragstart', preventNativeDrag, true);
    shell.removeEventListener('lostpointercapture', cancelPointer);
    cancelAnimationFrame(frame);
    if (shell.hasPointerCapture(pointerId)) shell.releasePointerCapture(pointerId);
    shell.classList.remove('is-grabbing');
    session?.finish(event);
    cleanup();
  }

  function move(event: PointerEvent) {
    if (event.pointerId !== pointerId) return;
    if ((event.buttons & 1) === 0) return cancel();
    position = event;
    if (!session) {
      if (Math.hypot(event.clientX - initial.clientX, event.clientY - initial.clientY) < DRAG_THRESHOLD) return;
      if (!handle.isConnected || !handle.draggable) return cancel();
      shell.setPointerCapture(pointerId);
      shell.classList.add('is-grabbing');
      session = start(anchor);
    }
    if (!frame) frame = requestAnimationFrame(update);
  }

  function release(event: PointerEvent) {
    if (event.pointerId === pointerId) finish(event);
  }
  function cancelPointer(event: PointerEvent) {
    if (event.pointerId === pointerId) cancel();
  }
  function keyDown(event: KeyboardEvent) {
    if (event.key !== 'Escape') return;
    // Escape cancels a drag inside a modal without dismissing the modal itself.
    if (session) event.preventDefault();
    cancel();
  }
  function cancel() { finish(); }
  function preventNativeDrag(event: DragEvent) {
    if (event.isTrusted && handle.contains(event.target as Node)) event.preventDefault();
  }

  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', release, true);
  window.addEventListener('pointercancel', cancelPointer, true);
  window.addEventListener('keydown', keyDown, true);
  window.addEventListener('blur', cancel);
  window.addEventListener('dragstart', preventNativeDrag, true);
  shell.addEventListener('lostpointercapture', cancelPointer);
  return cancel;
}

import { createTabDragPreview } from './tabDragPreview';
import { DRAG_THRESHOLD, trackPointerDrag } from './pointerDrag';
import { OUTDENT_STEP_PX } from './tabDropTarget';

const DETACH_DISTANCE = 12;

function shouldDetach({ clientX, clientY }: PointerEvent) {
  return clientX < -DETACH_DISTANCE || clientY < -DETACH_DISTANCE ||
    clientX > window.innerWidth + DETACH_DISTANCE || clientY > window.innerHeight + DETACH_DISTANCE;
}

export function tabWindowBounds({ screenX, screenY }: { screenX: number; screenY: number }) {
  const left = Math.round(screenX) - 90;
  const top = Math.round(screenY) - 18;
  const { availLeft, availTop, availWidth, availHeight } =
    window.screen as Screen & { availLeft?: number; availTop?: number };
  if (availLeft === undefined || availTop === undefined) return { left, top };
  const right = availLeft + availWidth;
  const bottom = availTop + availHeight;
  // For drops on another display, let Chrome resolve the placement.
  if (screenX < availLeft || screenX >= right || screenY < availTop || screenY >= bottom) return { left, top };
  const width = Math.min(window.outerWidth, availWidth);
  const height = Math.min(window.outerHeight, availHeight);
  if (width <= 0 || height <= 0) return { left, top };
  return {
    left: Math.max(availLeft, Math.min(left, right - width)),
    top: Math.max(availTop, Math.min(top, bottom - height)),
    width,
    height,
  };
}

export function beginTabPointerDrag(
  initial: PointerEvent,
  row: HTMLElement,
  captureTarget: HTMLElement,
  scrollRegion: HTMLElement | null,
  onStart: () => void,
  onFinish: (point?: { screenX: number; screenY: number }) => void,
  allowDetach = true,
): () => void {
  const canDetach = allowDetach && !row.classList.contains('is-virtual');
  let point: { screenX: number; screenY: number } | undefined;
  return trackPointerDrag(initial, row, captureTarget, anchor => {
    const transfer = new DataTransfer();
    let target: Element | null = null;
    let position = initial;
    const origin = row.getBoundingClientRect();
    const preview = createTabDragPreview(row, scrollRegion, origin, anchor);
    dispatch(row, 'dragstart', initial);
    onStart();
    let atOrigin = true;

    function dispatch(
      element: Element, type: string, event: PointerEvent, relatedTarget?: Element | null,
    ): boolean {
      const { clientX, clientY, screenX, screenY, altKey, ctrlKey, metaKey, shiftKey } = event;
      return element.dispatchEvent(new DragEvent(type, {
        bubbles: true, cancelable: true, dataTransfer: transfer, relatedTarget,
        clientX, clientY, screenX, screenY, altKey, ctrlKey, metaKey, shiftKey,
      }));
    }

    function hitTest(event: PointerEvent): Element | null {
      // The next row slides under the pointer when the source lifts. A small
      // horizontal movement must not immediately nest the tab under that row,
      // while an intentional leftward pull begins outdenting immediately.
      if (atOrigin && Math.abs(event.clientY - initial.clientY) < DRAG_THRESHOLD &&
          event.clientY >= origin.top && event.clientY < origin.bottom &&
          event.clientX > initial.clientX - OUTDENT_STEP_PX &&
          event.clientX >= origin.left + 4 && event.clientX < origin.right) return null;
      atOrigin = false;
      const next = document.elementFromPoint(event.clientX, event.clientY);
      if (target && target !== next) dispatch(target, 'dragleave', event, next);
      target = next;
      return target;
    }

    return {
      move(event) {
        position = event;
        preview.move(event, canDetach && shouldDetach(event));
        const hovered = hitTest(event);
        if (!hovered) return null;
        dispatch(hovered, 'dragover', position);
        return hovered.closest<HTMLElement>('.quick-drop-chips') ??
          (scrollRegion?.contains(hovered) ? scrollRegion : null);
      },
      finish(event) {
        let dropped = false;
        if (event) {
          const dropTarget = hitTest(event);
          if (dropTarget && !dispatch(dropTarget, 'dragover', event)) {
            dispatch(dropTarget, 'drop', event);
            dropped = true;
          } else if (canDetach && shouldDetach(event)) {
            point = { screenX: event.screenX, screenY: event.screenY };
          }
        }
        preview.finish(point ? 'detach' : dropped ? 'drop' : 'cancel');
        if (target) dispatch(target, 'dragleave', event ?? position, null);
        transfer.dropEffect = dropped || point ? 'move' : 'none';
        dispatch(row, 'dragend', event ?? position);
      },
    };
  }, () => onFinish(point));
}

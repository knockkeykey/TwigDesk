import { MOTION_EASE_OUT, prefersReducedMotion } from '../shared/motion';
import { DRAG_THRESHOLD, trackPointerDrag } from './pointerDrag';

export interface PanelDrag {
  source: number;
  slot: number | null;
  height: number;
  color?: string;
}

interface ColumnSnapshot {
  left: number;
  right: number;
  slots: Array<{ index: number; top: number; bottom: number }>;
}

function collectPanelCards(content: HTMLElement): { cards: HTMLElement[]; colSnapshots: ColumnSnapshot[] } {
  const columns = Array.from(content.querySelectorAll<HTMLElement>(':scope > .sp-columns > .sp-column'));
  if (columns.length <= 1) {
    const root = columns[0] ?? content;
    const cards = Array.from(root.querySelectorAll<HTMLElement>(':scope > [data-flip-key]:not(.flip-removal-ghost)'));
    return { cards, colSnapshots: [] };
  }
  const contentRect = content.getBoundingClientRect();
  const perCol = columns.map(col =>
    Array.from(col.querySelectorAll<HTMLElement>(':scope > [data-flip-key]:not(.flip-removal-ghost)'))
  );
  const colSnapshots: ColumnSnapshot[] = columns.map((col, colIndex) => {
    const rect = col.getBoundingClientRect();
    const slots = perCol[colIndex].map((el, rowIndex) => ({
      index: rowIndex * columns.length + colIndex,
      top: el.offsetTop,
      bottom: el.offsetTop + el.offsetHeight,
    }));
    return {
      left: rect.left - contentRect.left,
      right: rect.right - contentRect.left,
      slots,
    };
  });
  const maxRows = Math.max(0, ...perCol.map(c => c.length));
  const cards: HTMLElement[] = [];
  for (let row = 0; row < maxRows; row++) {
    for (let c = 0; c < perCol.length; c++) {
      const el = perCol[c][row];
      if (el) cards.push(el);
    }
  }
  return { cards, colSnapshots };
}

export function beginPanelPointerDrag(
  initial: PointerEvent,
  header: HTMLElement,
  shell: HTMLElement,
  content: HTMLElement,
  onChange: (drag: PanelDrag) => void,
  onFinish: (source: number, slot: number | null) => void,
  cleanup: () => void,
) {
  return trackPointerDrag(initial, header, shell, anchor => {
    const { cards, colSnapshots } = collectPanelCards(content);
    const source = cards.findIndex(card => card.contains(header));
    const card = cards[source];
    const others = cards.filter(el => el !== card);
    const rect = header.getBoundingClientRect();
    const initialScroll = content.scrollTop;
    // A pinned header can be hundreds of rows below the card's start. Lift
    // from that start so hiding the card exposes its immediate neighbours.
    const pinned = initialScroll > card.offsetTop && getComputedStyle(header).position === 'sticky';
    if (pinned) content.scrollTop = card.offsetTop;
    const preview = header.cloneNode(true) as HTMLElement;
    preview.removeAttribute('draggable');
    preview.querySelector('.ws-header-right, .ungrouped-actions')?.remove();
    preview.inert = true;
    preview.classList.add('panel-drag-preview');
    preview.dataset.wsColor = card.dataset.wsColor;
    preview.style.width = `${Math.min(216, rect.width)}px`;
    preview.style.height = `${rect.height}px`;
    const follow = anchor(preview);
    content.parentElement!.append(preview);
    const reduce = prefersReducedMotion();
    if (!reduce) {
      preview.animate([{ opacity: 0.4, scale: 0.96 }, { opacity: 1, scale: 1 }],
        { duration: 140, easing: MOTION_EASE_OUT });
    }

    let slot: number | null = null;
    const publish = () => onChange({ source, slot, height: rect.height, color: card.dataset.wsColor });
    publish();

    // Layout coordinates stay stable as the other cards animate past the pointer.
    function locate(event: PointerEvent) {
      const bounds = content.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX >= bounds.right ||
          event.clientY < bounds.top || event.clientY >= bounds.bottom) return null;
      if (colSnapshots.length > 1) {
        if (slot === null && Math.hypot(event.clientX - initial.clientX, event.clientY - initial.clientY) < DRAG_THRESHOLD) {
          return null;
        }
        const x = event.clientX - bounds.left;
        const y = event.clientY - bounds.top + content.scrollTop;
        let colIdx = 0;
        let bestDist = Infinity;
        for (let c = 0; c < colSnapshots.length; c++) {
          const col = colSnapshots[c];
          const dist = x < col.left ? col.left - x : x > col.right ? x - col.right : 0;
          if (dist < bestDist) {
            bestDist = dist;
            colIdx = c;
          }
        }
        const colSlots = colSnapshots[colIdx].slots;
        for (const s of colSlots) {
          if (y < s.bottom) return s.index;
        }
        const last = colSlots.at(-1);
        return last ? Math.min(cards.length - 1, last.index + colSnapshots.length) : Math.min(cards.length - 1, colIdx);
      }
      if (slot === null && Math.abs(event.clientY - initial.clientY) < DRAG_THRESHOLD) return null;
      const y = event.clientY - bounds.top + content.scrollTop;
      const index = others.findIndex(el => y < el.offsetTop + el.offsetHeight / 2);
      return index === -1 ? others.length : index;
    }

    return {
      move(event) {
        follow(event);
        const next = locate(event);
        if (next !== slot) {
          slot = next;
          publish();
        }
        return slot === null ? null : content;
      },
      finish(event) {
        const index = event ? locate(event) : null;
        const target = index !== null && index === slot
          ? content.querySelector('.panel-drop-indicator')?.getBoundingClientRect() : null;
        if (reduce || !header.isConnected) {
          preview.remove();
        } else {
          const from = preview.getBoundingClientRect();
          const dx = (target?.left ?? rect.left) - from.left;
          const dy = (target?.top ?? (pinned ? rect.top : rect.top + initialScroll - content.scrollTop)) - from.top;
          const animation = preview.animate([
            { transform: 'none', opacity: 1 },
            { transform: `translate(${dx}px, ${dy}px) scale(.96)`, opacity: 0 },
          ], { duration: 180, easing: MOTION_EASE_OUT, fill: 'forwards' });
          animation.onfinish = animation.oncancel = () => preview.remove();
        }
        onFinish(source, index);
        if (pinned && (index === null || index === source)) {
          requestAnimationFrame(() => { content.scrollTop = initialScroll; });
        }
      },
    };
  }, cleanup);
}

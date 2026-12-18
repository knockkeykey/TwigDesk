import { trackPointerDrag } from './pointerDrag';

export function beginAiSectionDrag(
  initial: PointerEvent,
  row: HTMLElement,
  dialog: HTMLDialogElement,
  onDrop: (target: number | 'new') => void,
  cleanup: () => void,
) {
  return trackPointerDrag(initial, row, dialog, anchor => {
    const body = dialog.querySelector<HTMLElement>('.ai-preview-body')!;
    const preview = row.cloneNode(true) as HTMLElement;
    preview.inert = true;
    preview.removeAttribute('draggable');
    preview.classList.add('ai-drag-preview');
    preview.style.width = `${row.offsetWidth}px`;
    const follow = anchor(preview);
    dialog.append(preview);
    row.classList.add('is-drag-source');

    let active: HTMLElement | null = null;
    function locate(hit: Element | null) {
      const target = hit?.closest<HTMLElement>('[data-ai-drop]');
      if (!target || !dialog.contains(target) || target.contains(row)) return null;
      return target;
    }

    return {
      move(event) {
        follow(event);
        const hit = document.elementFromPoint(event.clientX, event.clientY);
        const target = locate(hit);
        if (target !== active) {
          active?.classList.remove('is-drop-target');
          target?.classList.add('is-drop-target');
          active = target;
        }
        return body.contains(hit) ? body : null;
      },
      finish(event) {
        const target = event && locate(document.elementFromPoint(event.clientX, event.clientY))?.dataset.aiDrop;
        preview.remove();
        row.classList.remove('is-drag-source');
        active?.classList.remove('is-drop-target');
        if (target !== undefined) onDrop(target === 'new' ? 'new' : Number(target));
      },
    };
  }, cleanup);
}

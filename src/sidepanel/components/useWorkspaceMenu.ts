import { useEffect, useLayoutEffect, useRef } from 'react';
import { usePresence } from '../../shared/motion';

export function useWorkspaceMenu(open: boolean, setOpen: (open: boolean) => void, onEscape?: () => boolean) {
  const presence = usePresence(open, 120);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const popup = menu.current;
    const anchor = trigger.current;
    const panel = anchor?.closest('.sp-content');
    if (!presence.mounted || !popup || !anchor || !panel) return;
    const place = () => {
      const bounds = panel.getBoundingClientRect();
      const rect = anchor.getBoundingClientRect();
      const below = bounds.bottom - rect.bottom - 8;
      const above = rect.top - bounds.top - 8;
      const flip = below < popup.scrollHeight && above > below;
      popup.style.top = flip ? 'auto' : '';
      popup.style.bottom = flip ? 'calc(100% + 4px)' : '';
      popup.style.maxHeight = Math.max(48, flip ? above : below) + 'px';
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(panel);
    observer.observe(popup);
    return () => observer.disconnect();
  }, [presence.mounted]);

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: Event) => {
      const node = event.target as Node;
      if (!trigger.current?.contains(node) && !menu.current?.contains(node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (onEscape?.()) return;
        setOpen(false);
        trigger.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener('mousedown', dismiss);
    document.addEventListener('focusin', dismiss);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', dismiss);
      document.removeEventListener('focusin', dismiss);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, setOpen, onEscape]);

  const run = (action: () => void) => {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
    action();
  };

  return { presence, trigger, menu, run };
}

import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

/** Keep tab popovers inside the viewport, including deeply indented rows. */
export const TabPopover: React.FC<{
  anchor: HTMLElement;
  // The More button toggles on left-click even when the menu is anchored to the row.
  trigger?: HTMLElement | null;
  className?: string;
  role: 'menu' | 'dialog' | 'tooltip';
  label: string;
  autoFocus?: boolean;
  actionMenu?: boolean;
  extraShortcuts?: Record<string, () => void>;
  onClose: () => void;
  onMouseEnter?: React.MouseEventHandler<HTMLDivElement>;
  onMouseLeave?: React.MouseEventHandler<HTMLDivElement>;
  children: React.ReactNode;
}> = ({ anchor, trigger = anchor, className = '', role, label, autoFocus = true, actionMenu = false, extraShortcuts, onClose, onMouseEnter, onMouseLeave, children }) => {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const popup = ref.current;
    if (!popup) return;
    const position = () => {
      const rect = anchor.getBoundingClientRect();
      const colors = getComputedStyle(anchor);
      for (const attribute of ['data-ws-color', 'data-theme']) {
        const value = anchor.closest(`[${attribute}]`)?.getAttribute(attribute);
        if (value) popup.setAttribute(attribute, value);
      }
      for (const key of ['--ws-accent', '--ws-rgb', '--ws-active-bg']) {
        popup.style.setProperty(key, colors.getPropertyValue(key));
      }
      popup.style.left = `${Math.max(8, Math.min(rect.right - popup.offsetWidth, window.innerWidth - popup.offsetWidth - 8))}px`;
      const below = rect.bottom + 4;
      const lowerRoom = window.innerHeight - below - 8;
      const upperRoom = rect.top - 12;
      const naturalHeight = popup.scrollHeight + popup.offsetHeight - popup.clientHeight;
      const fitsBelow = lowerRoom >= naturalHeight || (actionMenu && lowerRoom >= upperRoom);
      // A long menu should scroll instead of covering the trigger on short panels.
      if (actionMenu) popup.style.maxHeight = Math.max(0, fitsBelow ? lowerRoom : upperRoom) + 'px';
      popup.dataset.placement = fitsBelow ? 'bottom' : 'top';
      popup.style.top = `${Math.max(8, Math.min(
        fitsBelow ? below : rect.top - popup.offsetHeight - 4,
        window.innerHeight - popup.offsetHeight - 8
      ))}px`;
    };
    position();
    const resizeObserver = new ResizeObserver(position);
    resizeObserver.observe(popup);
    if (autoFocus && !popup.contains(document.activeElement)) {
      popup.querySelector<HTMLElement>('input, button')?.focus();
    }
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    return () => {
      resizeObserver.disconnect();
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
    };
  }, [anchor, autoFocus, actionMenu]);

  useEffect(() => {
    if (!actionMenu) return;
    const closeOtherMenu = () => onClose();
    document.dispatchEvent(new Event('tabspace-menu-open'));
    document.addEventListener('tabspace-menu-open', closeOtherMenu);
    window.addEventListener('blur', onClose);
    return () => {
      document.removeEventListener('tabspace-menu-open', closeOtherMenu);
      window.removeEventListener('blur', onClose);
    };
  }, [actionMenu, onClose]);

  useEffect(() => {
    const popup = ref.current;
    if (!actionMenu || !popup) return;
    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        if (popup.contains(document.activeElement) || document.activeElement === anchor) anchor.focus();
        return;
      }
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]')) return;
      const buttons = Array.from(popup.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        event.stopPropagation();
        const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
          : current < 0 ? (event.key === 'ArrowDown' ? 0 : buttons.length - 1)
          : (current + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
        buttons[next]?.focus();
        return;
      }
      const shortcut = `${event.shiftKey ? 'Shift+' : ''}${event.key.toUpperCase()}`;
      const button = buttons.find(button => button.getAttribute('aria-keyshortcuts') === shortcut);
      const action = button ? () => button.click() : extraShortcuts?.[shortcut];
      if (action) {
        event.preventDefault();
        event.stopPropagation();
        action();
      }
    };
    document.addEventListener('keydown', keydown, true);
    return () => document.removeEventListener('keydown', keydown, true);
  }, [anchor, actionMenu, extraShortcuts, onClose]);

  useEffect(() => {
    const dismiss = (e: PointerEvent) => {
      // Keep focus until the row's contextmenu handler can toggle the open menu.
      if (actionMenu && e.button === 2 && anchor.closest('.tab-row')?.contains(e.target as Node)) {
        e.preventDefault();
        return;
      }
      if (!ref.current?.contains(e.target as Node) && !trigger?.contains(e.target as Node)) onClose();
    };
    document.addEventListener('pointerdown', dismiss, actionMenu);
    return () => document.removeEventListener('pointerdown', dismiss, actionMenu);
  }, [anchor, trigger, actionMenu, onClose]);

  return createPortal(
    <div
      ref={ref}
      className={`popover-menu tab-popover ${className}`}
      role={role}
      aria-label={label}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={actionMenu ? e => {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } : undefined}
      onPointerDown={(e) => e.stopPropagation()}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget) && !trigger?.contains(e.relatedTarget as Node | null)) onClose();
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') {
          e.preventDefault();
          onClose();
          anchor.focus();
        }
        if (role !== 'menu' || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
        e.preventDefault();
        const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button'));
        const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const next = e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1
          : (current + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
        buttons[next]?.focus();
      }}
    >
      {children}
    </div>,
    document.body
  );
};

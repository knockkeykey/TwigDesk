import { tr } from '../../shared/i18n';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { TabFavicon } from '../../shared/TabFavicon';
import type { TabNode } from '../../shared/types';
import { TabPopover } from './TabPopover';

import { LONG_PRESS_MS, HOLD_COMPLETE_MS } from '../../shared/tabJumpTiming';
const RING_PATH =
  'M 12.5 1.25 H 18.75 A 5 5 0 0 1 23.75 6.25 V 19.75 A 5 5 0 0 1 18.75 24.75 H 6.25 A 5 5 0 0 1 1.25 19.75 V 6.25 A 5 5 0 0 1 6.25 1.25 Z';

type HoldState = 'idle' | 'pressing' | 'completed';
type HoldZone = 'button' | 'menu' | 'item' | 'outside';

type Props = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  targets: TabNode[];
  menuLabel: string;
  firstBadge?: string;
  jumpSingle?: boolean;
  caption: (tab: TabNode) => string;
  onJump: (tabId: number) => void;
};

export const TabJumpButton: React.FC<Props> = ({
  targets, menuLabel, firstBadge, jumpSingle, caption, onJump,
  className, children, disabled, title, onClick, ...buttonProps
}) => {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [holdState, setHoldState] = useState<HoldState>('idle');
  const [holdSelecting, setHoldSelecting] = useState(false);
  const [holdHoverTabId, setHoldHoverTabId] = useState<number | null>(null);
  const [holdZone, setHoldZone] = useState<HoldZone>('button');
  const [ringKey, setRingKey] = useState(0);
  const longPressTimerRef = useRef<number | null>(null);
  const completeTimerRef = useRef<number | null>(null);
  const longPressTriggeredRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);
  const closeMenu = useCallback(() => setAnchor(null), []);
  const jump = (tabId: number) => {
    setAnchor(null);
    onJump(tabId);
  };
  const latest = useRef({ targets, jump });
  latest.current = { targets, jump };

  const clearLongPressTimer = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const clearCompleteTimer = () => {
    if (completeTimerRef.current !== null) {
      window.clearTimeout(completeTimerRef.current);
      completeTimerRef.current = null;
    }
  };

  const cancelLongPress = () => {
    clearLongPressTimer();
    setHoldState((prev) => {
      if (prev === 'pressing') {
        activePointerIdRef.current = null;
        return 'idle';
      }
      return prev;
    });
  };

  useEffect(() => {
    if (targets.length === 0) setAnchor(null);
  }, [targets.length]);

  useEffect(() => {
    if (disabled) {
      clearLongPressTimer();
      clearCompleteTimer();
      activePointerIdRef.current = null;
      setHoldState('idle');
      setHoldSelecting(false);
      setHoldHoverTabId(null);
      setHoldZone('button');
    }
  }, [disabled]);

  useEffect(() => {
    if (!anchor) {
      activePointerIdRef.current = null;
      setHoldSelecting(false);
      setHoldHoverTabId(null);
      setHoldZone('button');
    }
  }, [anchor]);

  useEffect(() => {
    window.addEventListener('blur', cancelLongPress);
    return () => {
      window.removeEventListener('blur', cancelLongPress);
      clearLongPressTimer();
      clearCompleteTimer();
    };
  }, []);

  useEffect(() => {
    if (!holdSelecting) return;

    const getTabIdAt = (x: number, y: number): { target: Element | null; tabId: number | null } => {
      const target = document.elementFromPoint(x, y);
      const item = target?.closest<HTMLElement>('.sp-recent-item[data-recent-tab-id]');
      const raw = item?.dataset.recentTabId;
      const tabId = raw !== undefined ? Number(raw) : null;
      return { target, tabId: tabId !== null && Number.isFinite(tabId) ? tabId : null };
    };

    const finishHoldSelect = () => {
      activePointerIdRef.current = null;
      setHoldSelecting(false);
      setHoldHoverTabId(null);
      setHoldZone('button');
    };

    const handleMove = (event: PointerEvent) => {
      if (activePointerIdRef.current !== null && event.pointerId !== activePointerIdRef.current) return;
      const { target, tabId } = getTabIdAt(event.clientX, event.clientY);
      setHoldHoverTabId((prev) => (prev === tabId ? prev : tabId));
      const nextZone: HoldZone =
        tabId !== null
          ? 'item'
          : anchor?.contains(target)
            ? 'button'
            : target?.closest('.sp-recent-menu')
              ? 'menu'
              : 'outside';
      setHoldZone((prev) => (prev === nextZone ? prev : nextZone));
    };

    const handleUp = (event: PointerEvent) => {
      if (activePointerIdRef.current !== null && event.pointerId !== activePointerIdRef.current) return;
      const { target, tabId } = getTabIdAt(event.clientX, event.clientY);
      finishHoldSelect();
      if (tabId !== null) {
        latest.current.jump(tabId);
        return;
      }
      if (anchor?.contains(target) || target?.closest('.sp-recent-menu')) {
        return;
      }
      setAnchor(null);
    };

    const handleCancel = (event: PointerEvent) => {
      if (activePointerIdRef.current !== null && event.pointerId !== activePointerIdRef.current) return;
      finishHoldSelect();
    };

    window.addEventListener('pointermove', handleMove, true);
    window.addEventListener('pointerup', handleUp, true);
    window.addEventListener('pointercancel', handleCancel, true);
    window.addEventListener('blur', finishHoldSelect);
    return () => {
      window.removeEventListener('pointermove', handleMove, true);
      window.removeEventListener('pointerup', handleUp, true);
      window.removeEventListener('pointercancel', handleCancel, true);
      window.removeEventListener('blur', finishHoldSelect);
    };
  }, [holdSelecting, anchor]);

  return (
    <>
      <button
        {...buttonProps}
        className={`icon-btn sp-hold-button ${className}${anchor ? ' is-active' : ''}`}
        data-hold={holdState}
        style={{ '--return-hold-ms': `${LONG_PRESS_MS}ms` } as React.CSSProperties}
        title={title}
        aria-label={buttonProps['aria-label'] ?? title}
        aria-haspopup={!disabled ? 'menu' : undefined}
        aria-expanded={!disabled ? Boolean(anchor) : undefined}
        disabled={disabled}
        onPointerDown={(event) => {
          if (event.button !== 0 || !event.isPrimary || disabled) return;
          longPressTriggeredRef.current = false;
          if (anchor) return;
          clearLongPressTimer();
          clearCompleteTimer();
          activePointerIdRef.current = event.pointerId;
          if (holdState === 'completed') {
            setRingKey((key) => key + 1);
          }
          setHoldState('pressing');
          const el = event.currentTarget;
          longPressTimerRef.current = window.setTimeout(() => {
            longPressTimerRef.current = null;
            longPressTriggeredRef.current = true;
            setHoldState('completed');
            completeTimerRef.current = window.setTimeout(() => {
              completeTimerRef.current = null;
              setHoldState('idle');
              setRingKey((key) => key + 1);
            }, HOLD_COMPLETE_MS);
            const current = latest.current;
            if (!current.targets.length) return;
            // Never jump to a different source that started during the hold.
            const sameSingle = targets.length === 1 && current.targets.length === 1
              && current.targets[0].tabId === targets[0].tabId;
            if (jumpSingle && sameSingle) {
              current.jump(current.targets[0].tabId);
              return;
            }
            setHoldSelecting(true);
            setHoldHoverTabId(null);
            setHoldZone('button');
            setAnchor(el);
          }, LONG_PRESS_MS);
        }}
        onPointerUp={cancelLongPress}
        onPointerLeave={cancelLongPress}
        onPointerCancel={cancelLongPress}
        onBlur={cancelLongPress}
        onContextMenu={(event) => {
          if (disabled) return;
          event.preventDefault();
          cancelLongPress();
          setAnchor(anchor ? null : event.currentTarget);
        }}
        onClick={(event) => {
          if (longPressTriggeredRef.current) {
            longPressTriggeredRef.current = false;
            if (event.detail !== 0) return;
          }
          if (anchor) {
            setAnchor(null);
            return;
          }
          onClick?.(event);
        }}
        onKeyDown={(event) => {
          if (!disabled && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
            event.preventDefault();
            setAnchor(event.currentTarget);
          }
        }}
      >
        {children}
        {!disabled && (
          <svg
            className="sp-return-ring"
            viewBox="0 0 25 26"
            aria-hidden="true"
          >
            <path className="sp-return-ring-track" d={RING_PATH} pathLength={100} />
            <path key={ringKey} className="sp-return-ring-fill" d={RING_PATH} pathLength={100} />
          </svg>
        )}
      </button>

      {anchor && targets.length > 0 && (
        <TabPopover
          anchor={anchor}
          role="menu"
          actionMenu
          label={menuLabel + tr("的标签页")}
          autoFocus={!holdSelecting}
          className={`sp-recent-menu ${holdSelecting ? 'is-hold-selecting' : ''} ${holdSelecting && holdZone === 'outside' ? 'is-hold-outside' : ''}`}
          onClose={closeMenu}
        >
          <div className="popover-section-label sp-recent-header">
            <span>{menuLabel}</span>
            {holdSelecting && holdZone === 'outside' && (
              <span className="sp-recent-hold-hint is-cancel">{tr("松手取消")}</span>
            )}
          </div>
          {targets.map((tab, index) => {
            const label = tab.title || tab.url || tr("新标签页");
            const subtitle = caption(tab);
            const isHoldHovered = holdSelecting && holdHoverTabId === tab.tabId;
            return (
              <button
                key={tab.tabId}
                role="menuitem"
                data-recent-tab-id={tab.tabId}
                className={`popover-item sp-recent-item ${isHoldHovered ? 'is-hold-hover' : ''}`}
                title={`${label}\n${subtitle}`}
                onClick={() => jump(tab.tabId)}
              >
                <TabFavicon pageUrl={tab.url} src={tab.favIconUrl} className="sp-recent-favicon" size={14} />
                <span className="sp-recent-text">
                  <span className="sp-recent-title">{label}</span>
                  <span className="sp-recent-caption">{subtitle}</span>
                </span>
                {isHoldHovered ? (
                  <span className="sp-recent-release-cue">{tr("松手跳转")}</span>
                ) : (
                  index === 0 && firstBadge && <span className="sp-recent-badge">{firstBadge}</span>
                )}
              </button>
            );
          })}
        </TabPopover>
      )}
    </>
  );
};

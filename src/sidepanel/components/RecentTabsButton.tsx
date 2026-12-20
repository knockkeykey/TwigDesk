import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { RECENT_TABS_LIMIT } from '../../shared/externalTabReturn';
import { sendMessage } from '../../shared/runtime';
import { TabFavicon } from '../../shared/TabFavicon';
import type { TabNode, Workspace } from '../../shared/types';
import { TabPopover } from './TabPopover';

const LONG_PRESS_MS = 400;
const HOLD_COMPLETE_MS = 260;
const RING_PATH =
  'M 12.5 1.25 H 18.75 A 5 5 0 0 1 23.75 6.25 V 19.75 A 5 5 0 0 1 18.75 24.75 H 6.25 A 5 5 0 0 1 1.25 19.75 V 6.25 A 5 5 0 0 1 6.25 1.25 Z';
const HOLD_CORNER_PATH = 'M 21.1 19.3 L 21.1 21.4 Q 21.1 22 20.5 22 L 18.4 22 Z';

type HoldState = 'idle' | 'pressing' | 'completed';
type HoldZone = 'button' | 'menu' | 'item' | 'outside';

export const RecentTabsButton: React.FC<{
  ungroupedName: string;
  recentTabIds?: number[];
  tabs?: Record<number, TabNode>;
  workspaces?: Workspace[];
  currentWindowId: number | null;
  onShowToast: (message: string) => void;
  onSuccess: () => void;
}> = ({ ungroupedName, recentTabIds, tabs, workspaces, currentWindowId, onShowToast, onSuccess }) => {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [pending, setPending] = useState(false);
  const [holdState, setHoldState] = useState<HoldState>('idle');
  const [holdSelecting, setHoldSelecting] = useState(false);
  const [holdHoverTabId, setHoldHoverTabId] = useState<number | null>(null);
  const [holdZone, setHoldZone] = useState<HoldZone>('button');
  const [ringKey, setRingKey] = useState(0);
  const lockRef = useRef(false);
  const longPressTimerRef = useRef<number | null>(null);
  const completeTimerRef = useRef<number | null>(null);
  const longPressTriggeredRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);
  const returnToTabRef = useRef<(tabId: number) => Promise<void>>(async () => {});

  const workspaceNameMap = useMemo(
    () => new Map((workspaces ?? []).map((ws) => [ws.id, ws.name])),
    [workspaces]
  );

  const recentTabs = useMemo(() => {
    if (currentWindowId === null || !recentTabIds?.length || !tabs) return [];
    const list: TabNode[] = [];
    for (const id of recentTabIds) {
      const tab = tabs[id];
      if (!tab || tab.windowId !== currentWindowId || tab.active) continue;
      list.push(tab);
      if (list.length >= RECENT_TABS_LIMIT) break;
    }
    return list;
  }, [recentTabIds, tabs, currentWindowId]);

  const topTab = recentTabs[0];
  const canReturn = Boolean(topTab);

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
    if (recentTabs.length === 0) setAnchor(null);
  }, [recentTabs.length]);

  useEffect(() => {
    if (!canReturn || pending) {
      clearLongPressTimer();
      clearCompleteTimer();
      activePointerIdRef.current = null;
      setHoldState('idle');
      setHoldSelecting(false);
      setHoldHoverTabId(null);
      setHoldZone('button');
    }
  }, [canReturn, pending]);

  useEffect(() => {
    if (!anchor) {
      longPressTriggeredRef.current = false;
      activePointerIdRef.current = null;
      setHoldSelecting(false);
      setHoldHoverTabId(null);
      setHoldZone('button');
    }
  }, [anchor]);

  useEffect(
    () => () => {
      clearLongPressTimer();
      clearCompleteTimer();
    },
    []
  );

  const returnToTab = async (tabId: number) => {
    if (lockRef.current || currentWindowId === null) return;
    lockRef.current = true;
    setPending(true);
    setAnchor(null);
    try {
      const result = await sendMessage<{ ok: boolean; error?: string }>({
        type: 'RETURN_TO_RECENT_TAB',
        windowId: currentWindowId,
        tabId,
      });
      if (result?.ok) onSuccess();
      else onShowToast(result?.error || '返回未完成，请重试');
    } catch {
      onShowToast('返回未完成，请重试');
    } finally {
      lockRef.current = false;
      setPending(false);
    }
  };
  returnToTabRef.current = returnToTab;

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
        longPressTriggeredRef.current = false;
        void returnToTabRef.current(tabId);
        return;
      }
      if (anchor?.contains(target) || target?.closest('.sp-recent-menu')) {
        return;
      }
      longPressTriggeredRef.current = false;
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

  const topLabel = topTab ? (topTab.title || topTab.url || '原标签页') : '';
  const buttonTitle = !canReturn
    ? '暂无可返回的标签页'
    : recentTabs.length > 1
      ? `左键返回：${topLabel} · 右键/长按查看最近 (${recentTabs.length})`
      : `返回：${topLabel}`;

  return (
    <>
      <button
        className={`icon-btn sp-return-button ${anchor ? 'is-active' : ''}`}
        data-toolbar-key="recent"
        data-hold={holdState}
        style={{ '--return-hold-ms': `${LONG_PRESS_MS}ms` } as React.CSSProperties}
        title={buttonTitle}
        aria-label={buttonTitle}
        aria-haspopup={canReturn ? 'menu' : undefined}
        aria-expanded={canReturn ? Boolean(anchor) : undefined}
        disabled={!canReturn || pending}
        onPointerDown={(event) => {
          if (event.button !== 0 || !canReturn || pending || anchor) return;
          clearLongPressTimer();
          clearCompleteTimer();
          longPressTriggeredRef.current = false;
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
            setHoldSelecting(true);
            setHoldHoverTabId(null);
            setHoldZone('button');
            setAnchor(el);
            completeTimerRef.current = window.setTimeout(() => {
              completeTimerRef.current = null;
              setHoldState('idle');
              setRingKey((key) => key + 1);
            }, HOLD_COMPLETE_MS);
          }, LONG_PRESS_MS);
        }}
        onPointerUp={cancelLongPress}
        onPointerLeave={cancelLongPress}
        onPointerCancel={cancelLongPress}
        onBlur={cancelLongPress}
        onContextMenu={(event) => {
          if (!canReturn) return;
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
          if (topTab) void returnToTab(topTab.tabId);
        }}
        onKeyDown={(event) => {
          if (canReturn && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
            event.preventDefault();
            setAnchor(event.currentTarget);
          }
        }}
      >
        <ArrowLeft size={15} />
        {canReturn && (
          <svg
            className="sp-return-ring"
            viewBox="0 0 25 26"
            aria-hidden="true"
          >
            <path className="sp-return-ring-track" d={RING_PATH} pathLength={100} />
            <path key={ringKey} className="sp-return-ring-fill" d={RING_PATH} pathLength={100} />
            <path className="sp-return-hold-corner" d={HOLD_CORNER_PATH} />
          </svg>
        )}
      </button>

      {anchor && recentTabs.length > 0 && (
        <TabPopover
          anchor={anchor}
          role="menu"
          label="最近访问的标签页"
          autoFocus={!holdSelecting}
          className={`sp-recent-menu ${holdSelecting ? 'is-hold-selecting' : ''} ${holdSelecting && holdZone === 'outside' ? 'is-hold-outside' : ''}`}
          onClose={() => setAnchor(null)}
        >
          <div className="popover-section-label sp-recent-header">
            <span>最近访问</span>
            {holdSelecting && holdZone === 'outside' && (
              <span className="sp-recent-hold-hint is-cancel">松手取消</span>
            )}
          </div>
          {recentTabs.map((tab, index) => {
            const label = tab.title || tab.url || '新标签页';
            const wsName = tab.workspaceId
              ? workspaceNameMap.get(tab.workspaceId) || '工作区'
              : ungroupedName;
            const isHoldHovered = holdSelecting && holdHoverTabId === tab.tabId;
            return (
              <button
                key={tab.tabId}
                role="menuitem"
                data-recent-tab-id={tab.tabId}
                className={`popover-item sp-recent-item ${isHoldHovered ? 'is-hold-hover' : ''}`}
                title={`${label}\n${wsName}`}
                onClick={() => void returnToTab(tab.tabId)}
              >
                <TabFavicon pageUrl={tab.url} src={tab.favIconUrl} className="sp-recent-favicon" size={14} />
                <span className="sp-recent-text">
                  <span className="sp-recent-title">{label}</span>
                  <span className="sp-recent-caption">{wsName}</span>
                </span>
                {isHoldHovered ? (
                  <span className="sp-recent-release-cue">松手跳转</span>
                ) : (
                  index === 0 && <span className="sp-recent-badge">上一个</span>
                )}
              </button>
            );
          })}
        </TabPopover>
      )}
    </>
  );
};

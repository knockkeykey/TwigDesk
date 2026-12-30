import { workspaceTargets } from '../shared/workspaceTargets';
import { language, tr } from '../shared/i18n';
import { defaultWindow, defaultWorkspace } from '../shared/defaultWorkspace';
import { trackUiEvent } from '../shared/analytics';
import { usePanelSetup } from '../shared/aiSetup';
import { completeQuest, type ToolbarQuest } from '../shared/quests';
import { PositionGuide } from './components/PositionGuide';
import { QuestGuide } from './components/QuestGuide';
import { QuestShortcut } from './components/QuestShortcut';
import { AiPlanning } from './components/AiPlanning';
import { expansionLimit, ungroupedKey } from '../shared/workspaceExpansion';
import { DEFAULT_SEARCH_WIDTH, toolbarItems, toolbarLayout, type ToolbarItem } from '../shared/toolbar';
import { StorageNotice } from '../shared/StorageNotice';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronsDownUp,
  ChevronsUpDown,
  FolderPlus,
  Link2,
  LocateFixed,
  MessageSquarePlus,
  PersonStanding,
  Plus,
  Search,
  Settings,
  ShieldAlert,
  Undo2,
  Redo2,
  X,
} from 'lucide-react';
import { useIconHover } from '../shared/iconMotion';
import { motionEasing } from '../shared/motionCurves';
import { MotionCurveContext, prefersReducedMotion, triggerArrivalFlash, useFlipList, usePresence } from '../shared/motion';
import { watchPanelViewport } from './panelViewport';
import { computeContextualLocateScroll, computeGentleLocateScroll } from './locateScroll';
import { failureCode, logEvent } from '../shared/diagnostics';
import { fetchAppState, isMockRuntimeActive, sendMessage, subscribeEvents } from '../shared/runtime';
import { getEffectiveTag } from '../shared/tagEngine';
import { EmptyIllustration } from '../shared/EmptyIllustration';
import { applyTheme } from '../shared/theme';
import { openExtensionPageTab } from '../shared/extensionPage';
import type {
  AppState,
  PanelItemRef,
  PanelWidget,
  TabNode,
  WidgetType,
  WindowInfo,
  Workspace,
} from '../shared/types';
import {
  getWidgetCatalogEntry,
  normalizePanelOrder,
  WIDGET_CATALOG,
} from '../shared/widgets';
import { playSedentaryChime, SedentaryWidget } from './components/SedentaryWidget';
import { QuickDropDock } from './components/QuickDropDock';
import { PlayingTabsButton } from './components/PlayingTabsButton';
import { RecentTabsButton } from './components/RecentTabsButton';
import { QuickLinksWidget } from './components/QuickLinksWidget';
import { displayTitles, pageIdentity, type TitleView } from '../shared/tabTitles';
import { isAiConfigured } from '../shared/aiClient';
import { useAiTitles, titleCommand } from '../shared/useAiTitles';
import { TitleProgress } from './components/TitleProgress';
import { AiSemanticSearch } from './components/AiSemanticSearch';
import {
  clampPercent,
  DEFAULT_ORIGIN_RAIL_OPACITY,
  DEFAULT_TREE_COLORS,
  DEFAULT_VISIT_TRAIL_OPACITY,
  indexTreeRoots,
} from '../shared/treeColors';
import { TreeColorContext } from './components/TreeColorPicker';
import { descendantCounts, realTabCount, searchTree } from '../shared/virtualTabs';
import { WorkspaceCard } from './components/WorkspaceCard';
import { beginPanelPointerDrag, type PanelDrag } from './panelPointerDrag';
import { computePanelColumns, distributeIntoColumns } from './panelColumns';
import { beginTabPointerDrag, tabWindowBounds } from './tabPointerDrag';
import { recentVisitsForWindow, type RecentVisit } from './recentVisits';
import { VisitTrail } from './components/VisitTrail';
import './sidepanel.css';

function toChineseNumeral(n: number): string {
  if (!language.startsWith('zh')) return String(n);
  const digits = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
  if (n < 10) return digits[n] ?? String(n);
  if (n === 10) return '十';
  if (n < 20) return `十${digits[n - 10]}`;
  if (n < 100) {
    const tens = Math.floor(n / 10);
    const ones = n % 10;
    return `${digits[tens]}十${ones > 0 ? digits[ones] : ''}`;
  }
  return String(n);
}

function matchesTabQuery(node: TabNode, q: string, view?: TitleView): boolean {
  const row = view?.rows[node.tabId];
  if (row && pageIdentity(node) === row.identity && [row.ai, row.custom].some(t => t?.toLowerCase().includes(q))) return true;
  if (node.title.toLowerCase().includes(q)) return true;
  if (node.url.toLowerCase().includes(q)) return true;
  const tag = getEffectiveTag(node);
  if (tag && tag.label.toLowerCase().includes(q)) return true;
  return false;
}

export interface SidePanelAppProps {
  embedded?: boolean;
  demoMode?: boolean;
  previewWindowId?: number;
  onOpenPage?: (path: string) => void;
  staticState?: AppState;
  initialSearchQuery?: string;
  forceOpenMenuWorkspaceId?: string;
  demoQuickDropTabId?: number;
  demoInlineActionsTabId?: number;
  forceOpenAddMenu?: boolean;
}

export const App: React.FC<SidePanelAppProps> = ({
  embedded = false,
  demoMode = false,
  previewWindowId,
  onOpenPage,
  staticState,
  initialSearchQuery = '',
  forceOpenMenuWorkspaceId,
  demoQuickDropTabId,
  demoInlineActionsTabId,
  forceOpenAddMenu = false,
}) => {
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadAttempt, retryLoad] = useState(0);
  const [state, setState] = useState<AppState | null>(staticState ?? null);
  const [currentWindowId, setCurrentWindowId] = useState<number | null>(previewWindowId ?? null);
  const [isIncognitoWindow, setIsIncognitoWindow] = useState(false);
  const [located, setLocated] = useState<{
    tabId: number;
    workspaceId: string | null;
    panelOpen?: boolean;
  } | null>(null);
  const [absorbedWorkspaceIds, setAbsorbedWorkspaceIds] = useState<Set<string>>(() => new Set());
  const absorbTimersRef = useRef<Map<string, number>>(new Map());
  const contentRef = useRef<HTMLElement>(null);
  const [contentInnerWidth, setContentInnerWidth] = useState(0);
  useLayoutEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    const measure = () => {
      const style = getComputedStyle(el);
      const pad = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      const next = Math.max(0, el.clientWidth - pad);
      setContentInnerWidth(prev => (Math.abs(prev - next) < 1 ? prev : next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [isIncognitoWindow]);
  const [pendingCreatedTabId, setPendingCreatedTabId] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const lastToastRef = useRef<string>('');
  if (toast) lastToastRef.current = toast;
  const toastPresence = usePresence(Boolean(toast), 140);
  const toolbarLayoutRef = useRef<HTMLDivElement>(null);
  const playingPresence = usePresence(Object.values(state?.tabs ?? {}).some(tab =>
    (tab.audible && !tab.muted) || (tab.muted && tab.mutedByExtension)), 140);
  const searchWidth = state?.settings.toolbarSearchWidth ?? DEFAULT_SEARCH_WIDTH;
  const searchHidden = state?.settings.toolbarSearchHidden === true;
  const [temporarySearch, setTemporarySearch] = useState(false);
  const showSearch = !searchHidden || temporarySearch;
  const actions = toolbarItems(state?.settings.toolbarOrder, state?.settings.toolbarSearchIndex, !showSearch)
    .filter(key => key !== 'playing' || playingPresence.mounted);
  const toolbarSignature = `${actions.join(',')}:${searchWidth}`;
  const curves = state?.settings.motionCurves;
  const iconHover = useIconHover(state?.settings);
  useFlipList(toolbarLayoutRef, toolbarSignature, {
    curves,
    itemSelector: '.sp-actions > [data-toolbar-key]',
    keyAttr: 'toolbarKey',
    duration: 320,
    resetOnResize: true,
  });
  const [draggedTabId, setDraggedTabId] = useState<number | null>(null);
  const pointerDrag = useRef<(() => void) | null>(null);
  const suppressDragClick = useRef(false);
  const [quickDropVisible, setQuickDropVisible] = useState(false);
  const [draggedDivider, setDraggedDivider] = useState<{
    workspaceId: string;
    dividerId: string;
  } | null>(null);
  const [panelPreview, setPanelDrag] = useState<(PanelDrag & { order: string }) | null>(null);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const hasAddButton = actions.includes('add');
  useEffect(() => {
    if (!hasAddButton) setAddMenuOpen(false);
  }, [hasAddButton]);
  const showAddMenu = addMenuOpen || (demoMode && forceOpenAddMenu);
  const addMenuPresence = usePresence(showAddMenu, 120);
  const [searchQuery, setSearchQuery] = useState(initialSearchQuery);
  const isSearchingRef = useRef(initialSearchQuery.trim().length > 0);
  isSearchingRef.current = searchQuery.trim().length > 0;
  const gentleLocateCleanupRef = useRef<(() => void) | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (searchHidden) setSearchQuery('');
    setTemporarySearch(false);
  }, [searchHidden]);
  const addMenuRef = useRef<HTMLDivElement | null>(null);
  const historyLock = useRef(false);
  const [historyPending, setHistoryPending] = useState(false);

  const recordToolbar = (id: ToolbarQuest) => {
    if (demoMode || staticState || isMockRuntimeActive()) return;
    void completeQuest(id).catch(() => showToast(tr("新手任务进度未能保存，请重试")));
  };

  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || demoMode || staticState || isMockRuntimeActive()) return;
    opened.current = true;
    trackUiEvent('sidepanel_opened', {}, 'sidepanel');
  }, [demoMode, staticState]);

  const handleHistory = async (type: 'UNDO' | 'REDO', fromToolbar = false) => {
    if (historyLock.current || state?.history?.busy) return;
    const label = type === 'UNDO' ? state?.history?.undoLabel : state?.history?.redoLabel;
    if (!label) return;
    historyLock.current = true;
    setHistoryPending(true);
    try {
      const result = await sendMessage<{ ok: boolean; label?: string; error?: string; reopened?: number; skipped?: number; changed?: boolean }>({ type });
      if (!result?.ok) showToast(result?.error || tr("恢复未完成，请重试"));
      else if (!result.changed) showToast(tr("相关标签已变化，已跳过失效的记录"));
      else {
        if (fromToolbar) recordToolbar(type === 'UNDO' ? 'undo' : 'redo');
        showToast(`${type === 'UNDO' ? tr("已撤回") : tr("已重做")}：${tr(result.label ?? '')}${result.reopened ? tr("（部分页面已重新打开）") : ''}${result.skipped ? tr("（已保留浏览器中的后续修改）") : ''}`);
      }
    } catch {
      showToast(tr("恢复未完成，请重试"));
    } finally {
      historyLock.current = false;
      setHistoryPending(false);
    }
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || !(event.metaKey || event.ctrlKey)) return;
      const target = event.target;
      if (target instanceof HTMLElement && target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]')) return;
      const key = event.key.toLowerCase();
      const type = key === 'z' ? (event.shiftKey ? 'REDO' : 'UNDO') : !event.metaKey && key === 'y' ? 'REDO' : null;
      if (!type) return;
      event.preventDefault();
      void handleHistory(type);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [state?.history, historyPending]);

  useEffect(() => {
    if (staticState) {
      setState(staticState);
    }
  }, [staticState]);

  useEffect(() => {
    if (embedded || staticState) return;
    if (typeof chrome !== 'undefined' && chrome.windows?.getCurrent) {
      chrome.windows
        .getCurrent()
        .then((win) => {
          if (win.id !== undefined) setCurrentWindowId(win.id);
          if (win.incognito) setIsIncognitoWindow(true);
        })
        .catch(() => {});
    }
  }, [embedded, staticState]);

  useEffect(() => {
    if (embedded || staticState || demoMode || currentWindowId === null || isMockRuntimeActive()) return;
    return watchPanelViewport(currentWindowId);
  }, [embedded, staticState, demoMode, currentWindowId]);

  const showToast = (text: string) => {
    setToast(text);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  };

  const panelSetup = usePanelSetup(showToast);
  const setup = demoMode || onOpenPage || isMockRuntimeActive() ? undefined : panelSetup;

  const triggerGentleLocate = (tabId: number, revealed = false) => {
    if (isSearchingRef.current) return;
    gentleLocateCleanupRef.current?.();

    let cancelled = false;
    let scrollCleanup: (() => void) | null = null;
    const cleanup = () => {
      cancelled = true;
      window.clearTimeout(timer);
      scrollCleanup?.();
      scrollCleanup = null;
    };
    gentleLocateCleanupRef.current = cleanup;

    const run = () => {
      if (cancelled || isSearchingRef.current) return;
      const el = document.getElementById(`tab-row-${tabId}`);
      if (!el) return;
      const container = contentRef.current;
      if (!container) {
        el.scrollIntoView({ behavior: prefersReducedMotion() ? 'instant' : 'smooth', block: 'center' });
        triggerArrivalFlash(el);
        return;
      }

      const containerRect = container.getBoundingClientRect();
      const rowRect = el.getBoundingClientRect();
      const card = el.closest<HTMLElement>('.ws-card, .ungrouped-card');
      const stickyHeader = card?.querySelector<HTMLElement>(
        ':scope > .ws-header:not(.widget-header), :scope > .ungrouped-header'
      );
      const headerRect = stickyHeader?.getBoundingClientRect();
      const plan = computeGentleLocateScroll({
        containerTop: containerRect.top,
        containerBottom: containerRect.bottom,
        containerClientHeight: container.clientHeight,
        containerScrollHeight: container.scrollHeight,
        containerScrollTop: container.scrollTop,
        headerBottom: headerRect ? headerRect.bottom : containerRect.top,
        headerHeight: headerRect ? headerRect.height : 0,
        rowTop: rowRect.top,
        rowBottom: rowRect.bottom,
        rowHeight: rowRect.height,
      });

      if (plan.shouldScroll) {
        const instant = prefersReducedMotion() || document.visibilityState !== 'visible';
        container.scrollTo({
          top: plan.targetScrollTop,
          behavior: instant ? 'instant' : 'smooth',
        });
        if (instant) {
          triggerArrivalFlash(el);
        } else {
          const flashAfterScroll = () => {
            scrollCleanup?.();
            scrollCleanup = null;
            if (cancelled || isSearchingRef.current) return;
            const fresh = document.getElementById(`tab-row-${tabId}`);
            if (fresh) triggerArrivalFlash(fresh);
          };
          const fallbackTimer = window.setTimeout(flashAfterScroll, 360);
          container.addEventListener('scrollend', flashAfterScroll, { once: true });
          scrollCleanup = () => {
            window.clearTimeout(fallbackTimer);
            container.removeEventListener('scrollend', flashAfterScroll);
          };
        }
        return;
      }

      if (revealed) {
        triggerArrivalFlash(el);
      }
    };

    const timer = window.setTimeout(() => {
      if (cancelled || isSearchingRef.current) return;
      const el = document.getElementById(`tab-row-${tabId}`);
      if (!el) return;
      const opening = el.closest<HTMLElement>('.tree-children[data-state="opening"], .workspace-panel[data-state="opening"]');
      const anim = opening?.getAnimations()[0];
      if (anim && anim.playState === 'running' && document.visibilityState === 'visible') {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          window.clearTimeout(animFallback);
          run();
        };
        const animFallback = window.setTimeout(finish, Math.max(650, Number(anim.effect?.getComputedTiming().endTime ?? 0) + 100));
        scrollCleanup = () => window.clearTimeout(animFallback);
        void anim.finished.catch(() => {}).then(finish);
        return;
      }
      run();
    }, 80);
  };

  useEffect(() => () => gentleLocateCleanupRef.current?.(), []);

  const scrollLocatedTab = (container: HTMLElement, el: HTMLElement, panelOpen = false) => {
    const containerRect = container.getBoundingClientRect();
    const rowRect = el.getBoundingClientRect();
    const card = el.closest<HTMLElement>('.ws-card, .ungrouped-card');
    const stickyHeader = card?.querySelector<HTMLElement>(
      ':scope > .ws-header:not(.widget-header), :scope > .ungrouped-header'
    );
    const headerRect = stickyHeader?.getBoundingClientRect();
    // On open, give the page room on both sides instead of aligning it to the bottom edge.
    const parentBranch = panelOpen ? null : el.closest<HTMLElement>('.tree-children')?.parentElement;
    const parentRow = parentBranch?.querySelector<HTMLElement>(':scope > .tab-row');
    const parentRect = parentRow?.getBoundingClientRect();
    const plan = computeContextualLocateScroll({
      containerTop: containerRect.top,
      containerBottom: containerRect.bottom,
      containerClientHeight: container.clientHeight,
      containerScrollHeight: container.scrollHeight,
      containerScrollTop: container.scrollTop,
      headerBottom: headerRect ? headerRect.bottom : containerRect.top,
      headerHeight: headerRect ? headerRect.height : 0,
      rowTop: rowRect.top,
      rowBottom: rowRect.bottom,
      rowHeight: rowRect.height,
      parentTop: parentRect?.top,
      parentBottom: parentRect?.bottom,
    });
    if (!plan.shouldScroll) return;
    container.scrollTo({
      top: plan.targetScrollTop,
      behavior: panelOpen || prefersReducedMotion() || document.visibilityState !== 'visible' ? 'instant' : 'smooth',
    });
  };

  const triggerLocateEffect = (
    tabId: number,
    workspaceId: string | null,
    toastText?: string
  ) => {
    setLocated({ tabId, workspaceId });
    if (toastText) showToast(toastText);
  };

  useEffect(() => {
    if (!located) return;
    const { tabId, panelOpen } = located;
    let frame: number;
    const stop = () => cancelAnimationFrame(frame);
    const scrollWhenReady = () => {
      const panel = contentRef.current;
      const row = document.getElementById(`tab-row-${tabId}`);
      // Expansion animations cap the height at one viewport. Even after
      // animation.finished, React still has to commit the full list height.
      const card = row?.closest('.ws-card, .ungrouped-card');
      if (!panel?.clientHeight || !row?.offsetHeight ||
          (card && getComputedStyle(card).transform !== 'none') ||
          panel.querySelector(':is(.workspace-panel, .tree-children):is([data-state="opening"], [data-state="closing"])')) {
        frame = requestAnimationFrame(scrollWhenReady);
        return;
      }
      if (panelOpen && (isSearchingRef.current || !row.classList.contains('is-active'))) return;
      scrollLocatedTab(panel, row, panelOpen);
    };
    frame = requestAnimationFrame(scrollWhenReady);
    const timer = window.setTimeout(() => setLocated(null), 2200);
    window.addEventListener('wheel', stop, { passive: true });
    window.addEventListener('pointerdown', stop);
    window.addEventListener('keydown', stop);
    return () => {
      stop();
      window.clearTimeout(timer);
      window.removeEventListener('wheel', stop);
      window.removeEventListener('pointerdown', stop);
      window.removeEventListener('keydown', stop);
    };
  }, [located]);

  useEffect(() => {
    if (pendingCreatedTabId === null) return;
    const tab = state?.tabs[pendingCreatedTabId];
    if (!tab) return;
    triggerLocateEffect(tab.tabId, tab.workspaceId);
    setPendingCreatedTabId(null);
  }, [pendingCreatedTabId, state]);

  useEffect(() => {
    if (staticState) return;
    let settled = false;
    let timer: number | undefined;
    const receive = (next: AppState) => {
      settled = true;
      window.clearTimeout(timer);
      setLoadFailed(false);
      setState(next);
      if (!embedded) applyTheme(next.settings.theme);
    };
    const unsubscribe = subscribeEvents((evt) => {
      if (evt.type === 'STATE_UPDATED') {
        receive(evt.state);
      } else if (evt.type === 'LOCATE_TAB_EFFECT') {
        if (
          evt.windowId !== undefined &&
          currentWindowId !== null &&
          evt.windowId !== currentWindowId
        ) {
          return;
        }
        if (evt.mode === 'gentle') {
          triggerGentleLocate(evt.tabId, evt.revealed === true);
        } else {
          triggerLocateEffect(evt.tabId, evt.workspaceId, evt.toast);
        }
      } else if (evt.type === 'CLOSE_SIDE_PANEL') {
        if (embedded) return;
        if (evt.windowId !== undefined && typeof chrome !== 'undefined' && chrome.windows?.getCurrent) {
          chrome.windows
            .getCurrent()
            .then((win) => {
              if (win.id === evt.windowId) {
                window.close();
              }
            })
            .catch(() => window.close());
        } else {
          window.close();
        }
      } else if (evt.type === 'SEDENTARY_REMINDER') {
        if (evt.soundEnabled) playSedentaryChime();
        showToast(
          evt.overdueMinutes > 0
            ? tr("{0}：已超时 {1} 分钟，该起身活动了", evt.widgetName, evt.overdueMinutes)
            : tr("{0}：时间到了，起来活动一下吧", evt.widgetName)
        );
      }
    });
    // Subscribe first. A broadcast may be newer than an in-flight GET_STATE.
    const load = async (attempt: number) => {
      try {
        const result = await Promise.race([fetchAppState(), new Promise<never>((_, reject) => {
          timer = window.setTimeout(() => reject(new Error('timeout')), 8000);
        })]);
        if (!settled) receive(result);
      } catch (error) {
        if (settled) return;
        window.clearTimeout(timer);
        logEvent('侧栏加载失败', '第 ' + attempt + ' 次', true, { source: '侧栏', reason: failureCode(error) });
        if (attempt < 3) timer = window.setTimeout(() => void load(attempt + 1), attempt * 500);
        else setLoadFailed(true);
      }
    };
    setLoadFailed(false);
    void load(1);
    return () => { settled = true; window.clearTimeout(timer); unsubscribe(); };
  }, [staticState, embedded, currentWindowId, loadAttempt]);

  // Opening can mount a fresh panel or show a retained one. Receiving the
  // expanded tree must not cancel the request or restart it on every update.
  const panelReady = state !== null;
  useEffect(() => {
    if (embedded || demoMode || staticState || isMockRuntimeActive() ||
        isIncognitoWindow || currentWindowId === null || !panelReady) return;

    let request = 0;
    const locateOnOpen = async () => {
      const id = ++request;
      if (document.hidden || isSearchingRef.current) return;
      const result = await sendMessage<{ ok: boolean; tabId?: number; workspaceId?: string | null }>({
        type: 'LOCATE_ACTIVE_TAB', windowId: currentWindowId, panelOpen: true,
      }).catch(() => null);
      if (id !== request || isSearchingRef.current || !result?.ok || result.tabId === undefined) return;
      setLocated({ tabId: result.tabId, workspaceId: result.workspaceId ?? null, panelOpen: true });
    };
    void locateOnOpen();
    document.addEventListener('visibilitychange', locateOnOpen);
    return () => {
      request++;
      document.removeEventListener('visibilitychange', locateOnOpen);
    };
  }, [currentWindowId, demoMode, embedded, isIncognitoWindow, panelReady, staticState]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (!searchInputRef.current) setTemporarySearch(true);
        else {
          searchInputRef.current.focus();
          searchInputRef.current.select();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const startTabDrag = (tabId: number) => {
    setDraggedTabId(tabId);
    setQuickDropVisible(false);
  };

  const clearTabDrag = () => {
    setDraggedTabId(null);
    setQuickDropVisible(false);
  };

  useEffect(() => () => pointerDrag.current?.(), []);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary || e.button !== 0 || e.pointerType !== 'mouse') return;
    pointerDrag.current?.();
    suppressDragClick.current = false;
    if (demoMode || staticState || panelDrag || !(e.target instanceof Element)) return;
    const header = e.target.closest<HTMLElement>('.ws-header.is-draggable, .ungrouped-header.is-draggable');
    if (header && contentRef.current?.contains(header)) {
      if (e.target.closest('button:not(.ws-title):not(.ws-collapse-btn), input, .popover-menu, .ws-header-right, .ungrouped-actions')) return;
      pointerDrag.current = beginPanelPointerDrag(e.nativeEvent, header, e.currentTarget, contentRef.current,
        drag => {
          if (!suppressDragClick.current) measurePanelLayout();
          suppressDragClick.current = true;
          setPanelDrag({ ...drag, order: panelFlipSignature });
        },
        handleDropPanelItem,
        () => { pointerDrag.current = null; },
      );
      return;
    }
    if (isMockRuntimeActive()) return;

    const row = e.target.closest<HTMLElement>('.tab-row[draggable="true"]');
    if (!row || e.target.closest('button, input, textarea, select, a, [contenteditable]')) return;
    const tabId = Number(row.id.slice('tab-row-'.length));
    pointerDrag.current = beginTabPointerDrag(e.nativeEvent, row, e.currentTarget, contentRef.current,
      () => { suppressDragClick.current = true; },
      point => {
        pointerDrag.current = null;
        clearTabDrag();
        if (!point) return;
        void sendMessage<{ ok: boolean; error?: string }>({
          type: 'MOVE_TAB_TO_NEW_WINDOW', tabId, bounds: tabWindowBounds(point),
        })
          .then(result => {
            if (!result?.ok) showToast(result?.error || tr("无法将标签页移到新窗口，请重试"));
          })
          .catch(() => showToast(tr("无法将标签页移到新窗口，请重试")));
      },
      state?.settings.dragTabToNewWindow !== false,
    );
  };

  useEffect(() => {
    if (draggedTabId === null) return;
    const sourceWorkspaceId = state?.tabs[draggedTabId]?.workspaceId ?? null;
    const sourceContainerId = sourceWorkspaceId ? `ws-card-${sourceWorkspaceId}` : 'ungrouped-card';

    const onDragOver = (e: DragEvent) => {
      if (e.clientX === 0 && e.clientY === 0) return;
      const sourceEl = document.getElementById(sourceContainerId);
      if (!sourceEl) {
        setQuickDropVisible(true);
        return;
      }
      const rect = sourceEl.getBoundingClientRect();
      const isOutside =
        e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom;
      if (isOutside) {
        setQuickDropVisible(true);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') clearTabDrag();
    };

    const onMouseMove = (e: MouseEvent) => {
      if (e.buttons === 0) clearTabDrag();
    };

    window.addEventListener('dragover', onDragOver, true);
    window.addEventListener('dragend', clearTabDrag, true);
    window.addEventListener('mouseup', clearTabDrag, true);
    window.addEventListener('pointerup', clearTabDrag, true);
    window.addEventListener('blur', clearTabDrag);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousemove', onMouseMove, true);
    return () => {
      window.removeEventListener('dragover', onDragOver, true);
      window.removeEventListener('dragend', clearTabDrag, true);
      window.removeEventListener('mouseup', clearTabDrag, true);
      window.removeEventListener('pointerup', clearTabDrag, true);
      window.removeEventListener('blur', clearTabDrag);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousemove', onMouseMove, true);
    };
  }, [draggedTabId, state]);


  // The New button can now sit at either end of a narrow panel.
  React.useLayoutEffect(() => {
    const anchor = addMenuRef.current;
    const menu = anchor?.querySelector<HTMLElement>('.sp-add-menu');
    const header = toolbarLayoutRef.current;
    if (!anchor || !menu || !header) return;
    const align = () => {
      const available = anchor.offsetLeft + anchor.offsetWidth - header.offsetLeft;
      menu.style.right = `${Math.min(0, available - menu.offsetWidth)}px`;
    };
    align();
    const observer = new ResizeObserver(align);
    observer.observe(header);
    return () => observer.disconnect();
  }, [addMenuPresence.mounted, toolbarSignature]);

  useEffect(() => {
    if (!addMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (addMenuRef.current && !addMenuRef.current.contains(e.target as Node)) {
        setAddMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAddMenuOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [addMenuOpen]);

  const { orderedWindows, windowLabelMap } = useMemo(() => {
    const raw = state?.windows ?? [];
    const list: Array<WindowInfo & { label: string; isCurrent: boolean }> = [];
    const labelMap = new Map<number, string>();

    const sorted = [...raw].sort((a, b) => a.order - b.order);
    const currentWin =
      currentWindowId !== null ? sorted.find((w) => w.windowId === currentWindowId) : undefined;
    const others = sorted.filter((w) => w.windowId !== currentWindowId);

    if (currentWin) {
      list.push({ ...currentWin, label: tr("当前窗口"), isCurrent: true });
      labelMap.set(currentWin.windowId, tr("当前窗口"));
    }
    others.forEach((w, idx) => {
      const label = tr("窗口{0}", toChineseNumeral(idx + 2));
      list.push({ ...w, label, isCurrent: false });
      labelMap.set(w.windowId, label);
    });

    return { orderedWindows: list, windowLabelMap: labelMap };
  }, [state?.windows, currentWindowId, language]);

  const isMultiWindow = orderedWindows.length >= 2;

  // Each side panel belongs to the browser window that opened it. Keep the
  // visible scope tied to that window instead of exposing a cross-window
  // switcher in the panel.
  const viewedWindowId: number | null = currentWindowId;

  const effectiveActionWindowId: number | undefined = useMemo(() => {
    if (viewedWindowId !== null) return viewedWindowId;
    if (currentWindowId !== null) return currentWindowId;
    return undefined;
  }, [viewedWindowId, currentWindowId]);

  const { tabsByWorkspace, tabCountsByWorkspace, ungroupedTabs } = useMemo(() => {
    const map = new Map<string, TabNode[]>();
    const counts = new Map<string, number>();
    const ungrouped: TabNode[] = [];
    if (!state) return { tabsByWorkspace: map, tabCountsByWorkspace: counts, ungroupedTabs: ungrouped };

    for (const node of Object.values(state.tabs)) {
      if (node.workspaceId) {
        const arr = map.get(node.workspaceId) ?? [];
        arr.push(node);
        map.set(node.workspaceId, arr);
        counts.set(node.workspaceId, (counts.get(node.workspaceId) ?? 0) + Number(!node.virtual));
      } else {
        ungrouped.push(node);
      }
    }
    return { tabsByWorkspace: map, tabCountsByWorkspace: counts, ungroupedTabs: ungrouped };
  }, [state]);

  const draggedTab = useMemo(
    () => (draggedTabId !== null && state ? (state.tabs[draggedTabId] ?? null) : null),
    [draggedTabId, state]
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const isSearching = normalizedQuery.length > 0;
  const { view: titleView, run: runTitle, error: titleError } = useAiTitles(
    Boolean(state) && !staticState && !demoMode && !isMockRuntimeActive());
  const aiDisabled = state?.settings.aiEnabled === false;
  const hasAiKey = isAiConfigured(state?.settings);
  const aiSettingsUrl = aiDisabled ? 'options.html#ai-master' : 'options.html#ai-organize';
  const titles = useMemo(() => state ? displayTitles(Object.values(state.tabs), titleView) : undefined, [state, titleView]);
  const treeColors = useMemo(() => ({
    settings: { ...DEFAULT_TREE_COLORS, ...state?.settings.treeColors },
    originRailEnabled: state?.settings.originRailEnabled !== false,
    tabHoverDetailsEnabled: state?.settings.tabHoverDetails !== false,
    treeExpandSpeed: state?.settings.treeExpandSpeed,
    treeCollapseSpeed: state?.settings.treeCollapseSpeed,
    tabRemovalSpeed: state?.settings.tabRemovalSpeed,
    titles, titleView, runTitle, counts: state ? descendantCounts(Object.values(state.tabs)) : undefined,
    search: isSearching && state ? indexTreeRoots(state.tabs) : undefined,
  }), [isSearching, state, titles, titleView, runTitle]);

  useEffect(() => {
    const el = contentRef.current;
    if (!el || !titleView?.config.enabled || titleView.progress.done === titleView.progress.total) return;
    let timer: number;
    const report = () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        const bounds = el.getBoundingClientRect();
        const ids = [...el.querySelectorAll<HTMLElement>('.tab-row[id]')].filter(row => {
          const r = row.getBoundingClientRect();
          return r.bottom > bounds.top && r.top < bounds.bottom && r.height;
        }).map(row => Number(row.id.slice('tab-row-'.length)));
        void titleCommand({ kind: 'priority', ids }).catch(() => {});
      }, 90);
    };
    report();
    el.addEventListener('scroll', report);
    return () => { clearTimeout(timer); el.removeEventListener('scroll', report); };
  }, [titleView?.config.enabled, titleView?.progress.total, titleView?.progress.done, viewedWindowId, normalizedQuery]);

  const ungroupedTitle = (name: string) => name === '未分组' ? tr(name) : name;
  const ungroupedName = state && effectiveActionWindowId !== undefined
    ? ungroupedTitle(defaultWorkspace(state, effectiveActionWindowId).name) : tr("未分组");

  type RenderPanelItem =
    | {
        kind: 'workspace';
        ws: Workspace;
        tabs: TabNode[];
        totalCount: number;
        forceActiveTab?: 'tree' | 'todos';
      }
    | {
        kind: 'widget';
        widget: PanelWidget;
      };

  const panelItems = useMemo<RenderPanelItem[]>(() => {
    if (!state) return [];
    const wsById = new Map(state.workspaces.map((ws) => [ws.id, ws]));
    const widgetById = new Map((state.widgets ?? []).map((w) => [w.id, w]));
    const order = normalizePanelOrder(state.panelOrder, state.workspaces, state.widgets ?? []);

    const result: RenderPanelItem[] = [];
    const addCard = (ws: Workspace, allWsTabs: TabNode[]) => {
      if (viewedWindowId !== null && ws.windowId !== null && ws.windowId !== viewedWindowId) {
        return;
      }
      if (!isSearching) {
        result.push({ kind: 'workspace', ws, tabs: allWsTabs, totalCount: realTabCount(allWsTabs) });
        return;
      }
      const nameMatched = ws.name.toLowerCase().includes(normalizedQuery);
      const matchedTabs = nameMatched ? allWsTabs
        : searchTree(allWsTabs, t => matchesTabQuery(t, normalizedQuery, titleView));
      const todoMatched = ws.todosEnabled !== false && ws.todos.some(td => td.title.toLowerCase().includes(normalizedQuery));
      if (nameMatched || matchedTabs.length || todoMatched) {
        result.push({ kind: 'workspace', ws, tabs: matchedTabs, totalCount: realTabCount(allWsTabs),
          forceActiveTab: !matchedTabs.length && todoMatched ? 'todos' : 'tree' });
      }
    };
    for (const ref of order) {
      if (ref.kind === 'workspace') {
        const ws = wsById.get(ref.id);
        if (ws) addCard(ws, tabsByWorkspace.get(ws.id) ?? []);
      } else if (ref.kind === 'ungrouped') {
        const windows: number[] = [];
        if (effectiveActionWindowId !== undefined) windows.push(effectiveActionWindowId);
        if (!windows.length) windows.push(...new Set(ungroupedTabs.map(t => t.windowId)));
        for (const id of windows) {
          const card = defaultWorkspace(state, id);
          addCard({ ...card, name: ungroupedTitle(card.name), collapsed: !state.expandedWorkspaceIds?.includes(card.id) },
            ungroupedTabs.filter(tab => tab.windowId === id));
        }
      } else {
        const widget = widgetById.get(ref.id);
        if (!widget) continue;
        if (!isSearching) {
          result.push({ kind: 'widget', widget });
        } else {
          const catalog = getWidgetCatalogEntry(widget.type);
          const linkMatched =
            widget.type === 'quickLinks' &&
            widget.links.some(
              (l) =>
                l.title.toLowerCase().includes(normalizedQuery) ||
                l.url.toLowerCase().includes(normalizedQuery)
            );
          const matched =
            widget.name.toLowerCase().includes(normalizedQuery) ||
            catalog.label.toLowerCase().includes(normalizedQuery) ||
            linkMatched;
          if (matched) {
            result.push({ kind: 'widget', widget });
          }
        }
      }
    }

    return result;
  }, [language, titleView, state, tabsByWorkspace, ungroupedTabs, effectiveActionWindowId, isSearching, normalizedQuery, viewedWindowId]);

  const visibleWorkspaces = useMemo(() => {
    const allWs = state?.workspaces ?? [];
    if (viewedWindowId === null) return allWs;
    return allWs.filter((ws) => ws.windowId === null || ws.windowId === viewedWindowId);
  }, [state?.workspaces, viewedWindowId]);

  const quickDropTargets = useMemo(() => {
    if (!state) return [];
    const targetWinId = viewedWindowId ?? currentWindowId;
    return workspaceTargets(state, targetWinId);
  }, [state, viewedWindowId, currentWindowId]);

  const currentUngroupedKey = viewedWindowId !== null ? String(viewedWindowId) : 'default';

  const ungroupedWindowId = viewedWindowId ?? state?.expansionWindowIds?.[0];
  const ungroupedCollapsed = ungroupedWindowId !== undefined &&
    !state?.expandedWorkspaceIds?.includes(ungroupedKey(ungroupedWindowId));
  const recentVisits = useMemo(
    () => recentVisitsForWindow(state, viewedWindowId, isSearching, ungroupedCollapsed),
    [state, viewedWindowId, isSearching, ungroupedCollapsed, language]
  );

  const revealVisit = async ({ tab, collapsedParents }: RecentVisit) => {
    const ws = state?.workspaces.find(w => w.id === tab.workspaceId);
    if (ws && (ws.collapsed || ws.activeTab !== 'tree') && !isSearching) {
      await sendMessage({ type: 'UPDATE_WORKSPACE', workspaceId: ws.id, patch: { collapsed: false, activeTab: 'tree' } });
    }
    if (tab.workspaceId === null && !isSearching && (ungroupedCollapsed ||
      state?.defaultWorkspaces?.some(w => w.windowId === tab.windowId && w.activeTab === 'todos'))) {
      await sendMessage({ type: 'UPDATE_WORKSPACE', workspaceId: ungroupedKey(tab.windowId), patch: { collapsed: false, activeTab: 'tree' } });
    }
    for (const tabId of collapsedParents) {
      await sendMessage({ type: 'TOGGLE_TAB_COLLAPSE', tabId });
    }
    triggerLocateEffect(tab.tabId, tab.workspaceId);
  };

  // Anti-noise: mute FLIP & arrival flash while searching or rendering static promo snapshots.
  const motionEnabled = !isSearching && !staticState;

  const panelFlipSignature = useMemo(() => {
    const ids = panelItems.map((entry) =>
        entry.kind === 'widget' ? `widget:${entry.widget.id}` : `ws:${entry.ws.id}`
    );
    return ids.join('|');
  }, [panelItems, currentUngroupedKey]);

  // Stop applying the old indexes as soon as the updated order arrives.
  const panelDrag = panelPreview?.order === panelFlipSignature ? panelPreview : null;
  const panelColumns = state?.settings.panelAutoMultiColumn === false
    ? 1
    : computePanelColumns(contentInnerWidth, panelItems.length);
  const prevColumnsRef = useRef(panelColumns);
  const columnsJustChanged = prevColumnsRef.current !== panelColumns;
  useEffect(() => {
    prevColumnsRef.current = panelColumns;
  }, [panelColumns]);
  const dragSignature = panelDrag ? `:${panelDrag.source}:${panelDrag.slot}` : '';
  const measurePanelLayout = useFlipList(contentRef, `${panelFlipSignature}${dragSignature}:c${panelColumns}`, {
    itemSelector: ':scope > [data-flip-key]:not(.is-dragging-ws), :scope > .sp-columns > .sp-column > [data-flip-key]:not(.is-dragging-ws)',
    enabled: motionEnabled && !columnsJustChanged,
    curves,
    dragging: Boolean(panelDrag),
    maxAnimatedItems: panelDrag ? Infinity : 16,
    duration: panelDrag ? 360 : 420,
    exitAnimation: !panelDrag,
    resetOnResize: true,
  });

  const hasUngrouped = ungroupedWindowId !== undefined;
  const hasExpandedSections = visibleWorkspaces.some(ws => !ws.collapsed) || (hasUngrouped && !ungroupedCollapsed);
  const maxExpanded = state ? expansionLimit(state.settings) : Infinity;
  const expandTitle = visibleWorkspaces.length + Number(hasUngrouped) > maxExpanded
    ? tr("展开最后 {0} 个工作区", maxExpanded) : tr("全部展开工作区");

  const handleToggleCollapseAll = async () => {
    const result = await sendMessage({
      type: 'SET_ALL_WORKSPACES_COLLAPSED',
      collapsed: hasExpandedSections,
      windowId: viewedWindowId ?? undefined,
    });
    if (result?.ok) recordToolbar('collapse');
  };

  const handleSearchEnter = () => {
    if (!isSearching) return;
    const firstWorkspace = panelItems.find(
      (item): item is Extract<RenderPanelItem, { kind: 'workspace' }> =>
        item.kind === 'workspace' && item.tabs.length > 0
    );
    const firstTab = firstWorkspace?.tabs[0];
    if (firstTab) {
      trackUiEvent('search_result_selected', { via: 'keyboard', kind: 'tab' });
      sendMessage({ type: 'ACTIVATE_TAB', tabId: firstTab.tabId });
    }
  };

  const handleCreateTab = async (workspaceId: string | null, targetWindowId = effectiveActionWindowId) => {
    setAddMenuOpen(false);
    try {
      const result = await sendMessage<{ ok: boolean; tabId?: number; error?: string }>({
        type: 'CREATE_WORKSPACE_TAB', workspaceId, windowId: targetWindowId,
      });
      if (!result?.ok || result.tabId === undefined) {
        showToast(result?.error || tr("新建标签页失败，请重试"));
        return;
      }
      setSearchQuery('');
      // State broadcasts can arrive after the message response; wait for the row.
      setPendingCreatedTabId(result.tabId);
    } catch {
      showToast(tr("新建标签页失败，请重试"));
    }
  };

  const handleLocate = async () => {
    const res = await sendMessage<{ ok: boolean; tabId?: number; workspaceId?: string | null }>({
      type: 'LOCATE_ACTIVE_TAB',
      windowId: currentWindowId ?? undefined,
    });
    if (res?.ok && res.tabId !== undefined) {
      triggerLocateEffect(res.tabId, res.workspaceId ?? null);
      recordToolbar('locate');
    }
  };

  const handleMoveWorkspaceToCurrentWindow = async (ws: Workspace) => {
    if (currentWindowId === null) return;
    const res = await sendMessage<{ ok: boolean; error?: string }>({
      type: 'MOVE_WORKSPACE_TO_WINDOW',
      workspaceId: ws.id,
      targetWindowId: currentWindowId,
    });
    if (res?.ok) {
      setSearchQuery('');
      showToast(tr("已将「{0}」移至当前窗口", ws.name));
    } else {
      showToast(res?.error || tr("移动未完成，请重试"));
    }
  };

  const openExtensionPage = (path: string) => {
    if (onOpenPage) return onOpenPage(path);
    if (demoMode) {
      showToast(tr("演示模式：设置页入口"));
      return;
    }
    void openExtensionPageTab(chrome.runtime.getURL(path)).then(() => {
      if (path === 'options.html') recordToolbar('settings');
    }).catch(() => showToast(tr("无法打开设置页，请重试")));
  };

  const triggerWorkspaceAbsorb = (ids: string[]) => {
    if (!ids.length) return;
    setAbsorbedWorkspaceIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) next.add(id);
      return next;
    });
    for (const id of ids) {
      const existing = absorbTimersRef.current.get(id);
      if (existing) window.clearTimeout(existing);
      const timer = window.setTimeout(() => {
        absorbTimersRef.current.delete(id);
        setAbsorbedWorkspaceIds((prev) => {
          if (!prev.has(id)) return prev;
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      }, 480);
      absorbTimersRef.current.set(id, timer);
    }
  };

  useEffect(() => {
    const timers = absorbTimersRef.current;
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const handleQuickDropToWorkspace = async (workspace: Workspace, tabId: number) => {
    const res = await sendMessage<{ ok: boolean }>({
      type: 'MOVE_TAB',
      tabId,
      targetWorkspaceId: workspace.id,
      targetParentTabId: null,
    });
    if (res?.ok) {
      triggerWorkspaceAbsorb([workspace.id]);
      showToast(tr("已移入「{0}」", workspace.name));
    }
  };

  const handleQuickDropToUngrouped = async (tabId: number) => {
    const res = await sendMessage<{ ok: boolean }>({
      type: 'MOVE_TAB',
      tabId,
      targetWorkspaceId: null,
      targetParentTabId: null,
      targetWindowId: effectiveActionWindowId,
    });
    if (res?.ok) {
      showToast(tr("已移出到「{0}」", ungroupedName));
    }
  };

  const handleQuickDropToNewWorkspace = async (tabId: number) => {
    const created = await sendMessage<{ ok: boolean; workspace?: Workspace }>({
      type: 'CREATE_WORKSPACE_WITH_TAB',
      tabId,
      windowId: effectiveActionWindowId,
    });
    if (!created?.ok || !created.workspace) return;
    triggerWorkspaceAbsorb([created.workspace.id]);
    showToast(tr("已新建「{0}」并移入", created.workspace.name));
  };

  const handleDropPanelItem = async (source: number, slot: number | null) => {
    const refs = panelItems.map<PanelItemRef>(entry => {
      if (entry.kind === 'workspace' && defaultWindow(entry.ws.id) !== undefined) return { kind: 'ungrouped', id: 'ungrouped' };
      if (entry.kind === 'widget') return { kind: 'widget', id: entry.widget.id };
      return { kind: 'workspace', id: entry.ws.id };
    });
    const [item] = refs.splice(source, 1);
    const target = slot === null ? null : refs[slot] ?? refs.at(-1);
    if (!item || !target || slot === source) {
      setPanelDrag(null);
      return;
    }
    try {
      const result = await sendMessage({
        type: 'REORDER_PANEL_ITEM', item, target, position: slot === refs.length ? 'after' : 'before',
      });
      if (!result?.ok) showToast(tr("排序失败，请重试"));
    } catch {
      showToast(tr("排序失败，请重试"));
    } finally {
      setPanelDrag(null);
    }
  };

  const handleCreateWorkspace = async () => {
    setAddMenuOpen(false);
    try {
      const result = await sendMessage<{ ok: boolean; tabId?: number; error?: string }>({
        type: 'CREATE_WORKSPACE', withNewTab: true, windowId: effectiveActionWindowId,
      });
      if (!result?.ok || result.tabId === undefined) {
        showToast(result?.error || tr("新建工作区失败，请重试"));
        return;
      }
      setSearchQuery('');
      setPendingCreatedTabId(result.tabId);
    } catch {
      showToast(tr("新建工作区失败，请重试"));
    }
  };

  const handleCreateWidget = async (widgetType: WidgetType) => {
    setAddMenuOpen(false);
    await sendMessage({ type: 'CREATE_WIDGET', widgetType });
  };

  const renderWidgetItem = (widget: PanelWidget, isDraggingSelf: boolean) => {
    const commonWidgetProps = { isDraggingSelf, canDrag: !isSearching };

    if (widget.type === 'quickLinks') {
      return (
        <QuickLinksWidget
          key={`wgt-${widget.id}`}
          widget={widget}
          allTabs={state?.tabs ?? {}}
          draggedTabId={draggedTabId}
          onDragEndTab={clearTabDrag}
          onShowToast={showToast}
          {...commonWidgetProps}
        />
      );
    }

    return (
      <SedentaryWidget
        key={`wgt-${widget.id}`}
        widget={widget}
        onShowToast={showToast}
        {...commonWidgetProps}
      />
    );
  };

  const renderWorkspaceItem = (
    entry: Extract<RenderPanelItem, { kind: 'workspace' }>,
    isDraggingSelf: boolean,
    showSearchBadge = false
  ) => {
    const isOtherWindow =
      currentWindowId !== null &&
      entry.ws.windowId !== null &&
      entry.ws.windowId !== currentWindowId;
    const wsBadge =
      showSearchBadge && isOtherWindow && entry.ws.windowId !== null
        ? windowLabelMap.get(entry.ws.windowId)
        : undefined;

    return (
      <WorkspaceCard
        key={`ws-${entry.ws.id}`}
        workspace={entry.ws}
        primaryDefault={entry.ws.windowId === effectiveActionWindowId}
        clearSearch={() => setSearchQuery('')}
        tabs={entry.tabs}
        totalTabCount={isSearching ? entry.totalCount : undefined}
        currentWindowId={currentWindowId}
        windowBadge={wsBadge}
        windowLabelMap={windowLabelMap}
        showTabWindowBadges={false}
        locatedTabId={located?.tabId ?? null}
        locatedWorkspaceId={located?.workspaceId ?? null}
        isAbsorbing={absorbedWorkspaceIds.has(entry.ws.id)}
        motionEnabled={motionEnabled}
        onAbsorbWorkspace={(id) => triggerWorkspaceAbsorb([id])}
        draggedTab={draggedTab}
        draggedDivider={draggedDivider}
        isDraggingSelf={isDraggingSelf}
        canDragWorkspace={!isSearching}
        recentTagEmojis={state?.recentTagEmojis}
        forceExpanded={isSearching}
        hideDividers={isSearching}
        forceActiveTab={entry.forceActiveTab}
        forceMenuOpen={forceOpenMenuWorkspaceId === entry.ws.id}
        inlineActionsTabId={demoMode ? demoInlineActionsTabId : undefined}
        onMoveToCurrentWindow={
          isOtherWindow ? () => handleMoveWorkspaceToCurrentWindow(entry.ws) : undefined
        }
        onDragStartTab={startTabDrag}
        onDragEndTab={clearTabDrag}
        onDragStartDivider={(workspaceId, dividerId) =>
          setDraggedDivider({ workspaceId, dividerId })
        }
        onDragEndDivider={() => setDraggedDivider(null)}
        onCreateTab={() => void handleCreateTab(defaultWindow(entry.ws.id) === undefined ? entry.ws.id : null, entry.ws.windowId ?? undefined)}
        onShowToast={showToast}
      />
    );
  };

  if (isIncognitoWindow) {
    return (
      <div className="sp-shell">
        <div className="sp-incognito-notice">
          <ShieldAlert size={28} />
          <div className="sp-incognito-title">{tr("无痕窗口已隔离")}</div>
          <div className="sp-incognito-desc">
            {tr("为保护隐私，TwigDesk 不会在无痕窗口中展示普通窗口的工作区，也不会将无痕浏览标签写入本地记录。")} </div>
        </div>
      </div>
    );
  }

  const cards = panelItems.map((entry, index) => {
    const lifted = index === panelDrag?.source;
    if (entry.kind === 'widget') return renderWidgetItem(entry.widget, lifted);
    return renderWorkspaceItem(entry, lifted, isSearching && isMultiWindow);
  });
  let panelContent: React.ReactNode = cards;
  if (panelColumns > 1) {
    const indicator = panelDrag ? (
      <div
        key="panel-slot"
        className="panel-drop-indicator"
        aria-hidden="true"
        style={{ height: panelDrag.height }}
        data-ws-color={panelDrag.color}
      />
    ) : null;
    const columns = distributeIntoColumns(
      cards,
      panelColumns,
      panelDrag ? { source: panelDrag.source, slot: panelDrag.slot, indicator } : undefined,
    );
    panelContent = (
      <div className="sp-columns" style={{ '--sp-cols': panelColumns } as React.CSSProperties}>
        {columns.map((columnCards, colIndex) => (
          <div key={colIndex} className="sp-column">
            {columnCards}
          </div>
        ))}
      </div>
    );
  } else if (panelDrag && panelDrag.slot !== null) {
    const { source, slot, height, color } = panelDrag;
    cards.splice(slot > source ? slot + 1 : slot, 0,
      <div key="panel-slot" className="panel-drop-indicator" aria-hidden="true"
        style={{ height }} data-ws-color={color} />
    );
  }

  const toolbarButtons: Record<ToolbarItem, React.ReactNode> = {
    search: (
      <div className="sp-search-bar" data-toolbar-key="search" title={tr("搜索标签页、链接、标签或工作区 (⌘K)")}>
        <Search data-hover-icon="search" size={13} className="sp-search-icon" />
        <input
          ref={searchInputRef}
          autoFocus={temporarySearch}
          onBlur={() => {
            if (temporarySearch && !searchQuery.trim()) setTemporarySearch(false);
          }}
          className="sp-search-input"
          placeholder={tr("搜索…")}
          value={searchQuery}
          onChange={e => {
            if (!isSearching && e.target.value.trim() && !demoMode && !staticState) trackUiEvent('search_started');
            setSearchQuery(e.target.value);
            if (e.target.value.trim()) recordToolbar('search');
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              if (searchQuery) {
                setSearchQuery('');
              } else {
                e.currentTarget.blur();
              }
            } else if (e.key === 'Enter') {
              handleSearchEnter();
            }
          }}
        />
        {searchQuery && (
          <button
            className="sp-search-clear"
            title={tr("清空搜索")}
            onClick={() => {
              setSearchQuery('');
              searchInputRef.current?.focus();
            }}
          >
            <X size={13} />
          </button>
        )}
      </div>
    ),
    undo: (
      <button
        data-toolbar-key="undo"
        className="icon-btn"
        aria-label={state?.history?.undoLabel ? tr("撤回：{0}", tr(state.history.undoLabel)) : tr("撤回")}
        title={state?.history?.undoLabel ? tr("撤回：{0} (⌘Z / Ctrl+Z)", tr(state.history.undoLabel)) : tr("暂无可撤回的操作")}
        disabled={!state?.history?.undoLabel || state.history.busy || historyPending}
        onClick={() => void handleHistory('UNDO', true)}
      ><Undo2 data-hover-icon="undo" size={15} /></button>
    ),
    redo: (
      <button
        data-toolbar-key="redo"
        className="icon-btn"
        aria-label={state?.history?.redoLabel ? tr("重做：{0}", tr(state.history.redoLabel)) : tr("重做")}
        title={state?.history?.redoLabel ? tr("重做：{0} (⌘⇧Z / Ctrl+Shift+Z)", tr(state.history.redoLabel)) : tr("暂无可重做的操作")}
        disabled={!state?.history?.redoLabel || state.history.busy || historyPending}
        onClick={() => void handleHistory('REDO', true)}
      ><Redo2 data-hover-icon="redo" size={15} /></button>
    ),
    collapse: (
      <button
        data-toolbar-key="collapse"
        className="icon-btn"
        title={hasExpandedSections ? tr("全部折叠工作区") : expandTitle}
        onClick={handleToggleCollapseAll}
      >
        {hasExpandedSections ? <ChevronsDownUp data-hover-icon="collapse" size={15} /> : <ChevronsUpDown data-hover-icon="expand" size={15} />}
      </button>
    ),
    playing: (
      <PlayingTabsButton tabs={state?.tabs} currentWindowId={currentWindowId} presence={playingPresence} onShowToast={showToast}
        caption={tab => {
          const workspace = tab.workspaceId ? state?.workspaces.find(ws => ws.id === tab.workspaceId)?.name
            : state && defaultWorkspace(state, tab.windowId).name;
          return [windowLabelMap.get(tab.windowId), workspace].filter(Boolean).join(' · ');
        }}
        onSuccess={() => recordToolbar('playing')} />
    ),
    locate: (
      <button
        data-toolbar-key="locate"
        className="icon-btn"
        title={tr("定位当前标签所在工作区")}
        onClick={handleLocate}
      >
        <LocateFixed data-hover-icon="locate" size={15} />
      </button>
    ),
    recent: (
      <RecentTabsButton
        onSuccess={() => recordToolbar('recent')}
        ungroupedName={state && currentWindowId !== null ? ungroupedTitle(defaultWorkspace(state, currentWindowId).name) : ungroupedName}
        recentTabIds={currentWindowId === null ? undefined : state?.recentReturnTabs?.[currentWindowId]}
        tabs={state?.tabs}
        workspaces={state?.workspaces}
        currentWindowId={currentWindowId}
        onShowToast={showToast}
      />
    ),
    add: (
      <div className="sp-add-wrap" ref={addMenuRef} data-toolbar-key="add">
        <button
          className={`icon-btn ${showAddMenu ? 'is-active' : ''}`}
          title={tr("新建标签页、工作区或小组件")}
          onClick={() => {
            if (!showAddMenu) recordToolbar('add');
            setAddMenuOpen(v => !v);
          }}
        >
          <Plus data-hover-icon="add" size={16} />
        </button>
        {addMenuPresence.mounted && (
          <div className="popover-menu sp-add-menu" data-presence={addMenuPresence.state}>
            <button className="popover-item" onClick={() => void handleCreateTab(null)}>
              <Plus size={13} />
              <span>{tr("新建标签页")}</span>
            </button>
            <button className="popover-item" data-create="workspace" onClick={handleCreateWorkspace}>
              <FolderPlus size={13} />
              <span>{tr("新建工作区")}</span>
            </button>
            <div className="popover-divider" />
            <div className="popover-section-label">{tr("小组件")}</div>
            {WIDGET_CATALOG.map((item) => (
              <button
                key={item.type}
                data-create={item.type}
                className="popover-item"
                onClick={() => handleCreateWidget(item.type)}
              >
                {item.type === 'quickLinks' ? <Link2 size={13} /> : <PersonStanding size={13} />}
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    ),
  };

  return (
    <div
      style={{
        '--tree-open-ease': motionEasing(curves, 'treeExpand'),
        '--tree-close-ease': motionEasing(curves, 'treeCollapse'),
        '--ws-open-ease': motionEasing(curves, 'workspaceExpand', 'var(--ease-out)'),
        '--ws-close-ease': motionEasing(curves, 'workspaceCollapse', 'var(--ease-out)'),
      } as React.CSSProperties}
      className={`sp-shell ${embedded ? 'is-embedded' : ''}`}
      onPointerDown={handlePointerDown}
      onClickCapture={e => {
        if (!suppressDragClick.current || e.detail === 0) return;
        suppressDragClick.current = false;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <header className="sp-header">
        {currentWindowId !== null && state && !demoMode && !staticState && !isMockRuntimeActive() &&
          <QuestGuide windowId={currentWindowId} />}
        <div className="sp-header-row" ref={toolbarLayoutRef}>
          <div className="sp-actions" {...iconHover} style={toolbarLayout(actions, searchWidth)}>
            {actions.map(key => <React.Fragment key={key}>{toolbarButtons[key]}</React.Fragment>)}
          </div>
        </div>

      </header>

      {currentWindowId !== null && state && !embedded && !demoMode && !staticState && !isMockRuntimeActive() &&
        <PositionGuide key={currentWindowId} windowId={currentWindowId} />}

      <div
        className="sp-body-row"
        style={{
          '--origin-rail-opacity': String(
            clampPercent(state?.settings.originRailOpacity, DEFAULT_ORIGIN_RAIL_OPACITY) / 100
          ),
          '--visit-trail-opacity': String(
            clampPercent(state?.settings.visitTrailOpacity, DEFAULT_VISIT_TRAIL_OPACITY) / 100
          ),
        } as React.CSSProperties}
      >
        <main className="sp-content" {...iconHover} ref={contentRef} data-columns={panelColumns}>
          {!staticState && <StorageNotice />}
          {loadFailed ? (
            <div className="ws-empty ws-empty-illustrated" role="alert">
              <EmptyIllustration variant="failure" size={108} />
              <p className="ws-empty-title">{tr("工作区加载失败")}</p>
              <button type="button" className="btn-secondary" onClick={() => retryLoad(n => n + 1)}>{tr("重新加载")}</button>
            </div>
          ) : !state && <div className="ws-empty" role="status">{tr("正在加载工作区…")}</div>}
        {!isSearching && state && panelItems.length === 0 && (
          <div className="ws-empty ws-empty-illustrated">
            <EmptyIllustration variant="noContent" size={112} />
            <p className="ws-empty-title">{tr("暂无工作区")}</p>
            <p className="ws-empty-hint">{tr("点右上角「+」新建，或拖入标签页")}</p>
          </div>
        )}

        {state && isSearching && panelItems.length === 0 && (
          <div className="ws-empty ws-empty-illustrated">
            <EmptyIllustration variant="noResult" size={112} />
            <p className="ws-empty-title">{tr("未找到「{0}」", searchQuery.trim())}</p>
          </div>
        )}

        {state && isSearching && !demoMode && !staticState && !isMockRuntimeActive() && (
          <AiSemanticSearch
            query={searchQuery}
            enabled={state.settings.aiSemanticSearch === true}
            hasAi={hasAiKey}
            aiDisabled={aiDisabled}
            hasLocalResults={panelItems.length > 0}
            onSelectTab={(match) => {
              if (match.tabId === undefined) return;
              trackUiEvent('search_result_selected', { via: 'semantic', kind: 'tab' });
              void sendMessage({ type: 'ACTIVATE_TAB', tabId: match.tabId });
              setSearchQuery('');
            }}
            onSelectTodo={(match) => {
              if (!match.workspaceId) return;
              trackUiEvent('search_result_selected', { via: 'semantic', kind: 'todo' });
              void sendMessage({
                type: 'UPDATE_WORKSPACE',
                workspaceId: match.workspaceId,
                patch: { collapsed: false, activeTab: 'todos' },
              });
              setSearchQuery('');
            }}
            onOpenSnapshot={(match) => {
              if (!match.url) return;
              trackUiEvent('search_result_selected', { via: 'semantic', kind: 'snapshot' });
              void sendMessage<{ ok: boolean; error?: string }>({
                type: 'OPEN_SNAPSHOT_URL',
                url: match.url,
                windowId: currentWindowId ?? undefined,
              }).then((res) => {
                if (res?.ok) {
                  showToast(tr("已从快照重新打开网页"));
                  setSearchQuery('');
                } else {
                  showToast(res?.error || tr("打开网页失败"));
                }
              });
            }}
            onOpenAiSettings={() => openExtensionPage(aiSettingsUrl)}
          />
        )}

          <AiPlanning state={state} setup={setup} settings={() => openExtensionPage(aiSettingsUrl)} toast={showToast}>
            <MotionCurveContext.Provider value={curves}>
              <TreeColorContext.Provider value={treeColors}>{panelContent}</TreeColorContext.Provider>
            </MotionCurveContext.Provider>
          </AiPlanning>
        </main>

        {recentVisits.length > 0 && panelColumns === 1 && (
          <VisitTrail contentRef={contentRef} visits={recentVisits} onReveal={revealVisit} />
        )}
        <QuickDropDock
          ungroupedName={ungroupedName}
          draggedTab={
            quickDropVisible ? draggedTab :
              demoMode && demoQuickDropTabId ? state?.tabs[demoQuickDropTabId] ?? null : null
          }
          targets={quickDropTargets}
          tabCountsByWorkspace={tabCountsByWorkspace}
          onDropToWorkspace={handleQuickDropToWorkspace}
          onDropToUngrouped={handleQuickDropToUngrouped}
          onDropToNewWorkspace={handleQuickDropToNewWorkspace}
          onDragCleanup={clearTabDrag}
        />
      </div>

      {!aiDisabled && <TitleProgress view={titleView} run={runTitle} error={titleError} hasKey={hasAiKey}
        settings={() => {
          if (!hasAiKey && setup) void setup(tr("返回原网页"), () => showToast(tr("AI 已连接")));
          else openExtensionPage(hasAiKey ? 'options.html#ai-titles' : 'options.html#ai-organize');
        }} />}
      <footer className="sp-footer" {...iconHover}>
        {!demoMode && state && !staticState && !isMockRuntimeActive() && <QuestShortcut state={state} />}
        {!demoMode && (
          <button type="button" className="sp-footer-btn sp-feedback" aria-label={tr("反馈问题")} title={tr("反馈问题")}
            onClick={() => openExtensionPage('options.html#feedback')}>
            <MessageSquarePlus data-hover-icon="feedback" size={14} aria-hidden="true" />
            <span>{tr("反馈问题")}</span>
          </button>
        )}
        <button type="button" className="sp-footer-btn sp-settings" title={tr("设置")} aria-label={tr("设置")}
          data-toolbar-key="settings" onClick={() => openExtensionPage('options.html')}>
          <Settings data-hover-icon="settings" size={14} aria-hidden="true" />
          <span>{tr("设置")}</span>
        </button>
      </footer>
      {toastPresence.mounted && (
        <div className="sp-toast" role="status" data-presence={toastPresence.state}>
          {toast ?? lastToastRef.current}
        </div>
      )}
    </div>
  );
};

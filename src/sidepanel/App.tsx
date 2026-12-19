import { usePanelSetup } from '../shared/aiSetup';
import { completeQuest, type ToolbarQuest } from '../shared/quests';
import { QuestGuide } from './components/QuestGuide';
import { QuestShortcut } from './components/QuestShortcut';
import { AiPlanning } from './components/AiPlanning';
import { expansionLimit, ungroupedKey } from '../shared/workspaceExpansion';
import { DEFAULT_SEARCH_WIDTH, toolbarItems, toolbarLayout, type ToolbarItem } from '../shared/toolbar';
import { StorageNotice } from '../shared/StorageNotice';
import { positionLockedTabIds } from '../shared/tabProtection';
import React, { useEffect, useMemo, useRef, useState } from 'react';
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
import { WorkspacePanel } from './components/WorkspacePanel';
import { useFlipList, usePresence } from '../shared/motion';
import { failureCode, logEvent } from '../shared/diagnostics';
import { fetchAppState, isMockRuntimeActive, sendMessage, subscribeEvents } from '../shared/runtime';
import { getEffectiveTag } from '../shared/tagEngine';
import type { SmartOrganizeGroup } from '../shared/smartOrganize';
import { SmartOrganizeDialog } from './components/SmartOrganizeDialog';
import { EmptyIllustration } from '../shared/EmptyIllustration';
import { applyTheme } from '../shared/theme';
import { buildUngroupedRows } from '../shared/ungroupedDividers';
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
import { QuickDropDock, type QuickDropTarget } from './components/QuickDropDock';
import { PlayingTabsButton } from './components/PlayingTabsButton';
import { RecentTabsButton } from './components/RecentTabsButton';
import { QuickLinksWidget } from './components/QuickLinksWidget';
import { displayTitles, pageIdentity, type TitleView } from '../shared/tabTitles';
import { useAiTitles, titleCommand } from '../shared/useAiTitles';
import { TitleProgress } from './components/TitleProgress';
import {
  clampPercent,
  DEFAULT_ORIGIN_RAIL_OPACITY,
  DEFAULT_TREE_COLORS,
  DEFAULT_VISIT_TRAIL_OPACITY,
  indexTreeRoots,
} from '../shared/treeColors';
import { TreeColorContext } from './components/TreeColorPicker';
import { descendantCounts, realTabCount, searchTree } from '../shared/virtualTabs';
import { addVirtualTab } from './components/VirtualTabEditor';
import { TabTree } from './components/TabTree';
import { WorkspaceCard } from './components/WorkspaceCard';
import { UngroupedHeader } from './components/UngroupedHeader';
import { beginPanelPointerDrag, type PanelDrag } from './panelPointerDrag';
import { beginTabPointerDrag, tabWindowBounds } from './tabPointerDrag';
import { recentVisitsForWindow, type RecentVisit } from './recentVisits';
import { VisitTrail } from './components/VisitTrail';
import './sidepanel.css';

function toChineseNumeral(n: number): string {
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
  const positionLocks = positionLockedTabIds(state?.tabs ?? {});
  const [currentWindowId, setCurrentWindowId] = useState<number | null>(previewWindowId ?? null);
  const [isIncognitoWindow, setIsIncognitoWindow] = useState(false);
  const [viewScope, setViewScope] = useState<'current' | number>('current');
  const [dragOverWindowId, setDragOverWindowId] = useState<number | null>(null);
  const [locatedTabId, setLocatedTabId] = useState<number | null>(null);
  const [locatedWorkspaceId, setLocatedWorkspaceId] = useState<string | null>(null);
  const [absorbedWorkspaceIds, setAbsorbedWorkspaceIds] = useState<Set<string>>(() => new Set());
  const absorbTimersRef = useRef<Map<string, number>>(new Map());
  const contentRef = useRef<HTMLElement>(null);
  const prevScopeRef = useRef<string>('current');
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
  useFlipList(toolbarLayoutRef, toolbarSignature, {
    itemSelector: '.sp-actions > [data-toolbar-key]',
    keyAttr: 'toolbarKey',
    duration: 200,
    resetOnResize: true,
  });
  const [smartPlan, setSmartPlan] = useState<SmartOrganizeGroup[] | null>(null);
  const [smartBusy, setSmartBusy] = useState(false);
  const smartLock = useRef(false);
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
  const locateTimerRef = useRef<number | null>(null);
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
    void completeQuest(id).catch(() => showToast('新手任务进度未能保存，请重试'));
  };

  const handleHistory = async (type: 'UNDO' | 'REDO', fromToolbar = false) => {
    if (historyLock.current || state?.history?.busy) return;
    const label = type === 'UNDO' ? state?.history?.undoLabel : state?.history?.redoLabel;
    if (!label) return;
    historyLock.current = true;
    setHistoryPending(true);
    try {
      const result = await sendMessage<{ ok: boolean; label?: string; error?: string; reopened?: number; skipped?: number; changed?: boolean }>({ type });
      if (!result?.ok) showToast(result?.error || '恢复未完成，请重试');
      else if (!result.changed) showToast('相关标签已变化，已跳过失效的记录');
      else {
        if (fromToolbar) recordToolbar(type === 'UNDO' ? 'undo' : 'redo');
        showToast(`${type === 'UNDO' ? '已撤回' : '已重做'}：${result.label}${result.reopened ? '（部分页面已重新打开）' : ''}${result.skipped ? '（已保留浏览器中的后续修改）' : ''}`);
      }
    } catch {
      showToast('恢复未完成，请重试');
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

  const showToast = (text: string) => {
    setToast(text);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  };

  const panelSetup = usePanelSetup(showToast);
  const setup = demoMode || onOpenPage || isMockRuntimeActive() ? undefined : panelSetup;

  const triggerLocateEffect = (
    tabId: number,
    workspaceId: string | null,
    toastText?: string
  ) => {
    setLocatedTabId(tabId);
    setLocatedWorkspaceId(workspaceId);
    if (toastText) showToast(toastText);

    window.setTimeout(() => {
      const el = document.getElementById(`tab-row-${tabId}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 80);

    if (locateTimerRef.current) window.clearTimeout(locateTimerRef.current);
    locateTimerRef.current = window.setTimeout(() => {
      setLocatedTabId(null);
      setLocatedWorkspaceId(null);
    }, 2200);
  };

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
        triggerLocateEffect(evt.tabId, evt.workspaceId, evt.toast);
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
            ? `${evt.widgetName}：已超时 ${evt.overdueMinutes} 分钟，该起身活动了`
            : `${evt.widgetName}：时间到了，起来活动一下吧`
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
            if (!result?.ok) showToast(result?.error || '无法将标签页移到新窗口，请重试');
          })
          .catch(() => showToast('无法将标签页移到新窗口，请重试'));
      },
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
      list.push({ ...currentWin, label: '当前窗口', isCurrent: true });
      labelMap.set(currentWin.windowId, '当前窗口');
    }
    others.forEach((w, idx) => {
      const label = `窗口${toChineseNumeral(idx + 2)}`;
      list.push({ ...w, label, isCurrent: false });
      labelMap.set(w.windowId, label);
    });

    return { orderedWindows: list, windowLabelMap: labelMap };
  }, [state?.windows, currentWindowId]);

  const isMultiWindow = orderedWindows.length >= 2;

  useEffect(() => {
    if (!isMultiWindow && viewScope !== 'current') {
      setViewScope('current');
      return;
    }
    if (
      typeof viewScope === 'number' &&
      !orderedWindows.some((w) => w.windowId === viewScope)
    ) {
      setViewScope('current');
    }
  }, [isMultiWindow, orderedWindows, viewScope]);

  const viewedWindowId: number | null = useMemo(() => {
    if (currentWindowId === null) return null;
    if (viewScope === 'current') return currentWindowId;
    return viewScope;
  }, [currentWindowId, viewScope]);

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
  const hasAiKey = Boolean(state?.settings.deepseekApiKey?.trim());
  const titles = useMemo(() => state ? displayTitles(Object.values(state.tabs), titleView) : undefined, [state, titleView]);
  const treeColors = useMemo(() => ({
    settings: { ...DEFAULT_TREE_COLORS, ...state?.settings.treeColors },
    originRailEnabled: state?.settings.originRailEnabled !== false,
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

  const ungroupedName = state?.settings.ungroupedAppearance?.name || '未分组';
  const ungroupedColor = state?.settings.ungroupedAppearance?.color ?? 'blue';
  const scopedUngroupedTabs = useMemo(() => {
    if (isSearching) {
      const matched = ungroupedName.toLowerCase().includes(normalizedQuery)
        ? ungroupedTabs : searchTree(ungroupedTabs, (t) => matchesTabQuery(t, normalizedQuery, titleView));
      if (currentWindowId !== null && isMultiWindow) {
        return [...matched].sort((a, b) => {
          const aRank = a.windowId === currentWindowId ? 0 : 1;
          const bRank = b.windowId === currentWindowId ? 0 : 1;
          return aRank - bRank;
        });
      }
      return matched;
    }
    if (viewedWindowId !== null) {
      return ungroupedTabs.filter((t) => t.windowId === viewedWindowId);
    }
    return ungroupedTabs;
  }, [titleView, ungroupedTabs, ungroupedName, isSearching, normalizedQuery, viewedWindowId, currentWindowId, isMultiWindow]);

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
      }
    | { kind: 'ungrouped' };

  const panelItems = useMemo<RenderPanelItem[]>(() => {
    if (!state) return [];
    const wsById = new Map(state.workspaces.map((ws) => [ws.id, ws]));
    const widgetById = new Map((state.widgets ?? []).map((w) => [w.id, w]));
    const order = normalizePanelOrder(state.panelOrder, state.workspaces, state.widgets ?? []);

    const result: RenderPanelItem[] = [];
    for (const ref of order) {
      if (ref.kind === 'workspace') {
        const ws = wsById.get(ref.id);
        if (!ws) continue;
        if (!isSearching && viewedWindowId !== null && ws.windowId !== null && ws.windowId !== viewedWindowId) {
          continue;
        }
        const allWsTabs = tabsByWorkspace.get(ws.id) ?? [];
        if (!isSearching) {
          result.push({
            kind: 'workspace',
            ws,
            tabs: allWsTabs,
            totalCount: realTabCount(allWsTabs),
          });
        } else {
          const nameMatched = ws.name.toLowerCase().includes(normalizedQuery);
          const matchedTabs = nameMatched
            ? allWsTabs
            : searchTree(allWsTabs, (t) => matchesTabQuery(t, normalizedQuery, titleView));
          const todoMatched = ws.todosEnabled !== false && ws.todos.some((td) =>
            td.title.toLowerCase().includes(normalizedQuery)
          );
          if (nameMatched || matchedTabs.length > 0 || todoMatched) {
            result.push({
              kind: 'workspace',
              ws,
              tabs: matchedTabs,
              totalCount: realTabCount(allWsTabs),
              forceActiveTab: matchedTabs.length === 0 && todoMatched ? 'todos' : 'tree',
            });
          }
        }
      } else if (ref.kind === 'ungrouped') {
        if (!isSearching || scopedUngroupedTabs.length > 0) result.push({ kind: 'ungrouped' });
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

    // In search mode, prioritize current window workspaces over other windows
    if (isSearching && currentWindowId !== null && isMultiWindow) {
      result.sort((a, b) => {
        const aRank =
          a.kind !== 'workspace' ? 0 : a.ws.windowId === currentWindowId ? 0 : 1;
        const bRank =
          b.kind !== 'workspace' ? 0 : b.ws.windowId === currentWindowId ? 0 : 1;
        return aRank - bRank;
      });
    }

    return result;
  }, [titleView, state, tabsByWorkspace, scopedUngroupedTabs.length, isSearching, normalizedQuery, viewedWindowId, currentWindowId, isMultiWindow]);

  const visibleWorkspaces = useMemo(() => {
    const allWs = state?.workspaces ?? [];
    if (viewedWindowId === null) return allWs;
    return allWs.filter((ws) => ws.windowId === null || ws.windowId === viewedWindowId);
  }, [state?.workspaces, viewedWindowId]);

  const quickDropTargets = useMemo(() => {
    if (!state) return [];
    const targetWinId = viewedWindowId ?? currentWindowId;
    const wsById = new Map(state.workspaces.map(ws => [ws.id, ws]));
    return normalizePanelOrder(state.panelOrder, state.workspaces, state.widgets ?? []).flatMap<QuickDropTarget>(ref => {
      if (ref.kind === 'ungrouped') return [{ kind: 'ungrouped' as const }];
      const ws = ref.kind === 'workspace' ? wsById.get(ref.id) : undefined;
      if (!ws || (targetWinId !== null && ws.windowId !== null && ws.windowId !== targetWinId)) return [];
      return [{ kind: 'workspace' as const, workspace: ws }];
    });
  }, [state, viewedWindowId, currentWindowId]);

  const currentUngroupedKey = viewedWindowId !== null ? String(viewedWindowId) : 'default';

  const ungroupedWindowId = viewedWindowId ?? state?.expansionWindowIds?.[0];
  const ungroupedCollapsed = ungroupedWindowId !== undefined &&
    !state?.expandedWorkspaceIds?.includes(ungroupedKey(ungroupedWindowId));
  const recentVisits = useMemo(
    () => recentVisitsForWindow(state, viewedWindowId, isSearching, ungroupedCollapsed),
    [state, viewedWindowId, isSearching, ungroupedCollapsed]
  );

  const revealVisit = async ({ tab, collapsedParents }: RecentVisit) => {
    const ws = state?.workspaces.find(w => w.id === tab.workspaceId);
    if (ws && (ws.collapsed || ws.activeTab !== 'tree') && !isSearching) {
      await sendMessage({ type: 'UPDATE_WORKSPACE', workspaceId: ws.id, patch: { collapsed: false, activeTab: 'tree' } });
    }
    if (tab.workspaceId === null && ungroupedCollapsed && !isSearching) {
      await sendMessage({ type: 'SET_UNGROUPED_COLLAPSED', windowId: tab.windowId, collapsed: false });
    }
    for (const tabId of collapsedParents) {
      await sendMessage({ type: 'TOGGLE_TAB_COLLAPSE', tabId });
    }
    triggerLocateEffect(tab.tabId, tab.workspaceId);
  };

  const currentScopeKey = String(viewScope);
  const scopeJustChanged = prevScopeRef.current !== currentScopeKey;
  useEffect(() => {
    prevScopeRef.current = currentScopeKey;
  }, [currentScopeKey]);

  // Anti-noise: mute FLIP & arrival flash while searching, switching window scope, or rendering static promo snapshots.
  const motionEnabled = !isSearching && !scopeJustChanged && !staticState;

  const panelFlipSignature = useMemo(() => {
    const ids = panelItems.map((entry) =>
      entry.kind === 'ungrouped' ? `ungrouped:${currentUngroupedKey}` :
        entry.kind === 'widget' ? `widget:${entry.widget.id}` : `ws:${entry.ws.id}`
    );
    return ids.join('|');
  }, [panelItems, currentUngroupedKey]);

  // Stop applying the old indexes as soon as the updated order arrives.
  const panelDrag = panelPreview?.order === panelFlipSignature ? panelPreview : null;
  const dragSignature = panelDrag ? `:${panelDrag.source}:${panelDrag.slot}` : '';
  const measurePanelLayout = useFlipList(contentRef, panelFlipSignature + dragSignature, {
    itemSelector: ':scope > [data-flip-key]:not(.is-dragging-ws)',
    enabled: motionEnabled,
    maxAnimatedItems: panelDrag ? Infinity : 16,
    duration: panelDrag ? 200 : 230,
    exitAnimation: !panelDrag,
  });

  const hasUngrouped = ungroupedWindowId !== undefined || scopedUngroupedTabs.length > 0;
  const hasExpandedSections = visibleWorkspaces.some(ws => !ws.collapsed) || (hasUngrouped && !ungroupedCollapsed);
  const maxExpanded = state ? expansionLimit(state.settings) : Infinity;
  const expandTitle = visibleWorkspaces.length + Number(hasUngrouped) > maxExpanded
    ? `展开最后 ${maxExpanded} 个工作区` : '全部展开工作区';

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
    const firstTab = firstWorkspace?.tabs[0] ?? scopedUngroupedTabs[0];
    if (firstTab) {
      sendMessage({ type: 'ACTIVATE_TAB', tabId: firstTab.tabId });
    }
  };

  const handleCreateTab = async (workspaceId: string | null, targetWindowId = effectiveActionWindowId) => {
    if (workspaceId === null) {
      setAddMenuOpen(false);
      setSearchQuery('');
    }
    try {
      const result = await sendMessage<{ ok: boolean; tabId?: number; error?: string }>({
        type: 'CREATE_WORKSPACE_TAB', workspaceId, windowId: targetWindowId,
      });
      if (!result?.ok || result.tabId === undefined) {
        showToast(result?.error || '新建标签页失败，请重试');
        return;
      }
      if (workspaceId !== null) {
        setSearchQuery('');
        if (targetWindowId !== undefined && targetWindowId !== viewedWindowId) {
          setViewScope(targetWindowId === currentWindowId ? 'current' : targetWindowId);
        }
      }
      // State broadcasts can arrive after the message response; wait for the row.
      setPendingCreatedTabId(result.tabId);
    } catch {
      showToast('新建标签页失败，请重试');
    }
  };

  const handleLocate = async () => {
    if (viewScope !== 'current') {
      setViewScope('current');
    }
    const res = await sendMessage<{ ok: boolean; tabId?: number; workspaceId?: string | null }>({
      type: 'LOCATE_ACTIVE_TAB',
      windowId: currentWindowId ?? undefined,
    });
    if (res?.ok && res.tabId !== undefined) {
      triggerLocateEffect(res.tabId, res.workspaceId ?? null);
      recordToolbar('locate');
    }
  };

  const runSmartOrganize = async (action: () => Promise<void>) => {
    if (smartLock.current) return;
    smartLock.current = true;
    setSmartBusy(true);
    try {
      await action();
    } catch {
      showToast('整理未完成，请检查标签后重试');
    } finally {
      smartLock.current = false;
      setSmartBusy(false);
    }
  };

  const previewSmartOrganize = (windowId = effectiveActionWindowId) =>
    runSmartOrganize(async () => {
      const preview = await sendMessage<{ ok: boolean; plan: SmartOrganizeGroup[] }>({ type: 'PREVIEW_SMART_ORGANIZE', windowId });
      if (!preview?.ok) throw new Error('plan failed');
      if (!preview.plan.length) {
        showToast('未发现可按规则归组的未分组标签');
        return;
      }
      setSmartPlan(preview.plan);
    });

  const confirmSmartOrganize = () =>
    runSmartOrganize(async () => {
      if (!smartPlan) return;
      setSmartPlan(null);
      const existingWsIds = new Set((state?.workspaces ?? []).map((w) => w.id));
      const res = await sendMessage<{ ok: boolean; created?: number; stale?: boolean }>({
        type: 'SMART_ORGANIZE_UNGROUPED', windowId: smartPlan[0].windowId, plan: smartPlan,
      });
      if (res?.stale) {
        showToast('标签或规则已变化，请再次点击智能整理');
      } else if (res?.ok) {
        showToast(`已创建 ${res.created ?? 0} 个工作区并移入标签`);
        fetchAppState()
          .then((fresh) => {
            const addedIds = fresh.workspaces
              .filter((w) => !existingWsIds.has(w.id))
              .map((w) => w.id);
            triggerWorkspaceAbsorb(addedIds);
          })
          .catch(() => {});
      } else {
        showToast('整理未完成，请检查标签后重试');
      }
    });

  const handleMoveWorkspaceToCurrentWindow = async (ws: Workspace) => {
    if (currentWindowId === null) return;
    const res = await sendMessage<{ ok: boolean; error?: string }>({
      type: 'MOVE_WORKSPACE_TO_WINDOW',
      workspaceId: ws.id,
      targetWindowId: currentWindowId,
    });
    if (res?.ok) {
      showToast(`已将「${ws.name}」移至当前窗口`);
    } else {
      showToast(res?.error || '移动未完成，请重试');
    }
  };

  const handleDropTabOnWindowPill = async (targetWindowId: number, label: string, tabId: number) => {
    const res = await sendMessage<{ ok: boolean }>({
      type: 'MOVE_TAB',
      tabId,
      targetWorkspaceId: null,
      targetParentTabId: null,
      targetWindowId,
    });
    if (res?.ok) {
      showToast(`已移至「${label}」`);
    }
  };

  const openExtensionPage = (path: string) => {
    if (onOpenPage) return onOpenPage(path);
    if (demoMode) {
      showToast('演示模式：设置页入口');
      return;
    }
    void chrome.tabs.create({ url: chrome.runtime.getURL(path) }).then(() => {
      if (path === 'options.html') recordToolbar('settings');
    }).catch(() => showToast('无法打开设置页，请重试'));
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
      showToast(`已移入「${workspace.name}」`);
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
      showToast(`已移出到「${ungroupedName}」`);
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
    showToast(`已新建「${created.workspace.name}」并移入`);
  };

  const handleDropPanelItem = async (source: number, slot: number | null) => {
    const refs = panelItems.map<PanelItemRef>(entry => {
      if (entry.kind === 'ungrouped') return { kind: 'ungrouped', id: 'ungrouped' };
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
      if (!result?.ok) showToast('排序失败，请重试');
    } catch {
      showToast('排序失败，请重试');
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
        showToast(result?.error || '新建工作区失败，请重试');
        return;
      }
      setSearchQuery('');
      setPendingCreatedTabId(result.tabId);
    } catch {
      showToast('新建工作区失败，请重试');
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
        positionLocks={positionLocks}
        key={`ws-${entry.ws.id}`}
        workspace={entry.ws}
        tabs={entry.tabs}
        totalTabCount={isSearching ? entry.totalCount : undefined}
        currentWindowId={currentWindowId}
        windowBadge={wsBadge}
        windowLabelMap={windowLabelMap}
        showTabWindowBadges={false}
        locatedTabId={locatedTabId}
        locatedWorkspaceId={locatedWorkspaceId}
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
        onCreateTab={() => void handleCreateTab(entry.ws.id, entry.ws.windowId ?? undefined)}
        onShowToast={showToast}
      />
    );
  };

  const renderUngroupedSection = (
    tabs: TabNode[],
    totalUngroupedCount: number,
    targetWindowId: number | undefined,
    winKey: string,
    isDraggingSelf: boolean,
    showTabBadges = false
  ) => {
    if (tabs.length === 0 && targetWindowId === undefined) return null;
    const count = realTabCount(tabs);
    const collapsed = ungroupedCollapsed;
    const windowId = targetWindowId ?? (tabs.every(tab => tab.windowId === tabs[0].windowId) ? tabs[0].windowId : undefined);
    return (
      <section
        key={`ungrouped-${winKey}`}
        id={winKey === currentUngroupedKey ? 'ungrouped-card' : `ungrouped-card-${winKey}`}
        data-flip-key={`ungrouped:${winKey}`}
        className={[
          'ungrouped-card',
          isDraggingSelf ? 'is-dragging-ws' : '',
        ].filter(Boolean).join(' ')}
        data-ws-color={ungroupedColor}
        onDragOver={(e) => {
          if (draggedTabId !== null) e.preventDefault();
        }}
        onDrop={(e) => {
          e.preventDefault();
          const raw = e.dataTransfer.getData('text/plain');
          const sourceId = Number(raw) || draggedTabId;
          if (sourceId) {
            sendMessage({
              type: 'MOVE_TAB',
              tabId: sourceId,
              targetWorkspaceId: null,
              targetParentTabId: null,
              targetWindowId,
            });
          }
          clearTabDrag();
        }}
      >
        <div
          className={`ungrouped-header ${!isSearching ? 'is-draggable' : ''}`}
          draggable={!isSearching}
          title={!isSearching ? '拖动标题调整未分组位置' : undefined}
          onDragStart={e => e.preventDefault()}
        >
          <UngroupedHeader
            name={ungroupedName}
            color={ungroupedColor}
            count={isSearching && count !== totalUngroupedCount
              ? `${count}/${totalUngroupedCount}` : String(count)}
            collapsed={!isSearching && collapsed}
            searching={isSearching}
            windowId={windowId}
            windowLabel={isMultiWindow && windowId !== undefined ? windowLabelMap.get(windowId) : undefined}
            smartBusy={smartBusy}
            onToggle={() => {
              if (windowId !== undefined && !isSearching) {
                void sendMessage({ type: 'SET_UNGROUPED_COLLAPSED', windowId, collapsed: !collapsed });
              }
            }}
            onAddVirtual={() => {
              if (windowId === undefined) return;
              void addVirtualTab({ workspaceId: null, windowId }, showToast);
            }}
            onCreate={() => void handleCreateTab(null, targetWindowId)}
            onSmart={() => previewSmartOrganize(targetWindowId)}
            onShowToast={showToast}
          />
        </div>

        <WorkspacePanel open={isSearching || !collapsed}>
          <div className="ws-body">
            <TabTree
              positionLocks={positionLocks}
              onShowToast={showToast}
              rows={buildUngroupedRows(tabs, isSearching)}
              ungroupedWindowId={isSearching ? undefined : windowId}
              draggedDivider={draggedDivider}
              onDragStartDivider={(workspaceId, dividerId) => setDraggedDivider({ workspaceId, dividerId })}
              onDragEndDivider={() => setDraggedDivider(null)}
              workspaceId={null}
              currentWindowId={currentWindowId}
              windowLabelMap={windowLabelMap}
              showWindowBadge={showTabBadges}
              locatedTabId={locatedTabId}
              draggedTab={draggedTab}
              forceExpanded={isSearching}
              motionEnabled={motionEnabled}
              recentTagEmojis={state?.recentTagEmojis}
              onDragStartTab={startTabDrag}
              onDragEndTab={clearTabDrag}
            />
          </div>
        </WorkspacePanel>
      </section>
    );
  };

  if (isIncognitoWindow) {
    return (
      <div className="sp-shell">
        <div className="sp-incognito-notice">
          <ShieldAlert size={28} />
          <div className="sp-incognito-title">无痕窗口已隔离</div>
          <div className="sp-incognito-desc">
            为保护隐私，TwigDesk 不会在无痕窗口中展示普通窗口的工作区，也不会将无痕浏览标签写入本地记录。
          </div>
        </div>
      </div>
    );
  }

  const cards = panelItems.map((entry, index) => {
    const lifted = index === panelDrag?.source;
    if (entry.kind === 'ungrouped') {
      return renderUngroupedSection(
        scopedUngroupedTabs,
        realTabCount(isSearching ? ungroupedTabs : scopedUngroupedTabs),
        effectiveActionWindowId, currentUngroupedKey, lifted, isSearching && isMultiWindow
      );
    }
    if (entry.kind === 'widget') return renderWidgetItem(entry.widget, lifted);
    return renderWorkspaceItem(entry, lifted, isSearching && isMultiWindow);
  });
  if (panelDrag && panelDrag.slot !== null) {
    const { source, slot, height, color } = panelDrag;
    cards.splice(slot > source ? slot + 1 : slot, 0,
      <div key="panel-slot" className="panel-drop-indicator" aria-hidden="true"
        style={{ height }} data-ws-color={color} />
    );
  }

  const toolbarButtons: Record<ToolbarItem, React.ReactNode> = {
    search: (
      <div className="sp-search-bar" data-toolbar-key="search" title="搜索标签页、链接、标签或工作区 (⌘K)">
        <Search size={13} className="sp-search-icon" />
        <input
          ref={searchInputRef}
          autoFocus={temporarySearch}
          onBlur={() => {
            if (temporarySearch && !searchQuery.trim()) setTemporarySearch(false);
          }}
          className="sp-search-input"
          placeholder="搜索…"
          value={searchQuery}
          onChange={e => {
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
            title="清空搜索"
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
        aria-label={state?.history?.undoLabel ? `撤回：${state.history.undoLabel}` : '撤回'}
        title={state?.history?.undoLabel ? `撤回：${state.history.undoLabel} (⌘Z / Ctrl+Z)` : '暂无可撤回的操作'}
        disabled={!state?.history?.undoLabel || state.history.busy || historyPending}
        onClick={() => void handleHistory('UNDO', true)}
      ><Undo2 size={15} /></button>
    ),
    redo: (
      <button
        data-toolbar-key="redo"
        className="icon-btn"
        aria-label={state?.history?.redoLabel ? `重做：${state.history.redoLabel}` : '重做'}
        title={state?.history?.redoLabel ? `重做：${state.history.redoLabel} (⌘⇧Z / Ctrl+Shift+Z)` : '暂无可重做的操作'}
        disabled={!state?.history?.redoLabel || state.history.busy || historyPending}
        onClick={() => void handleHistory('REDO', true)}
      ><Redo2 size={15} /></button>
    ),
    collapse: (
      <button
        data-toolbar-key="collapse"
        className="icon-btn"
        title={hasExpandedSections ? '全部折叠工作区' : expandTitle}
        onClick={handleToggleCollapseAll}
      >
        {hasExpandedSections ? <ChevronsDownUp size={15} /> : <ChevronsUpDown size={15} />}
      </button>
    ),
    playing: (
      <PlayingTabsButton tabs={state?.tabs} presence={playingPresence} onShowToast={showToast}
        onSuccess={() => recordToolbar('playing')} />
    ),
    locate: (
      <button
        data-toolbar-key="locate"
        className="icon-btn"
        title="定位当前标签所在工作区"
        onClick={handleLocate}
      >
        <LocateFixed size={15} />
      </button>
    ),
    recent: (
      <RecentTabsButton
        onSuccess={() => recordToolbar('recent')}
        ungroupedName={ungroupedName}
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
          title="新建标签页、工作区或小组件"
          onClick={() => {
            if (!showAddMenu) recordToolbar('add');
            setAddMenuOpen(v => !v);
          }}
        >
          <Plus size={16} />
        </button>
        {addMenuPresence.mounted && (
          <div className="popover-menu sp-add-menu" data-presence={addMenuPresence.state}>
            <button className="popover-item" onClick={() => void handleCreateTab(null)}>
              <Plus size={13} />
              <span>新建标签页</span>
            </button>
            <button className="popover-item" data-create="workspace" onClick={handleCreateWorkspace}>
              <FolderPlus size={13} />
              <span>新建工作区</span>
            </button>
            <div className="popover-divider" />
            <div className="popover-section-label">小组件</div>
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
          <div className="sp-actions" style={toolbarLayout(actions, searchWidth)}>
            {actions.map(key => <React.Fragment key={key}>{toolbarButtons[key]}</React.Fragment>)}
          </div>
        </div>

        {isMultiWindow && !isSearching && (
          <div className="sp-window-strip" role="tablist" aria-label="浏览器窗口切换">
            {orderedWindows.map((win) => {
              const isSelected =
                (win.isCurrent && viewScope === 'current') || viewScope === win.windowId;
              const isDropTarget = dragOverWindowId === win.windowId;
              return (
                <button
                  key={win.windowId}
                  role="tab"
                  aria-selected={isSelected}
                  className={[
                    'sp-window-pill',
                    isSelected ? 'is-active' : '',
                    isDropTarget ? 'is-drop-target' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  title={
                    win.activeTabTitle
                      ? `${win.label} · 当前标签：${win.activeTabTitle}`
                      : win.label
                  }
                  onClick={() => setViewScope(win.isCurrent ? 'current' : win.windowId)}
                  onDragOver={(e) => {
                    if (draggedTabId === null) return;
                    e.preventDefault();
                    if (dragOverWindowId !== win.windowId) {
                      setDragOverWindowId(win.windowId);
                    }
                  }}
                  onDragLeave={(e) => {
                    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                    if (dragOverWindowId === win.windowId) {
                      setDragOverWindowId(null);
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const raw = e.dataTransfer.getData('text/plain');
                    const sourceId = Number(raw) || draggedTabId;
                    setDragOverWindowId(null);
                    if (sourceId) {
                      handleDropTabOnWindowPill(win.windowId, win.label, sourceId);
                    }
                    clearTabDrag();
                  }}
                >
                  <span>{win.label}</span>
                  <span className="sp-window-pill-count">{win.tabCount}</span>
                </button>
              );
            })}
          </div>
        )}
      </header>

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
        <main className="sp-content" ref={contentRef}>
          {!staticState && <StorageNotice />}
          {loadFailed ? (
            <div className="ws-empty ws-empty-illustrated" role="alert">
              <EmptyIllustration variant="failure" size={108} />
              <p className="ws-empty-title">工作区加载失败</p>
              <button type="button" className="btn-secondary" onClick={() => retryLoad(n => n + 1)}>重新加载</button>
            </div>
          ) : !state && <div className="ws-empty" role="status">正在加载工作区…</div>}
        {!isSearching && state && panelItems.length === 0 && scopedUngroupedTabs.length === 0 && (
          <div className="ws-empty ws-empty-illustrated">
            <EmptyIllustration variant="noContent" size={112} />
            <p className="ws-empty-title">暂无工作区</p>
            <p className="ws-empty-hint">点右上角「+」新建，或拖入标签页</p>
          </div>
        )}

        {state && isSearching && panelItems.length === 0 && scopedUngroupedTabs.length === 0 && (
          <div className="ws-empty ws-empty-illustrated">
            <EmptyIllustration variant="noResult" size={112} />
            <p className="ws-empty-title">未找到「{searchQuery.trim()}」</p>
          </div>
        )}

          <AiPlanning state={state} setup={setup} settings={() => openExtensionPage('options.html#ai-organize')} toast={showToast}>
            <TreeColorContext.Provider value={treeColors}>{cards}</TreeColorContext.Provider>
          </AiPlanning>
        </main>

        {recentVisits.length > 0 && (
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

      <TitleProgress view={titleView} run={runTitle} error={titleError} hasKey={hasAiKey}
        settings={() => {
          if (!hasAiKey && setup) void setup('返回原网页', () => showToast('AI 已连接'));
          else openExtensionPage(hasAiKey ? 'options.html#ai-titles' : 'options.html#ai-organize');
        }} />
      <footer className="sp-footer">
        {!demoMode && state && !staticState && !isMockRuntimeActive() && <QuestShortcut state={state} />}
        {!demoMode && (
          <button type="button" className="sp-feedback" title="反馈与诊断"
            onClick={() => openExtensionPage('options.html#feedback')}>
            <MessageSquarePlus size={14} />反馈与诊断
          </button>
        )}
        <button type="button" className="icon-btn sp-settings" title="设置" aria-label="设置"
          data-toolbar-key="settings" onClick={() => openExtensionPage('options.html')}>
          <Settings size={15} />
        </button>
      </footer>
      {smartPlan && (
        <SmartOrganizeDialog
          plan={smartPlan}
          tabsById={state?.tabs}
          windowLabel={isMultiWindow ? windowLabelMap.get(smartPlan[0].windowId) : undefined}
          onClose={() => setSmartPlan(null)}
          onConfirm={confirmSmartOrganize}
        />
      )}
      {toastPresence.mounted && (
        <div className="sp-toast" data-presence={toastPresence.state}>
          {toast ?? lastToastRef.current}
        </div>
      )}
    </div>
  );
};

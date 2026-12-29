import { ReviewPlacement } from './ReviewPlacement';
import { tr } from '../../shared/i18n';
import { trackUiEvent } from '../../shared/analytics';
import { AiMenu } from './AiPlanning';
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ChevronRight,
  Copy,
  Globe,
  Loader2,
  MoreHorizontal,
  Pencil,
  Plus,
  Smile,
  SmilePlus,
  Tag,
  X,
} from 'lucide-react';
import { usePresence } from '../../shared/motion';
import { isTrackableUrl } from '../../shared/url';
import { pageIdentity } from '../../shared/tabTitles';
import { sendMessage } from '../../shared/runtime';
import { TabMenuIcon } from '../../shared/TabMenuIcon';
import { TabFavicon } from '../../shared/TabFavicon';
import { getEffectiveTag, ruleDisplayName } from '../../shared/tagEngine';
import { getTagEmojiLabel, isValidTagEmojiId } from '../../shared/tagEmojis';
import { addVirtualTab, VirtualTabEditor } from './VirtualTabEditor';
import { type TreeTabItem, type WorkspaceTreeRow } from '../../shared/tree';
import {
  classifyDropIntent,
  computeIndentStep,
  computeTabDropTarget as resolveTabDropTarget,
  computeTailDropTarget,
  findLastVisibleEntry,
  formatDropLabel,
  isSameDropTarget,
  offsetAtDepth,
  resolveAfterTarget,
  type DragOriginInfo,
  type DropTargetState,
  type TabDropTarget,
} from '../tabDropTarget';
import type { TabNode, TagTone, WorkspaceDivider, WorkspaceRootEntry, WorkspaceTarget } from '../../shared/types';
import { resolveTreeBackgroundOpacity, visibleTreeColor } from '../../shared/treeColors';
import { TreeColorContext, TreeColorPicker } from './TreeColorPicker';
import { TabDetails, copyUrlToClipboard } from './TabDetails';
import { TabPopover } from './TabPopover';
import { TagEmojiIcon, TagEmojiPickerPanel } from './TagEmojiPicker';
import { treeLayoutKey, useTreeRemovalMotion } from './useTreeRemovalMotion';
import { treeMotionDuration } from '../../shared/motion';
import { TreeChildrenPanel, followTreeToggle } from './TreeChildrenPanel';

const TREE_TOGGLE_CENTER = 13.5;
// The workspace body clips horizontal overflow. Keep root origin rails inside
// the tree's left padding instead of placing them outside the clipped box.
const ROOT_ORIGIN_RAIL_X = 2.5;

const TabAudioWaveBg: React.FC<{ active: boolean }> = ({ active }) => {
  const presence = usePresence(active, 360);
  if (!presence.mounted) return null;

  return (
    <span className="tab-audio-wave-bg" data-presence={presence.state} aria-hidden="true">
      <span className="tab-audio-wave-track">
        <span className="tab-audio-wave-layer tab-audio-wave-layer-1">
          <svg
            className="tab-audio-wave-svg"
            viewBox="0 0 400 32"
            preserveAspectRatio="none"
          >
            <path
              className="tab-audio-wave-fill"
              d="M0 26 C38 26 62 15 100 15 C138 15 162 26 200 26 C238 26 262 15 300 15 C338 15 362 26 400 26 L400 32 L0 32 Z"
            />
          </svg>
        </span>
        <span className="tab-audio-wave-layer tab-audio-wave-layer-2">
          <svg
            className="tab-audio-wave-svg"
            viewBox="0 0 400 32"
            preserveAspectRatio="none"
          >
            <path
              className="tab-audio-wave-fill"
              d="M0 17 C36 17 64 27 100 27 C136 27 164 17 200 17 C236 17 264 27 300 27 C336 27 364 17 400 17 L400 32 L0 32 Z"
            />
          </svg>
        </span>
      </span>
    </span>
  );
};

type OriginGroup = {
  sourceId: number;
  targetIds: number[];
  x: number;
  onRail: boolean;
  sourceY: number;
  targetYs: number[];
  minY: number;
  maxY: number;
};


interface TabTreeProps {
  onShowToast?: (text: string) => void;
  items?: TreeTabItem[];
  rows?: WorkspaceTreeRow[];
  workspaceId: string | null;
  workspaceName?: string;
  ungroupedWindowId?: number;
  currentWindowId?: number | null;
  windowLabelMap?: Map<number, string>;
  showWindowBadge?: boolean;
  locatedTabId: number | null;
  draggedTab: TabNode | null;
  draggedDivider?: { workspaceId: string; dividerId: string } | null;
  forceExpanded?: boolean;
  motionEnabled?: boolean;
  inlineActionsTabId?: number;
  recentTagEmojis?: string[];
  onDragStartTab: (tabId: number) => void;
  onDragEndTab: () => void;
  onDragStartDivider?: (workspaceId: string, dividerId: string) => void;
  onDragEndDivider?: () => void;
}

const TONES: Array<{ id: TagTone; label: string }> = [
  { id: 'deep', get label() { return tr("深"); } },
  { id: 'medium', get label() { return tr("中"); } },
  { id: 'soft', get label() { return tr("浅"); } },
  { id: 'subtle', get label() { return tr("极浅"); } },
];

export const TabTree: React.FC<TabTreeProps> = ({
  onShowToast = () => {},
  items,
  rows,
  workspaceId,
  workspaceName,
  ungroupedWindowId,
  currentWindowId = null,
  windowLabelMap,
  showWindowBadge = false,
  locatedTabId,
  draggedTab,
  draggedDivider = null,
  forceExpanded = false,
  motionEnabled = true,
  inlineActionsTabId,
  recentTagEmojis,
  onDragStartTab,
  onDragEndTab,
  onDragStartDivider,
  onDragEndDivider,
}) => {
  const draggedTabId = draggedTab?.tabId ?? null;
  const treeRef = useRef<HTMLDivElement>(null);
  const [originGroups, setOriginGroups] = useState<OriginGroup[]>([]);
  const [relatedTabId, setRelatedTabId] = useState<number | null>(null);
  const [editingTagTabId, setEditingTagTabId] = useState<number | null>(null);
  const [tagInput, setTagInput] = useState('');
  const [tagTone, setTagTone] = useState<TagTone>('medium');
  const [tagEmojiDraft, setTagEmojiDraft] = useState<string | null>(null);
  const [tagEditorEmojiOpen, setTagEditorEmojiOpen] = useState(false);
  const [emojiPickerTabId, setEmojiPickerTabId] = useState<number | null>(null);
  const [hoverTarget, setHoverTargetState] = useState<DropTargetState>(null);
  const hoverTargetRef = useRef<DropTargetState>(null);
  const dragOriginRef = useRef<DragOriginInfo | null>(null);
  const updateHoverTarget = useCallback((next: DropTargetState) => {
    if (isSameDropTarget(hoverTargetRef.current, next)) return;
    hoverTargetRef.current = next;
    setHoverTargetState(next);
  }, []);
  const prevDraggedTabIdRef = useRef<number | null>(draggedTabId);
  useEffect(() => {
    if (prevDraggedTabIdRef.current !== null && draggedTabId === null) {
      dragOriginRef.current = null;
      updateHoverTarget(null);
    }
    prevDraggedTabIdRef.current = draggedTabId;
  }, [draggedTabId, updateHoverTarget]);
  const [landing, setLanding] = useState<{ structure: string; tabId: number; target: DropTargetState } | null>(null);
  const [editingDividerId, setEditingDividerId] = useState<string | null>(null);
  const [dividerDraft, setDividerDraft] = useState('');
  const [menu, setMenu] = useState<{ tabId: number; source: 'more' | 'context' } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const [popoverAnchor, setPopoverAnchor] = useState<HTMLElement | null>(null);
  const [detailAnchor, setDetailAnchor] = useState<HTMLElement | null>(null);
  const detailCloseTimerRef = useRef<number | null>(null);
  const cancelCloseDetails = useCallback(() => {
    if (detailCloseTimerRef.current !== null) {
      window.clearTimeout(detailCloseTimerRef.current);
      detailCloseTimerRef.current = null;
    }
  }, []);
  const closeDetails = useCallback(() => {
    cancelCloseDetails();
    setDetailAnchor(null);
  }, [cancelCloseDetails]);
  const scheduleCloseDetails = useCallback((delayMs: number) => {
    cancelCloseDetails();
    detailCloseTimerRef.current = window.setTimeout(() => {
      detailCloseTimerRef.current = null;
      setDetailAnchor(null);
    }, delayMs);
  }, [cancelCloseDetails]);
  useEffect(() => cancelCloseDetails, [cancelCloseDetails]);
  const [editingTitle, setEditingTitle] = useState<{ id: number; identity: string }>();
  const {
    settings: colors, originRailEnabled, tabHoverDetailsEnabled = true, tabRemovalSpeed,
    treeExpandSpeed, treeCollapseSpeed, search, titles, titleView, runTitle, counts,
  } = React.useContext(TreeColorContext);
  const expandDuration = treeMotionDuration(treeExpandSpeed);
  const collapseDuration = treeMotionDuration(treeCollapseSpeed);
  useEffect(() => {
    if (!tabHoverDetailsEnabled) closeDetails();
  }, [tabHoverDetailsEnabled, closeDetails]);
  const { requireTitleKey, requireVirtualNameKey } = React.useContext(AiMenu);
  const [namingVirtualId, setNamingVirtualId] = useState<number | null>(null);
  const [colorPickerTabId, setColorPickerTabId] = useState<number | null>(null);

  const [selected, setSelected] = useState<number[]>([]);
  const selectionAnchor = useRef<number>();
  const [renaming, setRenaming] = useState<number>();
  const pendingClick = useRef<number>();
  useEffect(() => () => clearTimeout(pendingClick.current), []);
  useEffect(() => {
    if (!selected.length) return;
    const clear = (e: KeyboardEvent) => { if (e.key === 'Escape') setSelected([]); };
    const outside = (e: PointerEvent) => {
      const target = e.target as Element;
      if (!treeRef.current?.contains(target) && !target.closest('.tab-popover')) setSelected([]);
    };
    document.addEventListener('keydown', clear);
    document.addEventListener('pointerdown', outside);
    return () => {
      document.removeEventListener('keydown', clear);
      document.removeEventListener('pointerdown', outside);
    };
  }, [selected]);

  const effectiveRows: WorkspaceTreeRow[] =
    rows ?? (items ?? []).map((item) => ({ kind: 'tab', item }));
  const visibleNodes = new Map<number, TabNode>();
  const selectedIds = new Set(selected);
  const selectedRows: TabNode[] = [];
  const collectNodes = (item: TreeTabItem, visible = true) => {
    visibleNodes.set(item.node.tabId, item.node);
    if (visible && selectedIds.has(item.node.tabId)) selectedRows.push(item.node);
    for (const child of item.children) collectNodes(child, visible && (forceExpanded || !item.node.collapsed));
  };
  effectiveRows.forEach(row => { if (row.kind === 'tab') collectNodes(row.item); });
  // A child can close in Chrome while the picker is open. Don't reopen it when a new child arrives.
  useEffect(() => {
    if (colorPickerTabId === null) return;
    const root = search?.roots.get(colorPickerTabId);
    const standalone = root && search ? !root.virtual && !search.parents.has(root.tabId) :
      effectiveRows.some(row => row.kind === 'tab' && row.item.node.tabId === colorPickerTabId &&
        !row.item.node.virtual && !row.item.children.length);
    if (!colors.enabled || standalone || !popoverAnchor?.isConnected) setColorPickerTabId(null);
  }, [colorPickerTabId, colors.enabled, effectiveRows, popoverAnchor, search]);
  const hoverParent = hoverTarget?.mode === 'nest' ? visibleNodes.get(hoverTarget.tabId) : undefined;
  const expandId = draggedTab && !forceExpanded && hoverParent?.collapsed ? hoverParent.tabId : undefined;
  useEffect(() => {
    if (expandId === undefined) return;
    const timeout = setTimeout(() => void sendMessage({ type: 'TOGGLE_TAB_COLLAPSE', tabId: expandId }), 550);
    return () => clearTimeout(timeout);
  }, [expandId]);

  const selectRow = (event: React.MouseEvent, id: number) => {
    if (!event.shiftKey && !event.metaKey && !event.ctrlKey) {
      setSelected([]);
      selectionAnchor.current = id;
      return false;
    }
    event.preventDefault();
    const ids = Array.from(treeRef.current?.querySelectorAll<HTMLElement>('.tab-row[id]') ?? [])
      .filter(row => !row.closest('.tree-children[data-state="closing"]'))
      .map(row => Number(row.id.slice('tab-row-'.length)));
    const from = ids.indexOf(selectionAnchor.current ?? id), to = ids.indexOf(id);
    if (event.shiftKey && from >= 0 && to >= 0) {
      setSelected(ids.slice(Math.min(from, to), Math.max(from, to) + 1));
    } else {
      selectionAnchor.current = id;
      setSelected(prev => prev.includes(id) ? prev.filter(other => other !== id) : [...prev, id]);
    }
    return true;
  };
  const maxDepthOf = (item: TreeTabItem): number =>
    Math.max(item.depth, ...item.children.map(maxDepthOf));
  const maxDepth = Math.max(1, ...effectiveRows.map((row) => row.kind === 'tab' ? maxDepthOf(row.item) : 0));
  // The first three levels stay stable. Share the remaining space only among deeper levels.
  const indentStep = computeIndentStep(maxDepth);
  // Quantize cumulative offsets, not individual steps, to prevent subpixel drift.
  const offsetAt = (depth: number) => offsetAtDepth(depth, indentStep);

  // Keep the last preview layout until the background publishes the new order.
  // A no-op or rejected move may never change the tree, so bound the wait.
  const structure = treeLayoutKey(effectiveRows, forceExpanded, indentStep);
  const settling = landing?.structure === structure && draggedTabId === null && !draggedDivider;
  useLayoutEffect(() => {
    if (!landing) return;
    if (!settling) {
      setLanding(null);
      return;
    }
    const timer = window.setTimeout(() => setLanding(null), 200);
    return () => window.clearTimeout(timer);
  }, [landing, settling]);

  const dropTarget = settling ? landing.target : hoverTarget;
  const sourceId = settling ? landing.tabId : draggedTabId;
  const liftedId = sourceId !== null && visibleNodes.has(sourceId) ? sourceId : null;
  const slotReference = dropTarget?.kind === 'tab' ? dropTarget.referenceTabId : dropTarget?.dividerId;

  const slotKey = dropTarget
    ? `${dropTarget.kind}:${slotReference}:${dropTarget.mode}` : '';
  const dragLayout = liftedId !== null || slotKey ? `${liftedId}|${slotKey}` : '';

  // Measure actual visible rows: collapsed subtrees and dividers can sit between siblings.
  useLayoutEffect(() => {
    if (!originRailEnabled) {
      setOriginGroups(previous => previous.length ? [] : previous);
      return;
    }
    const tree = treeRef.current;
    if (!tree) return;
    const measure = () => {
      const bounds = tree.getBoundingClientRect();
      const grouped = new Map<number, { baseX: number; onRail: boolean; sourceY: number; targetIds: number[]; targetYs: number[] }>();
      for (const node of visibleNodes.values()) {
        if (!node.createdFrom) continue;
        const source = visibleNodes.get(node.createdFrom.tabId);
        if (!source || source.parentTabId !== node.parentTabId || source.workspaceId !== node.workspaceId) continue;
        const sourceRow = tree.querySelector<HTMLElement>(`#tab-row-${source.tabId}`);
        const targetRow = tree.querySelector<HTMLElement>(`#tab-row-${node.tabId}`);
        if (!sourceRow || !targetRow || sourceRow.closest('.is-lifted') || targetRow.closest('.is-lifted') ||
            sourceRow.closest('.tree-children[data-state="closing"]') || targetRow.closest('.tree-children[data-state="closing"]')) continue;
        const a = sourceRow.getBoundingClientRect();
        const b = targetRow.getBoundingClientRect();
        const rowLeft = a.left - bounds.left;
        const isRoot = rowLeft < 1;
        const onRail = !isRoot;
        const parentLeft = sourceRow.closest('.tree-children')?.parentElement?.getBoundingClientRect().left;
        const baseX = isRoot ? ROOT_ORIGIN_RAIL_X : Math.round(((parentLeft ?? a.left) - bounds.left + TREE_TOGGLE_CENTER) * 2) / 2;
        const sourceY = a.top - bounds.top + a.height / 2;
        const targetY = b.top - bounds.top + b.height / 2;
        let entry = grouped.get(source.tabId);
        if (!entry) {
          entry = { baseX, onRail, sourceY, targetIds: [], targetYs: [] };
          grouped.set(source.tabId, entry);
        }
        entry.targetIds.push(node.tabId);
        entry.targetYs.push(targetY);
      }
      const rawGroups = [...grouped.entries()].map(([sourceId, entry]) => {
        const endpoints = [
          { tabId: sourceId, y: entry.sourceY },
          ...entry.targetIds.map((tabId, idx) => ({ tabId, y: entry.targetYs[idx] })),
        ];
        let minEndpoint = endpoints[0];
        let maxEndpoint = endpoints[0];
        for (const ep of endpoints) {
          if (ep.y < minEndpoint.y) minEndpoint = ep;
          if (ep.y > maxEndpoint.y) maxEndpoint = ep;
        }
        return {
          sourceId,
          targetIds: entry.targetIds,
          baseX: entry.baseX,
          onRail: entry.onRail,
          sourceY: entry.sourceY,
          targetYs: entry.targetYs,
          minY: minEndpoint.y,
          maxY: maxEndpoint.y,
          minTabId: minEndpoint.tabId,
          maxTabId: maxEndpoint.tabId,
        };
      });
      // Co-align on the parent tree guide by default; share the same rail for chained
      // origin links that meet end-to-end on the same tab, and only nudge truly overlapping ranges.
      const lanesByRail = new Map<number, Array<{ endY: number; endTabId: number }>>();
      const groups: OriginGroup[] = rawGroups
        .sort((a, b) => a.baseX - b.baseX || a.minY - b.minY || a.maxY - b.maxY)
        .map(({ baseX, minTabId, maxTabId, ...rest }) => {
          const lanes = lanesByRail.get(baseX) ?? [];
          let lane = lanes.findIndex(
            ({ endY, endTabId }) =>
              rest.minY > endY + 4 ||
              (endTabId === minTabId && Math.abs(rest.minY - endY) <= 1)
          );
          if (lane === -1) {
            lane = lanes.length;
            lanes.push({ endY: rest.maxY, endTabId: maxTabId });
          } else {
            lanes[lane] = { endY: rest.maxY, endTabId: maxTabId };
          }
          lanesByRail.set(baseX, lanes);
          const x = lane === 0 ? baseX : baseX - lane * 4.5;
          return { ...rest, x, onRail: rest.onRail && lane === 0 };
        });
      setOriginGroups(previous => JSON.stringify(previous) === JSON.stringify(groups) ? previous : groups);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(tree);
    tree.addEventListener('tree-motion-end', measure);
    return () => {
      observer.disconnect();
      tree.removeEventListener('tree-motion-end', measure);
    };
  }, [originRailEnabled, items, rows, forceExpanded, indentStep, dragLayout]);

  useTreeRemovalMotion(treeRef, effectiveRows, structure, indentStep, motionEnabled, dragLayout, tabRemovalSpeed);

  const activeOrigins = new Set(originGroups.filter(group =>
    group.sourceId === relatedTabId || group.targetIds.includes(relatedTabId ?? -1)
  ).map(group => group.sourceId));
  const linkedTabs = new Set(originGroups.filter(group => activeOrigins.has(group.sourceId))
    .flatMap(group => [group.sourceId, ...group.targetIds]));

  const dividerTarget: WorkspaceTarget | undefined = workspaceId !== null ? { workspaceId }
    : ungroupedWindowId === undefined ? undefined : { workspaceId: null, windowId: ungroupedWindowId };
  const dividerScope = workspaceId ?? `ungrouped:${ungroupedWindowId}`;
  const isSameWorkspaceDividerDrag =
    dividerTarget !== undefined &&
    draggedDivider !== null &&
    draggedDivider.workspaceId === dividerScope;

  const openTagEditor = (
    tabId: number,
    currentLabel: string,
    currentTone: TagTone,
    currentEmoji: string | null = null
  ) => {
    closeMenu();
    setEmojiPickerTabId(null);
    setEditingTagTabId(tabId);
    setTagInput(currentLabel);
    setTagTone(currentTone);
    setTagEmojiDraft(currentEmoji);
    setTagEditorEmojiOpen(false);
  };

  const openEmojiPicker = (tabId: number, anchor: HTMLElement) => {
    closeMenu();
    setEditingTagTabId(null);
    setColorPickerTabId(null);
    setPopoverAnchor(anchor);
    setEmojiPickerTabId((current) => (current === tabId ? null : tabId));
  };

  const selectTabEmoji = async (tabId: number, emoji: string | null) => {
    setEmojiPickerTabId(null);
    await sendMessage({
      type: 'SET_TAB_EMOJI',
      tabId,
      emoji,
    });
  };

  const saveTag = async (tabId: number, initialEmoji: string | null = null) => {
    const label = tagInput.trim();
    await sendMessage({
      type: 'SET_TAB_TAG',
      tabId,
      tag: label ? { label, tone: tagTone } : null,
    });
    if (tagEmojiDraft !== initialEmoji) {
      await sendMessage({
        type: 'SET_TAB_EMOJI',
        tabId,
        emoji: tagEmojiDraft,
      });
    }
    setEditingTagTabId(null);
    setTagEditorEmojiOpen(false);
  };

  const startEditDivider = (divider: WorkspaceDivider) => {
    setEditingDividerId(divider.id);
    setDividerDraft(divider.label ?? '');
  };

  const commitDividerLabel = async (dividerId: string) => {
    setEditingDividerId(null);
    if (!dividerTarget) return;
    await sendMessage({
      type: 'UPDATE_DIVIDER',
      ...dividerTarget,
      dividerId,
      label: dividerDraft,
    });
  };

  const parseDraggedItem = (
    e: React.DragEvent
  ): WorkspaceRootEntry | null => {
    if (isSameWorkspaceDividerDrag && draggedDivider) {
      return { kind: 'divider', id: draggedDivider.dividerId };
    }
    const rawDivider = e.dataTransfer.getData('application/x-tabspace-divider');
    if (rawDivider) {
      try {
        const parsed = JSON.parse(rawDivider) as { workspaceId: string; dividerId: string };
        if (parsed.workspaceId === dividerScope && parsed.dividerId) {
          return { kind: 'divider', id: parsed.dividerId };
        }
      } catch {
        // Ignore
      }
      return null;
    }
    const rawTab = e.dataTransfer.getData('text/plain');
    const sourceTabId = Number(rawTab) || draggedTabId;
    if (sourceTabId) {
      return { kind: 'tab', tabId: sourceTabId };
    }
    return null;
  };

  const finishDrop = (e: React.DragEvent, target: DropTargetState) => {
    if (e.dataTransfer.types.includes('application/x-tabspace-workspace')) return;
    e.preventDefault();
    e.stopPropagation();
    updateHoverTarget(null);
    dragOriginRef.current = null;
    const dragged = parseDraggedItem(e);
    if (target && dragged?.kind === 'tab') {
      setLanding({ structure, tabId: dragged.tabId, target });
    }
    if (target?.kind === 'divider') {
      if (dividerTarget && dragged && !(dragged.kind === 'divider' && dragged.id === target.dividerId)) {
        sendMessage({
          type: 'REORDER_WORKSPACE_ITEM',
          ...dividerTarget,
          item: dragged,
          target: { kind: 'divider', id: target.dividerId },
          position: target.mode,
        });
      }
    } else if (target && dragged) {
      const useRootOrder = workspaceId !== null || effectiveRows.some(row => row.kind === 'divider');
      if (target.mode !== 'nest' && target.targetDepth === 0 && dividerTarget &&
          (dragged.kind === 'divider' || useRootOrder)) {
        sendMessage({
          type: 'REORDER_WORKSPACE_ITEM',
          ...dividerTarget,
          item: dragged,
          target: { kind: 'tab', tabId: target.referenceTabId },
          position: target.mode,
        });
      } else if (dragged.kind === 'tab') {
        sendMessage({
          type: 'MOVE_TAB',
          tabId: dragged.tabId,
          targetWorkspaceId: workspaceId,
          targetParentTabId: target.targetParentTabId,
          targetWindowId: visibleNodes.get(target.tabId)?.windowId,
          ...(target.mode === 'nest' ? {} : { referenceTabId: target.referenceTabId, position: target.mode }),
        });
      }
    }
    onDragEndTab();
    onDragEndDivider?.();
  };

  const resolveSlotTarget = (e: React.DragEvent<HTMLDivElement>): DropTargetState => {
    const active = hoverTargetRef.current ?? dropTarget;
    if (!active) return null;
    if (active.kind === 'tab' && active.mode === 'after' && active.outdent && draggedTab) {
      return resolveAfterTarget(e.clientX, active.outdent, draggedTab.tabId, active.tabId, indentStep);
    }
    return active;
  };

  const dropCue = classifyDropIntent(
    draggedTab,
    dropTarget,
    (id) => visibleNodes.get(id),
    workspaceId,
  );
  const dropLabel = formatDropLabel(dropCue, (id) => {
    const targetNode = visibleNodes.get(id);
    if (!targetNode) return undefined;
    const rawTitle = targetNode.virtual ? targetNode.title : targetNode.title || targetNode.url || tr("新标签页");
    return targetNode.virtual ? rawTitle : titles?.get(id) ?? rawTitle;
  });

  // Opening a gap can put it directly under the pointer. Accept the same drop
  // there, and allow horizontal dragging inside an 'after' slot to outdent/indent.
  const slot = dropTarget && (
    <div
      key="drop-slot"
      className="tab-drop-indicator"
      data-drop-intent={dropCue.intent}
      aria-hidden="true"
      onDragOver={(e) => {
        const next = resolveSlotTarget(e);
        if (!next) return;
        e.preventDefault();
        e.stopPropagation();
        updateHoverTarget(next);
      }}
      onDrop={(e) => finishDrop(e, resolveSlotTarget(e))}
    >
      {dropLabel && (
        <span className="tab-drop-label">
          <span className="tab-drop-label-prefix">{dropLabel.prefix}</span>
          {dropLabel.name && (
            <>
              <span className="tab-drop-label-name">{dropLabel.name}</span>
              {dropLabel.suffix && <span className="tab-drop-label-suffix">{dropLabel.suffix}</span>}
            </>
          )}
        </span>
      )}
    </div>
  );
  const withDropSlot = (key: string | number, row: React.ReactElement) => {
    return (
      <React.Fragment key={typeof key === 'number' ? key : `div-${key}`}>
        {slotReference === key && dropTarget?.mode === 'before' && slot}
        {row}
        {slotReference === key && dropTarget?.mode === 'after' && slot}
      </React.Fragment>
    );
  };

  const nearestEdge = (e: React.DragEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return e.clientY - rect.top < rect.height / 2 ? 'before' : 'after';
  };

  const renderDivider = (divider: WorkspaceDivider) => {
    const isEditing = editingDividerId === divider.id;
    return withDropSlot(divider.id,
      <div
        data-tree-motion={`divider:${divider.id}`}
        className={[
          'tree-divider-row',
          divider.label ? 'has-label' : '',
          isEditing ? 'is-editing' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        draggable={!isEditing && !!dividerTarget}
        onDragStart={(e) => {
          if (!dividerTarget) return;
          e.stopPropagation();
          e.dataTransfer.setData(
            'application/x-tabspace-divider',
            JSON.stringify({ workspaceId: dividerScope, dividerId: divider.id })
          );
          onDragStartDivider?.(dividerScope, divider.id);
        }}
        onDragEnd={() => {
          updateHoverTarget(null);
          onDragEndDivider?.();
        }}
        onDragOver={(e) => {
          if (!dividerTarget) return;
          const canAcceptTab = draggedTabId !== null;
          const canAcceptDivider =
            isSameWorkspaceDividerDrag && draggedDivider?.dividerId !== divider.id;
          if (!canAcceptTab && !canAcceptDivider) return;

          e.preventDefault();
          e.stopPropagation();
          updateHoverTarget({ kind: 'divider', dividerId: divider.id, mode: nearestEdge(e) });
        }}
        onDrop={(e) => finishDrop(e, { kind: 'divider', dividerId: divider.id, mode: nearestEdge(e) })}
        onDoubleClick={(e) => {
          e.stopPropagation();
          startEditDivider(divider);
        }}
        title={isEditing ? undefined : tr("双击编辑标题，拖动调整位置")}
      >
        <span className="tree-divider-line" />
        {isEditing ? (
          <input
            className="tree-divider-input"
            autoFocus
            placeholder={tr("分组标题（留空纯线）")}
            value={dividerDraft}
            onChange={(e) => setDividerDraft(e.target.value)}
            onBlur={() => commitDividerLabel(divider.id)}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitDividerLabel(divider.id);
              if (e.key === 'Escape') setEditingDividerId(null);
            }}
          />
        ) : divider.label ? (
          <span className="tree-divider-label">{divider.label}</span>
        ) : null}
        {(isEditing || divider.label) && <span className="tree-divider-line" />}

        {!isEditing && dividerTarget && (
          <div className="tree-divider-actions" onClick={(e) => e.stopPropagation()}>
            <button
              className="icon-btn icon-btn-xs"
              title={tr("编辑分隔线标题")}
              onClick={() => startEditDivider(divider)}
            >
              <Pencil size={11} />
            </button>
            <button
              className="icon-btn icon-btn-xs icon-btn-danger"
              title={tr("删除分隔线")}
              onClick={() =>
                sendMessage({
                  type: 'DELETE_DIVIDER',
                  ...dividerTarget,
                  dividerId: divider.id,
                })
              }
            >
              <X size={12} />
            </button>
          </div>
        )}
      </div>
    );
  };

  const computeTabDropTarget = (
    e: React.DragEvent<HTMLDivElement>,
    item: TreeTabItem,
    ancestors: TabNode[],
    source: TabNode
  ): TabDropTarget | null =>
    resolveTabDropTarget({
      clientX: e.clientX,
      clientY: e.clientY,
      rect: e.currentTarget.getBoundingClientRect(),
      item,
      ancestors,
      source,
      indentStep,
      previousTarget: hoverTargetRef.current,
      dragOrigin: dragOriginRef.current,
    });

  const lastVisibleEntry = draggedTab !== null
    ? findLastVisibleEntry(effectiveRows, liftedId, forceExpanded)
    : null;

  const targetForTailEvent = (e: React.DragEvent<HTMLDivElement>): DropTargetState => {
    if (!draggedTab || !treeRef.current || !lastVisibleEntry) return null;
    return computeTailDropTarget({
      clientX: e.clientX,
      treeLeft: treeRef.current.getBoundingClientRect().left,
      lastEntry: lastVisibleEntry,
      source: draggedTab,
      indentStep,
      previousTarget: hoverTargetRef.current,
      dragOrigin: dragOriginRef.current,
    });
  };

  const renderBranch = (item: TreeTabItem, parentAncestors: TabNode[] = [], previous?: WorkspaceTreeRow) => {
    const { node, children, depth } = item;
    const ancestors = [...parentAncestors, node];
    const hasChildren = children.length > 0;
    const isRenaming = renaming === node.tabId;
    const multi = selectedIds.has(node.tabId) && selectedRows.length > 1;
    const beginVirtual = () => {
      closeMenu();
      closeDetails();
      setSelected([]);
      const tabIds = multi ? selectedRows.map(row => row.tabId) : [node.tabId];
      if (dividerTarget) void addVirtualTab(dividerTarget, onShowToast, { mode: 'wrap', tabIds });
    };
    const createChild = (entry: 'row' | 'menu') => {
      void sendMessage({ type: 'CREATE_CHILD_TAB', parentTabId: node.tabId,
        ...(node.virtual ? { virtualEntry: entry } : {}) });
    };
    const descendantCount = counts?.get(node.tabId) ?? 0;
    const closeTab = (includeSubtree: boolean) => {
      if (node.virtual && includeSubtree && hasChildren &&
          !window.confirm(tr("删除整棵虚拟标签树，并关闭其中的 {0} 个网页？", descendantCount))) return;
      void sendMessage({ type: 'CLOSE_TAB', tabId: node.tabId, includeSubtree });
    };
    const toggleBranchCollapse = (rowEl?: HTMLElement | null) => {
      if (forceExpanded) return;
      followTreeToggle(rowEl ?? treeRef.current?.querySelector<HTMLElement>(`#tab-row-${node.tabId}`) ?? null, node.collapsed);
      void sendMessage({ type: 'TOGGLE_TAB_COLLAPSE', tabId: node.tabId });
    };
    const activate = (rowEl?: HTMLElement | null) => {
      if (!node.virtual) {
        if (forceExpanded) trackUiEvent('search_result_selected', { via: 'row', kind: 'tab' });
        void sendMessage({ type: 'ACTIVATE_TAB', tabId: node.tabId });
      }
      else if (hasChildren && !forceExpanded) toggleBranchCollapse(rowEl);
    };
    const savedTag = getEffectiveTag(node);
    const tag = savedTag?.ruleId && !node.manualTag
      ? { ...savedTag, label: ruleDisplayName({ id: savedTag.ruleId, name: savedTag.label }) }
      : savedTag;
    const activeEmoji = node.tagEmoji && isValidTagEmojiId(node.tagEmoji) ? node.tagEmoji : null;
    const isLocated = locatedTabId === node.tabId;
    const isEditingTag = editingTagTabId === node.tabId;
    const row = titleView?.rows[node.tabId];
    const titleRow = row && row.identity === pageIdentity(node) ? row : undefined;
    const editing = titleRow && editingTitle?.id === node.tabId && editingTitle.identity === titleRow.identity;
    const isPickingEmoji = emojiPickerTabId === node.tabId;
    const isMenuOpen = menu?.tabId === node.tabId;
    const root = search?.roots.get(node.tabId) ?? ancestors[0];
    const inTree = search ? search.parents.has(root.tabId) : depth > 0 || hasChildren;
    const canSetTreeColor = colors.enabled && (inTree || !!node.virtual);
    const color = node.virtual || depth === 0
      ? visibleTreeColor(node.virtual ? node : root, inTree, colors) : undefined;
    const continuesGroup = color && previous?.kind === 'tab' && search?.roots.get(previous.item.node.tabId) === root;
    const isPickingColor = canSetTreeColor && colorPickerTabId === node.tabId;
    const previewLabel = tagInput.trim();
    const rawDisplayedTag = isEditingTag
      ? (previewLabel ? { label: previewLabel, tone: tagTone } : node.autoTag)
      : tag;
    const normalizedWorkspaceName = workspaceName?.trim().toLowerCase() ?? '';
    const displayedTag = !isEditingTag && rawDisplayedTag && normalizedWorkspaceName &&
      rawDisplayedTag.label.trim().toLowerCase() === normalizedWorkspaceName
      ? null
      : rawDisplayedTag;
    const displayedEmoji = isEditingTag ? tagEmojiDraft : activeEmoji;
    const sourceTitle = node.createdFrom
      ? visibleNodes.get(node.createdFrom.tabId)?.title || node.createdFrom.title
      : null;
    const original = node.virtual ? node.title
      : /^(chrome|edge):\/\/newtab\/?$/.test(node.url) ? tr("新标签页")
      : node.title || node.url || tr("新标签页");
    const displayTitle = node.virtual ? original : titles?.get(node.tabId) ?? original;
    const accessibleTitle = node.virtual ? tr("虚拟标签页 {0}（{1} 个网页）", node.title, descendantCount) : displayTitle;
    const showDetails = tabHoverDetailsEnabled && !node.virtual && detailAnchor?.id === `tab-row-${node.tabId}` &&
      !draggedTab && !draggedDivider && !isMenuOpen && !isEditingTag && !editing && !isPickingColor && !isPickingEmoji;

    const isNestOver = hoverTarget?.mode === 'nest' && hoverTarget.tabId === node.tabId;
    const targetForEvent = (e: React.DragEvent<HTMLDivElement>): TabDropTarget | null => {
      if (depth === 0 && isSameWorkspaceDividerDrag) {
        return {
          kind: 'tab',
          tabId: node.tabId,
          mode: nearestEdge(e),
          targetDepth: 0,
          targetParentTabId: null,
          referenceTabId: node.tabId,
        };
      }
      return draggedTab && computeTabDropTarget(e, item, ancestors, draggedTab);
    };

    const dropHandlers = {
      onDragOver: (e: React.DragEvent<HTMLDivElement>) => {
        const target = targetForEvent(e);
        if (target) {
          e.preventDefault();
          e.stopPropagation();
        }
        updateHoverTarget(target);
      },
      onDrop: (e: React.DragEvent<HTMLDivElement>) => finishDrop(e, targetForEvent(e)),
    };

    const isSounding = node.audible && !node.muted;
    const isPrimaryActive =
      node.active && (currentWindowId === null || node.windowId === currentWindowId);
    const isSecondaryActive =
      node.active && currentWindowId !== null && node.windowId !== currentWindowId;
    const windowBadgeLabel =
      showWindowBadge && currentWindowId !== null && node.windowId !== currentWindowId
        ? windowLabelMap?.get(node.windowId)
        : undefined;

    const hasNestSlot = Boolean(slot && dropTarget?.mode === 'nest' && slotReference === node.tabId);
    const hasChildContent = hasChildren || hasNestSlot;
    const childrenOpen = (hasChildren && (forceExpanded || !node.collapsed)) || hasNestSlot;
    const renderChildRows = () => {
      const rendered = hasChildren ? children.map(child => renderBranch(child, ancestors)) : [];
      if (hasNestSlot && slot && dropTarget?.mode === 'nest') {
        rendered.splice(dropTarget.childIndex, 0, slot);
      }
      return rendered;
    };

    return withDropSlot(node.tabId,
      <div className={`tree-branch${node.tabId === liftedId ? ' is-lifted' : ''}`}
        data-tree-root={(depth === 0 && (hasChildren || node.virtual)) || undefined}
        data-tree-color={color?.id}
        data-tree-continued={continuesGroup || undefined}
        style={color ? { '--tree-accent': color.accent, '--tree-tint': color.tint } as React.CSSProperties : undefined}>
        <div
          id={`tab-row-${node.tabId}`}
          data-webpage={isTrackableUrl(node.url) || undefined}
          data-tree-motion={`tab:${node.tabId}`}
          className={[
            'tab-row',
            node.virtual ? 'is-virtual' : '',
            selectedIds.has(node.tabId) ? 'is-selected' : '',
            linkedTabs.has(node.tabId) ? 'is-origin-related' : '',
            isPrimaryActive ? 'is-active' : '',
            isSecondaryActive ? 'is-window-active' : '',
            isSounding ? 'is-audible' : '',
            node.discarded ? 'is-discarded' : '',
            draggedTabId === node.tabId ? 'is-drag-source' : '',
            isLocated ? 'locate-pulse' : '',
            isNestOver ? 'drag-over-tab' : '',
            isEditingTag || isMenuOpen || isPickingColor || isPickingEmoji ? 'has-popover' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          onMouseEnter={() => setRelatedTabId(node.tabId)}
          onMouseOver={e => {
            const target = e.target as Element;
            if (!e.currentTarget.contains(target)) return;
      const control = target.closest('button, .tab-tag-wrap, .tab-window-badge');
            if (e.buttons || control) {
              closeDetails();
            } else {
              cancelCloseDetails();
              setDetailAnchor(e.currentTarget);
            }
          }}
          onMouseLeave={() => { setRelatedTabId(null); scheduleCloseDetails(150); }}
          onFocus={e => {
            setRelatedTabId(node.tabId);
            if (e.target === e.currentTarget && e.currentTarget.matches(':focus-visible')) {
              cancelCloseDetails();
              setDetailAnchor(e.currentTarget);
            }
          }}
          onBlur={e => {
            const related = e.relatedTarget instanceof Element ? e.relatedTarget : null;
            if (!related?.closest('.tab-details')) closeDetails();
            if (!e.currentTarget.contains(e.relatedTarget as Node)) setRelatedTabId(null);
          }}
          draggable={!isRenaming && !editing && !isEditingTag && !isMenuOpen && !isPickingColor && !isPickingEmoji}
          onContextMenu={e => {
            if (!e.currentTarget.contains(e.target as Node) || isEditingTag || editing || isRenaming) return;
            e.preventDefault();
            if (isMenuOpen) {
              closeMenu();
              return;
            }
            setColorPickerTabId(null);
            setEmojiPickerTabId(null);
            setPopoverAnchor(e.currentTarget);
            setMenu({ tabId: node.tabId, source: 'context' });
          }}
          tabIndex={0}
          aria-expanded={node.virtual && hasChildren ? forceExpanded || !node.collapsed : undefined}
          aria-label={`${accessibleTitle}${isSounding ? tr("（正在播放音频）") : ''}`}
          onKeyDown={(e) => {
            if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
              e.preventDefault();
              activate(e.currentTarget);
            }
          }}
          onDragStart={(e) => {
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            dragOriginRef.current = {
              tabId: node.tabId,
              depth,
              ancestors,
              clientX: e.clientX,
              clientY: e.clientY,
              rowLeft: rect.left,
              rowHeight: rect.height,
              treeLeft: rect.left - offsetAt(depth),
            };
            e.dataTransfer.setData('text/plain', String(node.tabId));
            onDragStartTab(node.tabId);
          }}
          onDragEnd={(e) => {
            if (e.dataTransfer.dropEffect === 'move') {
              setLanding(current => current ?? { structure, tabId: node.tabId, target: null });
            }
            dragOriginRef.current = null;
            updateHoverTarget(null);
            onDragEndTab();
          }}
          {...dropHandlers}
          onClick={e => {
            if (selectRow(e, node.tabId)) return;
            const rowEl = e.currentTarget;
            if (node.virtual && !forceExpanded && (e.target as Element).closest('.tab-title')) {
              clearTimeout(pendingClick.current);
              if (e.detail < 2) pendingClick.current = window.setTimeout(() => activate(rowEl), 230);
            } else activate(rowEl);
          }}
        >
          <TabAudioWaveBg active={isSounding} />

          {hasChildren ? (
            <button
              className="tab-chevron"
              title={node.collapsed ? tr("展开子标签") : tr("折叠子标签")}
              aria-label={node.collapsed ? tr("展开子标签") : tr("折叠子标签")}
              aria-expanded={forceExpanded || !node.collapsed}
              onClick={(e) => {
                e.stopPropagation();
                toggleBranchCollapse(e.currentTarget.closest<HTMLElement>('.tab-row'));
              }}
            >
              <span className="disclosure-chevron" data-open={String(forceExpanded || !node.collapsed)}>
                <ChevronRight data-hover-icon="branch" size={13} />
              </span>
            </button>
          ) : (
            <span className="tab-chevron-spacer" />
          )}

          {node.virtual ? null : node.status === 'loading' ? (
            <span className="tab-status-icon">
              <Loader2 size={14} className="spin" />
            </span>
          ) : (
            <TabFavicon pageUrl={node.url} src={node.favIconUrl} className="tab-favicon" fallback={
              <span className="tab-favicon-fallback">
                <Globe data-hover-icon="globe" size={11} />
              </span>
            } />
          )}

          {displayedTag && (
            <span className="tab-tag-wrap">
              <span className="tag-pill" data-tone={displayedTag.tone} title={displayedTag.label}>
                <span className="tag-pill-text">{displayedTag.label}</span>
              </span>
            </span>
          )}

          {node.reviewReason && <ReviewPlacement node={node} rows={effectiveRows} toast={onShowToast} />}
          {isRenaming ? <VirtualTabEditor tabId={node.tabId} title={node.title}
            onFinish={() => setRenaming(undefined)} onError={onShowToast} /> :
            editing ? <input className="tab-title-editor" aria-label={tr("自定义标题")} autoFocus maxLength={150}
            defaultValue={titleRow.display || original} onFocus={e => e.currentTarget.select()}
            onClick={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()}
            onBlur={() => setEditingTitle(undefined)}
            onKeyDown={e => {
              e.stopPropagation();
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Escape') setEditingTitle(undefined);
              if (e.key === 'Enter' && e.currentTarget.value.trim()) {
                void runTitle?.({ kind: 'edit', tabId: node.tabId, identity: titleRow.identity, text: e.currentTarget.value });
                setEditingTitle(undefined);
              }
            }} /> : <span className="tab-title" dir="auto"
              onDoubleClick={node.virtual ? () => {
                clearTimeout(pendingClick.current);
                setRenaming(node.tabId);
              } : undefined}>{displayTitle}</span>}
          {showDetails && (
            <TabDetails
              anchor={detailAnchor}
              display={titles?.get(node.tabId)}
              custom={Boolean(titleRow?.custom)}
              title={original}
              url={node.url}
              favIconUrl={node.favIconUrl}
              onClose={closeDetails}
              onCardMouseEnter={cancelCloseDetails}
              onCardMouseLeave={() => scheduleCloseDetails(120)}
              path={parentAncestors.map(a => a.virtual ? a.title : titles?.get(a.tabId) || a.title || a.url || tr("新标签页")).filter(Boolean).join(' › ')}
              notes={[
                sourceTitle ? tr("来自：{0}", sourceTitle) : '',
                rawDisplayedTag ? tr("标签：{0}", rawDisplayedTag.label) : '',
              ].filter(Boolean)}
            />
          )}

          {windowBadgeLabel && (
            <span className="tab-window-badge" title={tr("位于 {0}", windowBadgeLabel)}>
              {windowBadgeLabel}
            </span>
          )}

          <div className="tab-hover-actions" onClick={(e) => e.stopPropagation()} onDragStart={(e) => e.preventDefault()}>
            <div className="tab-hover-actions-inner">
              {node.virtual && <button type="button" className="icon-btn icon-btn-sm" title={tr("在此虚拟标签下新建子标签页")} aria-label={tr("新建子标签页")}
                onClick={() => createChild('row')}>
                <Plus data-hover-icon="add" size={13} />
              </button>}
              {!displayedEmoji && (node.virtual || inlineActionsTabId !== node.tabId) && (
                <button
                  type="button"
                  className="icon-btn icon-btn-sm"
                  title={tr("添加标签表情")}
                  aria-label={tr("添加标签表情")}
                  aria-haspopup="dialog"
                  aria-expanded={isPickingEmoji}
                  onClick={e => openEmojiPicker(node.tabId, e.currentTarget)}
                >
                  <Smile data-hover-icon="smile" size={14} />
                </button>
              )}
              {!node.virtual && inlineActionsTabId === node.tabId ? <>
                <button className="icon-btn icon-btn-sm" title={tr("新建同级标签页")} aria-label={tr("新建同级标签页")}
                  onClick={() => sendMessage({ type: 'CREATE_SIBLING_TAB', sourceTabId: node.tabId })}>
                  <Plus data-hover-icon="add" size={13} />
                </button>
                <button className="icon-btn icon-btn-sm" title={tr("复制副本")} aria-label={tr("复制副本")}
                  onClick={() => sendMessage({ type: 'DUPLICATE_TAB', tabId: node.tabId })}>
                  <Copy data-hover-icon="copy" size={12} />
                </button>
                <button className="icon-btn icon-btn-sm" title={tr("手动打标签")} aria-label={tr("手动打标签")}
                  onClick={(e) => {
                    closeMenu();
                    setPopoverAnchor(e.currentTarget);
                    openTagEditor(node.tabId, tag?.label ?? '', tag?.tone ?? 'medium', activeEmoji);
                  }}>
                  <Tag data-hover-icon="tags" size={12} />
                </button>
              </> : <button
                className="icon-btn icon-btn-sm"
                title={tr("更多操作")}
                aria-label={tr("更多操作")}
                aria-haspopup="menu"
                aria-expanded={isMenuOpen}
                onClick={(e) => {
                  setPopoverAnchor(e.currentTarget);
                  setEditingTagTabId(null);
                  setEmojiPickerTabId(null);
                  setMenu(current => current?.tabId === node.tabId
                    ? null : { tabId: node.tabId, source: 'more' });
                }}
              >
                <MoreHorizontal data-hover-icon="more" size={14} />
              </button>}
              <button
                className="icon-btn icon-btn-sm tab-quick-close icon-btn-danger"
                title={node.virtual ? tr("删除虚拟标签页，保留子标签") : tr("关闭标签（按住 Shift / Alt 点击关闭整棵子树）")}
                aria-label={node.virtual ? tr("删除虚拟标签页") : tr("关闭标签")}
                onClick={e => closeTab(e.altKey || e.shiftKey)}
              >
                <X data-hover-icon="close" size={13} />
              </button>
            </div>
          </div>

          {displayedEmoji && (
            <button
              type="button"
              className="tab-emoji"
              title={tr("表情：{0}（点击更换或清除）", getTagEmojiLabel(displayedEmoji))}
              aria-label={tr("更换标签表情 {0}", getTagEmojiLabel(displayedEmoji))}
              aria-haspopup="dialog"
              aria-expanded={isPickingEmoji}
              onClick={(e) => {
                e.stopPropagation();
                openEmojiPicker(node.tabId, e.currentTarget);
              }}
            >
              <TagEmojiIcon emojiId={displayedEmoji} size={15} />
            </button>
          )}

          {isPickingColor && popoverAnchor && (
            <TreeColorPicker root={ancestors.reduce((owner, tab) => tab.virtual ? tab : owner, root)}
              anchor={popoverAnchor} onClose={() => setColorPickerTabId(null)} />
          )}

          {isMenuOpen && popoverAnchor && (() => {
            const trigger = menu.source === 'context'
              ? popoverAnchor.querySelector<HTMLElement>('[aria-haspopup="menu"]') : popoverAnchor;
            const insertParent = dividerTarget && !forceExpanded && (
              <button key="insert-virtual-parent" className="popover-item" role="menuitem" onClick={beginVirtual}>
                <TabMenuIcon name="parent" />{tr("在上方插入虚拟父标签页")}</button>
            );
            if (multi) {
              const urls = selectedRows.flatMap(row => !row.virtual && row.url ? [row.url] : []);
              const closeSelected = async () => {
                closeMenu();
                closeDetails();
                const tabIds = selectedRows.map(row => row.tabId);
                try {
                  const result = await sendMessage<{ ok: boolean; error?: string }>({
                    type: 'CLOSE_TABS', tabIds, workspaceId: node.workspaceId, windowId: node.windowId,
                  });
                  if (!result?.ok) return onShowToast(result?.error || tr("删除失败，请检查标签页状态"));
                  setSelected(current => current.filter(id => !selectedIds.has(id)));
                  onShowToast(tr("已删除 {0} 项，可撤回", tabIds.length));
                } catch { onShowToast(tr("未收到删除结果，请检查标签页状态")); }
              };
              return (
                <TabPopover anchor={popoverAnchor} className="tab-action-menu" role="menu" label={tr("多选操作")}
                  trigger={trigger}
                  actionMenu onClose={closeMenu}>
                  <div className="popover-section-label">{tr("已选 {0} 项", selectedRows.length)}</div>
                  {insertParent}
                  {urls.length > 0 && (
                    <button className="popover-item" role="menuitem" aria-keyshortcuts="L" onClick={async () => {
                      closeMenu();
                      popoverAnchor.focus();
                      const copied = await copyUrlToClipboard(urls.join('\n'));
                      onShowToast(copied ? tr("已复制 {0} 个链接", urls.length) : tr("复制失败，请重试"));
                    }}>
                      <TabMenuIcon name="link" />{tr("复制所选链接")}<kbd className="tab-menu-shortcut" aria-hidden="true">L</kbd>
                    </button>
                  )}
                  {(insertParent || urls.length > 0) && <div className="popover-divider" role="separator" />}
                  <button className="popover-item danger" role="menuitem" aria-keyshortcuts="X"
                    title={tr("只删除所选项，保留未选中的子标签页")} onClick={closeSelected}>
                    <TabMenuIcon name="close" />{tr("一起删除（{0} 项）", selectedRows.length)}<kbd className="tab-menu-shortcut" aria-hidden="true">X</kbd>
                  </button>
                </TabPopover>
              );
            }
            const createItems: React.ReactNode[] = [
              ...(node.virtual ? ['C', 'S'] : ['S', 'C']).map(key => {
                const child = key === 'C';
                const icon = node.virtual ? (child ? 'add' : 'sibling') : (child ? 'child' : 'add');
                return (
                  <button key={key} className="popover-item" role="menuitem" aria-keyshortcuts={key} onClick={() => {
                    closeMenu();
                    popoverAnchor.focus();
                    if (child) createChild('menu');
                    else void sendMessage({ type: 'CREATE_SIBLING_TAB', sourceTabId: node.tabId });
                  }}>
                    <TabMenuIcon name={icon} />
                    {child ? tr("新建子标签页") : tr("新建同级标签页")}
                    <kbd className="tab-menu-shortcut" aria-hidden="true">{key}</kbd>
                  </button>
                );
              }),
              insertParent,
              <button key="replace-node" className="popover-item" role="menuitem"
                title={node.virtual
                  ? tr("在原位置打开新标签页，保留子标签页") : tr("关闭当前网页，保留标题、位置和子标签页")}
                onClick={async () => {
                  closeMenu();
                  closeDetails();
                  setSelected([]);
                  try {
                    const result = await sendMessage<{ ok: boolean; error?: string }>(node.virtual
                      ? { type: 'REPLACE_WITH_NEW_TAB', tabId: node.tabId }
                      : { type: 'REPLACE_WITH_VIRTUAL_TAB', tabId: node.tabId, title: displayTitle });
                    if (!result?.ok) onShowToast(result?.error || tr("替换失败，请检查标签页是否仍然存在"));
                  } catch { onShowToast(tr("未收到替换结果，请检查标签页状态")); }
                }}>
                <TabMenuIcon name="replace" />{node.virtual ? tr("替换为新标签页") : tr("替换为虚拟标签页")}
              </button>,
            ].filter(Boolean);

            const copyItems: React.ReactNode[] = [
              !node.virtual && (
                <button key="duplicate" className="popover-item" role="menuitem" aria-keyshortcuts="D" onClick={() => {
                  closeMenu();
                  popoverAnchor.focus();
                  sendMessage({ type: 'DUPLICATE_TAB', tabId: node.tabId });
                }}>
                  <TabMenuIcon name="copy" />{tr("复制副本")}<kbd className="tab-menu-shortcut" aria-hidden="true">D</kbd>
                </button>
              ),
              node.url && (
                <button key="copy-url" className="popover-item" role="menuitem" aria-keyshortcuts="L" onClick={() => {
                  closeMenu();
                  popoverAnchor.focus();
                  void copyUrlToClipboard(node.url);
                }}>
                  <TabMenuIcon name="link" />{tr("复制链接")}<kbd className="tab-menu-shortcut" aria-hidden="true">L</kbd>
                </button>
              ),
            ].filter(Boolean);

            const titleItems: React.ReactNode[] = node.virtual ? [
              <button key="rename-virtual" className="popover-item" role="menuitem" onClick={() => {
                closeMenu(); setRenaming(node.tabId);
              }}><TabMenuIcon name="pencil" />{tr("重命名虚拟标签页")}</button>,
              (counts?.get(node.tabId) ?? 0) > 0 && (
                <button
                  key="ai-name-virtual"
                  className="popover-item"
                  role="menuitem"
                  disabled={namingVirtualId === node.tabId}
                  onClick={() => {
                    const runAiName = async () => {
                      setNamingVirtualId(node.tabId);
                      try {
                        const res = await sendMessage<{ ok: boolean; title?: string; error?: string }>({
                          type: 'AI_NAME_VIRTUAL_TAB',
                          tabId: node.tabId,
                        });
                        if (res?.ok && res.title) onShowToast(tr("已命名为「{0}」", res.title));
                        else onShowToast(res?.error || tr("AI 命名失败，请重试"));
                      } catch {
                        onShowToast(tr("AI 命名失败，请重试"));
                      } finally {
                        setNamingVirtualId(null);
                      }
                    };
                    closeMenu();
                    const target = node.workspaceId === null
                      ? { workspaceId: null, windowId: node.windowId }
                      : { workspaceId: node.workspaceId };
                    if (!requireVirtualNameKey({ target, tabId: node.tabId, confirm: () => void runAiName() })) return;
                    void runAiName();
                  }}
                >
                  <TabMenuIcon name="ai" />
                  {namingVirtualId === node.tabId ? tr("正在生成名称…") : node.title.trim() ? tr("AI 重新命名") : tr("AI 自动命名")}
                </button>
              ),
            ].filter(Boolean) : (titleRow && runTitle ? [
              <button key="ai-title" className="popover-item" role="menuitem" onClick={() => {
                const generate = () => void runTitle({ kind: 'generate', tabId: node.tabId, identity: titleRow.identity });
                const question = titleRow.custom ? tr("解除自定义标题锁定，并重新生成？") : tr("继续精简这个网页的标题？");
                if (!requireTitleKey({
                  target: node.workspaceId === null ? { workspaceId: null, windowId: node.windowId } : { workspaceId: node.workspaceId },
                  tabId: node.tabId, identity: titleRow.identity,
                  confirm: () => { if (window.confirm(question)) generate(); },
                })) { closeMenu(); return; }
                if (titleRow.custom && !window.confirm(question)) return;
                closeMenu();
                generate();
              }}><TabMenuIcon name="ai" />{titleRow.original ? tr("重新启用 AI 精简") : titleRow.ai || titleRow.custom ? tr("重新生成标题") : tr("AI 精简标题")}</button>,
              <button key="custom-title" className="popover-item" role="menuitem" onClick={() => {
                closeMenu(); setEditingTitle({ id: node.tabId, identity: titleRow.identity });
              }}><TabMenuIcon name="pencil" />{tr("自定义标题")}</button>,
              !titleRow.original && <button key="restore-title" className="popover-item" role="menuitem" onClick={() => {
                closeMenu(); void runTitle({ kind: 'original', tabId: node.tabId, identity: titleRow.identity });
              }}><TabMenuIcon name="restore" />{tr("恢复原标题")}</button>,
            ].filter(Boolean) : []);

            const appearanceItems: React.ReactNode[] = [
              <button key="manual-tag" className="popover-item" role="menuitem" aria-keyshortcuts="T" onClick={() =>
                openTagEditor(node.tabId, tag?.label ?? '', tag?.tone ?? 'medium', activeEmoji)
              }><TabMenuIcon name="tags" />{tr("手动设置标签")}<kbd className="tab-menu-shortcut" aria-hidden="true">T</kbd></button>,
              menu.source === 'context' && (
                <button key="emoji" className="popover-item" role="menuitem" aria-keyshortcuts="E"
                  onClick={() => openEmojiPicker(node.tabId, popoverAnchor)}>
                  <TabMenuIcon name="emoji" />{activeEmoji ? tr("更换标签表情") : tr("添加标签表情")}<kbd className="tab-menu-shortcut" aria-hidden="true">E</kbd>
                </button>
              ),
              canSetTreeColor && (
                <button key="tree-color" className="popover-item" role="menuitem" aria-keyshortcuts="G"
                  onClick={() => { closeMenu(); setColorPickerTabId(node.tabId); }}>
                  <TabMenuIcon name="appearance" />{tr("树颜色")}<kbd className="tab-menu-shortcut" aria-hidden="true">G</kbd>
                </button>
              ),
            ].filter(Boolean);

            const dangerItems: React.ReactNode[] = [
              <button key="close" className="popover-item danger" role="menuitem" aria-keyshortcuts="X" onClick={(e) => {
                closeMenu();
                closeTab(e.altKey || e.shiftKey);
              }}><TabMenuIcon name="close" />{node.virtual ? tr("删除并保留子标签") : tr("关闭标签")}<kbd className="tab-menu-shortcut" aria-hidden="true">X</kbd></button>,
              hasChildren && <button key="close-subtree" className="popover-item danger" role="menuitem" aria-keyshortcuts="Shift+X" onClick={() => {
                closeMenu();
                closeTab(true);
              }}><TabMenuIcon name="close" />{tr("关闭整棵子树")}<kbd className="tab-menu-shortcut" aria-hidden="true">Shift+X</kbd></button>,
            ].filter(Boolean);

            const sections = [
              { id: 'create', label: tr("新建与层级"), items: createItems },
              { id: 'copy', label: tr("复制"), items: copyItems },
              { id: 'title', label: tr("标题"), items: titleItems },
              { id: 'appearance', label: tr("标记与外观"), items: appearanceItems },
              { id: 'danger', items: dangerItems },
            ].filter(section => section.items.length > 0);

            return (
              <TabPopover anchor={popoverAnchor} className="tab-action-menu" role="menu" label={tr("标签页操作")}
                trigger={trigger}
                actionMenu onClose={closeMenu}
                extraShortcuts={menu.source === 'more' ? { E: () => openEmojiPicker(node.tabId, popoverAnchor) } : undefined}>
                {sections.map((section, index) => (
                  <React.Fragment key={section.id}>
                    {index > 0 && <div className="popover-divider" role="separator" />}
                    <div className="popover-group" role="group" aria-label={section.label}>
                      {section.label && <div className="popover-section-label">{section.label}</div>}
                      {section.items}
                    </div>
                  </React.Fragment>
                ))}
              </TabPopover>
            );
          })()}

          {isPickingEmoji && popoverAnchor && (
            <TabPopover
              anchor={popoverAnchor}
              className="emoji-picker-popover"
              role="dialog"
              label={tr("选择标签表情")}
              onClose={() => setEmojiPickerTabId(null)}
            >
              <TagEmojiPickerPanel
                selectedEmoji={activeEmoji}
                recentEmojis={recentTagEmojis}
                onSelect={(emoji) => selectTabEmoji(node.tabId, emoji)}
              />
            </TabPopover>
          )}

          {isEditingTag && popoverAnchor && (
            <TabPopover
              anchor={popoverAnchor}
              className="tag-editor"
              role="dialog"
              label={tr("设置标签")}
              onClose={() => {
                setEditingTagTabId(null);
                setTagEditorEmojiOpen(false);
              }}
            >
              {node.autoTag && <p className="tag-rule-hint">{tr("这里仅修改当前页。清空名称后将按标签规则重新匹配。")}</p>}
              <div className="tag-input-row">
                <button
                  type="button"
                  className={`tag-editor-emoji-btn ${tagEmojiDraft ? 'has-emoji' : ''} ${tagEditorEmojiOpen ? 'open' : ''}`}
                  title={tagEmojiDraft ? tr("已选表情：{0}（点击更换）", getTagEmojiLabel(tagEmojiDraft)) : tr("添加标签表情")}
                  aria-label={tr("选择标签表情")}
                  aria-expanded={tagEditorEmojiOpen}
                  onClick={() => setTagEditorEmojiOpen((open) => !open)}
                >
                  {tagEmojiDraft ? <TagEmojiIcon emojiId={tagEmojiDraft} size={18} /> : <SmilePlus size={15} />}
                </button>
                <input
                  className="tag-input"
                  aria-label={tr("标签名称")}
                  autoFocus
                  placeholder={tr("输入标签名（留空恢复自动）")}
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') saveTag(node.tabId, activeEmoji);
                    if (e.key === 'Escape') {
                      setEditingTagTabId(null);
                      setTagEditorEmojiOpen(false);
                    }
                  }}
                />
              </div>
              {tagEditorEmojiOpen && (
                <TagEmojiPickerPanel
                  compact
                  selectedEmoji={tagEmojiDraft}
                  recentEmojis={recentTagEmojis}
                  onSelect={(emoji) => {
                    setTagEmojiDraft(emoji);
                    setTagEditorEmojiOpen(false);
                  }}
                />
              )}
              <div className="tone-row" role="group" aria-label={tr("标签色阶")}>
                {TONES.map((t) => (
                  <button
                    key={t.id}
                    className={`tone-btn tag-pill ${tagTone === t.id ? 'selected' : ''}`}
                    data-tone={t.id}
                    aria-pressed={tagTone === t.id}
                    onClick={() => setTagTone(t.id)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <div className="tag-editor-footer">
                <button
                  className="btn-ghost-xs"
                  onClick={() => {
                    sendMessage({ type: 'SET_TAB_TAG', tabId: node.tabId, tag: null });
                    setEditingTagTabId(null);
                    setTagEditorEmojiOpen(false);
                  }}
                >
                  {tr("清除手动")} </button>
                <div className="tag-editor-actions">
                  <button
                    className="btn-ghost-xs"
                    onClick={() => {
                      setEditingTagTabId(null);
                      setTagEditorEmojiOpen(false);
                    }}
                  >
                    {tr("取消")} </button>
                  <button
                    className="btn-primary-xs"
                    onClick={() => saveTag(node.tabId, activeEmoji)}
                  >
                    {tr("确定")} </button>
                </div>
              </div>
            </TabPopover>
          )}
        </div>

        {/* Hit areas stay at their layout positions while the rows slide underneath. */}
        {draggedTabId !== null && (
          <div className="tab-drop-area" aria-hidden="true" {...dropHandlers}>
            {depth > 0 && (
              <div
                className="tab-row-drag-gutter"
                style={{ left: -(offsetAt(depth) + 10), width: offsetAt(depth) + 14 }}
              />
            )}
          </div>
        )}

        <TreeChildrenPanel
          open={childrenOpen}
          duration={childrenOpen ? expandDuration : collapseDuration}
          hasContent={hasChildContent}
          indent={offsetAt(depth + 1) - offsetAt(depth)}
          motionEnabled={motionEnabled && !forceExpanded && !hasNestSlot}
          renderChildren={renderChildRows}
        />
      </div>
    );
  };

  const orderedOriginGroups = activeOrigins.size > 0
    ? [
        ...originGroups.filter(group => !activeOrigins.has(group.sourceId)),
        ...originGroups.filter(group => activeOrigins.has(group.sourceId)),
      ]
    : originGroups;

  return (
    <div
      ref={treeRef}
      className="tree-list"
      data-tree-intensity={colors.intensity}
      data-tree-spacing={colors.spacing}
      style={{
        '--tree-card-opacity': `${resolveTreeBackgroundOpacity(colors)}%`,
        '--tree-expand-duration': `${expandDuration}ms`,
        '--tree-collapse-duration': `${collapseDuration}ms`,
      } as React.CSSProperties}
      onDragOver={() => updateHoverTarget(null)}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) updateHoverTarget(null);
      }}
    >
      {originRailEnabled && <svg className="tab-origin-links" aria-hidden="true">
        {orderedOriginGroups.map(group => {
          const isHighlighted = activeOrigins.has(group.sourceId);
          const isDimmed = activeOrigins.size > 0 && !isHighlighted;
          return (
            <g
              key={group.sourceId}
              data-source-tab={group.sourceId}
              data-target-tab={group.targetIds.join(',')}
              className={[
                group.onRail ? 'is-on-rail' : 'is-root-rail',
                isHighlighted ? 'is-highlighted' : isDimmed ? 'is-dimmed' : '',
              ].filter(Boolean).join(' ')}
            >
              <path className="origin-track" d={`M ${group.x} ${group.minY} V ${group.maxY}`} />
              {group.onRail && (
                <circle className="origin-node-halo" cx={group.x} cy={group.sourceY} r="3.1" />
              )}
              <circle className="origin-source-dot" cx={group.x} cy={group.sourceY} r="2.1" />
              {group.targetYs.map((targetY, idx) => (
                <React.Fragment key={group.targetIds[idx]}>
                  {group.onRail && (
                    <circle className="origin-node-halo" cx={group.x} cy={targetY} r="2.7" />
                  )}
                  <circle className="origin-target-dot" cx={group.x} cy={targetY} r="1.8" />
                </React.Fragment>
              ))}
            </g>
          );
        })}
      </svg>}
      {effectiveRows.map((row, index) =>
        row.kind === 'divider' ? renderDivider(row.divider) : renderBranch(row.item, [], effectiveRows[index - 1])
      )}
      {draggedTab !== null && lastVisibleEntry && (
        <div
          className={`tree-drop-tail${liftedId !== null && !dropTarget ? ' is-spacer' : ''}`}
          aria-hidden="true"
          onDragOver={(e) => {
            const target = targetForTailEvent(e);
            if (!target) return;
            e.preventDefault();
            e.stopPropagation();
            updateHoverTarget(target);
          }}
          onDrop={(e) => finishDrop(e, targetForTailEvent(e))}
        />
      )}
    </div>
  );
};

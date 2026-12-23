import { tr } from '../shared/i18n';
import { compareTabOrder, type TreeTabItem, type WorkspaceTreeRow } from '../shared/tree';
import type { TabNode, WorkspaceDivider } from '../shared/types';

// Share the rendered geometry with all drag hit areas and insertion indicators.
export const DEFAULT_INDENT_STEP = 10;
export const MAX_TREE_INDENT = 40;
export const OUTDENT_STEP_PX = 20;

export interface AfterOutdentContext {
  /** Ancestor chain from depth 0 down to the anchor row. */
  ancestors: TabNode[];
  /** Deepest selectable `'after'` depth in this slot. */
  maxDepth: number;
  /** Depth selected when `clientX === anchorX`. */
  defaultDepth: number;
  /** Rendered left edge of the anchor row (used for the left gutter threshold). */
  rowLeft: number;
  /** Rendered left edge of depth 0 (`rowLeft - offsetAt(anchorRowDepth)`). */
  treeLeft: number;
  /** Horizontal reference point from which relative leftward/rightward pulls are measured. */
  anchorX: number;
  /** True once relative leftward pull has moved the target shallower than `defaultDepth`. */
  pulled: boolean;
  /** True when the slot originated from the bottom drop tail below the last row. */
  fromTail?: boolean;
}

export type TabDropTarget = {
  kind: 'tab';
  tabId: number;
  targetDepth: number;
  targetParentTabId: number | null;
  referenceTabId: number;
} & (
  | { mode: 'before' }
  | { mode: 'after'; outdent?: AfterOutdentContext }
  | { mode: 'nest'; childIndex: number }
);

export type DropTargetState =
  | TabDropTarget
  | { kind: 'divider'; dividerId: string; mode: 'before' | 'after' }
  | null;

export interface DragOriginInfo {
  tabId: number;
  depth: number;
  ancestors: TabNode[];
  clientX: number;
  clientY: number;
  rowLeft: number;
  rowHeight: number;
  treeLeft: number;
}

export interface RowRect {
  top: number;
  left: number;
  height: number;
}

export type LastVisibleEntry =
  | { kind: 'tab'; item: TreeTabItem; ancestors: TabNode[] }
  | { kind: 'divider'; divider: WorkspaceDivider }
  | null;

export type DropIntent = 'sibling' | 'nest' | 'outdent' | 'root';

export interface DropIndicatorCue {
  intent: DropIntent;
  labelTabId?: number;
}

export interface DropIndicatorLabel {
  prefix: string;
  name?: string;
  suffix?: string;
}

function isStrictAncestor(
  candidateAncestorId: number,
  node: TabNode,
  lookupNode: (tabId: number) => TabNode | undefined,
): boolean {
  let parentId = node.parentTabId;
  const seen = new Set<number>([node.tabId]);
  while (parentId !== null && !seen.has(parentId)) {
    if (parentId === candidateAncestorId) return true;
    seen.add(parentId);
    parentId = lookupNode(parentId)?.parentTabId ?? null;
  }
  return false;
}

export function classifyDropIntent(
  source: TabNode | null,
  target: DropTargetState,
  lookupNode: (tabId: number) => TabNode | undefined,
  targetWorkspaceId: string | null,
): DropIndicatorCue {
  if (!source || !target) return { intent: 'sibling' };

  const wasNested =
    source.parentTabId !== null &&
    (source.workspaceId !== targetWorkspaceId || Boolean(lookupNode(source.parentTabId)));

  if (target.kind === 'divider') {
    return { intent: wasNested ? 'root' : 'sibling' };
  }

  if (target.mode === 'nest') {
    return { intent: 'nest', labelTabId: target.tabId };
  }

  if (target.targetParentTabId === null) {
    return { intent: wasNested ? 'root' : 'sibling' };
  }

  if (
    target.targetParentTabId === source.parentTabId &&
    source.workspaceId === targetWorkspaceId
  ) {
    return { intent: 'sibling' };
  }

  if (
    source.workspaceId === targetWorkspaceId &&
    isStrictAncestor(target.targetParentTabId, source, lookupNode)
  ) {
    return { intent: 'outdent', labelTabId: target.referenceTabId };
  }

  return { intent: 'nest', labelTabId: target.targetParentTabId };
}

export function formatDropLabel(
  cue: DropIndicatorCue,
  resolveTitle: (tabId: number) => string | undefined,
): DropIndicatorLabel | null {
  if (cue.intent === 'sibling') return null;
  if (cue.intent === 'root') return { prefix: tr("移出到根级") };
  const name = cue.labelTabId !== undefined ? resolveTitle(cue.labelTabId)?.trim() : '';
  if (cue.intent === 'outdent') {
    return name ? { prefix: tr("与「"), name, suffix: tr("」同级") } : { prefix: tr("提至上一级") };
  }
  return name ? { prefix: tr("成为「"), name, suffix: tr("」子级") } : { prefix: tr("成为子级") };
}

export function computeIndentStep(maxDepth: number): number {
  return (MAX_TREE_INDENT - 3 * DEFAULT_INDENT_STEP) / Math.max(1, maxDepth - 3);
}

// Quantize cumulative offsets, not individual steps, to prevent subpixel drift.
export function offsetAtDepth(depth: number, indentStep: number): number {
  return Math.min(depth, 3) * DEFAULT_INDENT_STEP +
    Math.round(Math.max(0, depth - 3) * indentStep * 64) / 64;
}

export function depthAtOffset(x: number, limit: number, indentStep: number): number {
  let depth = limit;
  while (depth > 0 && offsetAtDepth(depth, indentStep) > x + 0.01) depth--;
  return depth;
}

export function resolveAfterTarget(
  clientX: number,
  ctx: AfterOutdentContext,
  sourceTabId: number,
  tabId: number,
  indentStep: number,
): TabDropTarget | null {
  const inGutter = clientX < ctx.rowLeft + 4;
  const startedInGutter = ctx.anchorX < ctx.rowLeft + 4;
  const gutterDepth = inGutter
    ? depthAtOffset(clientX - ctx.treeLeft, ctx.maxDepth, indentStep)
    : ctx.maxDepth;

  let pullDepth = Math.min(ctx.maxDepth, ctx.defaultDepth);
  if (!startedInGutter) {
    const delta = clientX - ctx.anchorX;
    const stepDelta =
      delta < 0
        ? -Math.floor(-delta / OUTDENT_STEP_PX)
        : Math.floor(delta / OUTDENT_STEP_PX);
    pullDepth = Math.max(0, Math.min(ctx.maxDepth, ctx.defaultDepth + stepDelta));
  }

  let targetDepth: number;
  let pulled = ctx.pulled;
  if (inGutter) {
    // Once relative leftward pull has outdented, stay monotonic across the gutter boundary.
    targetDepth = pulled ? Math.min(gutterDepth, pullDepth) : gutterDepth;
  } else {
    targetDepth = pullDepth;
    pulled = pullDepth < ctx.defaultDepth;
  }

  // Prevent placing a node inside or relative to its own subtree.
  if (ctx.ancestors.slice(0, targetDepth + 1).some((a) => a.tabId === sourceTabId)) {
    return null;
  }
  const refNode = ctx.ancestors[targetDepth];
  if (!refNode) return null;
  const targetParentTabId = targetDepth === 0 ? null : ctx.ancestors[targetDepth - 1].tabId;
  return {
    kind: 'tab',
    tabId,
    mode: 'after',
    targetDepth,
    targetParentTabId,
    referenceTabId: refNode.tabId,
    outdent: { ...ctx, pulled },
  };
}

export function computeTabDropTarget(params: {
  clientX: number;
  clientY: number;
  rect: RowRect;
  item: TreeTabItem;
  ancestors: TabNode[];
  source: TabNode;
  indentStep: number;
  previousTarget: DropTargetState;
  dragOrigin: DragOriginInfo | null;
}): TabDropTarget | null {
  const {
    clientX,
    clientY,
    rect,
    item,
    ancestors,
    source,
    indentStep,
    previousTarget,
    dragOrigin,
  } = params;
  const sourceTabId = source.tabId;
  const { node, depth } = item;
  const ratio = rect.height > 0 ? (clientY - rect.top) / rect.height : 0.5;
  const treeLeft = rect.left - offsetAtDepth(depth, indentStep);
  const prevTab = previousTarget?.kind === 'tab' ? previousTarget : null;

  // Dragging a child tab leftwards on its own row => outdent to a shallower sibling level.
  if (sourceTabId === node.tabId) {
    if (depth === 0) return null;
    const inGutter = clientX < rect.left + 4;
    const pulledLeft =
      dragOrigin !== null &&
      dragOrigin.tabId === sourceTabId &&
      dragOrigin.clientX - clientX >= OUTDENT_STEP_PX;
    if (!inGutter && !pulledLeft) return null;

    const prevOutdent =
      prevTab?.mode === 'after' && prevTab.outdent ? prevTab.outdent : null;
    const ctx: AfterOutdentContext =
      prevOutdent && prevTab?.tabId === node.tabId
        ? prevOutdent
        : prevOutdent?.pulled
          ? {
              ancestors,
              maxDepth: depth - 1,
              defaultDepth: depth,
              rowLeft: rect.left,
              treeLeft,
              anchorX: prevOutdent.anchorX,
              pulled: true,
            }
          : {
              ancestors,
              maxDepth: depth - 1,
              defaultDepth: depth,
              rowLeft: rect.left,
              treeLeft,
              anchorX: dragOrigin?.tabId === sourceTabId ? dragOrigin.clientX : clientX,
              pulled: false,
            };
    return resolveAfterTarget(clientX, ctx, sourceTabId, node.tabId, indentStep);
  }

  // Pulling a nested tab horizontally left from its starting row band =>
  // outdent the dragged tab instead of nesting into the sibling that slid up underneath.
  if (
    dragOrigin !== null &&
    dragOrigin.tabId === sourceTabId &&
    dragOrigin.depth > 0 &&
    Math.abs(clientY - dragOrigin.clientY) < Math.max(dragOrigin.rowHeight, rect.height) * 0.6 &&
    dragOrigin.clientX - clientX >= OUTDENT_STEP_PX
  ) {
    const reuse =
      prevTab?.mode === 'after' && prevTab.tabId === sourceTabId && prevTab.outdent
        ? prevTab.outdent
        : null;
    const ctx: AfterOutdentContext = reuse ?? {
      ancestors: dragOrigin.ancestors,
      maxDepth: dragOrigin.depth - 1,
      defaultDepth: dragOrigin.depth,
      rowLeft: dragOrigin.rowLeft,
      treeLeft: dragOrigin.treeLeft,
      anchorX: dragOrigin.clientX,
      pulled: false,
    };
    return resolveAfterTarget(clientX, ctx, sourceTabId, sourceTabId, indentStep);
  }

  // Hovering over the top edge => insert as sibling before `node`.
  if (ratio < 0.3) {
    if (ancestors.some((a) => a.tabId === sourceTabId)) return null;
    return {
      kind: 'tab',
      tabId: node.tabId,
      mode: 'before',
      targetDepth: depth,
      targetParentTabId: node.parentTabId,
      referenceTabId: node.tabId,
    };
  }

  // Hovering over the bottom edge (or pulled left into the indent gutter) => insert after,
  // supporting horizontal leftward pull or gutter alignment to outdent to any ancestor's sibling level.
  if (ratio > 0.7 || (depth > 0 && clientX < rect.left + 4)) {
    const reuse =
      prevTab?.mode === 'after' &&
      prevTab.tabId === node.tabId &&
      prevTab.outdent &&
      !prevTab.outdent.fromTail
        ? prevTab.outdent
        : null;
    const ctx: AfterOutdentContext = reuse ?? {
      ancestors,
      maxDepth: depth,
      defaultDepth: depth,
      rowLeft: rect.left,
      treeLeft,
      anchorX: clientX,
      pulled: false,
    };
    return resolveAfterTarget(clientX, ctx, sourceTabId, node.tabId, indentStep);
  }

  // Hovering over the middle => nest as a child of `node`.
  if (ancestors.some((a) => a.tabId === sourceTabId)) return null;
  // MOVE_TAB without a sibling reference preserves the source's sort order.
  const next = item.children.findIndex((child) => compareTabOrder(child.node, source) >= 0);
  return {
    kind: 'tab',
    tabId: node.tabId,
    mode: 'nest',
    childIndex: next < 0 ? item.children.length : next,
    targetDepth: depth + 1,
    targetParentTabId: node.tabId,
    referenceTabId: node.tabId,
  };
}

export function findLastVisibleEntry(
  rows: WorkspaceTreeRow[],
  liftedId: number | null,
  forceExpanded: boolean,
): LastVisibleEntry {
  const deepestVisible = (
    item: TreeTabItem,
    parentAncestors: TabNode[],
  ): { item: TreeTabItem; ancestors: TabNode[] } | null => {
    if (item.node.tabId === liftedId) return null;
    const ancestors = [...parentAncestors, item.node];
    if (item.children.length > 0 && (forceExpanded || !item.node.collapsed)) {
      for (let i = item.children.length - 1; i >= 0; i--) {
        const found = deepestVisible(item.children[i], ancestors);
        if (found) return found;
      }
    }
    return { item, ancestors };
  };

  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    if (row.kind === 'divider') {
      return { kind: 'divider', divider: row.divider };
    }
    const found = deepestVisible(row.item, []);
    if (found) {
      return { kind: 'tab', item: found.item, ancestors: found.ancestors };
    }
  }
  return null;
}

export function computeTailDropTarget(params: {
  clientX: number;
  treeLeft: number;
  lastEntry: LastVisibleEntry;
  source: TabNode;
  indentStep: number;
  previousTarget: DropTargetState;
  dragOrigin: DragOriginInfo | null;
}): DropTargetState {
  const { clientX, treeLeft, lastEntry, source, indentStep, previousTarget, dragOrigin } = params;
  if (!lastEntry) return null;
  if (lastEntry.kind === 'divider') {
    return { kind: 'divider', dividerId: lastEntry.divider.id, mode: 'after' };
  }

  const { item, ancestors } = lastEntry;
  const d = item.depth;
  const prevTab = previousTarget?.kind === 'tab' ? previousTarget : null;
  const reuse =
    prevTab?.mode === 'after' &&
    prevTab.tabId === item.node.tabId &&
    prevTab.outdent?.fromTail
      ? prevTab.outdent
      : null;

  let ctx: AfterOutdentContext;
  if (reuse) {
    ctx = reuse;
  } else {
    const inSameRootTree =
      dragOrigin !== null &&
      dragOrigin.tabId === source.tabId &&
      dragOrigin.depth > 0 &&
      ancestors[0]?.tabId === dragOrigin.ancestors[0]?.tabId;

    let maxDepth = d;
    let defaultDepth = 0;
    if (inSameRootTree && dragOrigin) {
      const wasImmediatelyAfterLast =
        dragOrigin.depth === d && source.parentTabId === item.node.parentTabId;
      if (wasImmediatelyAfterLast) {
        maxDepth = Math.max(0, d - 1);
        defaultDepth = maxDepth;
      } else {
        defaultDepth = Math.min(d, Math.max(0, dragOrigin.depth - 1));
      }
    }

    ctx = {
      ancestors,
      maxDepth,
      defaultDepth,
      rowLeft: treeLeft + offsetAtDepth(d, indentStep),
      treeLeft,
      anchorX:
        inSameRootTree && dragOrigin && Math.abs(clientX - dragOrigin.clientX) < OUTDENT_STEP_PX
          ? dragOrigin.clientX
          : clientX,
      pulled: false,
      fromTail: true,
    };
  }

  return resolveAfterTarget(clientX, ctx, source.tabId, item.node.tabId, indentStep);
}

export function isSameDropTarget(a: DropTargetState, b: DropTargetState): boolean {
  if (a === b) return true;
  if (!a || !b || a.kind !== b.kind || a.mode !== b.mode) return false;
  if (a.kind === 'divider' && b.kind === 'divider') {
    return a.dividerId === b.dividerId;
  }
  if (a.kind === 'tab' && b.kind === 'tab') {
    if (
      a.tabId !== b.tabId ||
      a.targetDepth !== b.targetDepth ||
      a.targetParentTabId !== b.targetParentTabId ||
      a.referenceTabId !== b.referenceTabId
    ) {
      return false;
    }
    if (a.mode === 'nest' && b.mode === 'nest') {
      return a.childIndex === b.childIndex;
    }
    if (a.mode === 'after' && b.mode === 'after') {
      return (
        a.outdent?.anchorX === b.outdent?.anchorX &&
        a.outdent?.pulled === b.outdent?.pulled &&
        a.outdent?.fromTail === b.outdent?.fromTail
      );
    }
    return true;
  }
  return false;
}

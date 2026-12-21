export interface LocateScrollMetrics {
  containerTop: number;
  containerBottom: number;
  containerClientHeight: number;
  containerScrollHeight: number;
  containerScrollTop: number;
  headerBottom: number;
  headerHeight: number;
  rowTop: number;
  rowBottom: number;
  rowHeight: number;
}

export interface LocateScrollPlan {
  visible: boolean;
  targetScrollTop: number;
  shouldScroll: boolean;
}

export interface ContextualLocateMetrics extends LocateScrollMetrics {
  parentTop?: number;
  parentBottom?: number;
}

/**
 * Locate a child while keeping its rendered parent visible whenever the two
 * rows fit in the viewport. If they cannot both fit, the child remains the
 * priority target and is kept fully visible.
 */
export function computeContextualLocateScroll(metrics: ContextualLocateMetrics): LocateScrollPlan {
  const visibleTop = Math.max(metrics.containerTop, metrics.headerBottom);
  const visibleBottom = metrics.containerBottom;
  const hasParent = Number.isFinite(metrics.parentTop) && Number.isFinite(metrics.parentBottom);
  const parentTop = metrics.parentTop ?? metrics.rowTop;
  const parentBottom = metrics.parentBottom ?? metrics.rowBottom;
  const groupTop = Math.min(parentTop, metrics.rowTop);
  const groupBottom = Math.max(parentBottom, metrics.rowBottom);
  const groupFits = groupBottom - groupTop <= visibleBottom - visibleTop + 1;

  if (hasParent && groupFits) {
    const groupVisible = groupTop >= visibleTop - 1 && groupBottom <= visibleBottom + 1;
    if (groupVisible) {
      return { visible: true, targetScrollTop: metrics.containerScrollTop, shouldScroll: false };
    }

    const delta = groupTop < visibleTop
      ? groupTop - visibleTop
      : groupBottom > visibleBottom
        ? groupBottom - visibleBottom
        : 0;
    const maxScroll = Math.max(0, metrics.containerScrollHeight - metrics.containerClientHeight);
    const targetScrollTop = Math.max(0, Math.min(maxScroll, metrics.containerScrollTop + delta));
    return {
      visible: false,
      targetScrollTop,
      shouldScroll: Math.abs(targetScrollTop - metrics.containerScrollTop) >= 1,
    };
  }

  return computeGentleLocateScroll(metrics);
}

/**
 * Check whether a tab row is already unobscured inside `.sp-content` (accounting
 * for its card's sticky header) and, if not, compute an upper-middle scroll
 * destination that keeps the parent tab and newly opened children in view.
 */
export function computeGentleLocateScroll(metrics: LocateScrollMetrics): LocateScrollPlan {
  if (metrics.rowHeight <= 0 || metrics.containerClientHeight <= 0) {
    return { visible: false, targetScrollTop: metrics.containerScrollTop, shouldScroll: false };
  }
  const visibleTop = Math.max(metrics.containerTop, metrics.headerBottom);
  const visibleBottom = metrics.containerBottom;
  const visible = metrics.rowTop >= visibleTop - 1 && metrics.rowBottom <= visibleBottom + 1;
  if (visible) {
    return { visible: true, targetScrollTop: metrics.containerScrollTop, shouldScroll: false };
  }

  const effectiveHeader = Math.max(
    0,
    Math.min(metrics.headerHeight, metrics.containerClientHeight - metrics.rowHeight)
  );
  const usableHeight = Math.max(metrics.rowHeight, metrics.containerClientHeight - effectiveHeader);
  const desiredOffsetFromTop =
    effectiveHeader + Math.max(8, (usableHeight - metrics.rowHeight) * 0.35);
  const rowOffsetInContent = metrics.rowTop - metrics.containerTop + metrics.containerScrollTop;
  const maxScroll = Math.max(0, metrics.containerScrollHeight - metrics.containerClientHeight);
  const targetScrollTop = Math.max(0, Math.min(maxScroll, rowOffsetInContent - desiredOffsetFromTop));
  const shouldScroll = Math.abs(targetScrollTop - metrics.containerScrollTop) >= 1;
  return { visible: false, targetScrollTop, shouldScroll };
}

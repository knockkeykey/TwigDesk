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

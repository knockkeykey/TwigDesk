export const PANEL_COLUMN_MIN_WIDTH = 260;
export const PANEL_COLUMN_GAP = 8;

export function computePanelColumns(availableWidth: number, itemCount: number): number {
  if (itemCount <= 1 || availableWidth <= 0) return 1;
  const maxCols = Math.max(
    1,
    Math.floor((availableWidth + PANEL_COLUMN_GAP) / (PANEL_COLUMN_MIN_WIDTH + PANEL_COLUMN_GAP)),
  );
  return Math.min(maxCols, itemCount);
}

export interface ColumnDragDistribution<T> {
  source: number;
  slot: number | null;
  indicator: T;
}

export function distributeIntoColumns<T>(
  items: T[],
  columnCount: number,
  drag?: ColumnDragDistribution<T>,
): T[][] {
  const cols = Math.max(1, columnCount);
  const columns: T[][] = Array.from({ length: cols }, () => []);
  if (!drag) {
    items.forEach((item, index) => columns[index % cols].push(item));
    return columns;
  }

  const { source, slot, indicator } = drag;
  const lifted = items[source];
  const visible = items.filter((_, index) => index !== source);
  if (slot !== null) {
    const insertAt = Math.max(0, Math.min(visible.length, slot));
    visible.splice(insertAt, 0, indicator);
  }
  visible.forEach((item, index) => columns[index % cols].push(item));
  if (lifted !== undefined) {
    // Keep the hidden dragged card in its original column so its DOM node stays mounted.
    columns[source % cols].push(lifted);
  }
  return columns;
}

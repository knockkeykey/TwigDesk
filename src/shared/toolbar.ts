export const DEFAULT_TOOLBAR = ['undo', 'redo', 'collapse', 'playing', 'locate', 'recent', 'add'] as const;
export type ToolbarAction = typeof DEFAULT_TOOLBAR[number];

// An empty list is intentional. Search and Settings are always rendered separately.
export function toolbarOrder(value: unknown): ToolbarAction[] {
  if (!Array.isArray(value)) return [...DEFAULT_TOOLBAR];
  return [...new Set(value.filter((key): key is ToolbarAction => DEFAULT_TOOLBAR.includes(key)))];
}

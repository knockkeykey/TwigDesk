// Share the space left after reserving a usable input and full-size buttons.
export const DEFAULT_SEARCH_WIDTH = 100;

export const DEFAULT_TOOLBAR = ['undo', 'redo', 'collapse', 'playing', 'locate', 'recent', 'add'] as const;
export type ToolbarAction = typeof DEFAULT_TOOLBAR[number];

// Retain the saved icon list, including intentionally empty lists from older versions.
export function toolbarOrder(value: unknown): ToolbarAction[] {
  if (!Array.isArray(value)) return [...DEFAULT_TOOLBAR];
  return [...new Set(value.filter((key): key is ToolbarAction => DEFAULT_TOOLBAR.includes(key)))];
}

export type ToolbarItem = ToolbarAction | 'search';

// Store the position among configured actions, including the conditional sound button.
export function toolbarItems(value: unknown, searchIndex = 0, searchHidden = false): ToolbarItem[] {
  const items: ToolbarItem[] = toolbarOrder(value);
  if (!searchHidden) items.splice(searchIndex, 0, 'search');
  return items;
}

export function toolbarLayout(items: ToolbarItem[], searchWidth: number) {
  return {
    '--search-width': searchWidth / 100,
    '--icon-count': items.length - (items.includes('search') ? 1 : 0),
    gridTemplateColumns: items.map(key => key === 'search' ? 'var(--search-size)' : '1fr').join(' '),
  };
}

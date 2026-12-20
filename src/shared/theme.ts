import type { ThemeMode } from './types';

export const THEME_CACHE_KEY = 'twigdesk_theme_cache';

export function applyTheme(theme?: ThemeMode): void {
  const mode = theme ?? 'system';
  if (mode === 'system') {
    document.documentElement.removeAttribute('data-theme');
  } else {
    document.documentElement.setAttribute('data-theme', mode);
  }
  try {
    if (mode === 'light' || mode === 'dark') {
      localStorage.setItem(THEME_CACHE_KEY, mode);
    } else {
      localStorage.removeItem(THEME_CACHE_KEY);
    }
  } catch {
    // Ignore storage restrictions in sandboxed/private contexts.
  }
}

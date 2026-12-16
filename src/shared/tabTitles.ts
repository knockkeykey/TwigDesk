import type { TabNode } from './types';

type Page = Pick<TabNode, 'tabId' | 'title' | 'url'>;

// Resolve duplicate repository names before filtering by window, workspace or search.
export function displayTitles(tabs: Page[]) {
  const titles = new Map<number, string>();
  const owners = new Map<string, string>();
  const repos: { id: number; name: string; short: string; full: string }[] = [];
  for (const { tabId, title, url } of tabs) {
    if (!title || !/^https?:\/\//i.test(url)) continue;
    let parsed: URL;
    try { parsed = new URL(url); } catch { continue; }
    const host = parsed.hostname.replace(/^www\./, '');
    let text = title;
    if (host === 'github.com') {
      const repo = /^\/([\w-]+)\/([\w.-]+)\/?$/.exec(parsed.pathname);
      if (!repo) continue;
      const [, owner, name] = repo;
      const key = name.toLowerCase();
      const prior = owners.get(key);
      owners.set(key, prior === undefined || prior === owner.toLowerCase() ? owner.toLowerCase() : '');
      const full = title.replace(/^GitHub - /, '').replace(/ (?:·|-) GitHub$/, '');
      const match = /^([\w-]+)\/([\w.-]+)(?:(?:: | [–·-] )(.+))?$/.exec(full);
      if (!match || match[1].toLowerCase() !== owner.toLowerCase() || match[2].toLowerCase() !== key) continue;
      repos.push({ id: tabId, name: key, full, short: match[2] + (match[3] ? ' · ' + match[3] : '') });
      continue;
    } else if (/^google\.(?:com|com\.hk|com\.tw|co\.jp|co\.uk|de|fr|ca|com\.au)$/.test(host) && parsed.pathname === '/search') {
      text = title.replace(/ - Google (?:搜索|搜尋|Search)$/, '');
    } else if (host === 'mail.google.com') {
      text = title.replace(/ - Gmail$/, '');
    } else if (host === 'xiaohongshu.com' && parsed.pathname.startsWith('/search_result')) {
      text = title.replace(/ - 小红书搜索$/, '');
    } else if (host === 'bilibili.com' || host.endsWith('.bilibili.com')) {
      text = title.replace(/(?:_|\s*-\s*)哔哩哔哩(?:_bilibili)?$/, '');
    } else if ((host === 'x.com' || host === 'twitter.com') && /^\/\w+\/status\/\d+/.test(parsed.pathname)) {
      const post = /^(.+?) on (?:X|Twitter): (.+?)(?: \/ (?:X|Twitter))?$/s.exec(title);
      if (post) text = post[1] + ' · ' + post[2].replace(/^"(.+)"$/s, '$1');
    }
    if (text !== title && text.trim()) titles.set(tabId, text);
  }
  for (const { id, name, short, full } of repos) titles.set(id, owners.get(name) ? short : full);
  return titles;
}

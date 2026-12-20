export function parseExcludedSites(raw?: string): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const list: string[] = [];
  for (const part of raw.split(/[\s,，;；]+/)) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    list.push(trimmed);
  }
  return list;
}

export function normalizeExcludedSiteInput(raw: string): string {
  let text = raw.trim();
  if (!text) return '';
  text = text.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
  text = text.replace(/^\*\./, '');
  const slash = text.search(/[/?#]/);
  if (slash >= 0) text = text.slice(0, slash);
  const at = text.lastIndexOf('@');
  if (at >= 0) text = text.slice(at + 1);
  if (!text.startsWith('[')) {
    const colon = text.indexOf(':');
    if (colon >= 0) text = text.slice(0, colon);
  }
  text = text.replace(/\.$/, '').trim();
  if (!text || /[\s\\]/.test(text)) return '';
  try {
    const host = new URL('https://' + text).hostname.replace(/\.$/, '').toLowerCase();
    if (!host) return '';
    const isIpv6 = host.startsWith('[') && host.endsWith(']');
    if (!isIpv6 && host !== 'localhost' && !host.includes('.')) return '';
    return host;
  } catch {
    return '';
  }
}

export function mergeExcludedSites(existing: string[], rawInput: string): {
  next: string[];
  added: string[];
  duplicates: string[];
  invalid: string[];
} {
  const tokens = rawInput
    .split(/[\s,，;；]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const seen = new Set(existing.map((d) => d.toLowerCase()));
  const next = [...existing];
  const added: string[] = [];
  const duplicates: string[] = [];
  const invalid: string[] = [];

  for (const token of tokens) {
    const normalized = normalizeExcludedSiteInput(token);
    if (!normalized) {
      invalid.push(token);
      continue;
    }
    if (seen.has(normalized)) {
      duplicates.push(normalized);
      continue;
    }
    seen.add(normalized);
    next.push(normalized);
    added.push(normalized);
  }

  return { next, added, duplicates, invalid };
}

export function formatExcludedSites(sites: string[]): string {
  return sites.join(', ');
}

import type { DomainTaggingState, Settings, TagRule } from './types';

export function getTagHost(url: string): string | null {
  try {
    const parsed = new URL(url);
    return ['https:', 'http:'].includes(parsed.protocol) ? parsed.hostname.toLowerCase().replace(/\.$/, '') : null;
  } catch { return null; }
}

export function isTagHost(host: string): boolean {
  return Boolean(host && !['__proto__', 'constructor', 'prototype'].includes(host) && getTagHost(`https://${host}/`) === host);
}

/** Keep saved labels when loading older backups; discard retired reminder activity. */
export function sanitizeDomainTagging(raw: unknown): DomainTaggingState {
  const source = raw as Partial<DomainTaggingState> | null;
  const hosts: DomainTaggingState['hosts'] = {};
  if (source?.hosts && typeof source.hosts === 'object') {
    for (const [host, record] of Object.entries(source.hosts)) {
      if (!isTagHost(host) || !record || typeof record !== 'object') continue;
      const tag = record.tag;
      const label = typeof tag?.label === 'string' ? tag.label.trim().slice(0, 80) : '';
      if (!label) continue;
      hosts[host] = { tag: { label, tone: ['deep', 'medium', 'soft', 'subtle'].includes(tag!.tone) ? tag!.tone : 'medium' } };
    }
  }
  return { hosts };
}

/** Old host labels outranked all rules. Consume the old map only at load/import boundaries. */
export function mergeDomainRules(settings: Settings, legacy: unknown): Settings {
  const entries = Object.entries(sanitizeDomainTagging(legacy).hosts);
  if (!entries.length) return settings;
  const ids = new Set(settings.tagRules.map(rule => rule.id));
  const hosts = new Set(entries.map(([host]) => host));
  const existing = new Map(settings.tagRules.filter(rule => rule.matchMode === 'host').map(rule => [rule.urlPattern, rule.id]));
  const migrated = entries.map(([host, { tag }]): TagRule => {
    let id = 'host_' + host;
    while (ids.has(id)) id += '_';
    ids.add(id);
    return {
      id: existing.get(host) ?? id, name: tag.label, tone: tag.tone, enabled: true,
      matchMode: 'host', urlPattern: host, protectFromCleanup: true,
    };
  });
  const rest = settings.tagRules.filter(rule => rule.matchMode !== 'host' || !hosts.has(rule.urlPattern));
  return { ...settings, tagRules: [...migrated, ...rest] };
}

import { allowedPage } from '../shared/aiPlan';
import type { Settings, TabNode } from '../shared/types';

const consentKey = 'aiPlanningConsentV1';
const statsKey = 'aiPlanningStatsV1';
const cacheKey = 'aiPageContextV1';
const day = 86_400_000;
type Counts = { visits: number; seconds: number };
type Stats = Record<string, Record<string, Counts>>;
type Excerpt = { heading?: string; summary?: string };
type Cache = Record<string, Excerpt & { time: number; deep: boolean; headings: boolean }>;
let revision = 0;
let pending = Promise.resolve();

export function aiMode(settings: Settings) {
  return settings.aiReading === 'standard' ? 'standard' : 'deep';
}

export async function authorize(settings: Settings, consent?: string) {
  const mode = aiMode(settings);
  if (consent === mode) {
    await chrome.storage.local.set({ [consentKey]: mode });
    return true;
  }
  const grant = (await chrome.storage.local.get(consentKey))[consentKey];
  return grant === mode || grant === 'deep';
}

export async function clearContext() {
  revision++;
  await pending;
  await chrome.storage.session.remove(cacheKey);
}

async function fingerprint(url: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url));
  return Array.from(new Uint8Array(bytes, 0, 16), b => b.toString(16).padStart(2, '0')).join('');
}

// Serialize cache and daily counter writes so updates from different tabs cannot overwrite one another.
function enqueue(work: () => Promise<void>) {
  pending = pending.then(work, work).catch(() => {});
  return pending;
}

function prune(stats: Stats, today: number) {
  for (const key of Object.keys(stats)) if (Number(key) <= today - 7 || Number(key) > today) delete stats[key];
}

export function trackActivity(tab: TabNode, settings: Settings, seconds: number, visit: boolean) {
  if (settings.aiEnabled === false || (!settings.organizeUseAi && !settings.cleanupUseAi) || !allowedPage(tab.url, settings)) return;
  const url = tab.url;
  void enqueue(async () => {
    if (!await authorize(settings)) return;
    const key = await fingerprint(url);
    const stats: Stats = (await chrome.storage.local.get(statsKey))[statsKey] ?? {};
    const today = Math.floor(Date.now() / day);
    prune(stats, today);
    const bucket = stats[today] ??= {};
    if (!bucket[key] && Object.keys(bucket).length >= 1500) delete bucket[Object.keys(bucket)[0]];
    const counts = bucket[key] ??= { visits: 0, seconds: 0 };
    counts.seconds += seconds;
    if (visit) counts.visits++;
    await chrome.storage.local.set({ [statsKey]: stats });
  });
  if (visit && aiMode(settings) === 'deep') {
    void authorize(settings).then(async ok => { if (ok) await pageContexts([{ ...tab, url }], settings); }).catch(() => {});
  }
}

// Runs in an isolated world. Never inspect form values, editor contents or the entire body.
function extract(expectedUrl: string, deep: boolean, headings: boolean): Excerpt {
  if (location.href !== expectedUrl || document.querySelector('input[type=password]')) return {};
  const skip = 'form,textarea,input,[contenteditable],nav,footer,aside,script,style,[hidden],[aria-hidden=true]';
  const read = (el: Element | null, max: number) => {
    if (!el || el.closest(skip) || !el.getClientRects().length) return '';
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let text = '';
    for (let i = 0; i < 32 && text.length < max; i++) {
      const node = walker.nextNode();
      if (!node) break;
      const parent = node.parentElement;
      if (parent && !parent.closest(skip) && parent.getClientRects().length) text += ' ' + node.textContent?.slice(0, max);
    }
    return text.replace(/\s+/g, ' ').trim().slice(0, max);
  };
  const heading = headings ? read(document.querySelector('h1'), 80) ||
    document.querySelector<HTMLMetaElement>('meta[name=description],meta[property="og:title"]')?.content.slice(0, 80) : undefined;
  const result: Excerpt = { heading };
  if (deep && (!heading || heading.length < 24 || heading === document.title)) {
    const lines = Array.from(document.querySelectorAll('article p,main p,[role=main] p,article h2,main h2')).slice(0, 10)
      .map(el => read(el, 160)).filter(line => line.length >= 8 && line !== heading);
    result.summary = [...new Set(lines)].slice(0, 3).join(' · ').slice(0, 280) || undefined;
  }
  return result;
}

export function redact(text: string) {
  return text.replace(/https?:\/\/[^\s]+/gi, '[链接]')
    .replace(/(?:密码|验证码|密钥)\s*[:=：]?\s*\S+/g, '[隐藏]')
    .replace(/\b(?:gh[pousr]_|eyJ)[\w.=-]{8,}/g, '[隐藏]')
    .replace(/\b(?:bearer\s+|sk-|[\w-]*(?:token|password|secret|api[_-]?key)\s*[:=]\s*)[^\s,;]+/gi, '[隐藏]')
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]+/gi, '[邮箱]').replace(/[a-z0-9_-]{36,}/gi, '[隐藏]');
}

export async function pageContexts(tabs: TabNode[], settings: Settings,
  statsOut?: { hits: number; timeouts: number; failures: number }, signal?: AbortSignal) {
  const rev = revision;
  const deep = aiMode(settings) === 'deep', headings = settings.aiReadPageHeading !== false;
  const now = Date.now(), today = Math.floor(now / day);
  const cache: Cache = (await chrome.storage.session.get(cacheKey))[cacheKey] ?? {};
  const stats: Stats = (await chrome.storage.local.get(statsKey))[statsKey] ?? {};
  prune(stats, today);
  const updated: Cache = {};
  const contexts = new Map<number, Excerpt & Counts & { hoursAgo?: number; from?: number }>();
  const ids = new Set(tabs.map(t => t.tabId));
  const queue = tabs.slice();
  async function readNext() {
    while (queue.length) {
      signal?.throwIfAborted();
      const t = queue.shift()!;
      if (!allowedPage(t.url, settings)) continue;
      const key = await fingerprint(t.url);
      const hit = cache[key];
      let excerpt: Excerpt = {};
      if (hit && now - hit.time < 30 * 60_000 && hit.deep === deep && hit.headings === headings) {
        if (statsOut) statsOut.hits++;
        excerpt = { heading: hit.heading, summary: deep ? hit.summary : undefined };
      } else if (!t.discarded && (deep || headings) && rev === revision) {
        try {
          const results = await Promise.race([
            chrome.scripting.executeScript({ target: { tabId: t.tabId }, func: extract, args: [t.url, deep, headings] }),
            new Promise<undefined>(resolve => setTimeout(resolve, 1000)),
          ]);
          if (statsOut && results === undefined) statsOut.timeouts++;
          const data = results?.[0]?.result;
          if (data) {
            excerpt = { heading: data.heading && redact(data.heading), summary: deep && data.summary ? redact(data.summary) : undefined };
            if (excerpt.heading || excerpt.summary) updated[key] = { ...excerpt, time: now, deep, headings };
          }
        } catch {
          // Only report aggregate counts for explicit previews. Never log the page or script error.
          if (statsOut) statsOut.failures++;
        }
      }
      const total = Object.values(stats).reduce((sum, bucket) => ({
        visits: sum.visits + (bucket[key]?.visits || 0), seconds: sum.seconds + (bucket[key]?.seconds || 0),
      }), { visits: 0, seconds: 0 });
      contexts.set(t.tabId, { ...excerpt, ...total,
        hoursAgo: t.lastAccessed ? Math.max(0, Math.floor((now - t.lastAccessed) / 3600000)) : undefined,
        from: t.createdFrom && ids.has(t.createdFrom.tabId) ? t.createdFrom.tabId : undefined });
    }
  }
  await Promise.all(Array.from({ length: Math.min(8, queue.length) }, readNext));
  if (Object.keys(updated).length) await enqueue(async () => {
    if (revision !== rev) return;
    const latest: Cache = (await chrome.storage.session.get(cacheKey))[cacheKey] ?? {};
    const entries = Object.entries({ ...latest, ...updated }).filter(([, item]) => now - item.time < 30 * 60_000)
      .sort((a,b) => b[1].time - a[1].time).slice(0, 400);
    await chrome.storage.session.set({ [cacheKey]: Object.fromEntries(entries) });
  });
  return contexts;
}

export async function readCachedContexts(tabs: TabNode[], settings: Settings) {
  const result = new Map<number, Excerpt>();
  if (!globalThis.chrome?.storage?.session) return result;
  const cache: Cache = (await chrome.storage.session.get(cacheKey))[cacheKey] ?? {};
  const now = Date.now();
  const deep = aiMode(settings) === 'deep';
  for (const t of tabs) {
    if (t.virtual || !allowedPage(t.url, settings)) continue;
    const key = await fingerprint(t.url);
    const hit = cache[key];
    if (hit && now - hit.time < 30 * 60_000) {
      result.set(t.tabId, { heading: hit.heading, summary: deep ? hit.summary : undefined });
    }
  }
  return result;
}

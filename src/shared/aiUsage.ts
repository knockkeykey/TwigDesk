import { tr } from './i18n';
import type { AiUsageFeature, AiUsageSnapshot } from './types';

export const AI_USAGE_STORAGE_KEY = 'aiGlobalUsageV1';

export const AI_USAGE_FEATURES: AiUsageFeature[] = [
  'organize',
  'cleanup',
  'combined',
  'titles',
  'tagRules',
  'virtualName',
  'semanticSearch',
];

export const AI_USAGE_FEATURE_LABELS: Record<AiUsageFeature, string> = {
  get organize() { return tr("AI 整理"); },
  get cleanup() { return tr("AI 清扫"); },
  get combined() { return tr("清扫并整理"); },
  get titles() { return tr("标题精简"); },
  get tagRules() { return tr("标签规则"); },
  get virtualName() { return tr("虚拟页命名"); },
  get semanticSearch() { return tr("语义找回"); },
};

function todayKey(): string {
  return new Date().toLocaleDateString('en-CA');
}

function emptyByFeature(): AiUsageSnapshot['byFeature'] {
  return {
    organize: { requests: 0, tokens: 0 },
    combined: { requests: 0, tokens: 0 },
    cleanup: { requests: 0, tokens: 0 },
    titles: { requests: 0, tokens: 0 },
    tagRules: { requests: 0, tokens: 0 },
    virtualName: { requests: 0, tokens: 0 },
    semanticSearch: { requests: 0, tokens: 0 },
  };
}

export function createEmptyAiUsage(day = todayKey()): AiUsageSnapshot {
  return {
    day,
    totalRequests: 0,
    totalTokens: 0,
    allTimeRequests: 0,
    allTimeTokens: 0,
    byFeature: emptyByFeature(),
  };
}

function safeInt(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

export function normalizeAiUsage(raw: unknown, today = todayKey()): AiUsageSnapshot {
  const empty = createEmptyAiUsage(today);
  if (!raw || typeof raw !== 'object') return empty;
  const obj = raw as Partial<AiUsageSnapshot>;
  const allTimeRequests = safeInt(obj.allTimeRequests);
  const allTimeTokens = safeInt(obj.allTimeTokens);
  if (obj.day !== today) {
    return { ...empty, allTimeRequests, allTimeTokens };
  }
  const byFeature = emptyByFeature();
  if (obj.byFeature && typeof obj.byFeature === 'object') {
    for (const key of AI_USAGE_FEATURES) {
      const entry = obj.byFeature[key];
      if (entry && typeof entry === 'object') {
        byFeature[key] = {
          requests: safeInt(entry.requests),
          tokens: safeInt(entry.tokens),
        };
      }
    }
  }
  return {
    day: today,
    totalRequests: safeInt(obj.totalRequests),
    totalTokens: safeInt(obj.totalTokens),
    allTimeRequests,
    allTimeTokens,
    byFeature,
  };
}

let usageQueue = Promise.resolve();

function serializeUsage<T>(work: () => Promise<T>): Promise<T> {
  const next = usageQueue.then(work, work);
  usageQueue = next.then(() => {}, () => {});
  return next;
}

export async function getAiUsage(): Promise<AiUsageSnapshot> {
  if (!globalThis.chrome?.storage?.local) return createEmptyAiUsage();
  const data = await chrome.storage.local.get(AI_USAGE_STORAGE_KEY);
  return normalizeAiUsage(data[AI_USAGE_STORAGE_KEY]);
}

export function recordAiUsage(
  feature: AiUsageFeature,
  tokens = 0,
  requests = 1,
): Promise<AiUsageSnapshot> {
  return serializeUsage(async () => {
    if (!globalThis.chrome?.storage?.local) return createEmptyAiUsage();
    const current = await getAiUsage();
    const addTokens = safeInt(tokens);
    const addRequests = safeInt(requests);
    current.totalRequests += addRequests;
    current.totalTokens += addTokens;
    current.allTimeRequests += addRequests;
    current.allTimeTokens += addTokens;
    current.byFeature[feature].requests += addRequests;
    current.byFeature[feature].tokens += addTokens;
    await chrome.storage.local.set({ [AI_USAGE_STORAGE_KEY]: current });
    return current;
  });
}

export function resetAiUsage(): Promise<AiUsageSnapshot> {
  return serializeUsage(async () => {
    const empty = createEmptyAiUsage();
    if (globalThis.chrome?.storage?.local) {
      await chrome.storage.local.set({ [AI_USAGE_STORAGE_KEY]: empty });
    }
    return empty;
  });
}

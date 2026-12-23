import { tr } from '../shared/i18n';
import { aiRoots, destinations, parseCleanup, parseSections, type AiLayout } from '../shared/aiPlan';
import { mergeSections, planBatches, type CombinedChoice, type CombinedPlan } from '../shared/combinedPlan';
import { defaultWorkspace } from '../shared/defaultWorkspace';
import { ungroupedLayout } from '../shared/ungroupedDividers';
import { localSections } from '../shared/workspaceOrganize';
import { resolveAiConfig } from '../shared/aiClient';
import { requestAiPlan } from '../shared/deepseekOrganize';
import type { AppState, RuntimeMessage, TabNode } from '../shared/types';
import { aiMode, authorize, redact } from './aiContext';
import { buildPlanInput, cleanupPool, planPrompts } from './aiPreview';
import type { traceAction } from './operationLog';

export class StalePreviewError extends Error {}

type Preview = Extract<RuntimeMessage, { type: 'PREVIEW_COMBINED' }>;
type Trace = ReturnType<typeof traceAction>;
type Ticket = {
  time: number; key: string; plan: CombinedPlan; windowId: number; workspaceId: string | null;
  layout: AiLayout; moving: boolean;
};
const pending = new Map<string, AbortController>();
const prefix = 'combinedPreview:';
const lifetime = 5 * 60_000;

export function cancelCombined(id: string) {
  pending.get(id)?.abort();
}

export async function combinedTicket(id: string): Promise<Ticket | undefined> {
  const key = prefix + id;
  return (await chrome.storage.session.get(key))[key];
}

async function planKeys() {
  const session = chrome.storage.session;
  const keys = session.getKeys ? await session.getKeys() : Object.keys(await session.get(null) ?? {});
  return keys.filter(k => k.startsWith(prefix));
}

export async function clearCombinedPlans() {
  for (const controller of pending.values()) controller.abort();
  const keys = await planKeys();
  if (keys.length) await chrome.storage.session.remove(keys);
}

async function cacheKey(input: unknown) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(input)));
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('');
}

async function recentPlans() {
  const keys = await planKeys();
  const saved = Object.values(await chrome.storage.session.get<Record<string, Ticket>>(keys));
  saved.sort((a,b) => b.time - a.time);
  const expired = saved.filter((p,i) => i >= 7 || Date.now() - p.time > 30 * 60_000);
  if (expired.length) await chrome.storage.session.remove(expired.map(p => prefix + p.plan.planId));
  return saved.slice(0, 7).filter(p => Date.now() - p.time < lifetime);
}

export async function previewCombined(state: AppState, msg: Preview, trace: Trace) {
  const controller = new AbortController();
  pending.set(msg.requestId, controller);
  try {
    return await analyze(state, msg, trace, controller.signal);
  } finally {
    pending.delete(msg.requestId);
  }
}

async function analyze(state: AppState, msg: Preview, trace: Trace, signal: AbortSignal) {
  const { settings } = state;
  const ws = state.workspaces.find(w => w.id === msg.workspaceId);
  const windowId = msg.workspaceId === null ? msg.windowId : ws?.windowId;
  if (windowId == null) throw new Error(tr("未找到工作区"));
  const moving = !!msg.moveToWorkspaces;
  const targets = moving ? destinations(state, windowId, msg.workspaceId) : [];
  const live = new Map((await chrome.tabs.query({ windowId })).map(t => [t.id,t]));
  const available = (t: TabNode) => {
    const tab = live.get(t.tabId);
    return tab && !tab.pendingUrl && !tab.incognito && tab.url === t.url;
  };
  const valid = (t: TabNode) => available(t) && !live.get(t.tabId)?.pinned &&
    (live.get(t.tabId)?.groupId ?? -1) === (ws?.chromeGroupId ?? -1);
  const tabs = Object.values(state.tabs).filter(t => t.windowId === windowId && t.workspaceId === msg.workspaceId)
    .map(t => ({ ...t, active: live.get(t.tabId)?.active ?? t.active, audible: live.get(t.tabId)?.audible ?? t.audible }));
  const layout = ws ? structuredClone({ rootOrder: ws.rootOrder, dividers: ws.dividers }) : ungroupedLayout(tabs);
  const card = ws ?? defaultWorkspace(state, windowId);
  const { safe, plan, protectedCount } = cleanupPool(state, tabs, msg.workspaceId);
  const progress = (phase: string) => {
    signal.throwIfAborted();
    void chrome.runtime.sendMessage({ type: 'COMBINED_PROGRESS', requestId: msg.requestId, phase,
      total: tabs.length, protectedCount, duplicates: plan.candidates.filter(c => c.category === 'duplicate').length }).catch(() => {});
  };
  progress(tr("正在核对页面和保护规则…"));
  const roots = aiRoots(state, tabs, moving && !ws ? undefined : layout)
    .filter(r => [r.node,...r.descendants].every(valid));
  const candidates = new Map(plan.candidates.map(c => [c.tabId,c]));
  const safeTabs = safe.filter(valid);
  const key = await cacheKey([msg.workspaceId, windowId, moving, settings, layout, card.name, card.todos,
    tabs.map(t => [t.tabId,t.url,t.title,t.parentTabId,t.order,t.manualTag,t.autoTag,t.tagEmoji,t.active,t.audible,valid(t)]),
    plan.candidates.map(c => [c.tabId,c.category,c.keptTabId]), targets.map(w => [w.id,w.name,w.updatedAt])]);
  const recent = await recentPlans();
  const previous = recent.find(t => t.key === key && t.plan.planId === msg.fallbackId)?.plan;
  if (msg.fallbackId && !previous) throw new StalePreviewError(tr("工作区或分析结果已变化，请重新分析"));
  const local = msg.local || !!msg.fallbackId;
  const aiCleanup = !!settings.cleanupUseAi && !local;
  const aiOrganize = !!settings.organizeUseAi && !local;
  const config = resolveAiConfig(settings);
  const rootIds = new Set(roots.map(r => r.node.tabId));
  const localGroups = () => localSections(tabs, settings)
    .map(s => ({ ...s, tabIds: s.tabIds.filter(id => rootIds.has(id)) })).filter(s => s.tabIds.length);
  const choices: CombinedChoice[] = [];
  const cleanIds = new Set<number>();
  for (const tab of safeTabs) {
    const c = candidates.get(tab.tabId);
    if (aiCleanup && c?.category !== 'duplicate' && c?.category !== 'ephemeral') {
      cleanIds.add(tab.tabId);
    } else if (c) {
      const exact = c.category === 'duplicate' && c.keptTabId != null &&
        state.tabs[c.keptTabId]?.url === tab.url && valid(state.tabs[c.keptTabId]);
      choices.push({ tabId: tab.tabId, action: 'close', category: c.category, checked: !!exact,
        keptTabId: c.keptTabId, reason: c.category === 'duplicate' ? (exact ? tr("网址完全一致 · ") : tr("网址相近 · ")) + c.reason : c.reason });
    }
  }
  const result: CombinedPlan = {
    planId: crypto.randomUUID(), tabs, protectedCount, aiCleanup, aiOrganize,
    suggestions: choices, sections: aiOrganize ? [] : localGroups(),
    layout: moving ? undefined : layout, targets: targets.map(({id,name}) => ({id,name})),
  };
  if (previous && !previous.cleanupError) {
    result.suggestions = previous.suggestions;
    result.aiCleanup = previous.aiCleanup;
  }
  if (previous && !previous.organizeError) {
    result.sections = previous.sections;
    result.aiOrganize = previous.aiOrganize;
  }
  const sources = aiOrganize ? [...roots] : [];
  for (const node of safeTabs) if (cleanIds.has(node.tabId) && !(aiOrganize && rootIds.has(node.tabId))) {
    sources.push({ node, descendants: [] });
  }
  if (sources.length) {
    if (!config.ready) return { ok: false, needsApiKey: true };
    if (!await authorize(settings, msg.consent)) return { ok: false, needsConsent: aiMode(settings) };
    const hit = recent.find(t => t.key === key && t.plan.aiCleanup === aiCleanup && t.plan.aiOrganize === aiOrganize &&
      !t.plan.cleanupError && !t.plan.organizeError);
    if (hit && !msg.refresh) return { ok: true, ...hit.plan, cachedAt: hit.time };
    progress(tr("正在读取页面信息…"));
    const { payload, items, original } = await buildPlanInput(state, sources, aiOrganize ? targets : [], card, layout,
      available, aiCleanup ? candidates : new Map(), trace, signal);
    if (settings !== state.settings || sources.some(s => state.tabs[s.node.tabId]?.url !== s.node.url))
      throw new StalePreviewError(tr("页面或设置已变化，请重新分析"));
    const batches = planBatches(items.map(item => ({ ...item,
      organize: aiOrganize && rootIds.has(original(item.tabId)), cleanup: cleanIds.has(original(item.tabId)) })));
    if (batches.length > 1 && msg.batchCount !== batches.length) return { ok: false, batchCount: batches.length };
    const prompt = planPrompts.base +
      (aiCleanup ? planPrompts.cleanup + '仅 cleanup 为 true 的条目可以建议关闭。' : '') +
      (aiOrganize ? planPrompts.grouping + '仅分组 organize 为 true 的页面，包括建议关闭的页面。参考已有主题 topics，尽量复用一致的组名。' +
        (settings.aiOrganizeVirtualFolder ? '同类资料可设置 wrapVirtual 为 true。' : '') +
        (moving ? '优先按 destinations 匹配已有工作区，填写 destination 的 id，否则新建。' : '只在原地分组。') : '') +
      (aiCleanup && aiOrganize ? '合并为同一个 JSON 对象，必须同时包含 sections 和 suggestions 数组。' : '');
    for (const [index,batch] of batches.entries()) {
      progress(batches.length > 1 ? tr("正在分析第 ") + (index + 1) + ' / ' + batches.length + tr(" 批…") : tr("正在分析页面与分类…"));
      trace.step('模型请求', '联合分析 · 第 ' + (index + 1) + '/' + batches.length + ' 批 · ' + batch.length + ' 页');
      const input = { ...payload, tabs: batch, topics: aiOrganize ? [...new Set(result.sections.map(s => s.title))].slice(0,50) : [] };
      if (state.settings !== settings) throw new StalePreviewError(tr("设置已变化，请重新分析"));
      const sanitized = JSON.parse(JSON.stringify(input, (k,v) => typeof v === 'string' && k !== 'id' ? redact(v) : v));
      let data;
      try {
        const raw = await requestAiPlan(config, prompt, sanitized, fetch, 'combined', signal);
        signal.throwIfAborted();
        data = JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/gi, ''));
      } catch (error) {
        signal.throwIfAborted();
        const reason = error instanceof Error && error.message.includes('超时') ? '请求超时' : '模型请求失败或返回格式无效';
        if (aiCleanup) result.cleanupError = reason;
        if (aiOrganize) result.organizeError = reason;
        break;
      }
      if (batch.some(i => i.cleanup)) {
        try {
          const suggestions = parseCleanup(data, batch.filter(i => i.cleanup).map(i => i.tabId));
          for (const s of suggestions) {
            const tabId = original(s.tabId);
            choices.push({ ...s, tabId, checked: false, category: candidates.get(tabId)?.category ?? 'ai' });
          }
        } catch { result.cleanupError = tr("未返回有效的清扫建议"); }
      }
      if (batch.some(i => i.organize)) {
        try {
          const sections = parseSections(data, batch.filter(i => i.organize).map(i => i.tabId),
            payload.destinations, moving, settings.aiOrganizeVirtualFolder);
          for (const s of sections) result.sections.push({ ...s, tabIds: s.tabIds.map(original),
            destination: targets.find((_,i) => 'W' + (i+1) === s.destination)?.id,
            parents: Object.fromEntries(Object.entries(s.parents ?? {}).map(([id,p]) => [original(+id),original(p)])) });
        } catch { result.organizeError = tr("未返回有效的整理方案"); }
      }
    }
    if (result.cleanupError) result.suggestions = [];
    if (result.organizeError) result.sections = [];
    else if (aiOrganize) {
      const covered = new Set(result.sections.flatMap(s => s.tabIds));
      // Model omissions still need a home when the user elects to keep a suggestion.
      const missing = localGroups().map(s => ({ ...s, tabIds: s.tabIds.filter(id => !covered.has(id)) })).filter(s => s.tabIds.length);
      result.sections = mergeSections([...result.sections, ...missing]);
    }
  }
  if (result.cleanupError || result.organizeError) {
    trace.warn(result.cleanupError && result.organizeError ? '联合分析失败' : '部分分析失败');
  }
  progress(tr("正在生成预览…"));
  const ticket: Ticket = { time: Date.now(), key, windowId, workspaceId: msg.workspaceId, layout, moving, plan: result };
  await chrome.storage.session.set({ [prefix + result.planId]: ticket });
  return { ok: true, ...result };
}

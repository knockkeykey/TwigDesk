import { stashDrop, type DroppedImage } from './ballImages';
import { localFavicon } from '../shared/favicon';
import { getColorSpec } from '../shared/colors';
import { defaultWorkspace } from '../shared/defaultWorkspace';
import { tr } from '../shared/i18n';
import { workspaceTargets } from '../shared/workspaceTargets';
import type { AppState, RuntimeMessage, TabNode } from '../shared/types';

// Opaque handles stay valid only for the same live page. A navigation or a
// worker restart must not substitute another site's icon for an old preview.
const iconKeys = new WeakMap<TabNode, { key: string; url: string }>();

function iconKey(tab: TabNode) {
  if (!/^https?:\/\//i.test(tab.url)) return;
  const previous = iconKeys.get(tab);
  if (previous?.url === tab.url) return previous.key;
  const key = crypto.randomUUID();
  iconKeys.set(tab, { key, url: tab.url });
  return key;
}

// Read the browser's local 32px cache in the extension, never request an
// arbitrary site's icon from the host page or expose its URL in an image src.
async function previewIcons(state: AppState, windowId: number, workspaceId: string | null, keys: string[]) {
  const wanted = new Set(keys);
  const icons: Record<string, string> = {};
  const matches = [];
  for (const tab of Object.values(state.tabs)) {
    if (tab.windowId !== windowId || tab.workspaceId !== workspaceId || tab.virtual) continue;
    const icon = iconKeys.get(tab);
    if (icon?.url === tab.url && wanted.has(icon.key)) matches.push(icon);
  }
  await Promise.all(matches.map(async icon => {
    const url = localFavicon(icon.url);
    if (!url) return;
    try {
      const response = await fetch(url);
      if (!response.ok) return;
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length && bytes.length <= 32768) {
        icons[icon.key] = 'data:image/png;base64,' + btoa(String.fromCharCode(...bytes));
      }
    } catch { /* Cache unavailable. Keep the local fallback. */ }
  }));
  return icons;
}

function pagePreview(tab: TabNode) {
  let site = '';
  if (/^https?:/i.test(tab.url)) {
    try { site = new URL(tab.url).hostname.replace(/^www\./, ''); } catch { /* pending navigation */ }
  }
  const raw = tab.title.trim();
  const title = raw && raw !== tab.url && !/^\w+:\/\//i.test(raw) ? raw : site || tr('新标签页');
  const tag = (tab.manualTag ?? tab.autoTag)?.label;
  return { id: tab.tabId, icon: iconKey(tab), title: title.slice(0, 240), detail: [tag, site].filter(Boolean).join(' · ') };
}

export function ballMenu(state: AppState, tabId: number, windowId: number) {
  const tab = state.tabs[tabId];
  if (!tab || tab.windowId !== windowId) return;
  const byWorkspace = new Map<string | null, TabNode[]>();
  let children = 0;
  for (const node of Object.values(state.tabs)) {
    if (node.windowId !== windowId) continue;
    if (node.parentTabId === tabId && node.workspaceId === tab.workspaceId) children++;
    if (node.virtual) continue;
    const group = byWorkspace.get(node.workspaceId) ?? [];
    group.push(node);
    byWorkspace.set(node.workspaceId, group);
  }
  const targets = workspaceTargets(state, windowId).map(ref => {
    const loose = ref.kind === 'ungrouped';
    const ws = loose ? defaultWorkspace(state, windowId) : ref.workspace;
    const name = loose && ws.name === '未分组' ? tr('未分组') : ws.name;
    const id = loose ? null : ws.id;
    const pages = (byWorkspace.get(id) ?? [])
      .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0) || a.order - b.order)
      .map(pagePreview);
    return { id, name, pages, color: getColorSpec(ws.color).hex,
      count: tr('{0} 个网页', pages.length) };
  });
  const recent = (state.recentReturnTabs?.[windowId] ?? []).flatMap(id => {
    const page = state.tabs[id];
    if (!page || page.windowId !== windowId || page.virtual || id === tabId) return [];
    const ws = targets.find(t => t.id === page.workspaceId);
    return [{ ...pagePreview(page), detail: ws?.name ?? '', workspace: page.workspaceId }];
  });
  return {
    recent, recentTitle: tr('最近访问'), previous: tr('上一个'), noRecent: tr('暂无可返回的标签页'),
    release: tr('松手跳转'), releaseCancel: tr('松手取消'), switchTab: tr('切换'), move: tr('移入'),
    gone: tr('无法跳转，标签页可能已关闭或已切换'), cancel: tr('取消'), create: tr('新建工作区'),
    workspaceName: tr('工作区名称'), confirm: tr('确定'), clash: tr('已有同名工作区'),
    use: tr('使用已有工作区'), anyway: tr('继续新建'), drop: tr('松手收纳到工作区'),
    saving: tr('正在保存图片…'), imageFailed: tr('无法读取图片，请下载后重试'),
    targets, current: tab.workspaceId, children, empty: tr('暂无网页'),
    title: tr('快速移入工作区'), single: tr('仅移动当前页'), hide: tr('在此网站隐藏'),
    undo: tr('撤销'), undone: tr('已撤销本次操作'), failed: tr('操作失败，请重试'),
    undoFailed: tr('未能撤销，请核对操作历史'), currentLabel: tr('当前'),
  };
}
export type BallMenu = NonNullable<ReturnType<typeof ballMenu>>;

function tabColor(state: AppState, tab: TabNode) {
  const ws = tab.workspaceId ? state.workspaces.find(w => w.id === tab.workspaceId) : defaultWorkspace(state, tab.windowId);
  return ws && getColorSpec(ws.color).hex;
}

// Only notify visible pages when their color changes. Hidden pages refresh on visibilitychange.
let activeColors = new Map<number, string>();
export function syncBallColors(state: AppState) {
  const next = new Map<number, string>();
  for (const tab of Object.values(state.tabs)) {
    if (!tab.active || tab.virtual || !/^https?:/.test(tab.url)) continue;
    const color = tabColor(state, tab);
    if (!color) continue;
    next.set(tab.tabId, color);
    if (activeColors.get(tab.tabId) !== color) {
      void chrome.tabs.sendMessage?.(tab.tabId, { type: 'BALL_COLOR', color }, { frameId: 0 }).catch(() => {});
    }
  }
  activeColors = next;
}

interface BallRequest {
  action: string; keys?: string[]; target?: string | null; single?: boolean; expectedAction?: string;
  current?: string | null; id?: number; create?: string; url?: string; images?: DroppedImage[];
}

// Never send a full state, history record, or credentials into a web page.
export async function handleBall(
  message: BallRequest, tabId: number, windowId: number, state: AppState, run: (message: RuntimeMessage) => Promise<unknown>
) {
  const tab = state.tabs[tabId];
  if (!tab || tab.windowId !== windowId) return { ok: false };
  if (message.action === 'color') return { color: tabColor(state, tab) };
  if (message.action === 'menu') return ballMenu(state, tabId, windowId);
  if (message.action === 'icons' && message.target !== undefined && Array.isArray(message.keys)) {
    return previewIcons(state, windowId, message.target, message.keys);
  }
  if (message.action === 'undo' && message.expectedAction) {
    const result = await run({ type: 'UNDO', expectedAction: message.expectedAction }) as { ok: boolean; skipped?: number };
    return { ok: result.ok && !result.skipped };
  }
  if ((message.action === 'switch' || message.action === 'recent') && message.id) {
    const dest = state.tabs[message.id];
    if (!dest || dest.virtual || dest.windowId !== windowId) return { ok: false };
    const result = await run(message.action === 'recent'
      ? { type: 'RETURN_TO_RECENT_TAB', tabId: dest.tabId, windowId }
      : { type: 'ACTIVATE_TAB', tabId: dest.tabId, reveal: true, expectedWindowId: windowId }) as { ok: boolean };
    return { ok: result.ok };
  }
  const create = message.create?.trim();
  const target = message.target;
  if (target === undefined || tab.workspaceId !== message.current) return { ok: false };
  const ws = target === null ? defaultWorkspace(state, windowId) : state.workspaces.find(w => w.id === target);
  if (!ws || (ws.windowId !== null && ws.windowId !== windowId)) return { ok: false };
  const name = create || (target === null && ws.name === '未分组' ? tr('未分组') : ws.name);
  if (message.action === 'drop') {
    if (message.images?.length) {
      const ok = await stashDrop(message.images, target, windowId, create, run);
      return { ok, text: ok ? tr('已存入「{0}」的图片暂存', name) : tr('无法读取图片，请下载后重试') };
    }
    if (!message.url || !/^https?:\/\//i.test(message.url)) return { ok: false };
    const url = new URL(message.url);
    if (url.username || url.password) return { ok: false };
    const result = await run({ type: 'CREATE_WORKSPACE_TAB', workspaceId: target, windowId,
      collect: { url: url.href, create } }) as { ok: boolean; duplicate?: boolean };
    return { ok: result.ok, text: result.duplicate ? tr('「{0}」已收纳此链接', name)
      : result.ok ? tr('已收纳到「{0}」', name) : undefined };
  }
  if (message.action !== 'move') return { ok: false };
  const result = await run({
    type: 'MOVE_TAB', tabId, targetWorkspaceId: target, targetParentTabId: null, targetWindowId: windowId,
    quickMove: { from: message.current, single: message.single === true, create },
  }) as { ok: boolean; actionId?: string; pinned?: boolean };
  return { ok: result.ok, actionId: result.actionId, text: result.pinned ? tr('包含固定页，未移动')
    : result.ok ? create ? tr('已新建「{0}」并移入', name) : tr('已移到 {0}', name) : undefined };
}

import { failureCode, logEvent, type LogRow, type LogSource } from '../shared/diagnostics';
import { messageAction } from '../shared/diagnosticActions';
import type { AppState, RuntimeMessage, TabNode, Workspace } from '../shared/types';
import { memberOverlap } from '../shared/tabRestore';

// References expire with this worker instance. Never persist a reverse mapping.
const aliases = new Map<string, number>();
let sequence = 0;
function alias(kind: string, id: string | number | null) {
  if (id == null) return '—';
  if (aliases.size > 20000) aliases.clear();
  const key = kind + id;
  if (!aliases.has(key)) aliases.set(key, ++sequence);
  return kind + aliases.get(key);
}

export function logAutoCollapse(ws: Pick<Workspace, 'id' | 'windowId'>, limit: number) {
  logEvent('工作区自动收起', [alias('W', ws.id), alias('N', ws.windowId), '展开上限 ' + limit].join(' · '));
}

export function logGroupMatch(groupId: number, tabs: chrome.tabs.Tab[], candidates: Workspace[],
  saved: Map<string, TabNode[]>, match?: Workspace) {
  const urls = tabs.map(t => t.url || t.pendingUrl || '');
  const scores = candidates.map(ws => {
    const members = saved.get(ws.id)!;
    return { ws, total: members.length, matched: memberOverlap(urls, members).overlap };
  }).sort((a, b) => b.matched - a.matched);
  const winner = scores.find(item => item.ws === match);
  const reason = winner ? (winner.matched === winner.total && winner.total === tabs.length
    ? '同名组完整匹配' : '同名组部分网址匹配') : candidates.length === 1
    ? '多个浏览器组竞争同一工作区' : '同名分组无法唯一匹配';
  const shown = winner ? [winner] : scores.slice(0, 4);
  logEvent('分组匹配', [
    alias('G', groupId), '原生标签 ' + tabs.length, '候选工作区 ' + candidates.length,
    ...shown.map(({ws, matched, total}) => alias('W', ws.id) + ' 网址匹配 ' + matched + '/' + total),
    winner ? '已关联' : '保留记录，暂停补开',
  ].join(' · '), false, { warning: !winner, reason });
}

export function locationOf(state: AppState, id: number) {
  const node = state.tabs[id];
  if (!node) return alias('T', id);
  const order = Number.isInteger(node.order) ? node.order : '—';
  return [node.virtual ? '虚拟 ' + alias('T', id) : alias('T', id), alias('W', node.workspaceId), '父级 ' + alias('T', node.parentTabId),
    '位置 ' + order, ...(node.windowId == null ? [] : [alias('N', node.windowId)])].join(' · ');
}

// The native group is the input snapshot. The location is the tree decision
// before any asynchronous grouping or deduplication can change it.
export function tabPlacementDetail(state: AppState, tab: chrome.tabs.Tab, info: {
  event: '创建' | '更新先到' | '地址补齐' | '导航';
  wake: boolean;
  sourceTabId?: number;
  previousActiveId?: number;
  usedPrevious: boolean;
}) {
  const source = info.sourceTabId !== undefined ? '导航来源 ' + alias('T', info.sourceTabId)
    : tab.openerTabId !== undefined ? '浏览器来源 ' + alias('T', tab.openerTabId)
    : info.usedPrevious ? '采用上一页' : '无明确来源';
  return [
    locationOf(state, tab.id!), info.event, info.wake && '唤醒补位',
    tab.active ? '前台' : '后台', source,
    '上一页 ' + alias('T', info.previousActiveId ?? null),
    '原生组 ' + alias('G', tab.groupId != null && tab.groupId >= 0 ? tab.groupId : null),
  ].filter(Boolean).join(' · ');
}

function position(msg: RuntimeMessage, state: AppState) {
  if ('tabId' in msg && msg.tabId != null) return locationOf(state, msg.tabId);
  if (msg.type === 'CREATE_SIBLING_TAB') return locationOf(state, msg.sourceTabId);
  if (msg.type === 'CREATE_CHILD_TAB') return locationOf(state, msg.parentTabId);
  if (!('workspaceId' in msg) || !msg.workspaceId) return '';
  const workspace = alias('W', msg.workspaceId);
  if (msg.type === 'MOVE_WORKSPACE_TO_WINDOW') {
    const windowId = state.workspaces.find(ws => ws.id === msg.workspaceId)?.windowId;
    return workspace + ' · ' + alias('N', windowId ?? null);
  }
  if ('dividerId' in msg) return workspace + ' · ' + alias('D', msg.dividerId);
  if (msg.type !== 'REORDER_WORKSPACE_ITEM') return workspace;
  const item = msg.item;
  const order = state.workspaces.find(w => w.id === msg.workspaceId)?.rootOrder ?? [];
  if (!item || !Array.isArray(order)) return workspace;
  const index = order.findIndex(entry => entry.kind === 'tab'
    ? item.kind === 'tab' && item.tabId === entry.tabId
    : item.kind === 'divider' && item.id === entry.id);
  const ref = item.kind === 'tab' ? alias('T', item.tabId) : alias('D', item.id);
  return workspace + ' · ' + ref + ' · 位置 ' + (index < 0 ? '—' : index);
}

function intent(msg: RuntimeMessage) {
  switch (msg.type) {
    case 'APPLY_COMBINED': return '所选 ' + msg.tabIds.length + ' · 计划分组 ' + msg.sections.length;
    case 'PREVIEW_COMBINED':
    case 'PREVIEW_AI_ORGANIZE_WORKSPACE':
    case 'PREVIEW_AI_CLEANUP':
      return (msg.workspaceId === null ? (msg.moveToWorkspaces ? '未分组跨区' : '未分组') : '工作区') + (msg.consent ? ' · 确认授权' : '');
    case 'APPLY_AI_UNGROUPED':
      return (msg.moveToWorkspaces ? '移入工作区' : '未分组内分类') + ' · 计划分组 ' + msg.sections.length;
    case 'APPLY_AI_ORGANIZE_WORKSPACE':
      return Array.isArray(msg.sections) ? '计划分组 ' + msg.sections.length : '';
    case 'EXECUTE_WORKSPACE_CLEANUP': {
      if (!msg.aiActions || !Array.isArray(msg.tabIds)) return '';
      return [msg.workspaceId === null ? '未分组' : '工作区', '所选 ' + new Set(msg.tabIds).size].join(' · ');
    }
    case 'MOVE_TAB':
      return ['目标', alias('W', msg.targetWorkspaceId), '父级', alias('T', msg.targetParentTabId),
        msg.targetWindowId == null ? '' : alias('N', msg.targetWindowId),
        msg.referenceTabId == null ? '' : alias('T', msg.referenceTabId) + (msg.position === 'before' ? '前' : '后')].join(' ').trim();
    case 'REORDER_WORKSPACE_ITEM': {
      if (!msg.target) return '';
      const target = msg.target.kind === 'tab' ? alias('T', msg.target.tabId) : alias('D', msg.target.id);
      return '目标 ' + target + (msg.position === 'before' ? '前' : '后');
    }
    case 'MOVE_WORKSPACE_TO_WINDOW': return '目标 ' + alias('N', msg.targetWindowId);
    case 'CREATE_VIRTUAL_TAB': return msg.placement?.mode === 'wrap' && Array.isArray(msg.placement.tabIds)
      ? '归组 ' + msg.placement.tabIds.length + ' 项' : '根级';
    case 'CLOSE_TAB': return msg.includeSubtree ? '包含子树' : '仅当前';
    case 'CLOSE_TABS': return Array.isArray(msg.tabIds) ? '所选 ' + new Set(msg.tabIds).size + ' 项' : '';
    case 'UPDATE_WORKSPACE': return msg.patch.todosEnabled === undefined ? '' : msg.patch.todosEnabled ? '开启待办' : '关闭待办';
    case 'DELETE_WORKSPACE': return msg.closeTabs ? '同时关闭标签' : '保留标签';
    case 'RESTORE_SNAPSHOT': return '选中工作区 ' + (Array.isArray(msg.workspaceIds) ? msg.workspaceIds.length : 0);
    case 'UPDATE_SETTINGS': return msg.settings?.dedupEnabled ? '自动去重开' : '自动去重关';
    default: return '';
  }
}

type Result = {
  cleanupError?: string; organizeError?: string;
  ok?: boolean; error?: unknown; workspace?: { id: string }; tabId?: number;
  batchCount?: number; organizedCount?: number; needsConsent?: 'standard' | 'deep'; snapshotBlocked?: boolean; duplicate?: boolean; stale?: boolean; partial?: boolean;
  divider?: { id: string }; groupCount?: number; restored?: number; reopened?: number; skipped?: number | boolean; closedCount?: number;
  updatedCount?: number; failedCount?: number; added?: number; missingImages?: unknown[];
};

function counts(res: Result) {
  return Object.entries({ 分组: res.groupCount, 整理: res.organizedCount, 恢复: res.restored, 重开: res.reopened, 跳过: res.skipped, 关闭: res.closedCount,
    更新: res.updatedCount, 失败: res.failedCount, 新增: res.added, 缺图: res.missingImages?.length })
    .filter(([, value]) => Number.isSafeInteger(value)).map(([name, value]) => name + value).join(' ');
}

let requestNumber = 0;
export const nextTrace = () => ++requestNumber;
export const tabAlias = (id: number) => alias('T', id);
export function traceAction(msg: RuntimeMessage, current: () => AppState, source: LogSource) {
  const action = messageAction(msg);
  const trace = nextTrace();
  const started = Date.now();
  const quiet = ['GET_STATE', 'LIST_SNAPSHOTS', 'GET_SNAPSHOT', 'CHECK_SNAPSHOT_IMAGES'].includes(msg.type);
  let before = '';
  let rejected: string | undefined;
  let caution: string | undefined;
  let queueMs = 0;
  if (!quiet) {
    logEvent(action, [msg.skipSafetySnapshot ? '跳过安全快照' : '', intent(msg)].filter(Boolean).join(' '),
      false, { source, trace, phase: '收到' });
  }
  return {
    id: trace,
    detail: '',
    step(phase: NonNullable<LogRow['phase']>, detail: string) {
      this.phase = phase;
      logEvent(action, detail, false, { source, trace, phase });
    },
    warn(reason: string) { caution = reason; },
    phase: '初始化' as LogRow['phase'],
    reject(reason: string) {
      rejected = reason;
      return { ok: false };
    },
    dequeue() { queueMs = Date.now() - started; },
    initialized() {
      this.phase = '校验';
      before = position(msg, current());
    },
    finish(response: unknown) {
      const res = (response ?? {}) as Result;
      const waiting = !!res.needsConsent && (msg.type === 'PREVIEW_AI_ORGANIZE_WORKSPACE' || msg.type === 'PREVIEW_AI_CLEANUP' || msg.type === 'PREVIEW_COMBINED');
      // A failed combined preview still has an OK ticket for local fallback.
      const noPlan = msg.type === 'PREVIEW_COMBINED' && !!res.cleanupError && !!res.organizeError;
      const failed = noPlan || (res.ok !== true && !waiting && !res.batchCount);
      const durationMs = Date.now() - started;
      const warning = !failed && Boolean(caution || res.partial || res.skipped || res.missingImages?.length || res.error);
      if (quiet && !failed && !warning && durationMs < 1500) return;
      const after = res.tabId != null ? locationOf(current(), res.tabId)
        : res.workspace?.id ? alias('W', res.workspace.id) : position(msg, current());
      const path = res.divider ? before + ' · ' + alias('D', res.divider.id)
        : before && before !== after ? before + ' → ' + after : after;
      const reason = rejected ?? (noPlan ? caution : res.stale ? '预览已失效' : res.duplicate ? '重复收藏'
        : res.failedCount ? '批量操作失败' : failed || res.error ? failureCode(res.error)
        : res.missingImages?.length ? '图片缺失' : res.skipped ? '有跳过项' : res.partial ? '部分完成' : caution);
      logEvent(action, [this.detail, counts(res), path].filter(Boolean).join(' · '), failed, {
        source, trace, durationMs, queueMs, reason, warning,
        phase: waiting ? '等待授权' : res.snapshotBlocked ? '安全快照' : failed ? this.phase : '完成',
      });
    },
  };
}

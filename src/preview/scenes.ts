import { tr } from '../shared/i18n';
import { createDemoState } from '../demo/demoData';
import { createDefaultSettings } from '../shared/storage';
import type { ThemeMode } from '../shared/types';

export const scenes = {
  get overview() { return tr("工作区总览"); },
  get ai() { return tr("AI 整理与清扫"); },
  get 'todos-themes'() { return tr("待办与日历"); },
  get widgets() { return tr("常用链接与久坐提醒"); },
  get 'browser-groups'() { return tr("未分组标签"); },
  get empty() { return tr("空白工作区"); },
};
export type Scene = keyof typeof scenes;

export function scenario(scene: Scene, theme: ThemeMode) {
  const state = createDemoState(scene === 'ai' || scene === 'empty' ? 'overview' : scene, theme);
  state.settings = {
    ...createDefaultSettings(), theme, deepseekApiKey: tr("仅限演示"),
    organizeUseAi: true, cleanupUseAi: true,
  };
  if (scene === 'empty') {
    state.tabs = {};
    state.workspaces = [];
    state.panelOrder = [];
    state.widgets = [];
  }
  if (scene === 'ai') {
    const ws = state.workspaces[0];
    ws.dividers = [];
    ws.rootOrder = ws.rootOrder.filter(row => row.kind === 'tab');
    for (const [index, id] of [4001, 4002, 1005, 4002].entries()) {
      const tabId = 5000 + index;
      state.tabs[tabId] = { ...state.tabs[id], workspaceId: ws.id, tabId, order: 5 + index, autoTag: null };
      ws.rootOrder.push({ kind: 'tab', tabId });
    }
    state.tabs[5000].lastAccessed = Date.now() - 12 * 86400000;
    state.tabs[5002].title = tr("搜索结果 · 侧边栏交互");
    state.tabs[5002].url = 'https://www.google.com/search?q=sidebar';
  }
  if (state.tabs[1002]) state.recentReturnTabs = { 1: [1002, 1001] };
  return state;
}

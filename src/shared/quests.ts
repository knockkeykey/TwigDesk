import { tr } from './i18n';
import { trackUiEvent } from './analytics';
import { DEFAULT_TOOLBAR } from './toolbar';
import type { RuntimeMessage } from './types';

export const questPage = 'options.html#quests';
export const mainQuests = ['panel', 'tree', 'workspace', 'tag', 'todo', 'widget', 'snapshot'] as const;
export const toolbarQuests = ['search', ...DEFAULT_TOOLBAR, 'settings'] as const;
export type ToolbarQuest = typeof toolbarQuests[number];
export const quests = [...mainQuests, ...toolbarQuests, 'deepseek'] as const;
export type Quest = typeof quests[number];

export const questTitles: Record<Quest, string> = {
  get panel() { return tr("安顿好侧边栏"); },
  get tree() { return tr("长出第一条分支"); },
  get workspace() { return tr("新建一个工作区"); },
  get tag() { return tr("给网页打个标签"); },
  get todo() { return tr("记下一条待办"); },
  get widget() { return tr("添加一个小组件"); },
  get snapshot() { return tr("保存一份快照"); },
  get search() { return tr("搜索已打开的网页"); },
  get undo() { return tr("撤回上一步"); },
  get redo() { return tr("重做刚撤回的操作"); },
  get collapse() { return tr("一键折叠或展开"); },
  get playing() { return tr("静音或恢复声音"); },
  get locate() { return tr("定位当前标签页"); },
  get recent() { return tr("返回上一个标签页"); },
  get add() { return tr("打开新建菜单"); },
  get settings() { return tr("从侧边栏打开设置"); },
  get deepseek() { return tr("连接 AI"); },
};

// Separate, monotonic flags keep concurrent windows from overwriting each other.
// No page data, settings or credentials belong to the quest history.
export const questKey = (id: Quest) => 'twigdesk_quest_' + id;
const recorded = new Set<Quest>();
export async function completeQuest(id: Quest): Promise<boolean> {
  if (recorded.has(id)) return false;
  const key = questKey(id);
  // Concurrent panels can discover the same first branch or search together.
  const write = async () => {
    if ((await chrome.storage.local.get(key))[key]) return false;
    await chrome.storage.local.set({ [key]: true });
    return true;
  };
  const first = globalThis.navigator?.locks ? await navigator.locks.request(key, write) : await write();
  recorded.add(id);
  if (first && typeof window !== 'undefined') {
    trackUiEvent('quest_completed', { quest_id: id });
  }
  return first;
}

export function earnedQuest(message: RuntimeMessage, savedKey?: string): Quest | undefined {
  switch (message.type) {
    case 'CREATE_WORKSPACE':
    case 'CREATE_WORKSPACE_WITH_TAB': return 'workspace';
    case 'CREATE_WIDGET': return 'widget';
    case 'ADD_TODO': return 'todo';
    case 'SET_TAB_TAG': return message.tag?.label.trim() ? 'tag' : undefined;
    case 'CREATE_SNAPSHOT': return message.scheduled ? undefined : 'snapshot';
    case 'TEST_DEEPSEEK_CONNECTION':
      return savedKey?.trim() && message.apiKey.trim() === savedKey.trim() ? 'deepseek' : undefined;
    case 'TEST_AI_CONNECTION':
      return 'deepseek';
  }
}

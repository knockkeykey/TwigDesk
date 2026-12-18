import type { Quest } from './quests';

export type PanelQuest = Exclude<Quest, 'snapshot' | 'deepseek' | 'panel'>;

export const guideSteps: Record<PanelQuest, string[]> = {
  workspace: ['点顶部的「＋」', '选「新建工作区」'],
  widget: ['点顶部的「＋」', '选「常用链接」或「久坐提醒」'],
  tree: ['右键点击一个网页', '选「新建子标签页」'],
  tag: ['右键点击一个网页', '选「手动设置标签」', '输入标签，按回车'],
  todo: ['点工作区的「…」', '打开「待办」开关', '输入一件事，按回车'],
  search: ['在搜索框里输入关键词'],
  undo: ['点「撤回」'],
  redo: ['点「重做」'],
  collapse: ['点双箭头折叠或展开'],
  playing: ['点喇叭切换声音'],
  locate: ['点定位图标'],
  recent: ['点返回箭头'],
  add: ['点顶部的「＋」'],
  settings: ['点右下角的齿轮打开设置'],
};

export type GuideProgress = { steps: string[]; index: number; hint?: string };
export type GuideSession = { id: PanelQuest; token: string };
export type GuideMessage =
  | { type: 'start'; session: GuideSession }
  | { type: 'ready' | 'closed' }
  | { type: 'progress'; token: string; progress: GuideProgress }
  | { type: 'stop'; token: string };

// The task page and docked panel can mount in either order. Keep the guide
// local to their window and lifetime, separate from permanent quest flags.
export function guideChannel(windowId: number, receive: (message: GuideMessage) => void) {
  const channel = new BroadcastChannel('twigdesk-guide-' + windowId);
  channel.onmessage = event => receive(event.data);
  return {
    send: (message: GuideMessage) => channel.postMessage(message),
    close: () => channel.close(),
  };
}

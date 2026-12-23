import { tr } from './i18n';
import type { Quest } from './quests';

export type PanelQuest = Exclude<Quest, 'snapshot' | 'deepseek' | 'panel'>;

export const guideSteps: Record<PanelQuest, string[]> = {
  get workspace() { return [tr("点顶部的「＋」"), tr("选「新建工作区」")]; },
  get widget() { return [tr("点顶部的「＋」"), tr("选「常用链接」或「久坐提醒」")]; },
  get tree() { return [tr("右键点击一个网页"), tr("选「新建子标签页」")]; },
  get tag() { return [tr("右键点击一个网页"), tr("选「手动设置标签」"), tr("输入标签，按回车")]; },
  get todo() { return [tr("点工作区的「…」"), tr("打开「待办」开关"), tr("输入一件事，按回车")]; },
  get search() { return [tr("在搜索框里输入关键词")]; },
  get undo() { return [tr("点「撤回」")]; },
  get redo() { return [tr("点「重做」")]; },
  get collapse() { return [tr("点双箭头折叠或展开")]; },
  get playing() { return [tr("点喇叭切换声音")]; },
  get locate() { return [tr("点定位图标")]; },
  get recent() { return [tr("点返回箭头")]; },
  get add() { return [tr("点顶部的「＋」")]; },
  get settings() { return [tr("点右下角的齿轮打开设置")]; },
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

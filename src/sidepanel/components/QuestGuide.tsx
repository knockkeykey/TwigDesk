import { tr } from '../../shared/i18n';
import { trackUiEvent } from '../../shared/analytics';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { createQuestTour } from '../../shared/questTour';
import {
  guideChannel, guideSteps, type GuideProgress, type GuideSession, type PanelQuest,
} from '../../shared/questGuide';

const find = (selector: string, root: ParentNode = document) => root.querySelector<HTMLElement>(selector);
const addButton = '.sp-add-wrap > button';
const openMenu = '.sp-add-menu:not([data-presence="exiting"])';

const workspace = '[id^="ws-card-"]';
const withTodos = workspace + '.has-todos';

function nextAction(id: PanelQuest, startedEmpty: boolean, hadTodos: boolean) {
  const steps = guideSteps[id];
  const action = (target: HTMLElement | null, index = 0, labels = steps, hint?: string) =>
    ({ target, progress: { index, steps: labels, hint } });
  const add = (labels: string[]) => {
    const kind = id === 'widget' ? 'quickLinks' : 'workspace';
    const item = find(`${openMenu} [data-create="${kind}"]`);
    const button = find(addButton);
    return item ? action(item, 1, labels) : action(button, 0, labels,
      button ? undefined : tr("请在设置的「外观与侧边栏」中恢复「＋」"));
  };
  if (id === 'workspace' || id === 'widget') return add(steps);

  if (id === 'tree' || id === 'tag') {
    const input = find('.tag-input');
    if (id === 'tag' && input) return action(input, 2);
    const item = find(id === 'tag' ? '[aria-keyshortcuts="T"]' : '[aria-keyshortcuts="C"]');
    if (item) return action(item, 1);
    const visibleRows = '.workspace-panel:not([aria-hidden]) .tab-row:not(.is-virtual)';
    const row = find(visibleRows + '[data-webpage]') ?? find(visibleRows);
    if (row) return action(row);
    const expand = find('.sp-search-clear, .ws-collapse-btn[aria-expanded="false"], .ws-segmented[data-active="todos"] button:first-child');
    return action(expand, 0, steps, expand?.matches('.sp-search-clear') ? tr("先清空搜索") :
      expand?.matches('.ws-collapse-btn') ? tr("先展开工作区") : expand ? tr("先切回「链接树」") : tr("先打开一个网页"));
  }

  if (id === 'todo') {
    const clear = find('.sp-search-clear');
    if (clear) return action(clear, 0, steps, tr("先清空搜索"));
    const card = find(withTodos) ?? find(workspace);
    if (!card) return add([...guideSteps.workspace, ...steps]);

    // Retain the earlier steps after creating a workspace or enabling its list.
    const prefix = startedEmpty ? guideSteps.workspace : [];
    const todo = (target: HTMLElement | null, index: number, labels = steps) =>
      action(target, prefix.length + index, [...prefix, ...labels]);
    const toggle = find('.ws-more-menu:not([data-presence="exiting"]) .ws-todos-toggle[aria-checked="false"]');
    if (toggle) return todo(toggle, 1);
    if (!card.matches(withTodos)) return todo(find('.ws-header-right [aria-expanded][data-workspace-more]', card), 0);
    const existing = [tr("展开工作区"), tr("点「待办」"), steps[2]];
    const expand = find('.ws-collapse-btn[aria-expanded="false"]', card);
    if (expand) return todo(expand, 0, existing);
    const input = find('.todo-add-input', card);
    if (input) return todo(input, 2, hadTodos ? existing : steps);
    return todo(find('.ws-segmented button:last-child', card), 1, existing);
  }

  const button = find(id === 'search' ? '.sp-search-bar' : id === 'add' ? addButton :
    id === 'playing' ? '.sp-playing-button' : `[data-toolbar-key="${id}"]`);
  if (button && !button.matches(':disabled')) return action(button);
  const hints: Partial<Record<PanelQuest, string>> = {
    undo: tr("先给网页打个标签，再撤回"),
    redo: tr("先撤回一次，再点重做"),
    playing: tr("先播放一段有声音的视频"),
    recent: tr("先在这个窗口切换一次标签页"),
  };
  return action(null, 0, steps, hints[id] ?? tr("请在设置的「外观与侧边栏」中恢复这个按钮"));
}

export function QuestGuide({ windowId }: { windowId: number }) {
  const channel = useRef<ReturnType<typeof guideChannel>>();
  const [session, setSession] = useState<GuideSession>();
  const [progress, setProgress] = useState<GuideProgress>();

  useEffect(() => {
    const port = guideChannel(windowId, message => {
      if (message.type === 'start') setSession(message.session);
      if (message.type === 'stop') setSession(current => current?.token === message.token ? undefined : current);
    });
    channel.current = port;
    port.send({ type: 'ready' });
    const closed = () => port.send({ type: 'closed' });
    window.addEventListener('pagehide', closed);
    return () => {
      window.removeEventListener('pagehide', closed);
      closed();
      port.close();
    };
  }, [windowId]);

  useLayoutEffect(() => {
    if (!session) return;
    // Menus may be portalled, dismissed with Escape or removed by an external
    // state change. Follow the available control, never an assumed click count.
    const tour = createQuestTour(session.id, stop);
    const startedEmpty = session.id === 'todo' && !find(workspace) && !find('.sp-search-clear');
    const hadTodos = session.id === 'todo' && !!find(withTodos);
    let previous: ReturnType<typeof nextAction> | undefined;
    const sync = () => {
      const next = nextAction(session.id, startedEmpty, hadTodos);
      if (previous?.target === next.target && JSON.stringify(previous.progress) === JSON.stringify(next.progress)) return;
      previous = next;
      const { steps, index, hint } = next.progress;
      if (next.target) tour.show(next.target, hint ?? steps[index], index + 2, steps.length + 1);
      else tour.destroy();
      setProgress(next.target ? undefined : next.progress);
      channel.current?.send({ type: 'progress', token: session.token, progress: next.progress });
    };
    const observer = new MutationObserver(sync);
    observer.observe(document.body, {
      childList: true, subtree: true, attributeFilter: ['aria-expanded', 'aria-hidden', 'data-presence', 'disabled'],
    });
    sync();
    return () => {
      observer.disconnect();
      tour.destroy();
    };
  }, [session]);

  function stop() {
    if (!session) return;
    trackUiEvent('quest_stopped', { quest_id: session.id });
    channel.current?.send({ type: 'stop', token: session.token });
    setSession(undefined);
  }

  if (!session || !progress) return null;
  const { index, steps, hint } = progress;
  return <div className="sp-quest-guide">
    <span role="status"><b>{index + 2} / {steps.length + 1}</b>{hint ?? steps[index]}</span>
    <button type="button" aria-label={tr("结束引导")} title={tr("结束引导")} onClick={stop}><X size={14} /></button>
  </div>;
}

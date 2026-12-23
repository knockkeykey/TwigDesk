import { tr } from '../shared/i18n';
import { trackUiEvent } from '../shared/analytics';
import { SidePanelSettings } from './SidePanelSettings';
import { createQuestTour } from '../shared/questTour';
import { useEffect, useRef, useState } from 'react';
import {
  Camera, Check, CircleCheck, FolderPlus, GitFork, LayoutGrid,
  ListChecks, PanelLeft, Search, Settings, Sparkles, Star, Tag, Trophy,
} from 'lucide-react';
import { completeQuest, mainQuests, quests, questTitles, toolbarQuests, type Quest } from '../shared/quests';
import { DEFAULT_TOOLBAR, toolbarOrder, type ToolbarAction } from '../shared/toolbar';
import { guideSteps, type GuideProgress } from '../shared/questGuide';
import { useQuestGuide } from './useQuestGuide';
import { useQuests } from '../shared/useQuests';
import { toolbarButtons } from './ToolbarSettings';
import { QuestGarden } from './QuestGarden';
import './quests.css';

const steps: Record<Quest, readonly [typeof Camera, string, string, string]> = {
  get panel() { return [PanelLeft, '#2480ec', tr("打开 TwigDesk，确认侧边栏放在顺手的一边。"), tr("打开侧边栏")] as const; },
  get tree() { return [GitFork, '#169775', tr("把相关网页连成一棵树，方便回到最初的页面。"), tr("去试试")] as const; },
  get workspace() { return [FolderPlus, '#df8a18', tr("把同一个项目的网页放在一起。"), tr("去新建")] as const; },
  get tag() { return [Tag, '#9760db', tr("给网页加个「稍后读」之类的标记，方便下次查找。"), tr("去标记")] as const; },
  get todo() { return [ListChecks, '#179895', tr("把要做的事记在对应的工作区里。"), tr("去记录")] as const; },
  get widget() { return [LayoutGrid, '#e07751', tr("把常用链接或休息提醒放在手边。"), tr("去添加")] as const; },
  get snapshot() { return [Camera, '#427de0', tr("在「快照与本地备份」中点「立即快照」，为当前的工作区留一个恢复点。"), tr("去保存")] as const; },
  get search() { return [Search, '#2480ec', tr("在侧边栏顶部的搜索框输入网页标题、网址或标签的一部分，按 Esc 清空。"), tr("去搜索")] as const; },
  get undo() { return [toolbarButtons.undo.Icon, '#9760db', tr("先给网页打个标签，再点顶部的「撤回」，取消刚才的修改。"), tr("去撤回")] as const; },
  get redo() { return [toolbarButtons.redo.Icon, '#9760db', tr("撤回后，直接点顶部的「重做」，把刚才的修改恢复回来。"), tr("去重做")] as const; },
  get collapse() { return [toolbarButtons.collapse.Icon, '#169775', tr("点顶部的双箭头收起工作区，再点一次可以展开。"), tr("去试试")] as const; },
  get playing() { return [toolbarButtons.playing.Icon, '#df8a18', tr("播放一段有声音的视频，点顶部的喇叭让正在出声的网页静音。再点一次可恢复声音。"), tr("去试试")] as const; },
  get locate() { return [toolbarButtons.locate.Icon, '#2480ec', tr("点顶部的定位图标，在侧边栏找到当前正在看的网页。"), tr("去定位")] as const; },
  get recent() { return [toolbarButtons.recent.Icon, '#179895', tr("在同一窗口切换一次标签页，再点顶部的返回箭头，回到上一个网页。"), tr("去返回")] as const; },
  get add() { return [toolbarButtons.add.Icon, '#e07751', tr("点顶部的「＋」，看看可以新建哪些内容。"), tr("去打开")] as const; },
  get settings() { return [Settings, '#427de0', tr("点侧边栏右下角的齿轮打开设置。在「外观与侧边栏」里可以调节搜索框宽度和按钮顺序。"), tr("去打开")] as const; },
  get deepseek() { return [Sparkles, '#7357d2', tr("填入自己的 AI API Key，点击「测试连接」。连接成功即可解锁这颗星。"), tr("去配置")] as const; },
};
const chapters = [
  { get title() { return tr("搭好工作台"); }, tasks: mainQuests.slice(0, 3) },
  { get title() { return tr("用好工作区"); }, tasks: mainQuests.slice(3) },
  { get title() { return tr("熟悉侧边栏工具"); }, tasks: toolbarQuests, optional: true },
  { get title() { return tr("AI 进阶"); }, tasks: ['deepseek'] as Quest[], optional: true },
];
const ranks = [
  { stars: 0, get name() { return tr("新芽探索者"); } },
  { stars: 2, get name() { return tr("枝叶培育者"); } },
  { stars: 5, get name() { return tr("工作区园丁"); } },
  { stars: mainQuests.length, get name() { return tr("标签树大师"); } },
];

export function QuestPanel({ toolbar, searchHidden }: {
  toolbar?: ToolbarAction[]; searchHidden?: boolean;
}) {
  const { done, error, reward } = useQuests();
  const { guide, progress, setGuide } = useQuestGuide(done);
  const [failure, setFailure] = useState<{ id: Quest; text: string }>();

  if (error) return <p role="alert">{tr("未能读取新手任务进度，请刷新重试。")}</p>;
  if (!done) return <p role="status">{tr("正在读取新手任务…")}</p>;

  const count = mainQuests.filter(id => done.has(id)).length;
  const level = ranks.filter(rank => rank.stars <= count).length;
  const rank = ranks[level - 1];
  const nextRank = ranks[level];
  const upgraded = reward && mainQuests.some(id => id === reward) && count === rank.stars;
  const all = done.size === quests.length;
  const next = quests.find(id => !done.has(id));
  const visible = toolbarOrder(toolbar);

  async function start(id: Quest) {
    setFailure(undefined);
    if (guide !== id || id !== 'panel') trackUiEvent('quest_started', { quest_id: id });
    if (id === 'snapshot' || id === 'deepseek') {
      window.location.hash = 'quest-' + id;
      return;
    }
    if (id === 'panel' && guide === id) {
      try { await completeQuest('panel'); }
      catch { setFailure({ id, text: tr("进度未能保存，请重试。") }); }
      return;
    }
    try {
      const { id: windowId } = await chrome.windows.getCurrent();
      if (windowId == null) throw new Error();
      try {
        await chrome.sidePanel.open({ windowId });
      } catch {
        // A browser can allow manual opening but reject the programmatic shortcut.
        const panels = await chrome.runtime.getContexts({
          contextTypes: [chrome.runtime.ContextType.SIDE_PANEL], windowIds: [windowId],
        });
        if (!panels.length) throw new Error();
      }
      setGuide({ id, windowId, token: crypto.randomUUID() });
    } catch {
      trackUiEvent('quest_open_failed', { quest_id: id });
      setGuide(undefined);
      setFailure({ id, text: tr("请点击浏览器工具栏「扩展程序」中的 TwigDesk 打开侧边栏。") });
    }
  }

  return <div className="quests">
    <header className="quest-hero" data-level={level}>
      {reward && <div key={reward} className="quest-burst" aria-hidden="true">
        {[0, 60, 120, 180, 240, 300].map(angle => <i key={angle} style={{ rotate: angle + 'deg' }} />)}
      </div>}
      <QuestGarden level={level} bonus={done.has('deepseek')} />
      <div className="quest-summary">
        <div className="quest-rank"><Trophy size={15} /> Lv.{level} · {rank.name}</div>
        <h2>{all ? tr("全星通关！") : !nextRank ? tr("主线通关！") : tr("养成你的标签树")}</h2>
        <p>{all ? tr("你集齐了所有星星，标签树也长大了。") : !nextRank ?
          tr("基础任务已完成，继续收集选做任务的星星吧。") : count === 0 ?
          tr("完成任务摘星，让小树长大。集齐 {0} 颗主线星即可通关。", mainQuests.length) :
          tr("再完成 {0} 个主线任务，解锁「{1}」。", nextRank.stars - count, nextRank.name)}</p>
        <div className="quest-progress">
          <div role="progressbar" aria-label={tr("已收集星星")} aria-valuenow={done.size}
            aria-valuemin={0} aria-valuemax={quests.length}>
            {quests.map((id, index) => <i key={id} className={index < done.size ? 'earned' : ''}/>)}
          </div>
          <Star size={18} fill="#ffce44" stroke="#da8b0e" />{done.size} / {quests.length}
        </div>
      </div>
    </header>
    {chapters.map(({ title, tasks, optional }) => {
      const earned = tasks.filter(id => done.has(id)).length;
      return <section className="quest-chapter" key={title}>
        <h3>{title}{optional && <small>{tr("选做 · 不影响主线通关")}</small>}
          <span>{earned === tasks.length && <Trophy size={14} />} {earned} / {tasks.length}</span>
        </h3>
        <ul>{tasks.map(id => {
          const [Icon, color, hint, action] = steps[id];
          const complete = done.has(id);
          const current = guide === id && !complete;
          const key = id === 'workspace' || id === 'widget' ? 'add' : id;
          const hidden = key === 'search' && searchHidden ? 'search' : DEFAULT_TOOLBAR.find(action => action === key && !visible.includes(action));
          return <li key={id} data-quest={id} data-done={complete}>
            <span className="quest-icon" style={{color}}><Icon size={22} /></span>
            <div className="quest-text">
              <h4>{questTitles[id]}</h4>
              <p>{hint} {id === 'panel' && <SidePanelSettings compact showQuestTip={current} />}</p>
              {id !== 'panel' && id !== 'snapshot' && id !== 'deepseek' &&
                (current || guideSteps[id].length > 1) &&
                <QuestSteps steps={guideSteps[id]} complete={complete} active={current}
                  progress={current ? progress : undefined} />}
              {failure?.id === id && !complete && <p role="alert">{failure.text}</p>}
            </div>
            {complete ? <span className="quest-done"><CircleCheck size={16}/>{tr("已完成")}</span> :
              hidden ?
                <a className="quest-action" href="#toolbar">{tr("恢复「{0}」", hidden === 'add' ? '＋' : toolbarButtons[hidden].label)}</a> :
              current && id !== 'panel' && progress ?
                <button type="button" className="quest-action quest-stop" onClick={() => { trackUiEvent('quest_stopped', { quest_id: id }); setGuide(undefined); }}>{tr("结束引导")}</button> :
              <button type="button" className="quest-action" data-next={next === id} onClick={() => void start(id)}>
                {current && id === 'panel' ? <><Check size={14}/>{tr("确认位置")}</> : current ? tr("重新打开") : action}
              </button>}
          </li>;
        })}</ul>
      </section>;
    })}
    <div className="opt-status quest-reward" role="status">{reward && <>
      <Star size={16} fill="#ffce44" stroke="#ffce44" />
      {all ? tr("全星通关！") : upgraded ? tr("升到 Lv.{0} · {1}！", level, rank.name) : questTitles[reward] + tr("  +1 星")}
    </>}</div>
  </div>;
}

function QuestSteps({ steps, complete, active, progress }: {
  steps: string[]; complete: boolean; active: boolean; progress?: GuideProgress;
}) {
  const labels = [tr("打开侧边栏"), ...(progress?.steps ?? steps)];
  const current = complete ? labels.length : !active ? -1 : progress ? progress.index + 1 : 0;
  return <>
    <ol className="quest-steps" aria-label={tr("操作步骤")} aria-live="polite">
      {labels.map((label, index) =>
        <li key={label} aria-current={index === current ? 'step' : undefined} data-past={index < current}>
          <span>{index < current ? <Check size={12} strokeWidth={3} aria-label={tr("已完成")} /> : index + 1}</span>
          {label}
        </li>)}
    </ol>
    {progress?.hint && <p className="quest-tip">{progress.hint}</p>}
  </>;
}

export function QuestReturn({ id, hasKey }: { id: 'snapshot' | 'deepseek'; hasKey?: boolean }) {
  const { done, error } = useQuests();
  const anchor = useRef<HTMLDivElement>(null);
  const tour = useRef<ReturnType<typeof createQuestTour>>();
  const complete = done?.has(id);
  useEffect(() => {
    if (complete !== false) return;
    const active = createQuestTour(id, () => {
      trackUiEvent('quest_stopped', { quest_id: id });
      window.location.hash = 'quests';
    });
    tour.current = active;
    return () => { active.destroy(); tour.current = undefined; };
  }, [id, complete]);
  useEffect(() => {
    const panel = anchor.current?.parentElement;
    if (!panel || !tour.current) return;
    const snapshot = id === 'snapshot';
    const target = panel.querySelector<HTMLElement>(snapshot ? '.quest-snapshot-button' :
      hasKey ? '.ai-key-controls .btn-secondary' : '.ai-key-input');
    if (target) tour.current.show(target, snapshot ? tr("点「立即快照」") : hasKey ? tr("点「测试连接」") : tr("填入你的 API Key"),
      hasKey ? 2 : 1, snapshot ? 1 : 2);
  }, [id, complete, hasKey]);
  return <div ref={anchor} id={'quest-' + id} className="quest-return">
    <span role="status">
      <Star size={16} fill={done?.has(id) ? '#ffce44' : 'none'} />
      {error ? tr("进度读取失败") : done?.has(id) ? tr("已摘星 +1") : tr("新手任务")} · {questTitles[id]}
    </span>
    <a href="#quests">{tr("返回任务")}</a>
  </div>;
}

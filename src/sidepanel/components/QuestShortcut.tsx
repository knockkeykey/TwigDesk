import { tr } from '../../shared/i18n';
import { useEffect, useState } from 'react';
import { Sprout, Star, Trophy } from 'lucide-react';
import { completeQuest, questPage, quests, questTitles } from '../../shared/quests';
import { openExtensionPageTab } from '../../shared/extensionPage';
import { useQuests } from '../../shared/useQuests';
import type { AppState } from '../../shared/types';

async function openQuests() {
  const url = chrome.runtime.getURL(questPage);
  const tabs = await chrome.tabs.query({ currentWindow: true });
  const existing = tabs.find(tab => tab.url === url);
  if (existing?.id != null) {
    await chrome.tabs.update(existing.id, { active: true });
  } else {
    await openExtensionPageTab(url);
  }
}

function QuestProgressRing({ completed, total }: { completed: number; total: number }) {
  const ratio = total > 0 ? Math.min(1, Math.max(0, completed / total)) : 0;
  return (
    <svg
      data-hover-icon="progress"
      className="sp-quests-ring"
      width="15"
      height="15"
      viewBox="0 0 16 16"
      aria-hidden="true"
      data-progress={`${completed}/${total}`}
      data-percent={Math.round(ratio * 100)}
    >
      <circle className="sp-quests-ring-track" cx="8" cy="8" r="5.5" />
      {completed > 0 && (
        <circle
          className="sp-quests-ring-fill"
          cx="8"
          cy="8"
          r="5.5"
          pathLength={100}
          strokeDasharray="100"
          strokeDashoffset={100 - ratio * 100}
          transform="rotate(-90 8 8)"
        />
      )}
    </svg>
  );
}

export function QuestShortcut({ state }: { state: AppState }) {
  const { done, error, reward } = useQuests();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!done || done.has('tree')) return;
    // Includes native opener relationships, drag-and-drop and virtual parents.
    const hasBranch = Object.values(state.tabs).some(tab => {
      const parent = tab.parentTabId == null ? undefined : state.tabs[tab.parentTabId];
      return parent && parent.tabId !== tab.tabId && parent.workspaceId === tab.workspaceId &&
        parent.windowId === tab.windowId;
    });
    if (hasBranch) void completeQuest('tree').catch(() => setFailed(true));
  }, [state.tabs, done]);

  const hasError = failed || error;
  const allDone = done != null && done.size >= quests.length;
  if (!hasError && (!done || (allDone && !reward))) return null;

  const progressLabel = done ? tr("新手任务（已完成 {0}/{1}）", done.size, quests.length) : tr("新手任务");
  const label = hasError
    ? tr("任务异常，请刷新")
    : reward
      ? (allDone ? tr("全星通关！") : `+1 · ${questTitles[reward]}`)
      : tr("新手任务");

  return <button type="button" className="sp-footer-btn sp-quests" title={progressLabel} aria-label={progressLabel} aria-live="polite"
    data-reward={reward ? 'true' : undefined}
    onClick={() => { void openQuests().catch(() => setFailed(true)); }}>
    {hasError ? (
      <Sprout size={14} aria-hidden="true" />
    ) : reward ? (
      allDone ? <Trophy size={14} aria-hidden="true" /> : <Star size={14} aria-hidden="true" />
    ) : (
      <QuestProgressRing completed={done!.size} total={quests.length} />
    )}
    <span className="sp-quests-text">{label}</span>
  </button>;
}

import { useEffect, useState } from 'react';
import { Sprout, Star, Trophy } from 'lucide-react';
import { completeQuest, questPage, quests, questTitles } from '../../shared/quests';
import { useQuests } from '../../shared/useQuests';
import type { AppState } from '../../shared/types';

async function openQuests() {
  const url = chrome.runtime.getURL(questPage);
  const tabs = await chrome.tabs.query({ currentWindow: true });
  const existing = tabs.find(tab => tab.url === url);
  if (existing?.id != null) {
    await chrome.tabs.update(existing.id, { active: true });
  } else {
    await chrome.tabs.create({ url });
  }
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

  const Icon = reward ? Star : done?.size === quests.length ? Trophy : Sprout;
  return <button type="button" className="sp-quests" title="新手任务" aria-label="新手任务" aria-live="polite"
    onClick={() => { void openQuests().catch(() => setFailed(true)); }}>
    <Icon size={14} aria-hidden="true" />
    <span>{failed || error ? '任务异常，请刷新' : reward ? `+1 · ${questTitles[reward]}` :
      `新手任务${done ? ' ' + done.size + '/' + quests.length : ''}`}</span>
  </button>;
}

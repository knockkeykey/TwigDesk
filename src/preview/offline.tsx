import { tr } from '../shared/i18n';
import { useState } from 'react';
import { titleConfig, type TitleAction, type TitleView } from '../shared/tabTitles';

// Web-only replacements. No extension storage, diagnostic logs or feedback endpoint.
export function FeedbackPanel() {
  return <p>{tr("预览版不收集诊断信息，也不会发送反馈。")}</p>;
}
const done = new Set(['panel', 'tree', 'workspace']);
export function useQuests() {
  return { done, error: false };
}

const initial: TitleView = {
  points: [], config: titleConfig(), rows: {}, decided: true, error: '',
  total: 0, excluded: 0, pending: 0, cached: 0, bytes: 0,
  usage: { day: '', generated: 0, hits: 0, tokens: 0, charged: 0 },
  progress: { total: 0, done: 0, failed: 0, paused: false },
};
export async function titleCommand() { return initial; }
export function useAiTitles(active: boolean) {
  const [view, setView] = useState(initial);
  return { view: active ? view : undefined, error: '', run: async (action: TitleAction) => {
    if (action.kind === 'settings') setView({ ...view, config: action.config });
    return action.kind === 'settings' || action.kind === 'view';
  } };
}

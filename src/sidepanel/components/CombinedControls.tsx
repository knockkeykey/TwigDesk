import { tr } from '../../shared/i18n';
import React, { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { TabFavicon } from '../../shared/TabFavicon';
import { groupedPages, retainedSections, type CombinedPlan } from '../../shared/combinedPlan';
import type { AiOrganizeSection, TabNode } from '../../shared/types';

export interface CombinedSelection {
  clean: boolean;
  organize: boolean;
  choices: Map<number, { url: string; checked: boolean }>;
}

export interface CombinedOptions {
  selection: React.MutableRefObject<CombinedSelection | undefined>;
  plan?: CombinedPlan;
  progress?: string;
  batches?: number;
  undo?: () => void;
  proceed: () => void;
  fallback: () => void;
  apply: (sections: AiOrganizeSection[], ids: number[]) => void;
}

const categories = {
  get duplicate() { return tr("重复页面"); }, get ephemeral() { return tr("空白及异常页面"); }, get search() { return tr("临时搜索页面"); }, get stale() { return tr("长期未访问"); }, get ai() { return tr("AI 建议关闭"); },
};

export function useCombinedDraft(options: CombinedOptions | undefined, draft: AiOrganizeSection[], tabs: TabNode[]) {
  const plan = options?.plan;
  // A scope change replaces the analysis. Never silently recheck a duplicate
  // the user just chose to keep, or carry a close choice across a navigation.
  const prior = options?.selection.current;
  const [clean, setClean] = useState(!plan?.cleanupError && (prior?.clean ?? true));
  const [organize, setOrganize] = useState(!plan?.organizeError && (prior?.organize ?? true));
  const [selected, setSelected] = useState(() => {
    const urls = new Map(plan?.tabs.map(t => [t.tabId, t.url]));
    return new Set(plan?.suggestions.filter(c => {
      const last = prior?.choices.get(c.tabId);
      return last ? last.url === urls.get(c.tabId) && last.checked : c.checked;
    }).map(c => c.tabId));
  });
  React.useEffect(() => {
    if (!plan || !options) return;
    const urls = new Map(plan.tabs.map(t => [t.tabId, t.url]));
    options.selection.current = {
      clean: plan.cleanupError ? prior?.clean ?? true : clean,
      organize: plan.organizeError ? prior?.organize ?? true : organize,
      choices: plan.cleanupError ? prior?.choices ?? new Map() : new Map(plan.suggestions.map(c =>
        [c.tabId, { url: urls.get(c.tabId)!, checked: selected.has(c.tabId) }])),
    };
  }, [plan, clean, organize, selected]);
  const hidden = clean ? selected : new Set<number>();
  const visible = options ? retainedSections(draft, hidden) : draft;
  const sections = organize ? visible.filter(s => s.tabIds.length) : [];
  const count = options ? groupedPages(tabs, sections, hidden).size : 0;
  const label = hidden.size
    ? count ? tr("关闭 {0} 个并整理", hidden.size) : tr("关闭 {0} 个页面", hidden.size)
    : count ? tr("仅整理 {0} 个页面", count) : tr("确认执行");
  function change(ids: number[], checked: boolean) {
    setSelected(prev => {
      const next = new Set(prev);
      for (const id of ids) checked ? next.add(id) : next.delete(id);
      return next;
    });
  }
  return { clean, setClean, organize, setOrganize, selected, change, hidden, visible, sections, count, label };
}

type Draft = ReturnType<typeof useCombinedDraft>;
function Fold({ open, label, toggle }: { open: boolean; label: string; toggle: () => void }) {
  const Icon = open ? ChevronDown : ChevronRight;
  return <button className="icon-btn icon-btn-sm" type="button" aria-label={label} aria-expanded={open} onClick={toggle}>
    <Icon size={14} />
  </button>;
}

export function CombinedControls({ plan, draft, tabMap, busy, expanded, toggle, fallback }: {
  plan: CombinedPlan; draft: Draft; tabMap: Map<number, TabNode>; busy: boolean;
  expanded: boolean; toggle: () => void; fallback: () => void;
}) {
  const [folded, setFolded] = useState(() => new Set(
    plan.suggestions.length > 12 ? Object.keys(categories).filter(key => key !== 'duplicate') : []
  ));
  const { suggestions, cleanupError, organizeError } = plan;
  function fold(key: string) {
    setFolded(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }
  const all = draft.selected.size === suggestions.length;
  return <fieldset className="combined-controls" disabled={busy}>
    {(cleanupError || organizeError) && <div className="combined-notice" role="alert">
      {cleanupError && <div>{tr("清扫失败 · {0}", cleanupError)}</div>}
      {organizeError && <div>{tr("整理失败 · {0}", organizeError)}</div>}
      <button className="combined-link" onClick={fallback}>{tr("对失败项使用本地规则")}</button>
    </div>}
    {!cleanupError && (suggestions.length ? <>
      <div className="combined-line combined-heading">
        <label><input type="checkbox" checked={draft.clean} onChange={e => draft.setClean(e.target.checked)} />{tr("清扫")}</label>
        <small>{plan.aiCleanup ? 'AI' : tr("本地")}</small>
        <span>{tr("已选 {0} / {1}", draft.hidden.size, suggestions.length)}</span>
        <Fold open={!folded.has('clean')} label={tr("清扫建议")} toggle={() => fold('clean')} />
      </div>
      {draft.clean && !folded.has('clean') && <>
        <div className="combined-line combined-help">
          <span>{draft.organize ? tr("勾选关闭，未勾选的页面参与整理") : tr("只关闭勾选的页面")}</span>
          <button className="combined-link" onClick={() => draft.change(suggestions.map(s => s.tabId), !all)}>
            {all ? tr("取消全选") : tr("全选")}
          </button>
        </div>
        {Object.entries(categories).map(([key,label]) => {
          const rows = suggestions.filter(s => s.category === key);
          if (!rows.length) return null;
          const chosen = rows.filter(row => draft.selected.has(row.tabId)).length;
          return <div key={key} className="combined-group">
            <div className="combined-line">
              <label><input type="checkbox" checked={chosen === rows.length}
                ref={el => { if (el) el.indeterminate = chosen > 0 && chosen < rows.length; }}
                onChange={e => draft.change(rows.map(s => s.tabId), e.target.checked)} />{label}</label>
              <span>{chosen} / {rows.length}</span>
              <Fold open={!folded.has(key)} label={label} toggle={() => fold(key)} />
            </div>
            {!folded.has(key) && rows.map(row => {
              const t = tabMap.get(row.tabId)!;
              return <label className="combined-choice" key={row.tabId}>
                <input type="checkbox" data-close-tab={row.tabId} checked={draft.selected.has(row.tabId)}
                  onChange={e => draft.change([row.tabId],e.target.checked)} />
                <TabFavicon pageUrl={t.url} src={t.favIconUrl} size={14} className="smart-preview-favicon" />
                <span><span title={t.url}>{t.title || t.url}</span><small>{row.reason}</small></span>
              </label>;
            })}
          </div>;
        })}
      </>}
    </> : <div className="combined-help">{tr("没有需要清扫的页面")}</div>)}
    {!organizeError && <div className="combined-line combined-heading combined-organize">
      <label><input type="checkbox" checked={draft.organize} onChange={e => draft.setOrganize(e.target.checked)} />{tr("整理")}</label>
      <small>{plan.aiOrganize ? 'AI' : tr("本地")}</small>
      <span>{tr("{0} 页", draft.count)}</span>
      <Fold open={expanded} label={tr("整理方案")} toggle={toggle} />
    </div>}
  </fieldset>;
}

import { tr } from '../../shared/i18n';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Broom } from '@phosphor-icons/react';
import { Check, ChevronRight, ShieldCheck, Trash2, X } from 'lucide-react';
import type {
  CleanupCandidate,
  CleanupCandidateCategory,
  CleanupProtectReason,
  CleanupTarget,
  WorkspaceCleanupPlan,
} from '../../shared/types';
import { Collapsible } from '../../shared/Collapsible';
import { EmptyIllustration } from '../../shared/EmptyIllustration';
import { sendMessage } from '../../shared/runtime';
import { TabFavicon } from '../../shared/TabFavicon';
import { getDomainLabel } from '../../shared/url';
import { groupCleanupCandidatesForDisplay } from '../../shared/workspaceCleanup';

const CATEGORY_TITLE: Record<CleanupCandidateCategory, string> = {
  get duplicate() { return tr("重复标签"); },
  get ephemeral() { return tr("空白与异常页"); },
  get search() { return tr("搜索结果页"); },
  get stale() { return tr("长期未访问"); },
};

const CATEGORY_ORDER: CleanupCandidateCategory[] = ['duplicate', 'ephemeral', 'search', 'stale'];

const PROTECT_REASON_ORDER: CleanupProtectReason[] = ['active', 'audible', 'tagged', 'parent'];

const PROTECT_REASON_SHORT: Record<CleanupProtectReason, string> = {
  get active() { return tr("当前浏览"); },
  get audible() { return tr("播放声音"); },
  get tagged() { return tr("已打标"); },
  get parent() { return tr("含子标签"); },
};

function formatRowMeta(category: CleanupCandidateCategory, url: string, reason: string): string {
  const rawDomain = getDomainLabel(url);
  const domain = rawDomain && rawDomain !== 'newtab' ? rawDomain : '';
  if (category === 'search') return domain || reason;
  if (domain && reason) return `${domain} · ${reason}`;
  return domain || reason;
}

interface CleanupOptions {
  localHint?: React.ReactNode;
  target: CleanupTarget | undefined;
  name: string;
  onShowToast: (message: string) => void;
}

export function useWorkspaceCleanup({ target, name, onShowToast, localHint }: CleanupOptions) {
  const [plan, setPlan] = useState<WorkspaceCleanupPlan | null>(null);
  const [busy, setBusy] = useState(false);

  const preview = async () => {
    if (!target || busy) return;
    setBusy(true);
    try {
      const res = await sendMessage<{ ok: boolean; plan?: WorkspaceCleanupPlan; error?: string }>({
        type: 'PREVIEW_WORKSPACE_CLEANUP', ...target,
      });
      if (res?.ok && res.plan) setPlan(res.plan);
      else onShowToast(res?.error || tr("无法预览，请重试"));
    } catch {
      onShowToast(tr("无法预览，请重试"));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async (tabIds: number[]) => {
    if (!target || !plan || busy) return;
    setBusy(true);
    try {
      const res = await sendMessage<{ ok: boolean; closedCount?: number; error?: string }>({
        type: 'EXECUTE_WORKSPACE_CLEANUP', ...target, tabIds,
        expectedUrls: Object.fromEntries(plan.candidates.map(tab => [tab.tabId, tab.url])),
      });
      if (!res?.ok) onShowToast(res?.error || tr("清扫未完成，请重试"));
      else onShowToast(res.closedCount ? tr("已清扫 {0} 个噪音标签", res.closedCount) : tr("没有关闭任何标签"));
    } catch {
      onShowToast(tr("清扫未完成，请重新预览"));
    } finally {
      setPlan(null);
      setBusy(false);
    }
  };

  return {
    busy,
    preview,
    dialog: plan && (
      <WorkspaceCleanupDialog
        localHint={localHint}
        workspaceName={name}
        plan={plan}
        busy={busy}
        onConfirm={confirm}
        onClose={() => setPlan(null)}
      />
    ),
  };
}

interface WorkspaceCleanupDialogProps {
  localHint?: React.ReactNode;
  workspaceName: string;
  plan: WorkspaceCleanupPlan;
  busy: boolean;
  onConfirm: (tabIds: number[]) => void;
  onClose: () => void;
}

export const WorkspaceCleanupDialog: React.FC<WorkspaceCleanupDialogProps> = ({
  localHint,
  workspaceName,
  plan,
  busy,
  onConfirm,
  onClose,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(
    () => new Set(plan.candidates.filter((c) => c.defaultChecked).map((c) => c.tabId))
  );
  const [showProtected, setShowProtected] = useState(false);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialogRef.current?.showModal();
    return () => {
      dialogRef.current?.close();
      previous?.focus();
    };
  }, []);

  const grouped = useMemo(() => {
    const map = new Map<CleanupCandidateCategory, CleanupCandidate[]>();
    for (const c of plan.candidates) {
      const list = map.get(c.category) ?? [];
      list.push(c);
      map.set(c.category, list);
    }
    return CATEGORY_ORDER
      .map((cat) => {
        const items = map.get(cat) ?? [];
        return {
          category: cat,
          items,
          rows: groupCleanupCandidatesForDisplay(items),
        };
      })
      .filter((g) => g.items.length > 0);
  }, [plan.candidates]);

  const protectedTabs = plan.protectedTabs ?? [];

  const protectedSummary = useMemo(() => {
    if (protectedTabs.length === 0) return '';
    const counts = new Map<CleanupProtectReason, number>();
    for (const tab of protectedTabs) {
      for (const reason of tab.reasons) {
        counts.set(reason, (counts.get(reason) ?? 0) + 1);
      }
    }
    return PROTECT_REASON_ORDER
      .filter((r) => (counts.get(r) ?? 0) > 0)
      .map((r) => `${PROTECT_REASON_SHORT[r]} ${counts.get(r)}`)
      .join(' · ');
  }, [protectedTabs]);

  const toggleRow = (tabIds: number[]) => {
    const allChecked = tabIds.every((id) => selectedIds.has(id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const tabId of tabIds) {
        if (allChecked) next.delete(tabId);
        else next.add(tabId);
      }
      return next;
    });
  };

  const toggleCategory = (items: CleanupCandidate[]) => {
    const allChecked = items.every((i) => selectedIds.has(i.tabId));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const item of items) {
        if (allChecked) next.delete(item.tabId);
        else next.add(item.tabId);
      }
      return next;
    });
  };

  const selectedCount = selectedIds.size;
  const totalCandidates = plan.candidates.length;

  return (
    <dialog
      ref={dialogRef}
      className="smart-dialog ws-cleanup-dialog"
      aria-labelledby="ws-cleanup-title"
      onClick={(event) => {
        if (event.target === dialogRef.current && !busy) onClose();
      }}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <div className="smart-dialog-header ws-cleanup-header">
        <div className="dialog-title-stack">
          <h2 id="ws-cleanup-title" className="dialog-title-with-icon">
            <Broom size={15} className="dialog-title-icon" aria-hidden="true" />
            {tr("清扫噪音标签")} </h2>
          <span className="dialog-subtitle">
            {totalCandidates > 0
              ? tr("{0} · 已选 {1} / {2}", workspaceName, selectedCount, totalCandidates)
              : workspaceName}
          </span>
        </div>
        <button className="icon-btn icon-btn-sm" aria-label={tr("关闭")} disabled={busy} onClick={onClose}>
          <X size={14} />
        </button>
      </div>

      <div className="smart-dialog-body ws-cleanup-body">
        {localHint}
        {grouped.length === 0 ? (
          <div className="ws-dialog-empty">
            <EmptyIllustration variant="success" size={116} />
            <p className="ws-dialog-empty-title">
              {tr("当前工作区很干净")} </p>
          </div>
        ) : (
          <div className="cleanup-sections">
            {grouped.map(({ category, items, rows }) => {
              const title = category === 'stale' ? tr("超过 {0} 天未访问", plan.staleDays) : CATEGORY_TITLE[category];
              const allChecked = items.every((i) => selectedIds.has(i.tabId));
              return (
                <section key={category} className="cleanup-section">
                  <div className="cleanup-section-head">
                    <div className="cleanup-section-title-row">
                      <h3 className="cleanup-section-title">{title}</h3>
                      <span className="cleanup-section-count">{items.length}</span>
                    </div>
                    <button
                      type="button"
                      className="cleanup-toggle-all"
                      disabled={busy}
                      onClick={() => toggleCategory(items)}
                    >
                      {allChecked ? tr("取消全选") : tr("全选")}
                    </button>
                  </div>

                  <div className="cleanup-list">
                    {rows.map((row) => {
                      const checked = row.tabIds.every((id) => selectedIds.has(id));
                      const metaText = formatRowMeta(category, row.url, row.reason);
                      const tooltip = row.title && row.url ? `${row.title}\n${row.url}` : (row.title || row.url);
                      return (
                        <label
                          key={row.key}
                          className={`cleanup-row ${checked ? 'is-checked' : 'is-unchecked'}`}
                          title={tooltip}
                        >
                          <input
                            type="checkbox"
                            className="cleanup-checkbox-input"
                            checked={checked}
                            disabled={busy}
                            onChange={() => toggleRow(row.tabIds)}
                          />
                          <span className={`cleanup-checkbox ${checked ? 'checked' : ''}`} aria-hidden="true">
                            {checked && <Check size={10} strokeWidth={3} />}
                          </span>
                          <TabFavicon
                            pageUrl={row.url}
                            src={row.favIconUrl}
                            className="cleanup-row-favicon"
                            size={15}
                          />
                          <div className="cleanup-row-main">
                            <div className="cleanup-row-title-wrap">
                              <span className="cleanup-row-title">
                                {row.title}
                              </span>
                              {row.tabIds.length > 1 && (
                                <span
                                  className="cleanup-row-count"
                                  title={tr("将关闭 {0} 个标签页", row.tabIds.length)}
                                >
                                  ×{row.tabIds.length}
                                </span>
                              )}
                            </div>
                            {metaText && <span className="cleanup-row-meta">{metaText}</span>}
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        )}

        {plan.protectedCount > 0 && (
          <section className="cleanup-protected">
            <button
              type="button"
              className="cleanup-protected-toggle"
              aria-expanded={showProtected}
              disabled={protectedTabs.length === 0}
              title={protectedSummary || tr("当前浏览、播放声音、已打标或含子标签")}
              onClick={() => setShowProtected((prev) => !prev)}
            >
              <ShieldCheck size={14} className="cleanup-protected-icon" />
              <span className="cleanup-protected-title">{tr("已跳过 {0} 个受保护标签", plan.protectedCount)}</span>
              {protectedTabs.length > 0 && (
                <span className="cleanup-protected-chevron">
                  <span>{showProtected ? tr("收起") : tr("查看")}</span>
                  <span className="disclosure-chevron" data-open={showProtected ? 'true' : 'false'}>
                    <ChevronRight size={13} />
                  </span>
                </span>
              )}
            </button>

            {protectedTabs.length > 0 && (
              <Collapsible open={showProtected}>
                <ul className="cleanup-protected-list">
                  {protectedTabs.map((tab) => {
                    const rawDomain = getDomainLabel(tab.url);
                    const domain = rawDomain && rawDomain !== 'newtab' ? rawDomain : '';
                    const reasonText = tab.reasons.map((r) => PROTECT_REASON_SHORT[r]).join(' · ');
                    const metaText = [domain, reasonText].filter(Boolean).join(' · ');
                    return (
                      <li key={tab.tabId} className="cleanup-protected-row">
                        <TabFavicon
                          pageUrl={tab.url}
                          src={tab.favIconUrl}
                          className="cleanup-row-favicon"
                          size={14}
                        />
                        <div className="cleanup-row-main">
                          <span className="cleanup-row-title" title={tab.title}>
                            {tab.title}
                          </span>
                          {metaText && <span className="cleanup-row-meta">{metaText}</span>}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </Collapsible>
            )}
          </section>
        )}
      </div>

      <div className="smart-dialog-footer ws-dialog-footer ws-cleanup-footer">
        <button
          type="button"
          className="ws-dialog-btn-ghost"
          disabled={busy}
          onClick={onClose}
        >
          {tr("取消")} </button>
        {grouped.length > 0 && (
          <button
            type="button"
            className="ws-dialog-btn-danger"
            disabled={busy || selectedCount === 0}
            onClick={() => onConfirm([...selectedIds])}
          >
            <Trash2 size={13} />
            {busy ? tr("清扫中…") : tr("关闭所选 ({0})", selectedCount)}
          </button>
        )}
      </div>
    </dialog>
  );
};

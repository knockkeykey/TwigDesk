import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, ShieldCheck, Trash2, X } from 'lucide-react';
import type {
  CleanupCandidate,
  CleanupCandidateCategory,
  CleanupProtectReason,
  CleanupTarget,
  WorkspaceCleanupPlan,
} from '../../shared/types';
import { sendMessage } from '../../shared/runtime';
import { getDomainLabel } from '../../shared/url';
import { groupCleanupCandidatesForDisplay } from '../../shared/workspaceCleanup';

const CATEGORY_TITLE: Record<CleanupCandidateCategory, string> = {
  duplicate: '重复标签',
  ephemeral: '空白与异常页',
  search: '搜索结果页',
  stale: '长期未访问',
};

const CATEGORY_ORDER: CleanupCandidateCategory[] = ['duplicate', 'ephemeral', 'search', 'stale'];

const PROTECT_REASON_ORDER: CleanupProtectReason[] = ['active', 'audible', 'pinned', 'tagged', 'parent'];

const PROTECT_REASON_SHORT: Record<CleanupProtectReason, string> = {
  active: '当前浏览',
  audible: '播放声音',
  pinned: '已固定',
  tagged: '已打标',
  parent: '含子标签',
};

function formatRowMeta(category: CleanupCandidateCategory, url: string, reason: string): string {
  const rawDomain = getDomainLabel(url);
  const domain = rawDomain && rawDomain !== 'newtab' ? rawDomain : '';
  if (category === 'search') return domain || reason;
  if (domain && reason) return `${domain} · ${reason}`;
  return domain || reason;
}

interface CleanupOptions {
  target: CleanupTarget | undefined;
  name: string;
  onShowToast: (message: string) => void;
}

export function useWorkspaceCleanup({ target, name, onShowToast }: CleanupOptions) {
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
      else onShowToast(res?.error || '无法预览，请重试');
    } catch {
      onShowToast('无法预览，请重试');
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
      if (!res?.ok) onShowToast(res?.error || '清理未完成，请重试');
      else onShowToast(res.closedCount ? `已清理 ${res.closedCount} 个噪音标签` : '没有关闭任何标签');
    } catch {
      onShowToast('清理未完成，请重新预览');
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
  workspaceName: string;
  plan: WorkspaceCleanupPlan;
  busy: boolean;
  onConfirm: (tabIds: number[]) => void;
  onClose: () => void;
}

export const WorkspaceCleanupDialog: React.FC<WorkspaceCleanupDialogProps> = ({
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

  return (
    <dialog
      ref={dialogRef}
      className="smart-dialog ws-cleanup-dialog"
      aria-labelledby="ws-cleanup-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <div className="smart-dialog-header ws-cleanup-header">
        <div className="dialog-title-stack">
          <h2 id="ws-cleanup-title">清理噪音标签</h2>
          <span className="dialog-subtitle">{workspaceName}</span>
        </div>
        <button className="icon-btn" aria-label="关闭" disabled={busy} onClick={onClose}>
          <X size={16} />
        </button>
      </div>

      <div className="smart-dialog-body ws-cleanup-body">
        {grouped.length === 0 ? (
          <div className="ws-dialog-empty">
            <p className="ws-dialog-empty-title">
              {plan.workspaceId === null ? '未分组中没有需要清理的标签' : '当前工作区很干净'}
            </p>
            <p className="ws-dialog-empty-desc">
              未检测到重复页、空白/报错页、搜索结果页或超过 {plan.staleDays} 天未访问的标签。
            </p>
          </div>
        ) : (
          <div className="cleanup-sections">
            {grouped.map(({ category, items, rows }) => {
              const title = category === 'stale' ? `超过 ${plan.staleDays} 天未访问` : CATEGORY_TITLE[category];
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
                      onClick={() => toggleCategory(items)}
                    >
                      {allChecked ? '取消全选' : '全选'}
                    </button>
                  </div>

                  <div className="cleanup-list">
                    {rows.map((row) => {
                      const checked = row.tabIds.every((id) => selectedIds.has(id));
                      const metaText = formatRowMeta(category, row.url, row.reason);
                      return (
                        <label
                          key={row.key}
                          className={`cleanup-row ${checked ? 'is-checked' : 'is-unchecked'}`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={busy}
                            onChange={() => toggleRow(row.tabIds)}
                          />
                          <div className="cleanup-row-main">
                            <div className="cleanup-row-title-wrap">
                              <span className="cleanup-row-title" title={row.title}>
                                {row.title}
                              </span>
                              {row.tabIds.length > 1 && (
                                <span
                                  className="cleanup-row-count"
                                  title={`将关闭 ${row.tabIds.length} 个标签页`}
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
              title={protectedSummary || '当前浏览、播放声音、已固定、已打标或含子标签'}
              onClick={() => setShowProtected((prev) => !prev)}
            >
              <ShieldCheck size={14} className="cleanup-protected-icon" />
              <span className="cleanup-protected-title">
                已跳过 {plan.protectedCount} 个受保护标签
              </span>
              {protectedTabs.length > 0 && (
                <span className="cleanup-protected-chevron">
                  <span>{showProtected ? '收起' : '查看'}</span>
                  {showProtected ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                </span>
              )}
            </button>

            {showProtected && protectedTabs.length > 0 && (
              <ul className="cleanup-protected-list">
                {protectedTabs.map((tab) => {
                  const rawDomain = getDomainLabel(tab.url);
                  const domain = rawDomain && rawDomain !== 'newtab' ? rawDomain : '';
                  const reasonText = tab.reasons.map((r) => PROTECT_REASON_SHORT[r]).join(' · ');
                  const metaText = [domain, reasonText].filter(Boolean).join(' · ');
                  return (
                    <li key={tab.tabId} className="cleanup-protected-row">
                      <span className="cleanup-row-title" title={tab.title}>
                        {tab.title}
                      </span>
                      {metaText && <span className="cleanup-row-meta">{metaText}</span>}
                    </li>
                  );
                })}
              </ul>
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
          取消
        </button>
        {grouped.length > 0 && (
          <button
            type="button"
            className="ws-dialog-btn-danger"
            disabled={busy || selectedCount === 0}
            onClick={() => onConfirm([...selectedIds])}
          >
            <Trash2 size={13} />
            {busy ? '清理中…' : `关闭所选 (${selectedCount})`}
          </button>
        )}
      </div>
    </dialog>
  );
};

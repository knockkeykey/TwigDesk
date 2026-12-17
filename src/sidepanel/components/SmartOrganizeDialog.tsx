import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import type { SmartOrganizeGroup } from '../../shared/smartOrganize';
import type { TabNode } from '../../shared/types';
import { TabFavicon } from '../../shared/TabFavicon';
import { getDomainLabel } from '../../shared/url';

const PREVIEW_LIMIT = 5;

function formatPreviewTabTitle(title: string, url: string): string {
  const raw = title.trim();
  if (!raw) return getDomainLabel(url) || url || '新标签页';
  // Strip bilingual duplicate titles (e.g. "中文译文 --- Original Title").
  const primary = raw.split(/\s+---\s+/)[0]?.trim() || raw;
  return primary.replace(/\s+/g, ' ');
}

interface SmartOrganizeDialogProps {
  plan: SmartOrganizeGroup[];
  tabsById?: Record<number, TabNode>;
  windowLabel?: string;
  onClose: () => void;
  onConfirm: () => void;
}

export function SmartOrganizeDialog({ plan, tabsById, windowLabel, onClose, onConfirm }: SmartOrganizeDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});
  const tabCount = plan.reduce((count, group) => count + group.tabs.length, 0);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const element = dialog.current;
    element?.showModal();
    return () => { element?.close(); previous?.focus({ preventScroll: true }); };
  }, []);

  const toggleGroup = (key: string) => {
    setExpandedKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <dialog ref={dialog} className="smart-dialog smart-organize-dialog" aria-labelledby="smart-dialog-title" aria-describedby="smart-dialog-summary"
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <div className="smart-dialog-header">
        <h2 id="smart-dialog-title">整理未分组标签页</h2>
        <button className="icon-btn" aria-label="关闭" onClick={onClose}><X size={16} /></button>
      </div>
      <div className="smart-dialog-body">
        <p id="smart-dialog-summary" className="smart-dialog-summary">
          {windowLabel && <span className="smart-dialog-window-badge">{windowLabel}</span>}
          <span>新建 {plan.length} 个工作区，移入 {tabCount} 个标签页</span>
        </p>
        <div className="smart-preview-groups">
          {plan.map((group) => {
            const groupKey = `${group.windowId}-${group.reason}-${group.name}`;
            const expanded = Boolean(expandedKeys[groupKey]);
            const hiddenCount = Math.max(0, group.tabs.length - PREVIEW_LIMIT);
            const visibleTabs = expanded || hiddenCount === 0
              ? group.tabs
              : group.tabs.slice(0, PREVIEW_LIMIT);

            return (
              <section key={group.tabs[0].tabId} className="smart-preview-group">
                <div className="smart-preview-group-head">
                  <div className="smart-preview-group-title">
                    <h3 title={group.name}>{group.name}</h3>
                    <span className="smart-preview-reason">
                      {group.reason === 'rule' ? '规则' : '同域名'}
                    </span>
                  </div>
                  <span className="smart-preview-count">{group.tabs.length} 个</span>
                </div>
                <ul className="smart-preview-tabs">
                  {visibleTabs.map((tab) => {
                    const displayTitle = formatPreviewTabTitle(tab.title, tab.url);
                    const domain = getDomainLabel(tab.url);
                    const showDomain =
                      group.reason === 'rule' &&
                      Boolean(domain) &&
                      domain.toLowerCase() !== group.name.toLowerCase();
                    const favIconUrl = tabsById?.[tab.tabId]?.favIconUrl;
                    const tooltip = tab.title && tab.url ? `${tab.title}\n${tab.url}` : (tab.title || tab.url);
                    return (
                      <li key={tab.tabId} className="smart-preview-tab" title={tooltip}>
                        <TabFavicon src={favIconUrl} className="smart-preview-favicon" size={14} />
                        <span className="smart-preview-tab-title">{displayTitle}</span>
                        {showDomain && <span className="smart-preview-tab-domain">{domain}</span>}
                      </li>
                    );
                  })}
                </ul>
                {hiddenCount > 0 && (
                  <button
                    type="button"
                    className="smart-preview-more"
                    onClick={() => toggleGroup(groupKey)}
                  >
                    {expanded ? (
                      <>
                        <ChevronUp size={12} />
                        收起
                      </>
                    ) : (
                      <>
                        <ChevronDown size={12} />
                        展开其余 {hiddenCount} 个
                      </>
                    )}
                  </button>
                )}
              </section>
            );
          })}
        </div>
      </div>
      <div className="smart-dialog-footer">
        <button className="smart-dialog-button" autoFocus onClick={onClose}>取消</button>
        <button className="smart-dialog-button smart-dialog-confirm" onClick={onConfirm}>确认整理</button>
      </div>
    </dialog>
  );
}

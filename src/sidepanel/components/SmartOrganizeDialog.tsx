import React, { useEffect, useRef, useState } from 'react';
import { ChevronRight, Folder, X, Zap } from 'lucide-react';
import type { SmartOrganizeGroup } from '../../shared/smartOrganize';
import type { TabNode } from '../../shared/types';
import { Collapsible } from '../../shared/Collapsible';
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

  const renderTabItem = (group: SmartOrganizeGroup, tab: SmartOrganizeGroup['tabs'][number]) => {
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
        <TabFavicon pageUrl={tab.url} src={favIconUrl} className="smart-preview-favicon" size={15} />
        <span className="smart-preview-tab-title">{displayTitle}</span>
        {showDomain && <span className="smart-preview-tab-domain">{domain}</span>}
      </li>
    );
  };

  return (
    <dialog
      ref={dialog}
      className="smart-dialog smart-organize-dialog"
      aria-labelledby="smart-dialog-title"
      aria-describedby="smart-dialog-summary"
      onClick={(event) => {
        if (event.target === dialog.current) onClose();
      }}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
    >
      <div className="smart-dialog-header">
        <div className="dialog-title-stack">
          <h2 id="smart-dialog-title" className="dialog-title-with-icon">
            <Zap size={14} className="dialog-title-icon" aria-hidden="true" />
            按规则移入新工作区
          </h2>
          <p id="smart-dialog-summary" className="smart-dialog-summary">
            {windowLabel && <span className="smart-dialog-window-badge">{windowLabel}</span>}
            <span>新建 {plan.length} 个工作区，移入 {tabCount} 个标签页</span>
          </p>
        </div>
        <button className="icon-btn icon-btn-sm" aria-label="关闭" onClick={onClose}><X size={14} /></button>
      </div>
      <div className="smart-dialog-body">
        <div className="smart-preview-groups">
          {plan.map((group) => {
            const groupKey = `${group.windowId}-${group.reason}-${group.name}`;
            const expanded = Boolean(expandedKeys[groupKey]);
            const initialTabs = group.tabs.slice(0, PREVIEW_LIMIT);
            const extraTabs = group.tabs.slice(PREVIEW_LIMIT);
            const hiddenCount = extraTabs.length;

            return (
              <section key={group.tabs[0].tabId} className="smart-preview-group">
                <div className="smart-preview-group-head">
                  <div className="smart-preview-group-title">
                    <Folder size={13} className="smart-preview-folder-icon" aria-hidden="true" />
                    <h3 title={group.name}>{group.name}</h3>
                    <span className={`smart-preview-reason ${group.reason === 'rule' ? 'is-rule' : 'is-domain'}`}>
                      {group.reason === 'rule' ? '规则' : '同域名'}
                    </span>
                  </div>
                  <span className="smart-preview-count">{group.tabs.length}</span>
                </div>
                <div className="smart-preview-list-card">
                  <ul className="smart-preview-tabs">
                    {initialTabs.map((tab) => renderTabItem(group, tab))}
                  </ul>
                  {hiddenCount > 0 && (
                    <>
                      <Collapsible open={expanded}>
                        <ul className="smart-preview-tabs smart-preview-tabs-extra">
                          {extraTabs.map((tab) => renderTabItem(group, tab))}
                        </ul>
                      </Collapsible>
                      <button
                        type="button"
                        className="smart-preview-more"
                        aria-expanded={expanded}
                        onClick={() => toggleGroup(groupKey)}
                      >
                        <span className="disclosure-chevron" data-open={expanded ? 'true' : 'false'}>
                          <ChevronRight size={12} />
                        </span>
                        <span>{expanded ? '收起' : `展开其余 ${hiddenCount} 个`}</span>
                      </button>
                    </>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      </div>
      <div className="smart-dialog-footer ws-dialog-footer">
        <button type="button" className="smart-dialog-button ws-dialog-btn-ghost" autoFocus onClick={onClose}>取消</button>
        <button type="button" className="smart-dialog-button smart-dialog-confirm" onClick={onConfirm}>确认整理</button>
      </div>
    </dialog>
  );
}

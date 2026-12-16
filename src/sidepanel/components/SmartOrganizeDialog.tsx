import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import type { SmartOrganizeGroup } from '../../shared/smartOrganize';

interface SmartOrganizeDialogProps {
  plan: SmartOrganizeGroup[];
  windowLabel?: string;
  onClose: () => void;
  onConfirm: () => void;
}

export function SmartOrganizeDialog({ plan, windowLabel, onClose, onConfirm }: SmartOrganizeDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const tabCount = plan.reduce((count, group) => count + group.tabs.length, 0);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const element = dialog.current;
    element?.showModal();
    return () => { element?.close(); previous?.focus({ preventScroll: true }); };
  }, []);

  return (
    <dialog ref={dialog} className="smart-dialog" aria-labelledby="smart-dialog-title" aria-describedby="smart-dialog-summary"
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <div className="smart-dialog-header">
        <h2 id="smart-dialog-title">整理未分组标签页</h2>
        <button className="icon-btn" aria-label="关闭" onClick={onClose}><X size={16} /></button>
      </div>
      <div className="smart-dialog-body">
        <p id="smart-dialog-summary">
          将{windowLabel && `在「${windowLabel}」中`}新建 {plan.length} 个工作区，移入 {tabCount} 个标签页。已有工作区不受影响。
        </p>
        {plan.map(group => (
          <section key={group.tabs[0].tabId} className="smart-preview-group">
            <h3>
              {group.name}
              <span>{group.reason === 'rule' ? '按分组规则' : '按相同域名'} · {group.tabs.length} 个标签页</span>
            </h3>
            <ul>
              {group.tabs.map(tab => (
                <li key={tab.tabId} title={tab.url}>{tab.title || tab.url || '新标签页'}</li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <div className="smart-dialog-footer">
        <button className="smart-dialog-button" autoFocus onClick={onClose}>取消</button>
        <button className="smart-dialog-button smart-dialog-confirm" onClick={onConfirm}>确认创建并移入</button>
      </div>
    </dialog>
  );
}

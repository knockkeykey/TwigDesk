import { tr } from '../../shared/i18n';
import React, { useRef } from 'react';
import { sendMessage } from '../../shared/runtime';
import type { WorkspaceTarget } from '../../shared/types';
import type { VirtualPlacement } from '../../shared/virtualTabs';

type Result = { ok: boolean; error?: string; tabId?: number };

export async function addVirtualTab(target: WorkspaceTarget, onError: (text: string) => void,
  placement: VirtualPlacement = { mode: 'root' }) {
  try {
    const result = await sendMessage<Result>({ type: 'CREATE_VIRTUAL_TAB', ...target, placement, title: '' });
    if (!result?.ok) return onError(result?.error || tr("虚拟标签页创建失败"));
    requestAnimationFrame(() => {
      const row = document.getElementById('tab-row-' + result.tabId);
      if (!row) return;
      // Keep a newly inserted virtual child in the same local context. The
      // second nearest scroll is minimal and leaves the parent visible when
      // the two rows fit together.
      const parentBranch = row.closest('.tree-children')?.parentElement;
      const parentRow = parentBranch?.querySelector<HTMLElement>(':scope > .tab-row');
      parentRow?.scrollIntoView({ block: 'nearest' });
      row.scrollIntoView({ block: 'nearest' });
    });
  } catch { onError(tr("虚拟标签页创建失败，请重试")); }
}

type Props = {
  tabId: number;
  title: string;
  onFinish: () => void;
  onError: (text: string) => void;
};

export function VirtualTabEditor({ tabId, title, onFinish, onError }: Props) {
  const finished = useRef(false);
  const finish = async (value: string) => {
    if (finished.current) return;
    finished.current = true;
    const next = value.trim();
    if (next === title) return onFinish();
    try {
      const result = await sendMessage<Result>({ type: 'RENAME_VIRTUAL_TAB', tabId, title: next });
      if (!result?.ok) onError(result?.error || tr("虚拟标签页保存失败"));
    } catch { onError(tr("虚拟标签页保存失败，请重试")); }
    finally { onFinish(); }
  };
  return <input className="tab-title-editor" aria-label={tr("虚拟标签页名称")}
    placeholder={tr("名称（可选）")} defaultValue={title} maxLength={150}
    autoFocus onFocus={e => e.currentTarget.select()}
    onClick={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()}
    onBlur={e => void finish(e.currentTarget.value)}
    onKeyDown={e => {
      e.stopPropagation();
      if (e.nativeEvent.isComposing) return;
      if (e.key === 'Escape') void finish(title);
      if (e.key === 'Enter') void finish(e.currentTarget.value);
    }} />;
}

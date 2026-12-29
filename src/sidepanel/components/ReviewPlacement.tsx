import React, { useState } from 'react';
import { tr } from '../../shared/i18n';
import { reviewText } from '../../shared/rebuildTree';
import { sendMessage } from '../../shared/runtime';
import type { WorkspaceTreeRow } from '../../shared/tree';
import type { TabNode } from '../../shared/types';
import { TabPopover } from './TabPopover';

export function ReviewPlacement({ node, rows, toast }: {
  node: TabNode; rows: WorkspaceTreeRow[]; toast: (text: string) => void;
}) {
  const [anchor, setAnchor] = useState<HTMLButtonElement>();
  const reason = reviewText(node.reviewReason);
  async function place(targetParentTabId: number | null, dividerId?: string) {
    setAnchor(undefined);
    const result = await sendMessage<{ ok: boolean; error?: string }>({ type: 'MOVE_TAB', tabId: node.tabId, targetParentTabId,
      targetWorkspaceId: node.workspaceId, targetWindowId: node.windowId, reviewPlacement: { dividerId } }).catch(() => null);
    if (!result?.ok) toast(result?.error || tr("标签位置已变化，请重新选择"));
  }
  return <span onPointerDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}>
    <button className="ai-review-button" title={reason} aria-expanded={!!anchor}
      onClick={e => setAnchor(anchor ? undefined : e.currentTarget)}>{tr("归类")}</button>
    {anchor && <TabPopover anchor={anchor} label={tr("归类")} role="dialog" onClose={() => setAnchor(undefined)}>
      <div className="ws-organize-help">{reason}</div>
      <button className="popover-item" onClick={() => place(null)}>{tr("独立")}</button>
      {rows.map(row => {
        if (row.kind === 'divider') {
          const d = row.divider;
          return !d.id.startsWith('review-') && d.label &&
            <button className="popover-item" key={d.id} onClick={() => place(null, d.id)}>{d.label}</button>;
        }
        const target = row.item.node;
        return target.virtual && target.title &&
          <button className="popover-item" key={target.tabId} onClick={() => place(target.tabId)}>{target.title}</button>;
      })}
    </TabPopover>}
  </span>;
}

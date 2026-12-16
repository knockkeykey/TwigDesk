import React, { useState } from 'react';
import { ChevronRight, Plus } from 'lucide-react';
import { sendMessage } from '../../shared/runtime';
import type { WorkspaceColorId } from '../../shared/types';
import { OrganizeButton } from './OrganizeButton';
import { WorkspaceMoreButton, WorkspaceNameInput } from './WorkspaceMoreButton';

interface Props {
  name: string;
  color: WorkspaceColorId;
  windowId?: number;
  windowLabel?: string;
  count: string;
  collapsed: boolean;
  searching: boolean;
  smartBusy: boolean;
  onToggle: () => void;
  onExpand: () => void;
  onCreate: () => void;
  onSmart: () => void;
  onShowToast: (text: string) => void;
}

export function UngroupedHeader({
  name, color, windowId, windowLabel, count, collapsed, searching, smartBusy,
  onToggle, onExpand, onCreate, onSmart, onShowToast,
}: Props) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const target = windowId === undefined ? undefined : { workspaceId: null, windowId };
  const addDivider = async () => {
    if (!target) return;
    const result = await sendMessage<{ ok: boolean; error?: string }>({ type: 'ADD_DIVIDER', ...target });
    if (result.ok) onExpand();
    else onShowToast(result.error || '添加分隔线失败');
  };

  return (
    <>
      {renaming ? (
        <WorkspaceNameInput name={name} onFinish={value => {
          setRenaming(false);
          if (value !== name) void sendMessage({ type: 'UPDATE_UNGROUPED', patch: { name: value } });
        }} />
      ) : (
        <button className="ungrouped-title" aria-expanded={!collapsed} onClick={onToggle}>
          <span className="disclosure-chevron" data-open={String(!collapsed)}>
            <ChevronRight size={14} />
          </span>
          <span className="ws-title" title={name}>{name}</span>
          <span className="ws-count">{count}</span>
        </button>
      )}
      <div className="ungrouped-actions">
        {!searching && (
          <>
            <button className="icon-btn icon-btn-sm" title="在未分组中新建标签页" onClick={onCreate}>
              <Plus size={14} />
            </button>
            <OrganizeButton
              onSmart={onSmart}
              smartBusy={smartBusy}
              target={target}
              name={windowLabel ? `${windowLabel} · ${name}` : name}
              onShowToast={onShowToast}
              onOpen={() => setMenuOpen(false)}
            />
          </>
        )}
        <WorkspaceMoreButton
          open={menuOpen}
          setOpen={setMenuOpen}
          color={color}
          onColor={color => sendMessage({ type: 'UPDATE_UNGROUPED', patch: { color } })}
          onRename={() => setRenaming(true)}
          onAddDivider={!searching && target ? addDivider : undefined}
        />
      </div>
    </>
  );
}

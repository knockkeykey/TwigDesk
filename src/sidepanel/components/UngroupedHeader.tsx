import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import { WorkspaceHeading } from './WorkspaceHeading';
import { sendMessage } from '../../shared/runtime';
import type { WorkspaceColorId } from '../../shared/types';
import { OrganizeButton } from './OrganizeButton';
import { WorkspaceMoreButton } from './WorkspaceMoreButton';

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
  onAddVirtual: () => void;
  onSmart: () => void;
  onShowToast: (text: string) => void;
}

export function UngroupedHeader({
  name, color, windowId, windowLabel, count, collapsed, searching, smartBusy,
  onToggle, onExpand, onCreate, onAddVirtual, onSmart, onShowToast,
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
      <WorkspaceHeading
        ungrouped
        name={name}
        count={count}
        collapsed={collapsed}
        searching={searching}
        renaming={renaming}
        onToggle={onToggle}
        onRename={() => setRenaming(true)}
        onFinish={value => {
          setRenaming(false);
          if (value !== name) void sendMessage({ type: 'UPDATE_UNGROUPED', patch: { name: value } });
        }}
      />
      <div className="ungrouped-actions">
        {!searching && (
          <>
            <button className="icon-btn icon-btn-sm" title="在未分组中新建标签页" aria-description="右键新建虚拟标签页" onClick={onCreate}
              onContextMenu={e => { e.preventDefault(); onAddVirtual(); }}>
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
        <WorkspaceMoreButton titleTarget={target} onAddVirtual={!searching && target ? onAddVirtual : undefined}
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

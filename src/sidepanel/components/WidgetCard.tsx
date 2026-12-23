import { tr } from '../../shared/i18n';
import React, { useEffect, useRef, useState } from 'react';
import { MoreHorizontal, Trash2 } from 'lucide-react';
import { usePresence } from '../../shared/motion';
import { sendMessage } from '../../shared/runtime';
import type { PanelWidget } from '../../shared/types';
interface WidgetCardProps {
  widget: PanelWidget;
  icon: React.ReactNode;
  headerBadge?: React.ReactNode;
  headerExtraActions?: React.ReactNode;
  extraClassName?: string;
  isDraggingSelf: boolean;
  canDrag?: boolean;
  onExternalDragOver?: (e: React.DragEvent<HTMLElement>) => void;
  onExternalDragLeave?: (e: React.DragEvent<HTMLElement>) => void;
  onExternalDrop?: (e: React.DragEvent<HTMLElement>) => void;
  children: React.ReactNode;
}

export const WidgetCard: React.FC<WidgetCardProps> = ({
  widget,
  icon,
  headerBadge,
  headerExtraActions,
  extraClassName,
  isDraggingSelf,
  canDrag = true,
  onExternalDragOver,
  onExternalDragLeave,
  onExternalDrop,
  children,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuPresence = usePresence(menuOpen, 120);
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState(widget.name);
  const menuRef = useRef<HTMLDivElement>(null);

  const isHeaderDraggable = canDrag && !renaming && !menuOpen;

  useEffect(() => {
    setNameDraft(widget.name);
  }, [widget.name]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [menuOpen]);

  const commitRename = async () => {
    setRenaming(false);
    const trimmed = nameDraft.trim();
    if (trimmed && trimmed !== widget.name) {
      await sendMessage({
        type: 'UPDATE_WIDGET',
        widgetId: widget.id,
        patch: { name: trimmed },
      });
    } else {
      setNameDraft(widget.name);
    }
  };

  const handleDelete = async () => {
    setMenuOpen(false);
    await sendMessage({ type: 'DELETE_WIDGET', widgetId: widget.id });
  };

  return (
    <section
      id={`widget-card-${widget.id}`}
      data-flip-key={`widget:${widget.id}`}
      className={[
        'ws-card',
        'widget-card',
        extraClassName ?? '',
        isDraggingSelf ? 'is-dragging-ws' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      data-ws-color={widget.color}
      onDragOver={onExternalDragOver}
      onDragLeave={onExternalDragLeave}
      onDrop={onExternalDrop}
    >
      <div
        className={`ws-header widget-header ${isHeaderDraggable ? 'is-draggable' : ''}`}
        draggable={isHeaderDraggable}
        onDragStart={e => e.preventDefault()}
      >
        <div className="ws-header-left">
          <span className="ws-icon" aria-hidden="true">
            {icon}
          </span>
          {renaming ? (
            <input
              className="ws-title-input"
              autoFocus
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              onBlur={commitRename}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitRename();
                if (e.key === 'Escape') {
                  setRenaming(false);
                  setNameDraft(widget.name);
                }
              }}
            />
          ) : (
            <span
              className="ws-title"
              title={tr("双击重命名")}
              onDoubleClick={() => setRenaming(true)}
            >
              {widget.name}
            </span>
          )}
          {headerBadge}
        </div>

        <div className="ws-header-right" ref={menuRef}>
          {headerExtraActions}
          <button
            className="icon-btn icon-btn-sm"
            title={tr("更多操作")}
            onClick={() => setMenuOpen((v) => !v)}
          >
            <MoreHorizontal size={14} />
          </button>

          {menuPresence.mounted && (
            <div className="popover-menu" data-presence={menuPresence.state}>
              <button className="popover-item is-danger" onClick={handleDelete}>
                <Trash2 size={13} />
                <span>{tr("移除小组件")}</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {children}
    </section>
  );
};

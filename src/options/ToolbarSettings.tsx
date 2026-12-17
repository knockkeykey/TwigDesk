import React, { useRef, useState } from 'react';
import {
  ArrowLeftToLine, ChevronsDownUp, Inbox, LocateFixed, Minus, Plus, Redo2,
  RotateCcw, Search, Settings, Undo2, Volume2,
} from 'lucide-react';
import { useFlipList } from '../shared/motion';
import { DEFAULT_TOOLBAR, toolbarOrder, type ToolbarAction } from '../shared/toolbar';
import './toolbar.css';

const buttons = {
  undo: { label: '撤回', Icon: Undo2 },
  redo: { label: '重做', Icon: Redo2 },
  collapse: { label: '折叠', Icon: ChevronsDownUp },
  playing: { label: '静音', Icon: Volume2 },
  locate: { label: '定位', Icon: LocateFixed },
  recent: { label: '返回', Icon: ArrowLeftToLine },
  add: { label: '新建', Icon: Plus },
};

// Keep tiles still while dragging. Find the closest insertion edge, even on wrapped rows.
function insertionIndex(event: React.DragEvent<HTMLDivElement>) {
  const tiles = event.currentTarget.querySelectorAll<HTMLElement>('[data-flip-key]');
  let nearest = Infinity;
  let slot = 0;
  tiles.forEach((tile, i) => {
    const { left, right, top, bottom } = tile.getBoundingClientRect();
    const distance = Math.hypot(
      Math.max(left - event.clientX, 0, event.clientX - right),
      Math.max(top - event.clientY, 0, event.clientY - bottom),
    );
    if (distance < nearest) {
      nearest = distance;
      slot = event.clientX < (left + right) / 2 ? i : i + 1;
    }
  });
  return slot;
}

export function ToolbarSettings({ value, onChange }: {
  value?: ToolbarAction[];
  onChange: (next: ToolbarAction[]) => void;
}) {
  const active = toolbarOrder(value);
  const stash = DEFAULT_TOOLBAR.filter(key => !active.includes(key));
  const editor = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<ToolbarAction | null>(null);
  const [target, setTarget] = useState<number | 'stash' | null>(null);
  useFlipList(editor, active.join(','), { resetOnResize: true });

  function finish() {
    setDrag(null);
    setTarget(null);
  }

  function move(key: ToolbarAction, slot: number | 'stash') {
    const next = active.filter(item => item !== key);
    if (slot !== 'stash') {
      const from = active.indexOf(key);
      next.splice(from >= 0 && from < slot ? slot - 1 : slot, 0, key);
    }
    finish();
    if (next.join() !== active.join()) onChange(next);
  }

  function dropZone(isStash: boolean) {
    return {
      onDragOver(event: React.DragEvent<HTMLDivElement>) {
        if (!drag || (isStash && stash.includes(drag))) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        setTarget(isStash ? 'stash' : insertionIndex(event));
      },
      onDragLeave(event: React.DragEvent<HTMLDivElement>) {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setTarget(null);
      },
      onDrop(event: React.DragEvent<HTMLDivElement>) {
        if (!drag) return;
        event.preventDefault();
        move(drag, isStash ? 'stash' : insertionIndex(event));
      },
    };
  }

  function tile(key: ToolbarAction, index: number) {
    const { Icon, label } = buttons[key];
    const parked = stash.includes(key);
    const Tool = parked ? 'button' : 'span';
    const hint = parked ? `添加「${label}」到工具栏` : `将「${label}」移到暂存区`;
    const marker = parked ? undefined : target === index ? 'before'
      : target === active.length && index === active.length - 1 ? 'after' : undefined;
    return (
      <div key={key} data-flip-key={key} className="toolbar-tile" data-marker={marker}
        data-dragging={drag === key || undefined}>
        <Tool className="toolbar-tool" draggable tabIndex={0}
          role={parked ? undefined : 'group'}
          aria-label={parked ? hint : label}
          title={parked ? hint : `${label} · 拖动或按左右方向键排序，按删除键移到暂存区`}
          onDragStart={event => {
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('application/x-tabspace-toolbar', key);
            setDrag(key);
          }}
          onDragEnd={finish}
          onClick={parked ? () => move(key, active.length) : undefined}
          onKeyDown={event => {
            if (parked) return;
            if (event.key === 'ArrowLeft') move(key, Math.max(0, index - 1));
            else if (event.key === 'ArrowRight') move(key, index + 2);
            else if (event.key === 'Delete' || event.key === 'Backspace') move(key, 'stash');
            else return;
            event.preventDefault();
          }}>
          <Icon size={18} />
          {label}
          {parked && <span className="toolbar-badge"><Plus size={12} strokeWidth={3} /></span>}
        </Tool>
        {!parked && (
          <button type="button" className="toolbar-badge" aria-label={hint} title={hint}
            onClick={() => move(key, 'stash')}>
            <Minus size={12} strokeWidth={3} />
          </button>
        )}
      </div>
    );
  }

  return (
    <section className="opt-section" id="toolbar">
      <div className="opt-section-head">
        <h2 className="opt-section-title-lg">侧边栏顶部工具栏</h2>
        <button type="button" className="toolbar-reset" disabled={active.join() === DEFAULT_TOOLBAR.join()}
          onClick={() => onChange([...DEFAULT_TOOLBAR])}>
          <RotateCcw size={13} />恢复默认
        </button>
      </div>
      <div className="opt-card toolbar-editor" ref={editor}>
        <p className="opt-row-desc">拖动按钮调整顺序，点右上角的减号移到暂存区。静音按钮仅在有声音或可恢复声音时显示。</p>
        <div className="toolbar-strip" role="group" aria-label="顶部工具栏"
          data-over={typeof target === 'number' || undefined} {...dropZone(false)}>
          <span className="toolbar-search" title="搜索始终显示"><Search size={15} />搜索…</span>
          {active.map(tile)}
          {!active.length && <span className="toolbar-empty">拖到这里添加</span>}
          <Settings className="toolbar-fixed" size={18} aria-label="设置始终显示" />
        </div>
        <div className="toolbar-stash" role="group" aria-label="暂存区"
          data-over={target === 'stash' || undefined} {...dropZone(true)}>
          <span className="toolbar-caption"><Inbox size={16} />暂存区</span>
          {stash.map(tile)}
          <span className="toolbar-empty">{stash.length ? '向上拖动或点击添加' : '可将上方按钮拖到这里'}</span>
        </div>
      </div>
    </section>
  );
}

import { tr } from '../shared/i18n';
import React, { useRef, useState } from 'react';
import {
  ArrowLeft, ChevronsDownUp, Inbox, LocateFixed, Minus, PanelTop, Plus, Redo2,
  RotateCcw, Search, Undo2, Volume2,
} from 'lucide-react';
import { useFlipList } from '../shared/motion';
import { DEFAULT_SEARCH_WIDTH, DEFAULT_TOOLBAR, toolbarItems, toolbarLayout, type ToolbarAction, type ToolbarItem } from '../shared/toolbar';
import './toolbar.css';

export const toolbarButtons = {
  search: { get label() { return tr("搜索"); }, Icon: Search },
  undo: { get label() { return tr("撤回"); }, Icon: Undo2 },
  redo: { get label() { return tr("重做"); }, Icon: Redo2 },
  collapse: { get label() { return tr("折叠"); }, Icon: ChevronsDownUp },
  playing: { get label() { return tr("静音"); }, Icon: Volume2 },
  locate: { get label() { return tr("定位"); }, Icon: LocateFixed },
  recent: { get label() { return tr("返回"); }, Icon: ArrowLeft },
  add: { get label() { return tr("新建"); }, Icon: Plus },
};

// Keep tiles still while dragging. Find the closest insertion edge, even on wrapped rows.
function insertionIndex(event: React.DragEvent<HTMLDivElement>) {
  const tiles = event.currentTarget.querySelectorAll<HTMLElement>('.toolbar-items [data-flip-key]');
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

export function ToolbarSettings({ value, searchWidth = DEFAULT_SEARCH_WIDTH, searchIndex, searchHidden = false, onChange }: {
  value?: ToolbarAction[];
  searchWidth?: number;
  searchIndex?: number;
  searchHidden?: boolean;
  onChange: (patch: { toolbarOrder?: ToolbarAction[]; toolbarSearchWidth?: number; toolbarSearchIndex?: number; toolbarSearchHidden?: boolean }) => void;
}) {
  const active = toolbarItems(value, searchIndex, searchHidden);
  const stash: ToolbarItem[] = DEFAULT_TOOLBAR.filter(key => !active.includes(key));
  if (searchHidden) stash.unshift('search');
  const editor = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<ToolbarItem | null>(null);
  const [target, setTarget] = useState<number | 'stash' | null>(null);
  useFlipList(editor, `${active.join(',')}:${searchWidth}`, { resetOnResize: true });

  function finish() {
    setDrag(null);
    setTarget(null);
  }

  function move(key: ToolbarItem, slot: number | 'stash') {
    finish();
    const next = active.filter(item => item !== key);
    if (slot !== 'stash') {
      const from = active.indexOf(key);
      next.splice(from >= 0 && from < slot ? slot - 1 : slot, 0, key);
    }
    if (next.join() === active.join()) return;
    const index = next.indexOf('search');
    onChange({
      toolbarOrder: next.filter(item => item !== 'search'),
      toolbarSearchIndex: index < 0 ? searchIndex : index,
      toolbarSearchHidden: index < 0,
    });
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
        if (!drag || (isStash && stash.includes(drag))) return;
        event.preventDefault();
        move(drag, isStash ? 'stash' : insertionIndex(event));
      },
    };
  }

  function tile(key: ToolbarItem, index: number) {
    const { Icon, label } = toolbarButtons[key];
    const parked = stash.includes(key);
    const Tool = parked ? 'button' : 'span';
    const hint = parked ? tr("添加「{0}」到工具栏", label) : tr("将「{0}」移到暂存区", label);
    const search = key === 'search' && !parked;
    const marker = parked ? undefined : target === index ? 'before'
      : target === active.length && index === active.length - 1 ? 'after' : undefined;
    return (
      <div key={key} data-flip-key={key} className={search ? 'toolbar-tile toolbar-search' : 'toolbar-tile'} data-marker={marker}
        data-dragging={drag === key || undefined}>
        <Tool className="toolbar-tool" draggable tabIndex={0}
          role={parked ? undefined : 'group'}
          aria-label={parked ? hint : label}
          title={parked ? hint : tr("{0} · 拖动或按左右方向键排序，按删除键移到暂存区", label)}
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
          <Icon size={search ? 15 : 18} />
          {search ? tr("搜索…") : label}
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
        <h2 className="opt-section-title-lg">
          <PanelTop size={16} aria-hidden="true" />
          {tr("侧边栏顶部工具栏")} </h2>
        <button type="button" className="toolbar-reset"
          disabled={active.join() === toolbarItems(DEFAULT_TOOLBAR).join() && searchWidth === DEFAULT_SEARCH_WIDTH}
          onClick={() => onChange({ toolbarOrder: [...DEFAULT_TOOLBAR], toolbarSearchWidth: DEFAULT_SEARCH_WIDTH, toolbarSearchHidden: false, toolbarSearchIndex: 0 })}>
          <RotateCcw size={13} />{tr("恢复默认")} </button>
      </div>
      <div className="opt-card toolbar-editor" ref={editor}>
        <label className="toolbar-width">
          <span className="opt-row-title">{tr("搜索框宽度")}</span>
          <span className="opt-slider-control">
            {tr("窄")} <input className="opt-range" type="range" min="0" max="100" value={searchWidth}
              aria-label={tr("搜索框宽度")} disabled={searchHidden}
              onChange={e => onChange({ toolbarSearchWidth: e.currentTarget.valueAsNumber })} />
            {tr("宽")} </span>
        </label>
        <p className="opt-row-desc">{tr("拖一拖就能排顺序；不常用的按钮拖进暂存区或点「−」藏起来。静音按钮只在有网页出声时显示。")}</p>
        <div className="toolbar-strip" role="group" aria-label={tr("顶部工具栏")}
          data-over={typeof target === 'number' || undefined} {...dropZone(false)}>
          <div className="toolbar-items" style={toolbarLayout(active, searchWidth)}>
            {active.map(tile)}
          </div>
        </div>
        <div className="toolbar-stash" role="group" aria-label={tr("暂存区")}
          data-over={target === 'stash' || undefined} {...dropZone(true)}>
          <span className="toolbar-caption"><Inbox size={16} />{tr("暂存区")}</span>
          {stash.map(tile)}
          <span className="toolbar-empty">{stash.length ? tr("向上拖动或点击添加") : tr("可将上方按钮拖到这里")}</span>
        </div>
      </div>
    </section>
  );
}

import React from 'react';
import { Ban, RotateCcw } from 'lucide-react';
import { sendMessage } from '../../shared/runtime';
import { DEFAULT_TREE_COLORS, TREE_COLORS, type TreeColorChoice, type indexTreeRoots } from '../../shared/treeColors';
import type { TabNode } from '../../shared/types';
import { TabPopover } from './TabPopover';

export const TreeColorContext = React.createContext<{
  settings: typeof DEFAULT_TREE_COLORS;
  originRailEnabled: boolean;
  tabHoverDetailsEnabled?: boolean;
  treeExpandSpeed?: number;
  treeCollapseSpeed?: number;
  tabRemovalSpeed?: number;
  counts?: Map<number, number>;
  titles?: Map<number, string>;
  titleView?: import('../../shared/tabTitles').TitleView;
  runTitle?: (action: import('../../shared/tabTitles').TitleAction) => Promise<boolean>;
  search?: ReturnType<typeof indexTreeRoots>;
}>({ settings: DEFAULT_TREE_COLORS, originRailEnabled: true, tabHoverDetailsEnabled: true });

export function TreeColorPicker({ root, anchor, onClose }: {
  root: TabNode;
  anchor: HTMLElement;
  onClose: () => void;
}) {
  const { settings } = React.useContext(TreeColorContext);
  const nested = root.parentTabId != null;
  const choose = (color: TreeColorChoice) => {
    onClose();
    anchor.focus({ preventScroll: true });
    void sendMessage({ type: 'SET_TREE_COLOR', tabId: root.tabId, color });
  };
  return (
    <TabPopover anchor={anchor} role="dialog" label="树颜色" onClose={onClose}>
      <div className="tree-color-label">树颜色 · {root.treeColor === 'none' ? '无' :
        root.treeColor ? '手动' : nested ? '跟随上层' : settings.automatic ? '自动' : '自动配色已关闭'}</div>
      <div className="color-dots-row">
        {TREE_COLORS.map(color => (
          <button key={color.id} title={color.label} aria-label={color.label}
            aria-pressed={root.treeColor === color.id}
            className={`color-dot-pick ${root.treeColor === color.id ? 'selected' : ''}`}
            style={{ background: color.accent }} onClick={() => choose(color.id)} />
        ))}
      </div>
      <div className="popover-divider" />
      <button className="popover-item" onClick={() => choose('auto')}>
        <RotateCcw size={13} />{nested ? '跟随上层颜色' : settings.automatic ? '恢复自动配色' : '跟随全局设置'}
      </button>
      {!nested && <button className="popover-item" onClick={() => choose('none')}><Ban size={13} />移除颜色</button>}
    </TabPopover>
  );
}

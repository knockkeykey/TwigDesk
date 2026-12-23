import { tr } from '../../shared/i18n';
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
    <TabPopover anchor={anchor} role="dialog" label={tr("树颜色")} onClose={onClose}>
      <div className="tree-color-label">{tr("树颜色 · {0}", root.treeColor === 'none' ? tr("无") :
        root.treeColor ? tr("手动") : nested ? tr("跟随上层") : settings.automatic ? tr("自动") : tr("自动配色已关闭"))}</div>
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
        <RotateCcw size={13} />{nested ? tr("跟随上层颜色") : settings.automatic ? tr("恢复自动配色") : tr("跟随全局设置")}
      </button>
      {!nested && <button className="popover-item" onClick={() => choose('none')}><Ban size={13} />{tr("移除颜色")}</button>}
    </TabPopover>
  );
}

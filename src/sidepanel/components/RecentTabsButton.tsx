import { tr } from '../../shared/i18n';
import React, { useMemo, useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { RECENT_TABS_LIMIT } from '../../shared/externalTabReturn';
import { sendMessage } from '../../shared/runtime';
import { TabJumpButton } from './TabJumpButton';
import type { TabNode, Workspace } from '../../shared/types';

export const RecentTabsButton: React.FC<{
  ungroupedName: string;
  recentTabIds?: number[];
  tabs?: Record<number, TabNode>;
  workspaces?: Workspace[];
  currentWindowId: number | null;
  onShowToast: (message: string) => void;
  onSuccess: () => void;
}> = ({ ungroupedName, recentTabIds, tabs, workspaces, currentWindowId, onShowToast, onSuccess }) => {
  const [pending, setPending] = useState(false);
  const lockRef = useRef(false);
  const workspaceNameMap = useMemo(
    () => new Map((workspaces ?? []).map((ws) => [ws.id, ws.name])),
    [workspaces]
  );

  const recentTabs = useMemo(() => {
    if (currentWindowId === null || !recentTabIds?.length || !tabs) return [];
    const list: TabNode[] = [];
    for (const id of recentTabIds) {
      const tab = tabs[id];
      if (!tab || tab.windowId !== currentWindowId || tab.active) continue;
      list.push(tab);
      if (list.length >= RECENT_TABS_LIMIT) break;
    }
    return list;
  }, [recentTabIds, tabs, currentWindowId]);

  const topTab = recentTabs[0];
  const canReturn = Boolean(topTab);

  const returnToTab = async (tabId: number) => {
    if (lockRef.current || currentWindowId === null) return;
    lockRef.current = true;
    setPending(true);
    try {
      const result = await sendMessage<{ ok: boolean; error?: string }>({
        type: 'RETURN_TO_RECENT_TAB',
        windowId: currentWindowId,
        tabId,
      });
      if (result?.ok) onSuccess();
      else onShowToast(result?.error || tr("返回未完成，请重试"));
    } catch {
      onShowToast(tr("返回未完成，请重试"));
    } finally {
      lockRef.current = false;
      setPending(false);
    }
  };
  const topLabel = topTab ? (topTab.title || topTab.url || tr("原标签页")) : '';
  const buttonTitle = !canReturn
    ? tr("暂无可返回的标签页")
    : recentTabs.length > 1
      ? tr("左键返回：{0} · 右键/长按查看最近 ({1})", topLabel, recentTabs.length)
      : tr("返回：{0}", topLabel);

  return (
    <TabJumpButton
      className="sp-return-button"
      data-toolbar-key="recent"
      title={buttonTitle}
      disabled={!canReturn || pending}
      targets={recentTabs}
      menuLabel={tr("最近访问")}
      firstBadge={tr("上一个")}
      caption={tab => tab.workspaceId ? workspaceNameMap.get(tab.workspaceId) || tr("工作区") : ungroupedName}
      onClick={() => topTab && void returnToTab(topTab.tabId)}
      onJump={returnToTab}
    >
      <ArrowLeft data-hover-icon="recent" size={15} />
    </TabJumpButton>
  );
};

import { tr } from '../../shared/i18n';
import React, { useRef, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { TabJumpButton } from './TabJumpButton';
import { sendMessage } from '../../shared/runtime';
import type { PresenceState } from '../../shared/motion';
import type { TabNode } from '../../shared/types';

export const PlayingTabsButton: React.FC<{
  tabs?: Record<number, TabNode>;
  currentWindowId: number | null;
  presence: { mounted: boolean; state: PresenceState };
  caption: (tab: TabNode) => string;
  onShowToast: (message: string) => void;
  onSuccess: () => void;
}> = ({ tabs, currentWindowId, presence, caption, onShowToast, onSuccess }) => {
  const [pending, setPending] = useState(false);
  const soundingTabs = Object.values(tabs ?? {}).filter(tab => tab.audible && !tab.muted);
  // Chrome records which extension muted a tab, keeping restore available
  // after playback stops or the side panel is reopened.
  const mutedTabs = Object.values(tabs ?? {}).filter(tab => tab.muted && tab.mutedByExtension);
  const restoring = soundingTabs.length === 0;
  const targets = restoring ? mutedTabs : soundingTabs;
  const visible = targets.length > 0;
  const lastVisible = useRef({ restoring, count: targets.length });
  if (visible) lastVisible.current = { restoring, count: targets.length };
  if (!presence.mounted) return null;
  // Keep the previous icon/count while it fades out, instead of swapping to
  // an empty restore button for the last frame of playback.
  const display = visible ? { restoring, count: targets.length } : lastVisible.current;

  const action = restoring ? tr("恢复声音") : tr("静音");
  const title = display.restoring ? tr("恢复 {0} 个标签页的声音", display.count)
    : tr("静音 {0} 个正在出声的标签页", display.count);

  const toggleMute = async () => {
    if (pending || !visible) return;
    setPending(true);
    try {
      const result = await sendMessage<{ ok: boolean; updatedCount?: number; failedCount?: number }>({
        type: 'SET_TABS_MUTED', tabIds: targets.map(tab => tab.tabId), muted: !restoring,
      });
      if (result?.updatedCount) onSuccess();
      if (!result?.ok) {
        onShowToast(result?.updatedCount
          ? tr("已{0} {1} 个标签页，另有 {2} 个未成功，请重试", action, result.updatedCount, result.failedCount ?? 1)
          : tr("{0}失败，标签页可能已关闭，请重试", action));
      }
    } catch {
      onShowToast(tr("无法{0}，请重试", action));
    } finally {
      setPending(false);
    }
  };

  const jumpToTab = async (tabId: number) => {
    try {
      const result = await sendMessage<{ ok: boolean; windowId?: number; toast?: string }>({
        type: 'ACTIVATE_TAB', tabId, reveal: true,
      });
      if (!result?.ok) {
        onShowToast(tr("无法跳转，标签页可能已关闭或已切换"));
      } else if (result.windowId !== currentWindowId) {
        // The destination receives the locate event, but its side panel may be closed.
        onShowToast(result.toast || tr("已回到声音所在的标签页"));
      }
    } catch {
      onShowToast(tr("无法跳转，请重试"));
    }
  };

  const hint = display.count === 1 ? tr("长按跳转到该标签页") : tr("长按选择要跳转的标签页");
  return <TabJumpButton
    targets={targets}
    caption={caption}
    menuLabel={display.restoring ? tr("已静音") : tr("正在播放")}
    jumpSingle
    onJump={jumpToTab}
    className={`sp-playing-button ${display.restoring ? 'is-active' : ''}`}
    data-presence={presence.state}
    title={`${title} · ${hint}`}
    aria-description={tr("右键或按上下方向键选择标签页")}
    aria-label={title}
    aria-pressed={display.restoring}
    aria-hidden={!visible || undefined}
    disabled={pending || !visible}
    onClick={() => void toggleMute()}
  >
    {display.restoring ? <VolumeX data-hover-icon="muted" size={15} /> : <Volume2 data-hover-icon="playing" size={15} />}
    {display.count > 1 && <span className="sp-playing-count" aria-hidden="true">
      {display.count > 99 ? '99+' : display.count}
    </span>}
  </TabJumpButton>;
};

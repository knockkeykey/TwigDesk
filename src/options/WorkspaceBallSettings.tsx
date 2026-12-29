import { useEffect, useState } from 'react';
import { FolderOpen } from 'lucide-react';
import { tr } from '../shared/i18n';
import { ballKeys, setBallHidden } from '../shared/workspaceBall';
import { SettingRowLead } from './SettingsParts';

export function WorkspaceBallSettings() {
  const [enabled, setEnabled] = useState(true);
  const [hidden, setHidden] = useState<string[]>([]);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!globalThis.chrome?.storage?.local) return;
    const read = async () => {
      try {
        const values = await chrome.storage.local.get([ballKeys.enabled, ballKeys.hidden]);
        setEnabled(values[ballKeys.enabled] !== false);
        setHidden(values[ballKeys.hidden] ?? []);
        setError(false);
      } catch { setError(true); }
    };
    const changed = (changes: Record<string, chrome.storage.StorageChange>) => {
      if (ballKeys.enabled in changes || ballKeys.hidden in changes) void read();
    };
    chrome.storage.local.onChanged.addListener(changed);
    void read();
    return () => chrome.storage.local.onChanged.removeListener(changed);
  }, []);
  return (
    <div className="opt-row" id="workspace-ball">
      <SettingRowLead icon={<FolderOpen size={17} />} tint="orange" title={tr('网页悬浮球')}
        descId="workspace-ball-desc"
        description={[tr('悬停选择工作区，拖动调整位置，右键可在当前网站隐藏。'), tr('长按查看最近访问，拖入链接或图片。')].join(' ')}
        extra={<>
          {hidden.map(site => (
            <div key={site} className="ball-hidden-site">
              <span>{site}</span>
              <button type="button" className="btn-secondary" onClick={() =>
                setBallHidden(site, false).catch(() => setError(true))}>{tr('恢复')}</button>
            </div>
          ))}
          {error && <div role="alert">{tr('操作失败，请重试')}</div>}
        </>} />
      <button type="button" role="switch" aria-label={tr('网页悬浮球')}
        aria-describedby="workspace-ball-desc" aria-checked={enabled}
        className={`apple-switch ${enabled ? 'on' : ''}`}
        onClick={() => chrome.storage.local.set({ [ballKeys.enabled]: !enabled }).catch(() => setError(true))} />
    </div>
  );
}

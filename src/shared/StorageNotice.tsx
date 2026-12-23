import { tr } from './i18n';
import React, { useEffect, useState } from 'react';
import { fetchAppState, sendMessage, subscribeEvents } from './runtime';
import type { AppState } from './types';

/** Remains visible across pages until the latest state has actually been saved. */
export const StorageNotice: React.FC = () => {
  const [state, setState] = useState<AppState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true, updated = false;
    const unsubscribe = subscribeEvents(event => {
      if (event.type === 'STATE_UPDATED') { updated = true; setState(event.state); }
    });
    fetchAppState().then(next => { if (active && !updated) setState(next); }).catch(() => {});
    const storageChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'local' && changes.tabspace_snapshot_status_v1) {
        fetchAppState().then(next => { if (active) setState(next); }).catch(() => {});
      }
    };
    if (typeof chrome !== 'undefined') chrome.storage?.onChanged?.addListener(storageChanged);
    return () => {
      active = false; unsubscribe();
      if (typeof chrome !== 'undefined') chrome.storage?.onChanged?.removeListener(storageChanged);
    };
  }, []);
  const perform = async (type: 'RETRY_SAVE' | 'CREATE_SNAPSHOT') => {
    setBusy(true); setError('');
    try {
      const result = await sendMessage<{ ok: boolean; error?: string }>({ type });
      if (!result.ok) setError(result.error || tr("操作未完成，请重试"));
      setState(await fetchAppState());
    } catch (err) { setError(err instanceof Error ? err.message : tr("操作未完成，请重试")); }
    finally { setBusy(false); }
  };
  const failure = state?.persistenceError;
  if (!failure && !error && !state?.snapshotError) return null;
  return <div className="storage-notice" style={{ margin: '8px 12px', padding: 12, border: '1px solid var(--border-color, #8886)', borderRadius: 10, fontSize: 12 }}>
    {failure && <div role="alert" style={{ marginBottom: state?.snapshotError ? 8 : 0 }}>
      <span>{failure} </span>
      <button className="btn-secondary" disabled={busy} onClick={() => void perform('RETRY_SAVE')}>{tr("重试保存")}</button>
    </div>}
    {state?.snapshotError && <div role="alert">
      <span>{state.snapshotError} </span>
      <button className="btn-secondary" disabled={busy} onClick={() => void perform('CREATE_SNAPSHOT')}>{tr("重试快照")}</button>{' '}
      <a href="options.html#backup" target="_blank" rel="noreferrer">{tr("导出完整备份")}</a>
    </div>}
    {error && error !== failure && <div role="alert">{error}</div>}
  </div>;
};

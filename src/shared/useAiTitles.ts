import { useCallback, useEffect, useRef, useState } from 'react';
import { TITLE_CHANNEL, TITLE_REFRESH, type TitleAction, type TitleView } from './tabTitles';

export async function titleCommand(action: TitleAction): Promise<TitleView> {
  const reply = await chrome.runtime.sendMessage({ type: TITLE_CHANNEL, action });
  if (!reply?.ok) throw new Error(reply?.error || '标题服务暂不可用');
  return reply.view;
}

export function useAiTitles(active: boolean) {
  const [view, setView] = useState<TitleView>();
  const [error, setError] = useState('');
  const serial = useRef(0);
  const run = useCallback(async (action: TitleAction) => {
    const request = ++serial.current;
    try {
      const result = await titleCommand(action);
      if (request === serial.current && result) { setView(result); setError(''); }
      return true;
    } catch (err) {
      if (request === serial.current) setError(err instanceof Error ? err.message : '标题读取失败');
      return false;
    }
  }, []);
  useEffect(() => {
    if (!active || typeof chrome === 'undefined' || !chrome.runtime?.onMessage) return;
    let timer: number;
    const refresh = (event: { type: string }) => {
      if (event?.type !== TITLE_REFRESH) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void run({ kind: 'view' }), 60);
    };
    chrome.runtime.onMessage.addListener(refresh);
    void run({ kind: 'view' });
    return () => {
      serial.current++;
      window.clearTimeout(timer);
      chrome.runtime.onMessage.removeListener(refresh);
    };
  }, [active, run]);
  return { view, run, error };
}

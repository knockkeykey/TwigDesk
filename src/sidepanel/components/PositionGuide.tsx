import { lazy, Suspense, useEffect, useState } from 'react';
import { X, ExternalLink } from 'lucide-react';
import { tr } from '../../shared/i18n';
import {
  appearanceUrl,
  currentSide,
  guideKey,
  openAppearance,
  type GuideRequest,
} from '../../shared/panelPlacement';
import './positionGuide.css';

const SideDiagram = lazy(() => import('../../welcome/SideDiagram'));

export function PositionGuide({ windowId }: { windowId: number }) {
  const [request, setRequest] = useState<GuideRequest>();
  useEffect(() => {
    const key = guideKey(windowId);
    let disposed = false;
    function receive(value?: GuideRequest) {
      if (disposed || !value) return;
      void chrome.storage.session.remove(key);
      if (value.expires > Date.now()) setRequest(value);
    }
    const changes = (values: Record<string, chrome.storage.StorageChange>) => receive(values[key]?.newValue);
    chrome.storage.session.onChanged.addListener(changes);
    void chrome.storage.session.get(key).then((result) => receive(result[key]));
    return () => {
      disposed = true;
      chrome.storage.session.onChanged.removeListener(changes);
    };
  }, [windowId]);
  return request ? (
    <Guide key={request.expires} request={request} windowId={windowId} dismiss={() => setRequest(undefined)} />
  ) : null;
}

function Guide({ request, windowId, dismiss }: { request: GuideRequest; windowId: number; dismiss: () => void }) {
  const { initial } = request;
  const [side, setSide] = useState(initial);
  const [failed, setFailed] = useState(request.failed);
  const [inSettings, setInSettings] = useState(false);
  const [copy, setCopy] = useState<'idle' | 'ok' | 'failed'>('idle');
  const changed = !!initial && !!side && side !== initial;
  const dest = initial === 'left' ? 'right' : 'left';

  useEffect(() => {
    let disposed = false;
    async function sync() {
      const [tab] = await chrome.tabs.query({ active: true, windowId, url: appearanceUrl });
      if (disposed) return;
      setInSettings(!!tab);
      if (tab) setFailed(false);
      const next = await currentSide();
      if (!disposed && next) setSide(next);
    }
    const activated = (info: chrome.tabs.TabActiveInfo) => {
      if (info.windowId === windowId) void sync();
    };
    const updated = (_id: number, change: chrome.tabs.TabChangeInfo, tab: chrome.tabs.Tab) => {
      if (change.url && tab.active && tab.windowId === windowId) void sync();
    };
    chrome.tabs.onActivated.addListener(activated);
    chrome.tabs.onUpdated.addListener(updated);
    window.addEventListener('focus', sync);
    void sync();
    return () => {
      disposed = true;
      chrome.tabs.onActivated.removeListener(activated);
      chrome.tabs.onUpdated.removeListener(updated);
      window.removeEventListener('focus', sync);
    };
  }, [windowId]);

  useEffect(() => {
    // Chrome has no layout change event. Check only while this hint and
    // the native Appearance page are both visible.
    if (!inSettings || !initial) return;
    const timer = window.setInterval(() => {
      if (!document.hidden)
        void currentSide().then((next) => {
          if (next) setSide(next);
        });
    }, 650);
    return () => window.clearInterval(timer);
  }, [inSettings, initial]);

  const title = changed
    ? tr('侧边栏已移到{0}', side === 'left' ? tr('左侧') : tr('右侧'))
    : initial
      ? tr('想把侧边栏换到{0}吗？', dest === 'left' ? tr('左侧') : tr('右侧'))
      : tr('侧边栏放在哪一边');
  const option = dest === 'left' ? tr('显示在左侧') : tr('显示在右侧');
  return (
    <section className="position-guide" aria-labelledby="guide-heading">
      <div>
        <header>
          <h2 id="guide-heading" aria-live="polite">
            {title}
          </h2>
          <button aria-label={tr('关闭')} onClick={dismiss}>
            <X size={16} />
          </button>
        </header>
        <Suspense fallback={null}>
          <SideDiagram side={changed ? side : dest} animate={!!initial && !changed} />
        </Suspense>
        {changed ? (
          <p>{tr('以后可以在 Chrome 的「外观」设置里随时换边。')}</p>
        ) : (
          <p>
            {initial
              ? tr('在 Chrome 外观设置里找到「侧边栏位置」，选择「{0}」。', option)
              : tr('在 Chrome 外观设置的「侧边栏位置」中选择左侧或右侧。')}
            <small>{tr('这会改变 Chrome 侧边栏的位置。如有「Chrome 面板」选项，只改这一项。')}</small>
          </p>
        )}
        {failed && !changed && (
          <p role="alert">
            {tr('未能打开，请复制链接并粘贴到地址栏。')}
            <code>{appearanceUrl}</code>
            <button
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(appearanceUrl);
                  setCopy('ok');
                } catch {
                  setCopy('failed');
                }
              }}
            >
              {copy === 'ok'
                ? tr('已复制')
                : copy === 'failed'
                  ? tr('复制失败，请手动选中链接复制。')
                  : tr('复制链接')}
            </button>
          </p>
        )}
        <footer>
          {!changed && !inSettings && (
            <button
              className="guide-open"
              onClick={async () => {
                try {
                  await openAppearance(windowId);
                  setFailed(false);
                } catch {
                  setFailed(true);
                }
              }}
            >
              {tr('打开外观设置')}
              <ExternalLink size={13} />
            </button>
          )}
          <button className="guide-done" onClick={dismiss}>
            {changed ? tr('完成') : tr('保持原位')}
          </button>
        </footer>
      </div>
    </section>
  );
}

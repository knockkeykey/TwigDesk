import { tr } from './i18n';
import { createContext, useEffect, useRef, useState } from 'react';
import type { AiProviderPreset, AppState } from './types';
import { fetchAppState } from './runtime';
import { configureAiKey } from './AiKeyDialog';
import { isAiConfigured } from './aiClient';
import { openExtensionPageTab } from './extensionPage';

export type AiReturn = { label: string; resume: () => void; cancel?: () => void };
export const AiSetup = createContext<(next: AiReturn) => void>(() => configureAiKey());
const connection = 'twigdesk-ai-setup';
const path = 'options.html#ai-organize';

// Closing the temporary tab changes the ungrouped layout. Build any preview
// from the post-close tree so the preview signature remains usable.
async function afterClose(tabId: number, active: () => boolean) {
  const deadline = Date.now() + 3000;
  while (active()) {
    const current = await fetchAppState();
    if (!current.tabs[tabId]) return current;
    if (Date.now() >= deadline) throw new Error('Settings tab still present');
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}

// The action, target and draft stay in their originating component. Only the
// temporary settings tab we created can signal completion, once per connection.
export function usePanelSetup(toast: (text: string) => void) {
  const stop = useRef<() => void>();
  useEffect(() => () => stop.current?.(), []);
  return async (label: string, resume: (state: AppState) => void | Promise<void>) => {
    stop.current?.();
    let port: chrome.runtime.Port | undefined;
    let active = true;
    let returning = false;
    const cancel = () => {
      active = false;
      chrome.runtime.onConnect.removeListener(connect);
      port?.disconnect();
      stop.current = undefined;
    };
    const connect = (candidate: chrome.runtime.Port) => {
      if (candidate.name !== connection || candidate.sender?.url !== chrome.runtime.getURL(path)) return;
      void opening.then(tab => {
        if (!active || port || tab.id !== candidate.sender?.tab?.id) return;
        port = candidate;
        chrome.runtime.onConnect.removeListener(connect);
        port.onDisconnect.addListener(() => { if (active && !returning) cancel(); });
        const onVerified = async (message: unknown) => {
          if (message !== 'verified' || !active || returning) return;
          candidate.onMessage.removeListener(onVerified);
          try {
            const source = await chrome.tabs.get(origin.id!);
            const setup = await chrome.tabs.get(tab.id!);
            if (!active) return;
            if (!setup.active || setup.pendingUrl || setup.windowId !== source.windowId ||
              setup.url !== chrome.runtime.getURL(path) || source.windowId !== origin.windowId) {
              toast(tr("原页面已变化，请重新操作"));
              return;
            }
            await chrome.tabs.update(source.id!, { active: true });
            if (!active) return;
            returning = true;
            candidate.postMessage('returned');
            const current = await afterClose(tab.id!, () => active);
            if (active && current && isAiConfigured(current.settings)) await resume(current);
          } catch {
            if (active) toast(tr("无法返回原页面，请重新操作"));
          } finally {
            if (active) cancel();
          }
        };
        port.onMessage.addListener(onVerified);
        port.postMessage({ label });
      }).catch(() => { if (active) cancel(); });
    };
    stop.current = cancel;
    let origin: chrome.tabs.Tab;
    let opening: Promise<chrome.tabs.Tab>;
    try {
      [origin] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!active) return;
      if (!origin?.id) throw new Error('Missing source tab');
      chrome.runtime.onConnect.addListener(connect);
      opening = openExtensionPageTab(chrome.runtime.getURL(path), { windowId: origin.windowId });
      await opening;
    } catch {
      if (active) { cancel(); toast(tr("无法打开设置页，请重试")); }
    }
  };
}

export function useAiSetup(hash: string) {
  const [pending, setPending] = useState<AiReturn>();
  const current = useRef<AiReturn>();
  const [draft, setDraft] = useState<{ provider: AiProviderPreset; key: string }>();
  const end = (success = false) => {
    const entry = current.current;
    current.current = undefined;
    setPending(undefined);
    setDraft(undefined);
    if (success) entry?.resume();
    else entry?.cancel?.();
  };
  const begin = (entry: AiReturn) => {
    end();
    current.current = entry;
    setPending(entry);
    configureAiKey();
  };
  useEffect(() => {
    if (hash !== '#ai-organize') end();
  }, [hash]);
  useEffect(() => {
    if (location.hash !== '#ai-organize' || !globalThis.chrome?.runtime?.connect) return;
    let disposed = false;
    let port: chrome.runtime.Port | undefined;
    // Wait for mount so a development StrictMode cleanup cannot consume a live connection.
    queueMicrotask(() => {
      if (disposed) return;
      port = chrome.runtime.connect({ name: connection });
      let entry: AiReturn | undefined;
      port.onDisconnect.addListener(() => {
        void chrome.runtime.lastError;
        if (entry && current.current === entry) end();
      });
      port.onMessage.addListener(message => {
        if (message === 'returned' && location.hash === '#ai-organize') { window.close(); return; }
        if (!message?.label || location.hash !== '#ai-organize' || current.current) return;
        entry = { label: message.label, resume: () => port?.postMessage('verified'), cancel: () => port?.disconnect() };
        begin(entry);
      });
    });
    return () => { disposed = true; current.current = undefined; port?.disconnect(); };
  }, []);
  const isCurrent = (entry?: AiReturn) => current.current === entry;
  return { begin, pending, isCurrent, draft, setDraft, end };
}

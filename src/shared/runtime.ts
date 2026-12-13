import type { AppState, BroadcastEvent, RuntimeMessage } from './types';

export interface MockRuntimeBridge {
  sendMessage: <T = { ok: boolean }>(msg: RuntimeMessage) => Promise<T>;
  subscribeEvents: (handler: (event: BroadcastEvent) => void) => () => void;
}

let mockBridge: MockRuntimeBridge | null = null;

export function setMockRuntime(bridge: MockRuntimeBridge | null): void {
  mockBridge = bridge;
}

export function isMockRuntimeActive(): boolean {
  return mockBridge !== null;
}

export async function sendMessage<T = { ok: boolean }>(msg: RuntimeMessage): Promise<T> {
  if (mockBridge) {
    return mockBridge.sendMessage<T>(msg);
  }
  const result = await chrome.runtime.sendMessage(msg);
  if (result?.snapshotBlocked && !msg.skipSafetySnapshot && typeof window !== 'undefined' &&
      window.confirm(`${result.error}\n\n本次仍然继续？本次操作没有新增恢复点。取消后可先重试快照或导出完整备份。`)) {
    return await chrome.runtime.sendMessage({ ...msg, skipSafetySnapshot: true }) as T;
  }
  return result as T;
}

export async function fetchAppState(): Promise<AppState> {
  const res = await sendMessage<{ ok: boolean; state: AppState }>({ type: 'GET_STATE' });
  return res.state;
}

export function subscribeEvents(handler: (event: BroadcastEvent) => void): () => void {
  if (mockBridge) {
    return mockBridge.subscribeEvents(handler);
  }
  const listener = (message: unknown) => {
    const evt = message as BroadcastEvent | undefined;
    if (
      evt &&
      (evt.type === 'STATE_UPDATED' ||
        evt.type === 'LOCATE_TAB_EFFECT' ||
        evt.type === 'SEDENTARY_REMINDER')
    ) {
      handler(evt);
    }
  };
  chrome.runtime.onMessage.addListener(listener);
  return () => chrome.runtime.onMessage.removeListener(listener);
}

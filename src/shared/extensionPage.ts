const OPTIONS_READY_CHANNEL = 'twigdesk-options-ready';
const ACTIVATE_TIMEOUT_MS = 280;

function expectsOptionsReady(url: string): boolean {
  try {
    return new URL(url).pathname.endsWith('/options.html');
  } catch {
    return false;
  }
}

export function notifyOptionsPageReady(url = window.location.href): void {
  if (typeof BroadcastChannel === 'undefined') return;
  try {
    const channel = new BroadcastChannel(OPTIONS_READY_CHANNEL);
    channel.postMessage({ type: 'ready', url });
    channel.close();
  } catch {
    // Ignore restricted/sandboxed contexts.
  }
}

export async function openExtensionPageTab(
  url: string,
  options?: { windowId?: number }
): Promise<chrome.tabs.Tab> {
  const waitForReady = expectsOptionsReady(url) && typeof BroadcastChannel !== 'undefined';
  const channel = waitForReady ? new BroadcastChannel(OPTIONS_READY_CHANNEL) : null;
  let readyBeforeCreate = false;
  let onReadySignal: (() => void) | null = null;

  if (channel) {
    channel.onmessage = (event: MessageEvent) => {
      if (event.data?.type === 'ready' && event.data?.url === url) {
        readyBeforeCreate = true;
        onReadySignal?.();
      }
    };
  }

  let tab: chrome.tabs.Tab;
  try {
    tab = await chrome.tabs.create({
      url,
      active: false,
      ...(options?.windowId != null ? { windowId: options.windowId } : {}),
    });
  } catch (error) {
    channel?.close();
    throw error;
  }

  const tabId = tab.id;
  if (tabId === undefined) {
    channel?.close();
    return tab;
  }

  let removed = false;
  if (!readyBeforeCreate) {
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        onReadySignal = null;
        channel?.close();
        chrome.tabs.onUpdated.removeListener(onUpdated);
        chrome.tabs.onRemoved.removeListener(onRemoved);
        window.clearTimeout(timer);
        resolve();
      };
      onReadySignal = done;
      const onUpdated = (updatedId: number, info: chrome.tabs.TabChangeInfo) => {
        if (updatedId === tabId && info.status === 'complete' && !channel) done();
      };
      const onRemoved = (removedId: number) => {
        if (removedId === tabId) {
          removed = true;
          done();
        }
      };
      const timer = window.setTimeout(done, ACTIVATE_TIMEOUT_MS);
      chrome.tabs.onUpdated.addListener(onUpdated);
      chrome.tabs.onRemoved.addListener(onRemoved);
      if (readyBeforeCreate) {
        done();
      } else if (!channel) {
        chrome.tabs.get(tabId).then((current) => {
          if (current.status === 'complete') done();
        }).catch(() => {
          removed = true;
          done();
        });
      }
    });
  } else {
    channel?.close();
  }

  if (removed) return tab;
  return await chrome.tabs.update(tabId, { active: true }).catch(() => tab);
}

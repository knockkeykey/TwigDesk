import { installWorkspaceBall } from './workspaceBall';
import { readTitleContext } from './titleContext';
import { showTabDragPreview } from './tabDragPreview';
import type { DomTagResult } from '../shared/tagEngine';

interface DomRuleInput {
  id: string;
  domSelector?: string;
  domTextPattern: string;
}

declare global {
  interface Window {
    __tabspaceContentLoaded?: boolean;
  }
}

function matchText(pattern: string, text: string): boolean {
  try {
    return new RegExp(pattern, 'i').test(text);
  } catch {
    return text.toLowerCase().includes(pattern.toLowerCase());
  }
}

if (!window.__tabspaceContentLoaded) {
  window.__tabspaceContentLoaded = true;
  chrome.runtime.onConnect.addListener(showTabDragPreview);
  installWorkspaceBall();

  let watchedRules: DomRuleInput[] = [];
  let lastDomResult = '';
  let domTimer: number | null = null;

  const evaluateDomRules = (rules: DomRuleInput[]): DomTagResult => {
    const matchedIds: string[] = [];
    const emptySelectorIds: string[] = [];
    let bodyTextCache: string | null = null;

    for (const rule of rules) {
      let text = '';
      if (rule.domSelector && rule.domSelector.trim()) {
        try {
          const els = document.querySelectorAll(rule.domSelector.trim());
          text = Array.from(els)
            .map((el) => el.textContent || '')
            .join(' ');
          if (!text.trim()) emptySelectorIds.push(rule.id);
        } catch {
          text = '';
        }
      } else {
        if (bodyTextCache === null) {
          bodyTextCache = (document.body?.innerText || '').slice(0, 15000);
        }
        text = bodyTextCache;
      }

      if (text && matchText(rule.domTextPattern, text)) {
        matchedIds.push(rule.id);
      }
    }

    return { matchedIds, emptySelectorIds, url: location.href };
  };

  // SPA detail fields may mount after the background's bounded retries, or
  // change without navigation. Watch only pages with candidate DOM rules and
  // notify only when the matching result changes, rather than on every mutation.
  const domObserver = new MutationObserver(() => {
    if (domTimer !== null) return;
    domTimer = window.setTimeout(() => {
      domTimer = null;
      const result = evaluateDomRules(watchedRules);
      const signature = JSON.stringify(result);
      if (signature === lastDomResult) return;
      lastDomResult = signature;
      chrome.runtime.sendMessage({ type: 'CONTENT_DOM_RULES_CHANGED', url: result.url }).catch(() => {});
    }, 250);
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'READ_TITLE_CONTEXT') {
      sendResponse({ url: location.href, fields: readTitleContext(message.sources) });
      return false;
    }
    if (message?.type === 'EVAL_DOM_RULES' && Array.isArray(message.rules)) {
      watchedRules = message.rules as DomRuleInput[];
      domObserver.disconnect();
      if (domTimer !== null) {
        window.clearTimeout(domTimer);
        domTimer = null;
      }
      const result = evaluateDomRules(watchedRules);
      lastDomResult = JSON.stringify(result);
      if (watchedRules.length > 0) {
        domObserver.observe(document, {
          subtree: true, childList: true, characterData: true, attributes: true,
        });
      }
      sendResponse(result);
      return false;
    }
    return false;
  });

  // Notify background on SPA hash/history route transitions (e.g. ONES, Figma)
  let lastHref = location.href;
  let navTimer: number | null = null;

  const notifyIfChanged = () => {
    if (location.href === lastHref) return;
    lastHref = location.href;
    if (navTimer !== null) window.clearTimeout(navTimer);
    navTimer = window.setTimeout(() => {
      chrome.runtime.sendMessage({ type: 'CONTENT_ROUTE_CHANGED', url: location.href }).catch(() => {});
    }, 600);
  };

  window.addEventListener('hashchange', notifyIfChanged);
  window.addEventListener('popstate', notifyIfChanged);

  // Notify background when a page element (e.g. video player, embedded iframe) enters/exits HTML5 fullscreen
  const isElementFullscreen = (): boolean =>
    Boolean(
      document.fullscreenElement ||
        (document as Document & { webkitFullscreenElement?: Element | null }).webkitFullscreenElement
    );

  let lastFullscreen = isElementFullscreen();

  const notifyFullscreenState = (force = false) => {
    const fullscreen = isElementFullscreen();
    if (!force && fullscreen === lastFullscreen) return;
    lastFullscreen = fullscreen;
    chrome.runtime
      .sendMessage({ type: 'CONTENT_FULLSCREEN_CHANGED', fullscreen })
      .catch(() => {});
  };

  document.addEventListener('fullscreenchange', () => notifyFullscreenState());
  document.addEventListener('webkitfullscreenchange', () => notifyFullscreenState());
  window.addEventListener('pagehide', () => {
    if (!lastFullscreen) return;
    lastFullscreen = false;
    chrome.runtime
      .sendMessage({ type: 'CONTENT_FULLSCREEN_CHANGED', fullscreen: false })
      .catch(() => {});
  });

  if (lastFullscreen) {
    notifyFullscreenState(true);
  }
}

// Report only foreground time with recent interaction. No keys, clicks or text leave this page.
if (window.top === window && /^https?:$/.test(location.protocol)) {
  let activeSince = 0, lastInput = 0, timer: number | undefined;
  const report = (visit: boolean) => {
    const now = Date.now();
    const seconds = activeSince ? Math.max(0, Math.round((Math.min(now, lastInput + 60_000) - activeSince) / 1000)) : 0;
    activeSince = now;
    if ((visit || seconds) && chrome.runtime?.id) {
      void chrome.runtime.sendMessage({ type: 'AI_PAGE_ACTIVITY', visit, seconds, url: location.href }).catch(() => {});
    }
  };
  const focus = () => {
    const active = document.visibilityState === 'visible' && document.hasFocus();
    if (active && !activeSince) {
      lastInput = Date.now();
      report(true);
      timer = window.setInterval(() => report(false), 30000);
    } else if (!active && activeSince) {
      report(false);
      activeSince = 0;
      clearInterval(timer);
    }
  };
  for (const name of ['keydown', 'pointerdown', 'scroll']) {
    window.addEventListener(name, () => {
      const now = Date.now();
      if (activeSince && now - lastInput > 60000) activeSince = now;
      lastInput = now;
    }, { passive: true });
  }
  window.addEventListener('focus', focus);
  window.addEventListener('blur', focus);
  document.addEventListener('visibilitychange', focus);
  focus();
}

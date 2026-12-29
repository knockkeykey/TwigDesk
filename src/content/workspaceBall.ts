import { LONG_PRESS_MS, HOLD_COMPLETE_MS } from '../shared/tabJumpTiming';
import { readDrop, type Drop } from './ballDrop';
import { iconTone } from '../shared/favicon';
import { ballKeys, readBallPosition, setBallHidden } from '../shared/workspaceBall';
import type { BallMenu } from '../background/workspaceBall';
import styles from './workspaceBall.css?inline';

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string) {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}

function folderIcon(color = 'white') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'folder');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.style.color = color;
  function layer(d: string, fill: string, opacity = '1') {
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill', fill);
    path.setAttribute('opacity', opacity);
    svg.append(path);
  }
  layer('M1.5 6a2.5 2.5 0 0 1 2.5-2.5h5l3 3h8A2.5 2.5 0 0 1 22.5 9v8.5a3 3 0 0 1-3 3h-15a3 3 0 0 1-3-3Z', 'currentColor', '.68');
  layer('M3.5 8h17v5h-17Z', color === 'white' ? 'var(--ball-color)' : '#fff');
  layer('M1.5 11.5a2 2 0 0 1 2-2h17a2 2 0 0 1 2 2v6a3 3 0 0 1-3 3h-15a3 3 0 0 1-3-3Z', 'currentColor');
  return svg;
}

type Target = BallMenu['targets'][number];

function showFavicon(slot: HTMLElement, src: string) {
  const image = element('img', 'favicon');
  image.alt = '';
  image.draggable = false;
  image.onload = () => {
    if (!slot.isConnected) return;
    const tone = iconTone(image);
    if (tone === 'empty') return;
    image.dataset.faviconTone = tone;
    slot.replaceChildren(image);
  };
  image.src = src;
}

function previewContents(target: Target, menu: BallMenu, jump: (id: number) => void, observe: (slot: HTMLElement, key: string) => void) {
  const card = element('div', 'preview-card');
  const header = element('div', 'preview-header');
  header.append(folderIcon(target.color), element('span', 'name', target.name), element('span', 'total', target.count));
  const pages = element('div', 'pages');
  if (!target.pages.length) pages.append(element('div', 'empty', menu.empty));
  for (const page of target.pages) {
    const line = element('button', 'page');
    line.onclick = event => { if (event.isTrusted) jump(page.id); };
    const text = element('div', 'copy');
    const title = element('div', 'page-title', page.title);
    title.dir = 'auto';
    title.title = page.title;
    text.append(title);
    if (page.detail) text.append(element('div', 'detail', page.detail));
    const slot = element('span', 'site-icon');
    slot.setAttribute('aria-hidden', 'true');
    if (page.icon) observe(slot, page.icon);
    line.append(slot, text, element('span', 'cue', menu.switchTab));
    pages.append(line);
  }
  card.append(header, pages);
  return card;
}

export function installWorkspaceBall() {
  if (window.top !== window || !/^https?:$/.test(location.protocol) || chrome.extension?.inIncognitoContext) return;
  // An extension update invalidates the old isolated world but leaves its host in open pages.
  document.querySelector('html > div[data-twigdesk-ball]')?.remove();
  const host = element('div', '');
  host.dataset.twigdeskBall = '';
  host.style.cssText = 'all:initial!important;position:fixed!important;width:36px!important;height:36px!important;' +
    'z-index:2147483647!important;pointer-events:none!important;direction:ltr!important;';
  const shadow = host.attachShadow({ mode: 'closed' });
  const dock = element('div', 'dock');
  const ball = element('button', 'ball');
  ball.ariaLabel = 'TwigDesk';
  ball.setAttribute('aria-expanded', 'false');
  const ring = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  ring.setAttribute('viewBox', '0 0 36 36');
  ring.setAttribute('class', 'ring');
  ring.setAttribute('aria-hidden', 'true');
  const arc = document.createElementNS(ring.namespaceURI, 'circle');
  for (const [key, value] of Object.entries({ cx: 18, cy: 18, r: 16, pathLength: 100 })) arc.setAttribute(key, String(value));
  ring.style.setProperty('--hold-duration', LONG_PRESS_MS + 'ms');
  ring.style.setProperty('--finish-duration', HOLD_COMPLETE_MS + 'ms');
  const track = arc.cloneNode() as SVGElement;
  track.setAttribute('class', 'track');
  ring.append(track, arc);
  ball.append(folderIcon(), ring);
  const flyout = element('div', 'flyout');
  const preview = element('div', 'preview');
  const compact = matchMedia('(max-width: 700px)');
  const notice = element('div', 'notice');
  notice.setAttribute('role', 'status');
  flyout.hidden = notice.hidden = true;
  dock.append(ball, flyout, notice);
  shadow.append(element('style', '', styles), dock);

  let position = readBallPosition();
  let sequence = 0, hideTimer = 0, noticeTimer = 0, hoverTimer = 0;
  let previewTimer = 0;
  let iconObserver: IntersectionObserver | undefined;
  const iconSlots = new WeakMap<Element, string>();
  let busy = false;
  let drag: { menu: Promise<BallMenu | undefined>; id: number; x: number; y: number; moved: boolean; held: boolean } | undefined;
  let holdTimer = 0, completeTimer = 0;
  let editing = false, dropping = false;
  let dropMenu: Promise<BallMenu | undefined> | undefined;
  let sourceImage = '';
  const targets = new WeakMap<Element, Target>();
  const top = () => Math.max(0, Math.min(innerHeight - 36, innerHeight * position.fraction - 18));
  function place(x?: number, y = top()) {
    // CSS edges follow the content viewport even when a scrollbar appears later.
    const right = x === undefined && position.edge === 'right';
    host.style.setProperty('right', right ? '0' : 'auto', 'important');
    host.style.setProperty('left', right ? 'auto' : (x ?? 0) + 'px', 'important');
    host.style.setProperty('top', y + 'px', 'important');
    dock.classList.toggle('left', position.edge === 'left');
    dock.classList.toggle('right', position.edge === 'right');
    if (flyout.hidden) return;
    const height = flyout.offsetHeight;
    const start = Math.max(8, Math.min(innerHeight - height - 8, y + 18 - height / 2));
    flyout.style.top = (start - y) + 'px';
    if (!compact.matches && preview.firstChild) {
      const h = preview.offsetHeight;
      // Keep even a short preview within horizontal reach of the hovered row.
      const row = flyout.querySelector('.previewing')?.getBoundingClientRect();
      const center = row ? row.top + row.height / 2 - start : 0;
      const offset = Math.min(Math.max(0, center + 32 - h), innerHeight - 8 - start - h);
      preview.style.top = offset + 'px';
    }
  }

  function close() {
    sequence++;
    recentMenu = undefined;
    editing = dropping = false;
    dropMenu = undefined;
    dock.classList.remove('dropping', 'selecting');
    clearTimeout(hoverTimer);
    clearTimeout(hideTimer);
    clearTimeout(previewTimer);
    iconObserver?.disconnect();
    preview.replaceChildren();
    flyout.classList.remove('with-list', 'recent', 'outside-menu');
    flyout.hidden = true;
    flyout.replaceChildren();
    dock.classList.remove('open');
    ball.setAttribute('aria-expanded', 'false');
  }

  function toast(text: string, menu: BallMenu, actionId?: string) {
    clearTimeout(noticeTimer);
    notice.replaceChildren(element('span', 'name', text));
    if (actionId) {
      const undo = element('button', '', menu.undo);
      undo.onclick = async event => {
        if (!event.isTrusted || busy) return;
        busy = true;
        clearTimeout(noticeTimer);
        const result = await send({ action: 'undo', expectedAction: actionId });
        busy = false;
        toast(result?.ok ? menu.undone : menu.undoFailed, menu);
      };
      notice.append(undo);
    }
    notice.hidden = false;
    noticeTimer = window.setTimeout(() => { notice.hidden = true; }, actionId ? 6000 : 2600);
  }

  async function send(payload: Record<string, unknown>) {
    try {
      return await chrome.runtime.sendMessage({ type: 'WORKSPACE_BALL', ...payload });
    } catch {
      if (!chrome.runtime?.id) host.remove();
    }
  }

  async function jump(menu: BallMenu, id: number, recent = false) {
    if (busy) return;
    busy = true;
    close();
    const result = await send({ action: recent ? 'recent' : 'switch', id });
    busy = false;
    if (!result?.ok) toast(menu.gone, menu);
  }

  async function apply(menu: BallMenu, target: string | null, single: boolean, create?: string, drop?: Drop) {
    if (busy) return;
    busy = true;
    close();
    notice.hidden = true;
    const payload = { action: drop ? 'drop' : 'move', current: menu.current, target, single, create };
    if (drop && 'images' in drop) toast(menu.saving, menu);
    const images = drop && 'images' in drop ? await drop.images : undefined;
    const result = images && !images.length ? { text: menu.imageFailed }
      : await send({ ...payload, images, url: drop && 'url' in drop ? drop.url : undefined });
    busy = false;
    toast(result?.text ?? menu.failed, menu, result?.actionId);
  }

  function nameWorkspace(menu: BallMenu, single: boolean, drop?: Drop) {
    close();
    editing = true;
    const panel = element('div', 'menu editor');
    const field = element('input', 'workspace-name');
    field.placeholder = menu.workspaceName;
    field.ariaLabel = menu.workspaceName;
    field.autocomplete = 'off';
    const warning = element('div', 'warning', menu.clash);
    const actions = element('div', 'actions');
    const cancel = element('button', '', menu.cancel);
    const use = element('button', '', menu.use);
    const submit = element('button', 'primary', menu.confirm);
    const match = () => menu.targets.find(t => t.name === field.value.trim());
    const update = () => {
      const existing = match();
      warning.hidden = !existing;
      use.hidden = !existing || (!drop && existing.id === menu.current);
      submit.disabled = !field.value.trim();
      submit.textContent = existing ? menu.anyway : menu.confirm;
      place();
    };
    field.oninput = update;
    field.onkeydown = event => {
      if (event.key === 'Enter' && event.isTrusted && !event.isComposing && !submit.disabled) {
        event.preventDefault();
        if (match()) (use.hidden ? submit : use).focus();
        else void apply(menu, null, single, field.value.trim(), drop);
      }
    };
    cancel.onclick = close;
    use.onclick = event => {
      const existing = match();
      if (event.isTrusted && existing) void apply(menu, existing.id, single, undefined, drop);
    };
    submit.onclick = event => {
      if (event.isTrusted && field.value.trim()) void apply(menu, null, single, field.value.trim(), drop);
    };
    actions.append(cancel, use, submit);
    panel.append(element('div', 'heading', menu.create), field, warning, actions);
    flyout.replaceChildren(panel);
    reveal();
    update();
    field.focus({ preventScroll: true });
  }

  function reveal() {
    flyout.hidden = false;
    dock.classList.add('open');
    ball.setAttribute('aria-expanded', 'true');
    place();
  }

  function showRecent(menu: BallMenu) {
    if (!menu.recent.length) return toast(menu.noRecent, menu);
    const panel = element('div', 'menu');
    const heading = element('div', 'heading', menu.recentTitle);
    heading.append(element('span', 'outside', menu.releaseCancel));
    const pages = element('div', 'pages');
    panel.append(heading, pages);
    const icons = new Map<string | null, Map<string, HTMLElement>>();
    for (const page of menu.recent) {
      const row = element('button', 'page');
      const slot = element('span', 'site-icon');
      const copy = element('div', 'copy');
      copy.append(element('div', 'name', page.title), element('div', 'detail', page.detail));
      row.append(slot, copy);
      if (page === menu.recent[0]) row.append(element('span', 'badge', menu.previous));
      row.append(element('span', 'cue', menu.release));
      row.onclick = event => { if (event.isTrusted) void jump(menu, page.id, true); };
      row.dataset.id = String(page.id);
      if (page.icon) {
        if (!icons.has(page.workspace)) icons.set(page.workspace, new Map());
        icons.get(page.workspace)!.set(page.icon, slot);
      }
      pages.append(row);
    }
    for (const [target, entries] of icons) {
      void send({ action: 'icons', target, keys: [...entries.keys()] }).then(result => {
        for (const [key, slot] of entries) if (slot.isConnected && result?.[key]) showFavicon(slot, result[key]);
      });
    }
    flyout.classList.add('recent');
    dock.classList.toggle('selecting', !!drag?.held);
    flyout.replaceChildren(panel);
    reveal();
  }

  async function open(context = false, collect = false, prefetched?: Promise<BallMenu | undefined>) {
    if (busy || drag || editing || (!context && !collect && !flyout.hidden)) return;
    if (context || collect) close();
    clearTimeout(hoverTimer);
    dropping = collect;
    dock.classList.toggle('dropping', collect);
    const request = ++sequence;
    const pending = prefetched ?? send({ action: 'menu' });
    if (collect) dropMenu = pending;
    const menu: BallMenu | undefined = await pending;
    if (!menu?.targets || request !== sequence || !host.isConnected) return;
    const panel = element('div', 'menu');
    clearTimeout(previewTimer);
    iconObserver?.disconnect();
    preview.replaceChildren();
    flyout.classList.toggle('with-list', !context && !collect);
    ball.ariaLabel = menu.title;
    if (context) {
      panel.classList.add('context-menu');
      const hide = element('button', 'row', menu.hide);
      hide.onclick = event => {
        if (!event.isTrusted) return;
        close();
        void setBallHidden(location.hostname, true).catch(() => toast(menu.failed, menu));
      };
      panel.append(hide);
    } else {
      const single = element('input', '');
      single.type = 'checkbox';
      const list = element('div', 'list');
      panel.append(element('div', 'heading', collect ? menu.drop : menu.title), list);
      let selected: HTMLButtonElement | undefined;
      const show = (row: HTMLButtonElement, target: Target) => {
        if (collect || selected === row || request !== sequence) return;
        selected?.classList.remove('previewing');
        selected = row;
        row.classList.add('previewing');
        iconObserver?.disconnect();
        const observer = new IntersectionObserver(async entries => {
          const visible = new Map<string, HTMLElement>();
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            observer.unobserve(entry.target);
            const key = iconSlots.get(entry.target);
            if (key) visible.set(key, entry.target as HTMLElement);
          }
          if (!visible.size || observer !== iconObserver || sequence !== request) return;
          const icons = await send({ action: 'icons', target: target.id, keys: [...visible.keys()] });
          if (!icons || observer !== iconObserver || sequence !== request) return;
          for (const [key, slot] of visible) {
            if (icons[key]) showFavicon(slot, icons[key]);
          }
        });
        iconObserver = observer;
        preview.replaceChildren(previewContents(target, menu, id => void jump(menu, id), (slot, key) => {
          iconSlots.set(slot, key);
          observer.observe(slot);
        }));
        place();
      };
      // Keep the click targets still while browsing, including on narrow windows.
      for (const target of menu.targets) {
        const row = element('button', 'row');
        const copy = element('span', 'copy');
        const name = element('span', 'name', target.name);
        const summary = element('span', 'summary');
        for (const page of target.pages) {
          if (summary.firstChild?.textContent === page.title) continue;
          const title = element('span', 'name', page.title);
          title.dir = 'auto';
          summary.append(title);
          if (summary.childElementCount === 2) break;
        }
        if (!target.pages.length) summary.textContent = menu.empty;
        copy.append(name, summary);
        const count = element('span', 'count', String(target.pages.length));
        count.ariaLabel = target.count;
        row.append(folderIcon(target.color), copy, count);
        targets.set(row, target);
        row.onpointerenter = () => {
          clearTimeout(previewTimer);
          previewTimer = window.setTimeout(() => show(row, target), 145);
        };
        row.onpointerleave = () => clearTimeout(previewTimer);
        row.onfocus = () => show(row, target);
        if (target.id === menu.current) {
          row.disabled = !collect;
          const check = element('span', 'check', '✓');
          check.ariaLabel = menu.currentLabel;
          name.append(check);
          if (compact.matches) show(row, target);
        } else if (!collect) row.append(element('span', 'cue', menu.move));
        row.onclick = event => {
          if (event.isTrusted && !collect) void apply(menu, target.id, single.checked);
        };
        list.append(row);
      }
      const footer = element('div', 'foot');
      if (!collect && menu.children) {
        const label = element('label', '');
        label.append(single, menu.single);
        footer.append(label);
      }
      const create = element('button', 'new-workspace', '＋ ' + menu.create);
      create.onclick = event => { if (event.isTrusted && !collect) nameWorkspace(menu, single.checked); };
      footer.append(create);
      panel.append(footer);
    }
    flyout.replaceChildren(panel);
    if (!context && !collect) flyout.append(preview);
    reveal();
  }

  dock.onpointerenter = () => clearTimeout(hideTimer);
  dock.onpointerleave = () => {
    clearTimeout(hoverTimer);
    if (!drag && !editing && !dropping) hideTimer = window.setTimeout(close, 170);
  };
  ball.onpointerenter = event => {
    if (event.isTrusted && !event.buttons && !dropping) hoverTimer = window.setTimeout(open, 130);
  };
  ball.oncontextmenu = event => {
    event.preventDefault();
    if (event.isTrusted) void open(true);
  };

  let recentMenu: BallMenu | undefined;
  function cancelPointer() {
    clearTimeout(holdTimer);
    drag = undefined;
    dock.classList.remove('dragging', 'selecting');
    ball.classList.remove('pressing');
    place();
  }
  function selection(event: PointerEvent) {
    const hit = shadow.elementFromPoint(event.clientX, event.clientY);
    const row = hit?.closest<HTMLElement>('.recent .page');
    const outside = !hit || (!ball.contains(hit) && !flyout.contains(hit));
    flyout.classList.toggle('outside-menu', outside);
    flyout.querySelector('.chosen')?.classList.remove('chosen');
    row?.classList.add('chosen');
    return { row, outside };
  }
  ball.onpointerdown = event => {
    if (!event.isTrusted || event.button !== 0 || !event.isPrimary || busy) return;
    close();
    const request = sequence;
    const pending = send({ action: 'menu' });
    drag = { menu: pending, id: event.pointerId, x: event.clientX, y: event.clientY, moved: false, held: false };
    ball.setPointerCapture(event.pointerId);
    clearTimeout(completeTimer);
    ball.classList.remove('completed');
    ball.classList.add('pressing');
    holdTimer = window.setTimeout(async () => {
      if (!drag || drag.moved || request !== sequence) return;
      drag.held = true;
      ball.classList.replace('pressing', 'completed');
      completeTimer = window.setTimeout(() => ball.classList.remove('completed'), HOLD_COMPLETE_MS);
      const menu = await pending;
      if (request !== sequence || !menu?.targets) return;
      recentMenu = menu;
      showRecent(menu);
    }, LONG_PRESS_MS);
  };
  ball.onpointermove = event => {
    if (!drag || drag.id !== event.pointerId) return;
    if (drag.held) { selection(event); return; }
    if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 5) return;
    if (!drag.moved) {
      clearTimeout(holdTimer);
      ball.classList.remove('pressing');
      close();
    }
    drag.moved = true;
    dock.classList.add('dragging');
    place(Math.max(0, Math.min(innerWidth - 36, event.clientX - 18)), Math.max(0, Math.min(innerHeight - 36, event.clientY - 18)));
  };
  ball.onpointerup = event => {
    if (!drag || drag.id !== event.pointerId) return;
    const { moved, held, menu } = drag;
    if (held) {
      const { row, outside } = selection(event);
      cancelPointer();
      if (row && recentMenu) void jump(recentMenu, Number(row.dataset.id), true);
      else if (outside) close();
      return;
    }
    cancelPointer();
    if (!moved) return void open(false, false, menu);
    position = readBallPosition({ edge: event.clientX < innerWidth / 2 ? 'left' : 'right', fraction: event.clientY / innerHeight });
    place();
    void chrome.storage.local.set({ [ballKeys.position]: position }).catch(() => {});
  };
  ball.onlostpointercapture = () => { if (drag) { cancelPointer(); close(); } };
  ball.onclick = event => { if (event.isTrusted && !event.detail) void open(); };
  dock.onkeydown = event => {
    if (event.key === 'Escape' && !event.isComposing) { cancelPointer(); close(); ball.focus({ preventScroll: true }); }
    event.stopPropagation();
  };
  dock.addEventListener('focusout', event => {
    if (!dock.contains(event.relatedTarget as Node | null) && !dock.matches(':hover') && !drag) close();
  });
  for (const name of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'contextmenu']) {
    dock.addEventListener(name, event => event.stopPropagation());
  }

  // Leave ordinary page drags untouched outside the drop surface.
  window.addEventListener('dragstart', event => {
    if (!event.isTrusted) return;
    const img = event.composedPath().find(node => node instanceof HTMLImageElement);
    sourceImage = img instanceof HTMLImageElement ? img.currentSrc || img.src : '';
  }, true);
  window.addEventListener('dragend', () => {
    sourceImage = '';
    if (dropping) close();
  }, true);
  const dragOver = (event: DragEvent) => {
    if (!event.isTrusted || busy || editing || !event.dataTransfer) return;
    clearTimeout(hideTimer);
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = event.dataTransfer.effectAllowed === 'link' ? 'link' : 'copy';
    if (!dropping) void open(false, true);
    flyout.querySelector('.drop-target')?.classList.remove('drop-target');
    (event.target as Element).closest('.row,.new-workspace')?.classList.add('drop-target');
  };
  dock.ondragenter = dock.ondragover = dragOver;
  dock.ondragleave = event => {
    if (!dropping || dock.contains(event.relatedTarget as Node | null)) return;
    clearTimeout(hideTimer);
    hideTimer = window.setTimeout(close, 180);
  };
  dock.ondrop = async event => {
    if (!event.isTrusted || !event.dataTransfer || !dropMenu) return;
    event.preventDefault();
    event.stopPropagation();
    const hit = (event.target as Element).closest('.row,.new-workspace,.ball');
    const target = hit && targets.get(hit);
    const pending = dropMenu;
    const drop = readDrop(event.dataTransfer, sourceImage);
    close();
    sourceImage = '';
    const menu = await pending;
    if (!menu?.targets || !hit) return;
    if (!drop) return toast(menu.failed, menu);
    if (hit.classList.contains('new-workspace')) return nameWorkspace(menu, false, drop);
    void apply(menu, target ? target.id : menu.current, false, undefined, drop);
  };

  function paint(color?: string) {
    if (color) ball.style.setProperty('--ball-color', color);
  }
  chrome.runtime.onMessage.addListener(msg => {
    if (msg?.type === 'BALL_COLOR') paint(msg.color);
  });
  let revision = 0;
  async function refresh() {
    const current = ++revision;
    cancelPointer();
    close();
    if (document.hidden || document.fullscreenElement || !chrome.runtime?.id) {
      host.remove();
      return;
    }
    const values = await chrome.storage.local.get(Object.values(ballKeys)).catch(() => null);
    if (current !== revision) return;
    if (!values || values[ballKeys.enabled] === false || values[ballKeys.hidden]?.includes(location.hostname)) {
      host.remove();
      return;
    }
    const result = await send({ action: 'color' });
    if (current !== revision) return;
    paint(result?.color);
    position = readBallPosition(values[ballKeys.position]);
    place();
    if (!host.isConnected) document.documentElement.append(host);
  }
  const changed = (changes: Record<string, chrome.storage.StorageChange>) => {
    if (Object.values(ballKeys).some(key => key in changes)) void refresh();
  };
  function visibility() {
    if (!chrome.runtime?.id) return host.remove();
    if (document.hidden) chrome.storage.local.onChanged.removeListener(changed);
    else chrome.storage.local.onChanged.addListener(changed);
    void refresh();
  }
  document.addEventListener('visibilitychange', visibility);
  document.addEventListener('fullscreenchange', refresh);
  window.addEventListener('resize', () => { if (host.isConnected) place(); });
  visibility();
}

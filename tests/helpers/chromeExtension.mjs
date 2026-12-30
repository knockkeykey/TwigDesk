import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const defaultExtension = fileURLToPath(new URL('../../dist', import.meta.url));

export async function until(check, description, timeout = 10_000) {
  const deadline = Date.now() + timeout;
  do {
    const result = await check();
    if (result) return result;
    await delay(50);
  } while (Date.now() < deadline);
  throw new Error(`Timed out waiting for ${description}`);
}

// Exercise store-only analytics in a disposable copy, never in dist or a live test.
export async function launchMockStoreExtension(executable, profile, extraArgs = []) {
  if (process.argv.includes('--live')) throw new Error('A simulated installation must stay offline');
  const extension = join(profile, 'test-store-extension');
  // A linked dist (or linked entry file) must never redirect fixture writes to the build.
  await cp(defaultExtension, extension, { recursive: true, dereference: true });
  await writeFile(join(extension, 'store-fixture.js'), `
    chrome.management.getSelf = async () => ({
      installType: 'normal', id: 'pcbpobadajhbekkjhmbblaeeoceigjke',
      updateUrl: 'https://clients2.google.com/service/update2/crx', version: chrome.runtime.getManifest().version
    });
  `);
  const background = join(extension, 'background.js');
  await writeFile(background, "import './store-fixture.js';\n" + await readFile(background, 'utf8'));
  for (const page of ['sidepanel.html', 'options.html']) {
    const path = join(extension, page);
    await writeFile(path, (await readFile(path, 'utf8')).replace('<head>', '<head><script src="store-fixture.js"></script>'));
  }
  return launchExtension(executable, profile, extraArgs, { extension });
}

export async function launchExtension(executable, profile, extraArgs = [], { headless = true, extension = defaultExtension, language = 'zh-CN' } = {}) {
  // Keep synthetic release traffic out of product metrics, including on worker restarts.
  // Block both gateways and the upstream Worker in offline tests.
  if (!process.argv.includes('--live')) {
    const hosts = ['twigdesk-feedback.netlify.app', 'twigdesk-feedback.pages.dev', 'tabspace-feedback.knockkeykey.workers.dev'];
    const rules = extraArgs.find(arg => arg.startsWith('--host-resolver-rules='));
    extraArgs = extraArgs.filter(arg => arg !== rules);
    extraArgs.push('--proxy-bypass-list=' + hosts.join(';'),
      (rules ? rules + ', ' : '--host-resolver-rules=') + hosts.map(host => 'MAP ' + host + ' ~NOTFOUND').join(', '));
  }
  // Headless Chrome on macOS may mark even the focused page hidden behind
  // another window. Occlusion pauses frame callbacks and mouse dispatch.
  if (headless && !extraArgs.includes('--disable-backgrounding-occluded-windows')) {
    extraArgs = [...extraArgs, '--disable-backgrounding-occluded-windows'];
  }
  const portPath = join(profile, 'DevToolsActivePort');
  await rm(portPath, { force: true });
  const child = spawn(executable, [...(headless ? ['--headless=new'] : []), '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    `--disable-extensions-except=${extension}`, `--load-extension=${extension}`, ...extraArgs],
  { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', data => { stderr = (stderr + data).slice(-3000); });
  const exited = once(child, 'exit');
  void exited.catch(() => {});
  const pending = new Map();
  let socket;
  let sequence = 0;

  function cdp(method, params = {}, sessionId) {
    return new Promise((resolve, reject) => {
      if (socket?.readyState !== WebSocket.OPEN) return reject(new Error('Chrome debugger is disconnected'));
      const id = ++sequence;
      const timeout = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Chrome did not respond to ${method}`));
      }, 5000);
      pending.set(id, (result, error) => {
        clearTimeout(timeout);
        if (error) reject(new Error(error.message));
        else resolve(result);
      });
      socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }

  async function close({ graceful = true, shutdownTimeout = 3000, terminateGracefully = false } = {}) {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      if (graceful) {
        const requested = cdp('Browser.close').catch(() => {});
        await Promise.race([Promise.all([requested, exited]), delay(shutdownTimeout, null, { ref: false })]);
      }
      if (terminateGracefully && child.exitCode === null && child.signalCode === null) {
        child.kill('SIGTERM');
        await Promise.race([exited, delay(shutdownTimeout, null, { ref: false })]);
      }
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
        await exited;
        if (graceful) throw new Error('Browser did not exit cleanly');
      }
    }
    socket?.close();
  }

  async function attach(targetId) {
    const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true });
    return {
      targetId,
      cdp: (method, params) => cdp(method, params, sessionId),
      async run(fn, ...args) {
        const reply = await cdp('Runtime.evaluate', {
          expression: `(${fn})(...${JSON.stringify(args)})`,
          awaitPromise: true,
          returnByValue: true,
        }, sessionId);
        if (reply.exceptionDetails) throw new Error(reply.result.description ?? reply.exceptionDetails.text);
        return reply.result.value;
      },
    };
  }

  try {
    const portFile = await Promise.race([
      until(() => readFile(portPath, 'utf8').catch(() => null), 'Chrome debugger'),
      exited.then(([code, signal]) => { throw new Error(`Browser exited (${code ?? signal}): ${stderr}`); }),
    ]);
    const [port, socketPath] = portFile.trim().split('\n');
    socket = new WebSocket(`ws://127.0.0.1:${port}${socketPath}`);
    await once(socket, 'open');
    socket.addEventListener('message', ({ data }) => {
      const { id, result, error } = JSON.parse(data);
      const handler = pending.get(id);
      pending.delete(id);
      handler?.(result, error);
    });
    socket.addEventListener('close', () => {
      for (const handler of pending.values()) handler(undefined, { message: 'Chrome debugger closed' });
      pending.clear();
    });
    const targets = async () => (await cdp('Target.getTargets')).targetInfos;
    const checkedWorkers = new Set();
    const worker = await until(async () => {
      const candidates = (await targets()).filter(target => target.type === 'service_worker' &&
        target.url.endsWith('/background.js') && !checkedWorkers.has(target.targetId));
      for (const target of candidates) {
        try {
          const candidate = await attach(target.targetId);
          const name = await candidate.run(() => globalThis.chrome?.runtime?.getManifest().name);
          if (name === 'TwigDesk' || (extension !== defaultExtension && name === 'TabSpace')) return target;
          if (name) checkedWorkers.add(target.targetId);
        } catch {
          // The service worker target can be advertised before its context exists.
        }
      }
    }, 'TwigDesk worker').catch(error => {
      throw new Error(`${error.message}\n${stderr}`);
    });
    // Existing UI suites assert Chinese labels. Pass null to test a clean install.
    if (language) {
      const background = await attach(worker.targetId);
      await background.run(value => chrome.storage.local.set({ twigdesk_language: value }), language);
    }
    const origin = worker.url.slice(0, worker.url.lastIndexOf('/'));
    return {
      cdp, close, attach, targets, worker, pid: child.pid,
      async page(path, { keepVisible = false } = {}) {
        const url = `${origin}/${path}`;
        const existing = (await targets()).find(target => target.type === 'page' && target.url === url);
        const { targetId } = existing ?? await cdp('Target.createTarget', { url });
        const page = await attach(targetId);
        await until(() => page.run(() => Boolean(globalThis.chrome?.storage) &&
          document.readyState === 'complete').catch(() => false), path);
        // Only for animation fixtures spanning several extension tabs.
        // Real docked panels and focus/visibility tests retain native events.
        if (keepVisible) await page.cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
        return page;
      },
    };
  } catch (error) {
    await close({ graceful: false });
    throw error;
  }
}

// Layout animations on the measured element or its ancestors can produce
// fractional offsets during FLIP. Sample only after two stable frames.
export async function settledRect(page, selector) {
  return until(() => page.run(async sel => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const moving = () => document.getAnimations().some(a =>
      a.effect?.target?.contains(el) && a.effect.getTiming().iterations !== Infinity &&
      (a.pending || a.playState === 'running'));
    await frame();
    if (moving()) return null;
    const before = el.getBoundingClientRect();
    await frame();
    const after = el.getBoundingClientRect();
    return el.isConnected && !moving() && before.left === after.left && before.top === after.top &&
      before.width === after.width && before.height === after.height ? after.toJSON() : null;
  }, selector), 'stable layout of ' + selector);
}

export async function clickElement(page, selector, { button = 'left', modifiers = 0 } = {}) {
  const locate = hitTest => page.run((sel, hitTest) => {
    const target = document.querySelector(sel);
    if (!target || target.disabled) return null;
    // Hidden row actions have no usable hit area until the row is hovered.
    const element = (!hitTest && target.closest('.tab-hover-actions') && target.closest('.tab-row')) || target;
    element.scrollIntoView({ block: 'center' });
    const { x, y, width, height } = element.getBoundingClientRect();
    const center = { x: x + width / 2, y: y + height / 2 };
    return width && height && (!hitTest || element.contains(document.elementFromPoint(center.x, center.y))) ? center : null;
  }, selector, hitTest);
  let hover = await until(() => locate(false), `visible ${selector}`);
  await page.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...hover });
  const point = await until(async () => {
    const hit = await locate(true);
    if (hit) return hit;
    // Locating the active tab can shift a row out from under the pointer.
    // Follow its new position, but dispatch the actual click only once.
    const next = await locate(false);
    if (next && (next.x !== hover.x || next.y !== hover.y)) {
      hover = next;
      await page.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...hover });
    }
    return null;
  }, `clickable ${selector}`);
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    try {
      await page.cdp('Input.dispatchMouseEvent', { type, ...point, button,
        buttons: type === 'mousePressed' ? (button === 'middle' ? 4 : button === 'right' ? 2 : 1) : 0, modifiers, clickCount: 1 });
    } catch (error) { throw new Error(`${selector} ${type}: ${error.message}`, { cause: error }); }
  }
}

export async function reloadExtension(browser) {
  const { targetId } = await browser.cdp('Target.createTarget', { url: 'chrome://extensions/' });
  // Ego can expose the same extension in two independent browser contexts.
  // A worker in the other context is not evidence that this reload finished.
  const targets = await browser.targets();
  const { browserContextId } = targets.find(t => t.targetId === targetId);
  const matches = t => t.type === 'service_worker' && t.url === browser.worker.url &&
    t.browserContextId === browserContextId;
  const previous = new Set(targets.filter(matches).map(t => t.targetId));
  const manager = await browser.attach(targetId);
  await until(() => manager.run(id => {
    const root = document.querySelector('extensions-manager')?.shadowRoot;
    const item = root?.querySelector('extensions-item-list')?.shadowRoot?.getElementById(id);
    const button = item?.shadowRoot?.getElementById('dev-reload-button');
    if (!button) return false;
    const devMode = root.querySelector('extensions-toolbar')?.shadowRoot?.getElementById('devMode');
    if (devMode && !devMode.checked) { devMode.click(); return false; }
    if (button.disabled || !button.getBoundingClientRect().width) return false;
    button.click();
    return true;
  }, new URL(browser.worker.url).host), 'extension reload button');
  await until(async () => (await browser.targets()).find(t =>
    matches(t) && !previous.has(t.targetId)), 'new worker in the reloaded browser context');
}

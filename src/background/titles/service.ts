import { tr } from '../../shared/i18n';
import { aiConfigSignature, AiDisabledError, resolveAiConfig, type ResolvedAiConfig } from '../../shared/aiClient';
import { realTabCount } from '../../shared/virtualTabs';
import { nextTrace, tabAlias } from '../operationLog';
import { aiHttpFailure, failureCode, logEvent, type LogRow } from '../../shared/diagnostics';
import { allowedUrl, pageIdentity, stableTitle, titleConfig, unread, TITLE_REFRESH,
  type TitleAction, type TitleBackup, type TitleRecord, type TitleView } from '../../shared/tabTitles';
import type { AppState, TabNode } from '../../shared/types';
import { effectiveTitleExcluded, MODEL, contextFor, readFields, requestTitles, RequestFailure, TitleResponseFailure, type Fields } from './generate';
import { type SavedPoint, TitleStore, emptyProgress, fresh, newUsage, prune, today, validRecord, type Job } from './store';

type Page = { id: number; identity: string; key: string; ready: number };
type Work = { job: Job; page: Page; fields: Fields };
async function fingerprint(value: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}
const schedule = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const log = (action: string, detail = '', error = false) => logEvent('AI 标题' + action, detail, error);

// Receives read-only page data. No workspace mutations, tab creation, moving, or history actions.
export class TitleService {
  private store = new TitleStore();
  private meta = fresh();
  private records = new Map<string, TitleRecord>();
  private points: SavedPoint[] = [];
  private pointsChanged = false;
  private pages = new Map<number, Page>();
  private visible = new Set<number>();
  private dirty = new Set<string>();
  private running = new Set<Job>();
  private controllers = new Set<AbortController>();
  private scanTimer?: ReturnType<typeof setTimeout>;
  private pumpTimer?: ReturnType<typeof setTimeout>;
  private initialized = false;
  private storageError = '';
  private writeBlocked = false;
  private damaged = false;
  private aiSig = '';
  private aiConfig: ResolvedAiConfig = resolveAiConfig();
  private variant = '';
  private lastReport = '';
  private queue = Promise.resolve();
  private lastPrune = 0;
  private recordBytes = 0;
  private batches = 0;
  private hits = new Set<string>();

  constructor(
    private state: () => AppState,
    private onManualBatch?: (result: 'paused' | 'saved' | 'save_failed', generated: number, skipped: number) => void,
  ) {}

  private serialize<T>(fn: () => Promise<T>) {
    const result = this.queue.then(fn);
    this.queue = result.then(() => {}, () => {});
    return result;
  }
  private notify() {
    void chrome.runtime.sendMessage({ type: TITLE_REFRESH }).catch(() => {});
  }
  private async open() {
    if (this.initialized) return;
    try {
      const saved = await this.store.read();
      this.records = saved.records;
      this.points = saved.points ?? [];
      this.damaged = saved.damaged;
      if (saved.damaged || saved.skipped) logEvent('AI 标题缓存校验', '跳过 ' + saved.skipped + ' · 快照 ' + this.points.length,
        true, { reason: saved.damaged ? tr("标题设置或队列损坏") : tr("标题记录或快照无效") });
      this.pointsChanged = false;
      this.dirty.clear();
      this.pages.clear();
      this.lastReport = '';
      this.hits.clear();
      this.measure();
      this.meta = this.damaged ? { ...fresh(), config: titleConfig({ enabled: false }) } : saved.meta;
      // Older workers persisted one generic error for both interrupted reads and
      // invalid replies. Keep the pause and queued jobs until the user resumes.
      if (this.meta.error === 'AI 返回格式异常') {
        this.meta.error = '';
        this.meta.progress.paused = true;
        log('恢复旧版暂停状态', '待处理 ' + this.meta.queue.length + ' · 未发送请求');
      }
      this.variant = await this.version();
      this.aiConfig = resolveAiConfig(this.state().settings);
      this.aiSig = aiConfigSignature(this.state().settings);
      this.initialized = true;
      if (this.damaged) this.storageError = tr("标题设置或队列损坏，已停止写入。请恢复标题快照或导入完整备份。");
      else if (this.writeBlocked) this.meta.progress.paused = true;
      else this.storageError = '';
      log('缓存加载', this.records.size + ' 条 · 待处理 ' + this.meta.queue.length);
    } catch (error) {
      this.storageError = tr("AI 标题缓存无法读取，已保留原标题。请稍后重试。");
      log('缓存读取失败', failureCode(error), true);
      throw new Error(this.storageError);
    }
  }
  private version() {
    const { preference, sources, budget, distinguish } = this.meta.config;
    return fingerprint(JSON.stringify([1, preference, sources, budget, distinguish]));
  }
  private measure() {
    this.recordBytes = new TextEncoder().encode(JSON.stringify([...this.records.values()])).length;
  }
  private backupData(): TitleBackup {
    return { version: 1, config: { ...this.meta.config, enabled: false }, records: [...this.records.values()] };
  }
  private checkpoint(reason: SavedPoint['reason']) {
    // prune() and edit mutate records in place. Freeze the prior values before either runs.
    const data = structuredClone(this.backupData());
    const point = { id: crypto.randomUUID(), time: Date.now(), reason, count: data.records.length, data };
    this.points = [point, ...this.points].slice(0, 5);
    this.pointsChanged = true;
  }
  private async save(trace?: number) {
    const start = Date.now();
    const changed = this.dirty.size;
    try {
      await this.store.write(this.meta, this.records, this.dirty, this.pointsChanged ? this.points : undefined);
      if (this.pointsChanged) {
        const point = this.points[0];
        log('快照提交', point ? point.reason + ' · ' + point.count + ' 条 · 保留 ' + this.points.length : '已删除全部');
        this.pointsChanged = false;
      }
      if (changed) logEvent('AI 标题写入', '变更 ' + changed + ' · 记录 ' + this.records.size, false,
        { trace, phase: '保存', durationMs: Date.now() - start });
      if (this.dirty.size) this.measure();
      this.dirty.clear();
      this.storageError = '';
    } catch (error) {
      // Discard the uncommitted in-memory revision. A later scan must not replay it.
      this.initialized = false;
      this.writeBlocked = true;
      this.storageError = tr("AI 标题保存失败，已暂停任务。请检查存储空间后重试。");
      this.meta.progress.paused = true;
      this.abort();
      logEvent('AI 标题缓存写入失败', '变更 ' + changed + ' · 待处理 ' + this.meta.queue.length +
        ' · 快照 ' + (this.pointsChanged ? this.points[0]?.reason ?? '删除' : '无'), true,
        { trace, phase: '保存', reason: failureCode(error), durationMs: Date.now() - start });
    }
    this.notify();
  }
  private abort() {
    for (const controller of this.controllers) controller.abort();
    clearTimeout(this.pumpTimer);
  }
  private active(job: Job) {
    return this.meta.config.enabled && !this.meta.progress.paused && this.meta.queue.includes(job);
  }
  private excluded() {
    return effectiveTitleExcluded(this.meta.config, this.state().settings);
  }
  private samePage(page: Page) {
    const tab = this.state().tabs[page.id];
    return tab && this.pages.get(page.id) === page && pageIdentity(tab) === page.identity &&
      allowedUrl(tab.url, this.excluded()) ? tab : undefined;
  }
  private async current(page: Page) {
    const live = await chrome.tabs.get(page.id).catch(() => null);
    const node = this.samePage(page);
    if (!node || !live || live.incognito || live.windowId !== node.windowId ||
        live.pendingUrl && live.pendingUrl !== node.url || live.url !== node.url ||
        (!live.discarded && live.title && stableTitle(live.title) !== stableTitle(node.title))) return;
    return { ...node, discarded: live.discarded || node.discarded };
  }
  private enqueue(job: Job) {
    const queued = this.meta.queue.find(other => job.key === other.key);
    if (queued) {
      // A user-confirmed batch may take over a queued item blocked by the automatic limit.
      if (job.mode === 'batch' && queued.mode === 'auto' && !this.running.has(queued)) queued.mode = 'batch';
      return;
    }
    if (!this.meta.queue.length && !this.batches) {
      this.meta.progress = { ...emptyProgress(), paused: this.meta.progress.paused };
    }
    this.meta.queue.push(job);
    this.meta.progress.total++;
  }
  private finish(job: Job, failed = false) {
    const i = this.meta.queue.indexOf(job);
    if (i < 0) return;
    this.meta.queue.splice(i, 1);
    this.meta.progress.done++;
    if (failed) this.meta.progress.failed++;
  }
  private ignore(key: string) {
    if (!this.meta.ignored.includes(key)) this.meta.ignored.push(key);
  }
  private reset() {
    this.abort();
    this.meta.queue = [];
    this.meta.progress = emptyProgress();
    this.meta.error = '';
  }

  changed() {
    if (this.state().settings.aiEnabled === false) this.abort();
    if (typeof indexedDB === 'undefined' || this.scanTimer) return;
    this.scanTimer = setTimeout(() => {
      this.scanTimer = undefined;
      void this.serialize(async () => {
        await this.open();
        await this.scan();
      }).catch(error => log('后台检查失败', failureCode(error), true));
    }, 120);
  }

  private async scan(force = false, trace?: number) {
    if (this.damaged) return;
    const state = this.state(), cfg = this.meta.config;
    const now = Date.now();
    if (this.meta.usage.day !== today()) {
      this.meta.usage = newUsage();
      this.hits.clear();
      force = true;
    }
    const nextAiSig = aiConfigSignature(state.settings);
    if (this.aiSig !== nextAiSig) {
      this.abort();
      this.aiSig = nextAiSig;
      this.aiConfig = resolveAiConfig(state.settings);
      if (this.meta.error) { this.meta.error = ''; this.meta.progress.paused = false; }
      force = true;
    }
    const excluded = this.excluded();
    const next = new Map<number, Page>();
    const changed: Promise<void>[] = [];
    for (const tab of Object.values(state.tabs)) {
      if (!allowedUrl(tab.url, excluded)) continue;
      const identity = pageIdentity(tab), prev = this.pages.get(tab.tabId);
      if (prev?.identity === identity) next.set(tab.tabId, prev);
      else changed.push(fingerprint(identity).then(hash => {
        next.set(tab.tabId, { id: tab.tabId, identity, key: hash, ready: now + 1000 });
      }));
    }
    await Promise.all(changed);
    const oldSize = this.pages.size;
    this.pages = next;
    const live = new Set([...next.values()].map(p => p.key));
    this.meta.ignored = this.meta.ignored.filter(id => live.has(id));
    for (const job of [...this.meta.queue]) {
      if (!live.has(job.key) || (!cfg.automatic && job.mode === 'auto')) {
        log('移出队列', job.mode + (live.has(job.key) ? ' · 自动处理关闭' : ' · 页面变化、关闭或排除'));
        this.finish(job);
      }
    }
    for (const id of this.hits) if (!live.has(id)) this.hits.delete(id);
    let hits = 0;
    for (const id of live) {
      const r = this.records.get(id);
      if (r && now - r.lastUsed > 86400000) { r.lastUsed = now; this.dirty.add(id); }
      if (!cfg.enabled || r?.custom || r?.original) continue;
      if (r?.ai && r.variant === this.variant) {
        if (!this.hits.has(id)) { this.hits.add(id); hits++; }
      } else if (cfg.automatic && this.aiConfig.ready && !this.meta.ignored.includes(id)) this.enqueue({ key: id, mode: 'auto' });
    }
    if (now - this.lastPrune >= 86400000) {
      const expired = prune(this.records, live, 'expired');
      for (const id of expired) this.dirty.add(id);
      if (expired.length) log('过期清理', expired.length + ' 条');
      this.lastPrune = now;
    }
    this.meta.usage.hits += hits;
    const report = [next.size, realTabCount(Object.values(state.tabs)), this.meta.queue.length, this.meta.progress.done].join('/');
    if (force || hits || changed.length || next.size !== oldSize || this.dirty.size || report !== this.lastReport) {
      this.lastReport = report;
      if (cfg.enabled) log('检查', '候选 ' + next.size + ' · 命中 ' + hits + ' · 待处理 ' + this.meta.queue.length);
      if (this.writeBlocked) return;
      if (force || cfg.enabled || this.dirty.size) await this.save(trace);
      else this.notify();
    }
    this.kick();
  }

  private view(): TitleView {
    const state = this.state(), { config, usage, progress, decided, error } = this.meta;
    const rows: TitleView['rows'] = {};
    let pending = 0;
    for (const p of this.pages.values()) {
      const tab = this.samePage(p);
      if (!tab) continue;
      const r = this.records.get(p.key);
      const ai = state.settings.aiEnabled !== false && r?.variant === this.variant && r.ai ? unread(tab.title) + r.ai : undefined;
      if (!r?.custom && !r?.original && !ai) pending++;
      if (config.enabled) rows[p.id] = { identity: p.identity, ai, custom: r?.custom,
        display: r?.original ? undefined : r?.custom || ai, original: r?.original };
    }
    const total = realTabCount(Object.values(state.tabs));
    const points = this.points.map(({ data, ...summary }) => summary);
    const missingKeyError = config.enabled && this.aiConfig.enabled && !this.aiConfig.ready && (this.records.size > 0 || this.meta.queue.length > 0)
      ? tr("请配置 AI 服务")
      : '';
    return { points, config, rows, decided, error: this.storageError || error || missingKeyError,
      usage, progress, pending, total, excluded: total - this.pages.size, cached: this.records.size,
      bytes: this.recordBytes };
  }

  command(action: TitleAction, trace?: number) {
    return this.serialize(async () => {
      await this.open();
      if (action.kind === 'priority') { this.visible = new Set(action.ids); return; }
      if (action.kind === 'view') {
        if (!this.lastReport) await this.scan();
        return this.view();
      }
      const m = this.meta;
      if (this.state().settings.aiEnabled === false && (action.kind === 'batch' || action.kind === 'generate' ||
          action.kind === 'resume' || (action.kind === 'settings' && !m.config.enabled && action.config.enabled))) {
        throw new AiDisabledError();
      }
      if (this.damaged && action.kind !== 'recover') throw new Error(this.storageError);
      if (!this.damaged && this.writeBlocked && action.kind !== 'resume' && action.kind !== 'forgetPoints') throw new Error(this.storageError);
      this.writeBlocked = false;
      if (action.kind === 'snapshot') {
        this.checkpoint('snapshot');
      } else if (action.kind === 'forgetPoints') {
        this.points = [];
        this.pointsChanged = true;
      } else if (action.kind === 'recover') {
        const point = this.points.find(p => p.id === action.id);
        if (!point) throw new Error(tr("标题快照不存在"));
        const restored = new Map<string, TitleRecord>();
        for (const item of point.data.records) {
          const row = validRecord(item);
          if (!row || restored.has(row.key) || item.custom !== row.custom || item.ai !== row.ai) throw new Error(tr("标题快照损坏"));
          restored.set(row.key, row);
        }
        this.checkpoint('recover');
        this.damaged = false;
        this.reset();
        this.hits.clear();
        m.ignored = [];
        m.config = titleConfig({ ...point.data.config, enabled: false });
        this.variant = await this.version();
        this.dirty = new Set([...this.records.keys(), ...restored.keys()]);
        this.records = restored;
      } else if (action.kind === 'settings') {
        const next = titleConfig(action.config);
        if (next.enabled && !m.config.enabled) {
          if (!action.confirm || !resolveAiConfig(this.state().settings).ready) throw new Error(tr("请先配置 AI 服务并确认启用"));
          m.decided = true;
        }
        if (JSON.stringify(m.config) !== JSON.stringify(next)) this.checkpoint('settings');
        log('设置变更', '启用 ' + Number(next.enabled) + ' · 自动 ' + Number(next.automatic) +
          ' · 来源 ' + Object.values(next.sources).filter(Boolean).length + ' · 排除 ' + next.excluded.length +
          ' · 限额 ' + next.limit + ' · 预算 ' + next.budget);
        const previous = this.variant;
        m.config = next;
        this.variant = await this.version();
        if (!next.enabled || previous !== this.variant) {
          this.reset();
          m.ignored = [];
          this.hits.clear();
        }
        this.abort();
      } else if (action.kind === 'decline') {
        m.decided = true;
      } else if (action.kind === 'pause') {
        m.progress.paused = true; this.abort();
      } else if (action.kind === 'resume') {
        m.progress.paused = false; m.error = '';
      } else if (action.kind === 'cancel') {
        for (const j of m.queue) this.ignore(j.key);
        this.reset();
      } else if (action.kind === 'clean' || action.kind === 'clear') {
        this.checkpoint(action.kind);
        const live = new Set([...this.pages.values()].map(p => p.key));
        if (action.kind === 'clear') {
          this.reset();
          m.ignored = [...live];
        }
        for (const id of prune(this.records, live, action.kind === 'clear' ? 'all' : 'idle')) this.dirty.add(id);
      } else if (action.kind === 'batch') {
        if (!m.config.enabled || !this.aiConfig.ready) throw new Error(tr("请先开启 AI 标题精简"));
        for (const page of this.pages.values()) {
          const t = this.samePage(page), r = this.records.get(page.key);
          if (!t || r?.custom || r?.original || (r?.ai && r.variant === this.variant)) continue;
          if (action.workspaceId !== undefined && action.workspaceId !== t.workspaceId) continue;
          if (action.windowId !== undefined && action.windowId !== t.windowId) continue;
          this.enqueue({ key: page.key, mode: 'batch' });
        }
      } else if (action.kind === 'edit' || action.kind === 'generate' || action.kind === 'original') {
        const page = this.pages.get(action.tabId);
        if (!m.config.enabled || !page || action.identity !== page.identity || !await this.current(page))
          throw new Error(tr("页面已变化或被排除，请重新打开菜单"));
        if (action.kind === 'edit' && (!action.text?.trim() || /[\x00-\x1f]/.test(action.text))) throw new Error(tr("请输入标题"));
        if (action.kind === 'generate' && !this.aiConfig.ready) throw new Error(tr("请先配置 AI 服务"));
        this.checkpoint(action.kind);
        const record = this.records.get(page.key) ?? { key: page.key, lastUsed: Date.now() };
        for (const j of [...m.queue]) if (j.key === page.key) this.finish(j);
        record.custom = action.kind === 'edit' ? action.text!.trim().slice(0, 150) : undefined;
        record.original = action.kind === 'original';
        if (action.kind === 'generate') {
          this.enqueue({ key: page.key, mode: 'single' });
        }
        if (record.custom || record.original || record.ai) this.records.set(page.key, record);
        else this.records.delete(page.key);
        this.dirty.add(page.key);
        log('手动操作', action.kind + ' · ' + tabAlias(page.id));
      } else throw new Error(tr("未知标题操作"));
      await this.scan(true, trace);
      if (this.storageError) throw new Error(this.storageError);
      return this.view();
    });
  }

  private kick(delay = 50) {
    if (this.batches >= 2 || !this.aiConfig.ready || !this.meta.config.enabled || !this.meta.queue.length ||
        this.meta.progress.paused || this.storageError) return;
    clearTimeout(this.pumpTimer);
    this.pumpTimer = setTimeout(() => {
      void this.serialize(() => this.pump()).catch(error => log('调度失败', failureCode(error), true));
    }, delay);
  }

  private async pump() {
    const m = this.meta;
    if (this.state().settings.aiEnabled === false || m.progress.paused || !m.config.enabled || !this.aiConfig.ready || this.batches >= 2 || this.storageError) return;
    const score = (job: Job, page: Page, tab: TabNode) => job.mode === 'single' ? 0 :
      tab.active ? 1 : this.visible.has(page.id) ? 2 : tab.workspaceId &&
        !this.state().workspaces.find(w => w.id === tab.workspaceId)?.collapsed ? 3 : 4;
    const candidates: { job: Job; page: Page; score: number }[] = [];
    const byKey = new Map<string, Page>();
    for (const page of this.pages.values()) {
      if (!byKey.has(page.key) || this.state().tabs[page.id]?.active || this.visible.has(page.id)) byKey.set(page.key, page);
    }
    let waiting = false;
    const now = Date.now();
    for (const job of m.queue) {
      if (this.running.has(job)) continue;
      const page = byKey.get(job.key);
      const tab = page && this.samePage(page);
      if (!tab || !page || (!tab.discarded && tab.status === 'loading')) continue;
      if (page.ready > now) { waiting = true; continue; }
      candidates.push({ job, page, score: score(job, page, tab) });
    }
    let available = m.config.limit ? Math.max(0, m.config.limit - m.usage.charged) : Infinity;
    const needsSlot = (job: Job) => job.mode === 'auto' && job.countedDay !== m.usage.day;
    const batch = candidates.sort((a, b) => a.score - b.score)
      .filter(({ job }) => !needsSlot(job) || available-- > 0).slice(0, 10);
    if (!batch.length) {
      if (waiting) this.kick(300);
      else if (candidates.length && available <= 0) log('等待额度', '待处理 ' + candidates.length);
      return;
    }
    // Quota is per page. A retry or disambiguation of the same queued page uses its existing slot.
    let reserved = false;
    for (const { job } of batch) {
      if (!needsSlot(job)) continue;
      job.countedDay = m.usage.day;
      m.usage.charged++;
      reserved = true;
    }
    if (reserved && m.config.limit) {
      await this.save();
      if (this.storageError) return;
    }
    this.batches++;
    for (const { job } of batch) {
      this.running.add(job);
    }
    const controller = new AbortController();
    this.controllers.add(controller);
    const config = m.config;
    const ai = this.aiConfig;
    const sig = this.aiSig;
    // Keep jobs durable until their result has passed the final live-page check.
    void this.process(batch, config, ai, sig, controller.signal)
      .catch(error => log('处理失败', failureCode(error), true))
      .finally(() => {
        this.controllers.delete(controller);
        for (const { job } of batch) this.running.delete(job);
        this.batches--;
        this.kick();
      });
    this.kick();
  }

  private async process(batch: { job: Job; page: Page }[], cfg: TitleView['config'], ai: ResolvedAiConfig, sig: string, signal: AbortSignal) {
    const trace = nextTrace();
    const started = Date.now();
    const report = (action: string, detail: string, failed = false, warning = false, reason?: string, phase?: LogRow['phase']) =>
      logEvent('AI 标题' + action, detail, failed, { trace, durationMs: Date.now() - started, warning, reason, phase });
    report('批次开始', batch.map(({ page, job }) => tabAlias(page.id) + '/' + job.mode).join(' '));
    signal.addEventListener('abort', () => report('批次中止', '任务或设置变化'), { once: true });
    const work: Work[] = [];
    let result: Awaited<ReturnType<typeof requestTitles>> | undefined;
    let failure = '', reason = '';
    let failurePhase: LogRow['phase'] = '读取页面';
    let failedTokens = 0;
    let attempts = 0;
    const requestDetail = () => (ai.model || MODEL) + ' · ' + work.length + ' 页 · 第 ' + attempts + ' 次';
    const valid = () => !signal.aborted && this.meta.config === cfg && sig === aiConfigSignature(this.state().settings);
    try {
      const collected = await Promise.all(batch.map(async ({ job, page }) => {
        const node = await this.current(page);
        if (!node || !this.active(job) || !valid()) return;
        const dom = await readFields(node, cfg);
        if (!valid() || !this.active(job) || !await this.current(page)) return;
        const fields = contextFor(node, this.state(), cfg, dom, job.avoid);
        if (!Object.keys(fields).some(k => !['parent','workspace','tag','host','avoid'].includes(k))) return;
        return { job, page, fields };
      }));
      for (const item of collected) if (item && this.active(item.job) && this.samePage(item.page)) work.push(item);
      if (work.length && valid()) {
        for (let attempt = 0; attempt < 3; attempt++) {
          if (!valid()) return;
          for (let i = work.length - 1; i >= 0; i--) {
            if (!this.active(work[i].job) || !this.samePage(work[i].page)) work.splice(i, 1);
          }
          if (!work.length) break;
          try {
            attempts++;
            report('发起请求', requestDetail());
            result = await requestTitles(work.map(w => w.fields), cfg, ai, signal, trace);
            break;
          } catch (e) {
            if (e instanceof TitleResponseFailure) failedTokens += e.tokens;
            if (!(e instanceof RequestFailure) || !e.retry || attempt === 2 || !valid()) throw e;
            const delay = (e.status === 429 ? 2500 : 700) * 2 ** attempt;
            report('自动重试', requestDetail() + ' · 等待 ' + delay + 'ms', false, true,
              e.status ? aiHttpFailure(e.status) : e.reason, e instanceof TitleResponseFailure ? '解析响应' : '模型请求');
            await schedule(delay);
          }
        }
      }
    } catch (e) {
      if (attempts) failurePhase = e instanceof TitleResponseFailure ? '解析响应' : '模型请求';
      failure = e instanceof RequestFailure ? e.reason : tr("标题生成失败");
      reason = e instanceof RequestFailure ? (e.status ? aiHttpFailure(e.status) : e.reason) : failureCode(e);
    }
    await this.serialize(async () => {
      if (!valid()) return;
      const m = this.meta;
      if (failure && !work.some(w => this.active(w.job)) && work.length) return;
      const manual = batch.some(({ job }) => job.mode !== 'auto');
      const generated = m.usage.generated;
      const skipped = m.progress.failed;
      m.usage.tokens += failedTokens + (result?.tokens ?? 0);
      if (failure) {
        m.error = failure;
        m.progress.paused = true;
        this.abort();
        report('暂停', (attempts ? requestDetail() : '尚未请求模型') + ' · 待处理 ' + m.queue.length, true, false,
          reason, failurePhase);
        await this.save(trace);
        if (manual) this.onManualBatch?.('paused', 0, 0);
        return;
      }
      const accepted = await Promise.all(batch.map(async ({ job, page }) => {
        const i = work.findIndex(w => w.job === job);
        const text = result?.titles.get(i);
        return { job, page, text, live: text && await this.current(page) };
      }));
      if (!valid()) return;
      const duplicate = new Set<string>();
      const existing = new Map<string, string>();
      if (cfg.distinguish) {
        for (const { key } of this.pages.values()) {
          const r = this.records.get(key);
          if (r?.ai && !r.original && !r.custom && r.variant === this.variant) existing.set(r.ai, key);
        }
        for (const { text, job } of accepted) {
          if (!text) continue;
          if (existing.has(text) && existing.get(text) !== job.key) duplicate.add(text);
          existing.set(text, job.key);
        }
      }
      for (const { job, page, text, live } of accepted) {
        if (!this.active(job)) continue;
        if (!this.samePage(page)) {
          this.finish(job, true);
          report('丢弃过期结果', tabAlias(page.id) + ' · 页面已变化', false, true);
          continue;
        }
        if (!live || !text || job.avoid === text || duplicate.has(text)) {
          if (text && live && duplicate.has(text) && !job.avoid) {
            report('重名重试', tabAlias(page.id));
            job.avoid = text;
            if (job.mode !== 'auto') job.mode = 'distinguish';
            continue;
          }
          this.finish(job, true);
          this.ignore(job.key);
          const reason = !work.some(w => w.job === job) ? '页面不可用或缺少有效内容' :
            !text ? '未获得有效标题' : !live ? '页面已变化' : '标题重复';
          report('跳过结果', tabAlias(page.id) + ' · ' + reason, false, true);
          continue;
        }
        const r = this.records.get(job.key);
        if (!r?.custom && !r?.original) {
          this.records.set(job.key, { key: job.key, ai: text, variant: this.variant, lastUsed: Date.now() });
          this.dirty.add(job.key);
          this.hits.add(job.key);
          m.usage.generated++;
        }
        this.finish(job);
      }
      await this.save(trace);
      if (manual) this.onManualBatch?.(this.storageError ? 'save_failed' : 'saved',
        m.usage.generated - generated, m.progress.failed - skipped);
      if (!this.storageError) report('缓存提交', '累计完成 ' + m.progress.done + ' · 跳过 ' + m.progress.failed);
    });
  }

  backup() {
    return this.serialize(async (): Promise<TitleBackup> => {
      await this.open();
      log('导出', this.records.size + ' 条');
      return this.backupData();
    });
  }

  restore(data: TitleBackup) {
    return this.serialize(async () => {
      await this.open();
      if (!this.damaged && this.writeBlocked) throw new Error(this.storageError);
      if (data?.version !== 1 || !Array.isArray(data.records)) throw new Error(tr("标题备份格式错误"));
      const incoming = data.records.map(validRecord);
      if (incoming.some((row, i) => !row || data.records[i].custom !== row.custom || data.records[i].ai !== row.ai)) throw new Error(tr("标题备份格式错误"));
      this.checkpoint('import');
      this.damaged = false;
      this.writeBlocked = false;
      let added = 0;
      // Import never grants network consent or replaces local locks.
      if (!this.meta.decided && !this.meta.config.enabled) {
        this.meta.config = titleConfig({ ...data.config, enabled: false });
        this.variant = await this.version();
      }
      for (const row of incoming) {
        if (!row) continue;
        const old = this.records.get(row.key);
        if (old && (old.original || old.custom || (!row.custom && !row.original && old.lastUsed >= row.lastUsed))) continue;
        added++;
        this.records.set(row.key, row);
        this.dirty.add(row.key);
        for (const job of [...this.meta.queue]) if (job.key === row.key) this.finish(job);
      }
      await this.scan(true);
      if (this.storageError) throw new Error(this.storageError);
      log('导入', '写入 ' + added + ' · 保留本地 ' + (incoming.length - added));
    });
  }
}

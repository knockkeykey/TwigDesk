import { tr } from '../shared/i18n';
import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowUpToLine,
  ChevronRight,
  Copy,
  Ellipsis,
  Eye,
  GripVertical,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { DEFAULT_TAG_RULES, getEffectiveTag, ruleDisplayName } from '../shared/tagEngine';
import { fetchAppState, subscribeEvents } from '../shared/runtime';
import { backupTagRules } from '../shared/storage';
import type { AppState, Settings, TagRule } from '../shared/types';
import { describeTagRule, matchesTagRuleQuery } from './ruleSummary';
import { TagIllustration } from './TagIllustration';
import { Address, Modal, Pattern } from './TagParts';
import { RuleDialog } from './RuleDialog';
import { parseAddress, sameConditions } from './tagSuggestions';
import { putRule } from './tagPreview';
import './tags.css';

type Props = { settings: Settings; onChange: (s: Settings) => void; active: boolean };
type Editor = { initial: TagRule; ai: boolean };
type Undo = Pick<Settings, 'tagRules' | 'smartGroupRules'> & { text: string; id?: string; expected: string };
const signature = (s: Settings) => JSON.stringify([s.tagRules, s.smartGroupRules]);
const newId = () => 'rule_' + crypto.randomUUID();

export function AutoTagRulesSection({ settings, onChange, active }: Props) {
  const { tagRules: rules, smartGroupRules } = settings;
  const [data, setData] = useState<AppState>();
  const [query, search] = useState('');
  const [filter, setFilter] = useState('all');
  const [editor, edit] = useState<Editor>();
  const [menu, setMenu] = useState('');
  const [drag, setDrag] = useState('');
  const [drop, setDrop] = useState({ id: '', after: false });
  const [detail, inspect] = useState<TagRule>();
  const [undo, setUndo] = useState<Undo>();
  const [status, report] = useState('');
  const [restore, setRestore] = useState<'supplement' | 'replace'>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!active) return;
    let pending = true;
    const stop = subscribeEvents((event) => {
      if (event.type === 'STATE_UPDATED') {
        pending = false;
        setData(event.state);
      }
    });
    fetchAppState()
      .then((state) => {
        if (pending) setData(state);
      })
      .catch(() => report(tr("未能加载网页，请刷新重试")));
    return () => {
      pending = false;
      stop();
    };
  }, [active]);
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu('');
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('click', close);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('click', close);
      document.removeEventListener('keydown', key);
    };
  }, [menu]);
  useEffect(() => {
    const timeout = setTimeout(() => setUndo(undefined), 9000);
    return () => clearTimeout(timeout);
  }, [undo]);
  const tabs = useMemo(
    () =>
      Object.values(data?.tabs ?? {}).filter((t) => !t.virtual && /^https?:/i.test(t.url) && parseAddress(t.url)),
    [data],
  );
  const counts = useMemo(() => {
    const map = new Map<string, typeof tabs>();
    for (const t of tabs) {
      if (t.manualTag) continue;
      const id = getEffectiveTag(t)?.ruleId;
      if (!id) continue;
      if (!map.has(id)) map.set(id, []);
      map.get(id)!.push(t);
    }
    return map;
  }, [tabs]);
  const liveTabs = detail ? counts.get(detail.id) ?? [] : [];
  const workspaces = useMemo(() => new Map(data?.workspaces.map((w) => [w.id, w])), [data?.workspaces]);
  const enabled = rules.filter((r) => r.enabled).length;
  const visible = rules.filter(
    (r) => (filter === 'all' || r.enabled === (filter === 'on')) && matchesTagRuleQuery(r, query),
  );
  function change(tagRules: TagRule[], text: string, id?: string) {
    const ids = new Set(tagRules.map((r) => r.id));
    const removed = new Set(rules.filter((rule) => !ids.has(rule.id)).map((rule) => rule.id));
    const next = {
      ...settings,
      tagRules,
      smartGroupRules: !removed.size
        ? smartGroupRules
        : smartGroupRules.map((g) => ({
            ...g,
            tagRuleIds: g.tagRuleIds.filter((rid) => !removed.has(rid)),
          })),
    };
    report('');
    setUndo({ tagRules: rules, smartGroupRules, text, id, expected: signature(next) });
    onChange(next);
  }
  function save(rule: TagRule, before?: string) {
    const exists = rules.some((r) => r.id === rule.id);
    change(putRule(rules, rule, before), (exists ? tr("已更新") : tr("已创建")) + '「' + rule.name + '」', rule.id);
    edit(undefined);
    setFilter('all');
    search('');
  }
  function create(ai: boolean) {
    edit({
      initial: { id: newId(), name: '', enabled: true, tone: 'medium', urlPattern: '', matchMode: 'regex' },
      ai,
    });
  }
  function move(id: string, to: number) {
    const list = [...rules];
    const from = list.findIndex((r) => r.id === id);
    if (from < 0 || from === to || to < 0 || to >= list.length) return;
    list.splice(to, 0, list.splice(from, 1)[0]);
    change(list, tr("已调整匹配顺序"));
  }
  const defaults = DEFAULT_TAG_RULES.map((r) => ({ ...r, matchMode: 'legacy' as const }));
  const missing = defaults.filter((d) => !rules.some((r) => r.id === d.id || sameConditions(r, d)));
  function supplement() {
    setRestore(undefined);
    if (!missing.length) return;
    const next = [...rules];
    for (const r of missing) {
      const i = next.findIndex((x) => defaults.some((d, j) => j > defaults.indexOf(r) && d.id === x.id));
      next.splice(i < 0 ? next.length : i, 0, r);
    }
    change(next, tr("已补充 ") + missing.length + tr(" 条默认规则"));
  }
  async function replaceRules() {
    setBusy(true);
    try {
      await backupTagRules(settings, 'reset');
      change(defaults, tr("已备份原规则并恢复默认规则"));
    } catch {
      report(tr("备份失败，已保留原规则"));
    } finally {
      setBusy(false);
      setRestore(undefined);
    }
  }
  const stopDrag = () => {
    setDrag('');
    setDrop({ id: '', after: false });
  };
  return (
    <section className="tg-settings" id="auto-tags" data-ws-color="blue">
      <header className="tg-hero">
        <div>
          <h2>{tr("自动标签规则")}</h2>
          <p>{tr("按网址或标题自动给网页打标签，从上到下优先命中第一条。单页手动标签始终优先。")}</p>
        </div>
        <TagIllustration />
      </header>
      <div className="tg-tools">
        <label className="tg-search">
          <Search size={15} />
          <input
            placeholder={tr("搜索标签、域名或条件")}
            type="search"
            aria-label={tr("搜索标签规则")}
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <select aria-label={tr("筛选标签规则")} value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="all">{tr("全部 ({0})", rules.length)}</option>
          <option value="on">{tr("已启用 ({0})", enabled)}</option>
          <option value="off">{tr("未启用 ({0})", rules.length - enabled)}</option>
        </select>
        <button className="tg-secondary" onClick={() => create(false)}>
          <Plus size={15} />
          {tr("手动创建")} </button>
        <button className="tg-primary" onClick={() => create(true)}>
          <Sparkles size={15} />
          {settings.aiEnabled === false ? tr("根据网址生成规则") : tr("AI 创建规则")} </button>
      </div>
      <div className="tg-list">
        {!visible.length && (
          <div className="rule-empty-state">
            <TagIllustration mood="empty" />
            {rules.length ? tr("没有符合条件的规则") : tr("从一个常用网址开始吧。")}
            {!!rules.length && (
              <button
                className="tg-link"
                onClick={() => {
                  search('');
                  setFilter('all');
                }}
              >
                {tr("查看全部")} </button>
            )}
          </div>
        )}
        {visible.map((r) => {
          const index = rules.indexOf(r);
          const open = (ai: boolean) => edit({ initial: r, ai });
          const count = counts.get(r.id)?.length ?? 0;
          return (
            <div
              key={r.id}
              className={
                'tg-row rule-row-card' +
                (r.enabled ? '' : ' is-disabled') +
                (drag === r.id ? ' is-dragging' : '') +
                (drop.id === r.id ? (drop.after ? ' drop-after' : ' drop-before') : '')
              }
              onDragOver={(e) => {
                if (!drag || drag === r.id) return;
                e.preventDefault();
                const rect = e.currentTarget.getBoundingClientRect();
                setDrop({ id: r.id, after: e.clientY > rect.top + rect.height / 2 });
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (drag && drop.id === r.id)
                  move(
                    drag,
                    index + Number(drop.after) - Number(rules.findIndex((x) => x.id === drag) < index),
                  );
                stopDrag();
              }}
            >
              <button
                className="tg-grip"
                draggable
                title={tr("拖动排序，或按上下方向键移动")}
                aria-label={tr("排序 ") + ruleDisplayName(r)}
                onDragStart={(e) => {
                  e.dataTransfer.setData('text/plain', r.id);
                  setDrag(r.id);
                }}
                onDragEnd={stopDrag}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                    e.preventDefault();
                    move(r.id, index + (e.key === 'ArrowUp' ? -1 : 1));
                  }
                }}
              >
                <GripVertical size={16} />
              </button>
              <button className="tg-heading" onClick={() => open(false)} title={tr("编辑 ") + ruleDisplayName(r)}>
                <span className="tag-pill" data-tone={r.tone}>
                  {ruleDisplayName(r) || tr("未命名")}
                </span>
                <span className="tg-info">
                  <span>
                    {r.protectFromCleanup && <ShieldCheck className="tg-shield" size={14} aria-label={tr("已开启清扫保护")} />}
                    {describeTagRule(r)}
                  </span>
                  {r.urlPattern && <Pattern rule={r} />}
                </span>
              </button>
              <button className="tg-count" disabled={!data} onClick={() => inspect(r)} title={tr("查看当前生效的网页及所属工作区")}>
                {data ? tr("当前生效 · {0} 个网页", count) : tr("正在读取网页…")}
                <ChevronRight size={13} aria-hidden="true" />
              </button>
              <button
                role="switch"
                aria-checked={r.enabled}
                aria-label={tr("{0}规则", ruleDisplayName(r))}
                className={'apple-switch apple-switch-sm' + (r.enabled ? ' on' : '')}
                onClick={() =>
                  change(
                    putRule(rules, { ...r, enabled: !r.enabled }),
                    r.enabled ? tr("已停用规则") : tr("已启用规则"),
                  )
                }
              />
              <button
                className="tg-more"
                aria-label={tr("{0}更多操作", ruleDisplayName(r))}
                aria-expanded={menu === r.id}
                onClick={(e) => {
                  e.stopPropagation();
                  setMenu(menu === r.id ? '' : r.id);
                }}
              >
                <Ellipsis size={17} />
              </button>
              {menu === r.id && (
                <div className="tg-menu">
                  <button onClick={() => open(false)}>
                    <Pencil />
                    {tr("编辑规则")} </button>
                  <button onClick={() => open(true)}>
                    <Sparkles />
                    {settings.aiEnabled === false ? tr("根据网址生成规则") : tr("AI 优化")} </button>
                  <button
                    onClick={() => edit({ initial: { ...r, id: newId(), name: ruleDisplayName(r) + tr(" 副本") }, ai: false })}
                  >
                    <Copy />
                    {tr("复制规则")} </button>
                  <button disabled={!data} onClick={() => inspect(r)}>
                    <Eye />
                    {tr("查看当前生效的网页")} </button>
                  <button disabled={!index} onClick={() => move(r.id, 0)}>
                    <ArrowUpToLine />
                    {tr("移到顶部")} </button>
                  <button disabled={index === rules.length - 1} onClick={() => move(r.id, rules.length - 1)}>
                    <ArrowDownToLine />
                    {tr("移到底部")} </button>
                  <button
                    className="tg-danger"
                    onClick={() =>
                      change(
                        rules.filter((x) => x.id !== r.id),
                        tr("已删除「") + ruleDisplayName(r) + '」',
                      )
                    }
                  >
                    <Trash2 />
                    {tr("删除规则")} </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="tg-maintain">
        <button onClick={() => setRestore(missing.length ? 'supplement' : 'replace')}>{tr("恢复默认规则")}</button>
      </div>
      {settings.tagRuleFormat === 1 && <p role="alert">{tr("自动备份失败，仍在使用原规则。请检查本地存储空间。")}</p>}
      {status && <p role="status">{status}</p>}
      {undo && signature(settings) === undo.expected && (
        <div className="tg-toast" role="status">
          {undo.text}
          {undo.id && data && tr(" · 当前生效 ") + (counts.get(undo.id)?.length ?? 0) + tr(" 个网页")}
          <button
            onClick={() => {
              onChange({ ...settings, tagRules: undo.tagRules, smartGroupRules: undo.smartGroupRules });
              setUndo(undefined);
            }}
          >
            {tr("撤销")} </button>
        </div>
      )}
      {editor && (
        <RuleDialog
          active={active}
          {...editor}
          tabs={tabs}
          settings={settings}
          workspaces={data?.workspaces ?? []}
          close={() => edit(undefined)}
          save={save}
        />
      )}
      {detail && (
        <Modal title={ruleDisplayName(detail) + tr(" · 当前生效的网页")} close={() => inspect(undefined)}>
          <header className="tg-live-header">
            <h2 aria-live="polite">{tr("{0} · 当前生效的网页（{1}）", ruleDisplayName(detail), liveTabs.length)}</h2>
            <p>{tr("列表实时显示所有窗口中由这条规则自动打标签的网页。")}</p>
          </header>
          <div className="tg-scroll tg-live-list">
            {liveTabs.map((t) => {
              const workspace = t.workspaceId === null ? data?.settings.ungroupedAppearance : workspaces.get(t.workspaceId);
              const url = new URL(t.url);
              return (
                <article key={t.tabId}>
                  <div className="tg-between">
                    <strong>{t.title || url.hostname}</strong>
                    <span className="tg-workspace" data-ws-color={workspace?.color ?? 'blue'}>{tr("工作区 · {0}", workspace?.name || (t.workspaceId === null ? tr("未分组") : tr("未知工作区")))}</span>
                  </div>
                  <Address url={url} />
                </article>
              );
            })}
            {!liveTabs.length && <p>{tr("当前没有网页使用这条规则。")}</p>}
          </div>
        </Modal>
      )}
      {restore && (
        <Modal title={tr("恢复默认规则")} close={() => !busy && setRestore(undefined)}>
          <div className="tg-scroll">
            <h2>{tr("恢复默认规则")}</h2>
            {missing.length ? (
              <label className="tg-restore-choice">
                <input type="radio" name="restore" disabled={busy} checked={restore === 'supplement'}
                  onChange={() => setRestore('supplement')} />
                <span>
                  <strong>{tr("只补齐缺失的 {0} 条规则", missing.length)}</strong>
                  <span>{tr("添加「")}{missing.map((r) => ruleDisplayName(r)).join('」、「')}{tr("」，保留现有规则、顺序和开关状态。")}</span>
                </span>
              </label>
            ) : <p>{tr("{0} 条默认规则已齐全，无需补充。", defaults.length)}</p>}
            <label className="tg-restore-choice">
              {!!missing.length && (
                <input type="radio" name="restore" disabled={busy} checked={restore === 'replace'}
                  onChange={() => setRestore('replace')} />
              )}
              <span>
                <strong>{tr("用 {0} 条默认规则替换现有的 {1} 条规则", defaults.length, rules.length)}</strong>
                <span>{tr("先在本地备份，再覆盖已有修改并移除自定义规则及其分组关联。保留手动标签。")}</span>
              </span>
            </label>
          </div>
          <footer className="tg-footer">
            <button disabled={busy} className="tg-secondary" onClick={() => setRestore(undefined)}>{tr("取消")}</button>
            {restore === 'supplement' ? (
              <button className="tg-primary" onClick={supplement}>{tr("补齐缺失的规则")}</button>
            ) : (
              <button disabled={busy} className="tg-secondary tg-danger" onClick={replaceRules}>
                {busy ? tr("正在备份…") : tr("备份并恢复默认规则")}
              </button>
            )}
          </footer>
        </Modal>
      )}
    </section>
  );
}

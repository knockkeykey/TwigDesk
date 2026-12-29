import type { AiProviderPreset } from '../shared/types';
import { language, tr } from '../shared/i18n';
import { trackUiEvent } from '../shared/analytics';
import { AiSetup } from '../shared/aiSetup';
import { AiKeyDialog } from '../shared/AiKeyDialog';
import React, { useState } from 'react';
import {
  BarChart3,
  Camera,
  Database,
  GlobeLock,
  History,
  ListChecks,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import { pointLabels, normalizeDomain, titleConfig, titleSources, type Sources, type TitleConfig } from '../shared/tabTitles';
import { parseExcludedSites } from '../shared/excludedSites';
import { useAiTitles } from '../shared/useAiTitles';
import { SettingRowLead, type IconTint } from './SettingsParts';

function Toggle({ title, on, change, detail, icon, tint }: {
  title: string; on: boolean; change: () => void; detail?: string; icon?: React.ReactNode; tint?: IconTint;
}) {
  return <div className="opt-row">
    {icon ? (
      <SettingRowLead icon={icon} tint={tint} title={title} description={detail} />
    ) : (
      <div><div className="opt-row-title">{title}</div>{detail && <div className="opt-row-desc">{detail}</div>}</div>
    )}
    <button type="button" role="switch" className={'apple-switch' + (on ? ' on' : '')}
      aria-label={title} aria-checked={on} onClick={change} />
  </div>;
}

const groups = (): [string, (keyof Sources)[]][] => [
  [tr("网页基础信息"), ['title','site','query']],
  [tr("页面内容"), ['headings','meta','specific','excerpt']],
  [tr("工作区上下文"), ['workspace','parent','tag']],
];

export function AiTitleSettings({
  provider,
  hasKey,
  aiDisabled,
  globalExcludedSites = '',
  flush,
  titlesState,
  onJumpToPrivacy,
}: {
  provider: AiProviderPreset;
  hasKey: boolean;
  aiDisabled: boolean;
  globalExcludedSites?: string;
  flush: () => Promise<void>;
  titlesState?: ReturnType<typeof useAiTitles>;
  onJumpToPrivacy?: () => void;
}) {
  const globalExcluded = React.useMemo(() => parseExcludedSites(globalExcludedSites), [globalExcludedSites]);
  const localTitles = useAiTitles(!titlesState);
  const { view, run, error } = titlesState ?? localTitles;
  const [domain, setDomain] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [checked, setChecked] = useState(true);
  const setup = React.useContext(AiSetup);
  const [prompt, setPrompt] = useState<'enable' | 'batch' | 'resume'>();
  const [review, setReview] = useState(false);
  const [confirmBatch, setConfirmBatch] = useState(false);
  React.useEffect(() => {
    if (aiDisabled) { setPrompt(undefined); setConfirmBatch(false); setReview(false); }
  }, [aiDisabled]);
  const batch = () => {
    if (window.confirm(tr("处理所有窗口中约 ") + view?.pending + tr(" 个待精简网页？可能产生 API 费用。"))) void run({ kind: 'batch' });
  };
  React.useEffect(() => {
    if (!confirmBatch || !view || !hasKey) return;
    setConfirmBatch(false);
    if (view.config.enabled && view.pending) batch();
  }, [confirmBatch, view, hasKey]);
  if (!view) return <section className="opt-section" id="ai-titles">
    {error ? <div role="alert">{error} <button className="btn-secondary" onClick={() => void run({ kind: 'view' })}>{tr("重试")}</button></div>
      : tr("正在读取标题设置…")}
  </section>;
  const { config: c, progress: p, usage, pending } = view;
  const busy = p.total > p.done;
  const save = (patch: Partial<TitleConfig>, confirm = false) => run({ kind: 'settings', config: { ...c, ...patch }, confirm });
  const configure = () => {
    setPrompt(undefined);
    setup({ label: prompt === 'enable' ? tr("返回标题精简确认页") : tr("返回标题精简"), resume: () => {
      trackUiEvent('ai_setup', { feature: 'titles', action: 'resumed' });
      location.hash = 'ai-titles';
      if (prompt === 'enable') { setChecked(true); setReview(true); }
      if (prompt === 'batch') setConfirmBatch(true);
      if (prompt === 'resume') void run({ kind: 'resume' });
    } });
  };
  const consent = hasKey && !c.enabled && (review || !view.decided);
  const limit = c.limit ? Math.max(0, c.limit - usage.charged) : Infinity;
  const count = c.automatic ? Math.min(limit, pending) : 0;
  const addDomain = () => {
    const host = normalizeDomain(domain);
    if (!host) { setInvalid(true); return; }
    setDomain(''); setInvalid(false);
    void save({ excluded: [...c.excluded, host] });
  };
  return <section className="opt-section title-config" id="ai-titles">
    <h2 className="opt-section-title-lg">
      <Wand2 size={16} aria-hidden="true" />
      {tr("AI 标题精简")} </h2>
    {aiDisabled && <div className="opt-section-hint">{tr("AI 总开关已关闭")} · <a href="#ai-master">{tr("AI 管理")}</a></div>}
    {!aiDisabled && prompt && <AiKeyDialog provider={provider} feature={'标题精简'} configure={configure} close={() => setPrompt(undefined)} />}
    <fieldset className="opt-card ai-features-card" disabled={aiDisabled}>
      {consent ? <div className="title-consent">
        <label><input type="checkbox" checked={checked} onChange={e => setChecked(e.target.checked)} /> {tr("启用 AI 标题精简")}</label>
        <p className="opt-row-desc">{tr("开启后，AI 会根据下方勾选的线索帮网页起短标题（每页最多 {0} 字），使用你的 API Key 按量计费。", c.budget)}</p>
        <p className="opt-row-desc">{tr("邮箱、聊天或内部系统可能有隐私内容，建议先加到下方「排除网站」。")}</p>
        <div className="title-summary-pills">
          <span className="title-summary-pill">{tr("当前 {0} 页", view.total)}</span>
          <span className="title-summary-pill">{tr("已排除 {0} 页", view.excluded)}</span>
          <span className="title-summary-pill">{tr("预计处理 {0} 页", count)}</span>
        </div>
        <div className="title-controls">
          <button className="btn-secondary title-confirm" disabled={!checked}
            onClick={async () => { await flush(); if (await save({ enabled: true }, true)) setReview(false); }}>{tr("确认启用")}</button>
          <button className="btn-secondary" onClick={() => { setReview(false); void run({ kind: 'decline' }); }}>{tr("暂不开启")}</button>
        </div>
      </div> : <Toggle title={tr("启用 AI 标题精简")} on={c.enabled}
        icon={<Sparkles size={17} />} tint="indigo"
        detail={tr("关掉后恢复显示原网页标题，之前生成和手改的标题都会留着。")}
        change={() => {
          if (c.enabled) void save({ enabled: false });
          else if (!hasKey) setPrompt('enable');
          else { setChecked(true); setReview(true); }
        }} />}
      <Toggle title={tr("自动精简新打开的网页")} on={c.automatic}
        icon={<Wand2 size={17} />} tint="blue"
        detail={tr("新打开的网页会自动起个更短更好认的标题。")}
        change={() => void save({ automatic: !c.automatic })} />
      <Toggle title={tr("相同标题智能区分")} on={c.distinguish}
        icon={<ListChecks size={17} />} tint="teal"
        detail={tr("好几个页面标题一样时，自动补上关键区别，不再分不清。")}
        change={() => void save({ distinguish: !c.distinguish })} />
    </fieldset>
    {!aiDisabled && (error || view.error) && <div role="alert" className="deepseek-test-status is-err">{error || view.error}
      {!hasKey && c.enabled ? <button className="btn-secondary" onClick={configure}>{tr("去配置")}</button>
        : <button className="btn-secondary" onClick={() => void run({ kind: 'resume' })}>{tr("重试")}</button>}</div>}
    <h3 className="opt-section-title">
      <BarChart3 size={15} aria-hidden="true" />
      {tr("标题精简进度与额度")} </h3>
    <div className="opt-section-hint">{tr("今日 Token 也会同步汇总在「隐私与用量 → 全局 AI 用量统计」中。")}</div>
    <div className="opt-card">
      <div className="title-stats">
        {([[tr("今日精简"), usage.generated], [tr("缓存命中"), usage.hits], [tr("今日 Token"), usage.tokens]] as const).map(([label, n]) =>
          <div key={label}><span>{label}</span><strong>{n.toLocaleString(language)}</strong></div>)}
      </div>
      <div className="opt-row">
        <div><div className="opt-row-title">{tr("每日自动处理上限")}</div><div className="opt-row-desc">{tr("填 0 表示不限制；手动点精简不占这个额度。")}</div></div>
        <input key={c.limit} aria-label={tr("每日自动处理上限")} type="number" min={0} defaultValue={c.limit}
          onBlur={e => void save({ limit: Math.max(0, Math.floor(Number(e.target.value))) })} />
      </div>
      <div className="opt-row opt-row-stack-mobile">
        <div><div className="opt-row-title">{busy ? tr("批量精简 ") + p.done + ' / ' + p.total : tr("批量精简")}</div>
          <div className="opt-row-desc">{view.total} {tr("页 · 待处理")} {pending} {tr("· 已排除")} {view.excluded}
            {!!p.failed && tr(" · 上次跳过 ") + p.failed}</div></div>
        <div className="title-controls">
          {busy && <>
            <button className="btn-secondary" disabled={aiDisabled} onClick={() => p.paused && !hasKey ? setPrompt('resume') : void run({ kind: p.paused ? 'resume' : 'pause' })}>{p.paused ? tr("继续") : tr("暂停")}</button>
            <button className="btn-secondary" onClick={() => void run({ kind: 'cancel' })}>{tr("取消")}</button>
          </>}
          <button className="btn-secondary" disabled={aiDisabled || !c.enabled || !pending}
            onClick={() => {
              if (!hasKey) setPrompt('batch');
              else batch();
            }}>
            <Sparkles size={13} aria-hidden="true" />
            {tr("精简全部网页")} </button>
        </div>
      </div>
    </div>
    <h3 className="opt-section-title">
      <GlobeLock size={15} aria-hidden="true" />
      {tr("排除网站（已打通全局名单）")} </h3>
    <div className="opt-card title-consent">
      <p className="opt-row-desc">
        {tr("已自动继承上方「不让 AI 看的网站」全局名单（当前")} {globalExcluded.length} {tr("个域名），无需重复配置。无痕窗口、网银/支付、浏览器设置页和本地地址默认不处理。")} {' '}
        <a
          href="#ai-privacy"
          style={{ whiteSpace: 'nowrap' }}
          onClick={(e) => {
            e.preventDefault();
            if (onJumpToPrivacy) onJumpToPrivacy();
            else document.getElementById('ai-privacy')?.scrollIntoView({ block: 'start' });
          }}
        >
          {tr("去管理全局排除名单")} </a>
      </p>
      {c.excluded.length > 0 && (
        <>
          <p className="opt-row-desc">{tr("标题精简专属附加排除：")}</p>
          <div className="title-controls">
            {c.excluded.map(host => (
              <button
                className="btn-secondary"
                aria-label={tr("移除 ") + host}
                key={host}
                onClick={() => void save({ excluded: c.excluded.filter(d => d !== host) })}
              >
                {host} ×
              </button>
            ))}
          </div>
        </>
      )}
      <details className="title-extra-exclude">
        <summary>{tr("添加仅针对标题精简的额外域名")}</summary>
        <form className="title-controls" onSubmit={e => { e.preventDefault(); addDomain(); }}>
          <input aria-label={tr("排除域名")} placeholder="example.com" value={domain} onChange={e => { setDomain(e.target.value); setInvalid(false); }} />
          <button className="btn-secondary" disabled={!domain.trim()}>{tr("添加")}</button>
        </form>
        {invalid && <div role="alert">{tr("只填域名就好，不用带 https://、路径或端口号。")}</div>}
      </details>
    </div>
    <h3 className="opt-section-title">
      <ListChecks size={15} aria-hidden="true" />
      {tr("标题参考线索")} </h3>
    <div className="opt-section-hint">{tr("挑你愿意交给 AI 参考的信息；调整后会自动重新生成对应标题。")}</div>
    <div className="opt-card">{groups().map(([label, names]) => <div key={label} className="title-source-group">
      <div className="opt-row-desc">{label}</div>
      {names.map(name => <Toggle key={name} title={titleSources[name]} on={c.sources[name]}
        change={() => void save({ sources: { ...c.sources, [name]: !c.sources[name] } })} />)}
    </div>)}</div>
    <h3 className="opt-section-title">
      <Database size={15} aria-hidden="true" />
      {tr("标题精简缓存")} </h3>
    <div className="opt-card">
      <div className="opt-row opt-row-stack-mobile">
        <div><div className="opt-row-title">{tr("{0} 条记录 · 约 {1} KB", view.cached, Math.ceil(view.bytes / 1024))}</div>
          <div className="opt-row-desc">{tr("超过 90 天没用到的缓存会自动清掉，手改和锁定的标题一直保留。")}</div>
        </div>
        <div className="title-controls">
          <button className="btn-secondary" onClick={() => void run({ kind: 'clean' })}>{tr("清理闲置缓存")}</button>
          <button className="btn-secondary" onClick={() => { if (window.confirm(tr("清空 AI 缓存并取消当前任务？手动标题和锁定设置会保留。"))) void run({ kind: 'clear' }); }}>
            <Trash2 size={13} aria-hidden="true" />
            {tr("清空 AI 缓存")} </button>
        </div>
      </div>
    </div>
    <h3 className="opt-section-title">
      <History size={15} aria-hidden="true" />
      {tr("标题快照（独立于工作区快照）")} </h3>
    <div className="opt-card">
      <div className="opt-row opt-row-stack-mobile">
        <div className="opt-row-desc">{tr("本机最多留最近 5 份（含手改、锁定和缓存）。恢复时只换标题、不动工作区，并暂停 AI。工作区完整快照请前往")} <a href="#snapshots">{tr("快照与本地备份")}</a>{tr("。")}</div>
        <div className="title-controls">
          <button className="btn-secondary" onClick={() => void run({ kind: 'snapshot' })}>
            <Camera size={13} aria-hidden="true" />
            {tr("保存标题快照")} </button>
          <button className="btn-secondary" disabled={!view.points.length} onClick={() => {
            if (window.confirm(tr("永久删除全部标题快照？当前标题不变。"))) void run({ kind: 'forgetPoints' });
          }}>
            <Trash2 size={13} aria-hidden="true" />
            {tr("删除全部快照")} </button>
        </div>
      </div>
      {view.points.map(point => <div key={point.id} className="opt-row">
        <div><div className="opt-row-title">{tr("{0} · {1} 条", pointLabels[point.reason], point.count)}</div>
          <div className="opt-row-desc">{new Date(point.time).toLocaleString(language)}</div></div>
        <button className="btn-secondary title-recover" onClick={() => {
          if (window.confirm(tr("恢复这份标题快照？将先保存当前标题，再替换全部标题与偏好，取消队列并关闭 AI。"))) {
            void run({ kind: 'recover', id: point.id });
          }
        }}>{tr("恢复")}</button>
      </div>)}
    </div>
    <details className="opt-card title-consent">
      <summary><SlidersHorizontal size={14} aria-hidden="true" />{tr("高级设置")}</summary>
      <label className="title-controls">{tr("单页最大上下文")} <input type="number" min={100} max={600} key={c.budget} defaultValue={c.budget}
          onBlur={e => void save({ budget: Number(e.target.value) })} /> {tr("字符")}</label>
      <label>{tr("额外命名偏好")} <textarea key={c.preference} maxLength={500} rows={3} defaultValue={c.preference}
          placeholder={tr("例如：GitHub 项目优先保留仓库名")} onBlur={e => { if (e.target.value !== c.preference) void save({ preference: e.target.value }); }} /></label>
      <button className="btn-secondary" onClick={() => void save({ ...titleConfig(), enabled: c.enabled, excluded: c.excluded })}>
        <RotateCcw size={13} aria-hidden="true" />
        {tr("恢复推荐设置")} </button>
    </details>
  </section>;
}

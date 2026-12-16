import React, { useState } from 'react';
import { pointLabels, normalizeDomain, titleConfig, titleSources, type Sources, type TitleConfig } from '../shared/tabTitles';
import { useAiTitles } from '../shared/useAiTitles';

function Toggle({ title, on, change, detail }: { title: string; on: boolean; change: () => void; detail?: string }) {
  return <div className="opt-row">
    <div><div className="opt-row-title">{title}</div>{detail && <div className="opt-row-desc">{detail}</div>}</div>
    <button type="button" role="switch" className={'apple-switch' + (on ? ' on' : '')}
      aria-label={title} aria-checked={on} onClick={change} />
  </div>;
}

const groups: [string, (keyof Sources)[]][] = [
  ['网页基础信息', ['title','site','query']],
  ['页面内容', ['headings','meta','specific','excerpt']],
  ['工作区上下文', ['workspace','parent','tag']],
];

export function AiTitleSettings({ hasKey, flush }: { hasKey: boolean; flush: () => Promise<void> }) {
  const { view, run, error } = useAiTitles(true);
  const [domain, setDomain] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [checked, setChecked] = useState(true);
  const [review, setReview] = useState(false);
  if (!view) return <section className="opt-section" id="ai-titles">
    {error ? <div role="alert">{error} <button className="btn-secondary" onClick={() => void run({ kind: 'view' })}>重试</button></div>
      : '正在读取标题设置…'}
  </section>;
  const { config: c, progress: p, usage, pending } = view;
  const busy = p.total > p.done;
  const save = (patch: Partial<TitleConfig>, confirm = false) => run({ kind: 'settings', config: { ...c, ...patch }, confirm });
  const consent = !c.enabled && (review || !view.decided);
  const limit = c.limit ? Math.max(0, c.limit - usage.charged) : Infinity;
  const count = c.automatic ? Math.min(limit, pending) : 0;
  const addDomain = () => {
    const host = normalizeDomain(domain);
    if (!host) { setInvalid(true); return; }
    setDomain(''); setInvalid(false);
    void save({ excluded: [...c.excluded, host] });
  };
  return <section className="opt-section title-config" id="ai-titles">
    <h2 className="opt-section-title-lg">AI 标题精简</h2>
    <div className="opt-card">
      {consent ? <div className="title-consent">
        <label><input type="checkbox" checked={checked} onChange={e => setChecked(e.target.checked)} /> 启用 AI 标题精简</label>
        <p className="opt-row-desc">确认后，DeepSeek Flash 会收到下方勾选的信息，每页最多 {c.budget} 字符。邮件、对话和内部页面可能含有私人内容，请先排除不希望处理的域名。使用你的 API Key，按实际调用计费。</p>
        <p className="opt-row-desc">当前 {view.total} 页，已排除 {view.excluded} 页，预计自动处理 {count} 页。重复内容会合并。</p>
        <div className="title-controls">
          <button className="btn-secondary title-confirm" disabled={!hasKey || !checked}
            onClick={async () => { await flush(); if (await save({ enabled: true }, true)) setReview(false); }}>确认启用</button>
          <button className="btn-secondary" onClick={() => { setReview(false); void run({ kind: 'decline' }); }}>暂不开启</button>
          {!hasKey && <span className="opt-row-desc">请先在上方填写 DeepSeek API Key</span>}
        </div>
      </div> : <Toggle title="启用 AI 标题精简" on={c.enabled}
        detail="关闭后显示网页原标题，保留已生成的标题和手动设置。"
        change={() => { if (c.enabled) void save({ enabled: false }); else { setChecked(true); setReview(true); } }} />}
      <Toggle title="自动精简新打开的网页" on={c.automatic} change={() => void save({ automatic: !c.automatic })} />
      <Toggle title="相同标题智能区分" on={c.distinguish} change={() => void save({ distinguish: !c.distinguish })} />
    </div>
    {(error || view.error) && <div role="alert" className="deepseek-test-status is-err">{error || view.error}
      <button className="btn-secondary" onClick={() => void run({ kind: 'resume' })}>重试</button></div>}
    <h3 className="opt-section-title">使用情况</h3>
    <div className="opt-card">
      <div className="title-stats">
        {([['今日精简', usage.generated], ['缓存命中', usage.hits], ['今日 Token', usage.tokens]] as const).map(([label, n]) =>
          <div key={label}><span>{label}</span><strong>{n.toLocaleString()}</strong></div>)}
      </div>
      <div className="opt-row">
        <div><div className="opt-row-title">每日自动处理上限</div><div className="opt-row-desc">0 表示不限。手动处理单独计费。</div></div>
        <input key={c.limit} aria-label="每日自动处理上限" type="number" min={0} defaultValue={c.limit}
          onBlur={e => void save({ limit: Math.max(0, Math.floor(Number(e.target.value))) })} />
      </div>
      <div className="opt-row opt-row-stack-mobile">
        <div><div className="opt-row-title">{busy ? '批量精简 ' + p.done + ' / ' + p.total : '批量精简'}</div>
          <div className="opt-row-desc">{view.total} 页 · 待处理 {pending} · 已排除 {view.excluded}
            {!!p.failed && ' · 上次跳过 ' + p.failed}</div></div>
        <div className="title-controls">
          {busy && <>
            <button className="btn-secondary" onClick={() => void run({ kind: p.paused ? 'resume' : 'pause' })}>{p.paused ? '继续' : '暂停'}</button>
            <button className="btn-secondary" onClick={() => void run({ kind: 'cancel' })}>取消</button>
          </>}
          <button className="btn-secondary" disabled={!hasKey || !c.enabled || !pending}
            onClick={() => { if (window.confirm('处理所有窗口中约 ' + pending + ' 个待精简网页？可能产生 API 费用。')) void run({ kind: 'batch' }); }}>精简全部网页</button>
        </div>
      </div>
    </div>
    <h3 className="opt-section-title">网站排除名单</h3>
    <div className="opt-card title-consent">
      <p className="opt-row-desc">输入域名，同时排除其子域名。无痕窗口、浏览器内部页面和本机回环地址不参与处理。</p>
      <form className="title-controls" onSubmit={e => { e.preventDefault(); addDomain(); }}>
        <input aria-label="排除域名" placeholder="example.com" value={domain} onChange={e => { setDomain(e.target.value); setInvalid(false); }} />
        <button className="btn-secondary" disabled={!domain.trim()}>添加</button>
      </form>
      {invalid && <div role="alert">请只填写域名，不含协议、路径或端口。</div>}
      {c.excluded.length > 0 && <div className="title-controls">{c.excluded.map(host => <button className="btn-secondary"
        aria-label={'移除 ' + host} key={host} onClick={() => void save({ excluded: c.excluded.filter(d => d !== host) })}>{host} ×</button>)}</div>}
    </div>
    <h3 className="opt-section-title">标题信息来源</h3>
    <div className="opt-section-hint">优先使用能识别网页的信息，去重后按长度截取。更改来源或命名规则后会重新生成相应的标题。</div>
    <div className="opt-card">{groups.map(([label, names]) => <div key={label} className="title-source-group">
      <div className="opt-row-desc">{label}</div>
      {names.map(name => <Toggle key={name} title={titleSources[name]} on={c.sources[name]}
        change={() => void save({ sources: { ...c.sources, [name]: !c.sources[name] } })} />)}
    </div>)}</div>
    <h3 className="opt-section-title">缓存管理</h3>
    <div className="opt-card">
      <div className="opt-row opt-row-stack-mobile">
        <div><div className="opt-row-title">{view.cached} 条记录 · 约 {Math.ceil(view.bytes / 1024)} KB</div>
          <div className="opt-row-desc">闲置超过 90 天自动清理，始终保留手动标题及锁定状态。</div>
        </div>
        <div className="title-controls">
          <button className="btn-secondary" onClick={() => void run({ kind: 'clean' })}>清理闲置缓存</button>
          <button className="btn-secondary" onClick={() => { if (window.confirm('清空 AI 缓存并取消当前任务？手动标题和锁定设置会保留。')) void run({ kind: 'clear' }); }}>清空 AI 缓存</button>
        </div>
      </div>
    </div>
    <h3 className="opt-section-title">标题快照</h3>
    <div className="opt-card">
      <div className="opt-row opt-row-stack-mobile">
        <div className="opt-row-desc">本机保留最近 5 份，含手动标题、锁定、缓存和偏好。恢复会替换全部标题记录并关闭 AI，不改动工作区。清空缓存后，旧记录仍可从快照恢复。</div>
        <div className="title-controls">
          <button className="btn-secondary" onClick={() => void run({ kind: 'snapshot' })}>保存标题快照</button>
          <button className="btn-secondary" disabled={!view.points.length} onClick={() => {
            if (window.confirm('永久删除全部标题快照？当前标题不变。')) void run({ kind: 'forgetPoints' });
          }}>删除全部快照</button>
        </div>
      </div>
      {view.points.map(point => <div key={point.id} className="opt-row">
        <div><div className="opt-row-title">{pointLabels[point.reason]} · {point.count} 条</div>
          <div className="opt-row-desc">{new Date(point.time).toLocaleString()}</div></div>
        <button className="btn-secondary title-recover" onClick={() => {
          if (window.confirm('恢复这份标题快照？将先保存当前标题，再替换全部标题与偏好，取消队列并关闭 AI。')) {
            void run({ kind: 'recover', id: point.id });
          }
        }}>恢复</button>
      </div>)}
    </div>
    <details className="opt-card title-consent"><summary>高级设置</summary>
      <label className="title-controls">单页最大上下文
        <input type="number" min={100} max={600} key={c.budget} defaultValue={c.budget}
          onBlur={e => void save({ budget: Number(e.target.value) })} /> 字符</label>
      <label>额外命名偏好
        <textarea key={c.preference} maxLength={500} rows={3} defaultValue={c.preference}
          placeholder="例如，GitHub 项目优先保留仓库名" onBlur={e => { if (e.target.value !== c.preference) void save({ preference: e.target.value }); }} /></label>
      <button className="btn-secondary" onClick={() => void save({ ...titleConfig(), enabled: c.enabled, excluded: c.excluded })}>恢复推荐设置</button>
    </details>
  </section>;
}

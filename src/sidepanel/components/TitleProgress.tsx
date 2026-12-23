import { tr } from '../../shared/i18n';
import React, { useEffect, useRef, useState } from 'react';
import type { TitleAction, TitleView } from '../../shared/tabTitles';

export function TitleProgress({ view, run, hasKey, settings, error }: {
  view?: TitleView; run: (action: TitleAction) => Promise<boolean>; hasKey: boolean; settings: () => void; error: string;
}) {
  const p = view?.progress;
  const [summary, setSummary] = useState('');
  const sawBatch = useRef(false);
  useEffect(() => {
    if (!p) return;
    if (p.total > p.done && p.total > 1) { sawBatch.current = true; setSummary(''); }
    if (p.total === 0) sawBatch.current = false;
    if (sawBatch.current && p.total === p.done) {
      sawBatch.current = false;
      setSummary(tr("已精简 ") + (p.done - p.failed) + tr(" 页") + (p.failed ? tr("，跳过 ") + p.failed + tr(" 页") : ''));
      const id = setTimeout(() => setSummary(''), 3800);
      return () => clearTimeout(id);
    }
  }, [p?.total, p?.done, p?.failed]);
  if (error || view?.error) return <div className="sp-title-progress" role="alert">
    <span>{error || view?.error}</span>
    {(hasKey || !view?.config.enabled) && <button onClick={() => void run({ kind: view ? 'resume' : 'view' })}>{tr("重试")}</button>}
    {p && p.done < p.total && <button onClick={() => void run({ kind: 'cancel' })}>{tr("取消")}</button>}
    <button onClick={settings}>{hasKey ? tr("设置") : tr("去配置")}</button>
  </div>;
  if (!view || !p) return null;
  if (hasKey && !view.decided) return <div className="sp-title-progress">
    <span>{tr("用 AI 精简网页标题")}</span>
    <button onClick={settings}>{tr("查看设置")}</button>
    <button onClick={() => void run({ kind: 'decline' })}>{tr("暂不")}</button>
  </div>;
  if (!view.config.enabled) return null;
  if (p.done === p.total) return summary ? <div className="sp-title-progress" role="status">{summary}</div> : null;
  if (p.total < 2 && !p.paused) return null;
  const limited = view.config.limit > 0 && view.usage.charged >= view.config.limit;
  return <div className="sp-title-progress" role="status">
    <span>{p.paused ? tr("标题精简已暂停，待处理 {0} 页", p.total - p.done) :
      `${limited ? tr("今日自动额度已用完") : tr("正在精简标题")}　${p.done} / ${p.total}`}</span>
    <button onClick={() => void run({ kind: p.paused ? 'resume' : 'pause' })}>{p.paused ? tr("继续") : tr("暂停")}</button>
    <button onClick={() => void run({ kind: 'cancel' })}>{tr("取消")}</button>
    <progress value={p.done} max={p.total} />
  </div>;
}

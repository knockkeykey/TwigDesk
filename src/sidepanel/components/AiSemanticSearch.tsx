import { tr } from '../../shared/i18n';
import { trackUiEvent } from '../../shared/analytics';
import React, { useEffect, useRef, useState } from 'react';
import { CheckSquare, ExternalLink, History, Loader2, Sparkles } from 'lucide-react';
import { sendMessage } from '../../shared/runtime';
import { TabFavicon } from '../../shared/TabFavicon';
import type { AiSemanticMatch } from '../../shared/types';
import { getDomainLabel } from '../../shared/url';

interface AiSemanticSearchProps {
  query: string;
  enabled: boolean;
  hasAi: boolean;
  aiDisabled: boolean;
  hasLocalResults: boolean;
  onSelectTab: (match: AiSemanticMatch) => void;
  onSelectTodo: (match: AiSemanticMatch) => void;
  onOpenSnapshot: (match: AiSemanticMatch) => void;
  onOpenAiSettings: () => void;
}

type SearchState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'needsKey' }
  | { status: 'needsConsent'; mode: 'standard' | 'deep' }
  | { status: 'error'; message: string }
  | { status: 'done'; matches: AiSemanticMatch[]; candidateCount: number };

function formatShortTime(ts?: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${mm}/${dd} ${hh}:${min}`;
}

export const AiSemanticSearch: React.FC<AiSemanticSearchProps> = ({
  query,
  enabled,
  hasAi,
  aiDisabled,
  hasLocalResults,
  onSelectTab,
  onSelectTodo,
  onOpenSnapshot,
  onOpenAiSettings,
}) => {
  const [includeSnapshots, setIncludeSnapshots] = useState(true);
  const [result, setResult] = useState<SearchState>({ status: 'idle' });
  const reqId = useRef(0);
  const trimmed = query.trim();

  useEffect(() => {
    reqId.current++;
    setResult({ status: 'idle' });
  }, [trimmed, aiDisabled]);

  if (!enabled || trimmed.length < 2) return null;

  const runSearch = async (consent?: 'standard' | 'deep') => {
    if (!hasAi) {
      if (!aiDisabled) trackUiEvent('ai_setup', { feature: 'semanticSearch', action: 'shown' });
      setResult({ status: 'needsKey' });
      return;
    }
    const id = ++reqId.current;
    setResult({ status: 'loading' });
    try {
      const res = await sendMessage<{
        ok: boolean;
        matches?: AiSemanticMatch[];
        candidateCount?: number;
        needsApiKey?: boolean;
        needsConsent?: 'standard' | 'deep';
        error?: string;
      }>({
        type: 'AI_SEMANTIC_SEARCH',
        query: trimmed,
        includeSnapshots,
        consent,
      });
      if (id !== reqId.current) return;
      if (res?.needsApiKey) {
        trackUiEvent('ai_setup', { feature: 'semanticSearch', action: 'shown' });
        setResult({ status: 'needsKey' });
      } else if (res?.needsConsent) {
        setResult({ status: 'needsConsent', mode: res.needsConsent });
      } else if (res?.ok) {
        setResult({
          status: 'done',
          matches: res.matches ?? [],
          candidateCount: res.candidateCount ?? 0,
        });
      } else {
        setResult({ status: 'error', message: res?.error || tr("AI 语义找回失败，请重试") });
      }
    } catch {
      if (id === reqId.current) {
        setResult({ status: 'error', message: tr("连接后台失败，请重试") });
      }
    }
  };

  return (
    <section className={`ai-recall-card ${hasLocalResults ? 'is-compact' : ''}`} aria-label={tr("AI 语义找回")}>
      <div className="ai-recall-header">
        <div className="ai-recall-title">
          <Sparkles size={13} aria-hidden="true" />
          <span>{tr("模糊记忆找回")}</span>
        </div>
        <label className="ai-recall-snap-toggle" title={tr("同时在最近历史快照中找回已关闭的网页")}>
          <input
            type="checkbox"
            checked={includeSnapshots}
            disabled={result.status === 'loading'}
            onChange={(e) => setIncludeSnapshots(e.target.checked)}
          />
          <span>{tr("含历史快照")}</span>
        </label>
        <button
          type="button"
          className="ai-recall-trigger"
          disabled={result.status === 'loading'}
          onClick={() => void runSearch()}
        >
          {result.status === 'loading' ? (
            <>
              <Loader2 size={12} className="spin" aria-hidden="true" />
              <span>{tr("检索中…")}</span>
            </>
          ) : (
            <>
              <Sparkles size={12} aria-hidden="true" />
              <span>{result.status === 'done' ? tr("重新找回") : tr("AI 语义找回")}</span>
            </>
          )}
        </button>
      </div>

      {result.status === 'needsKey' && (
        <div className="ai-recall-notice">
          <span>{aiDisabled ? tr("AI 总开关已关闭") : tr("尚未配置 AI 服务（支持 DeepSeek、OpenAI 兼容接口或本地 Ollama）。")}</span>
          <button type="button" className="ai-recall-link" onClick={() => {
            trackUiEvent('ai_setup', { feature: 'semanticSearch', action: 'configure' });
            onOpenAiSettings();
          }}>
            {aiDisabled ? tr("AI 管理") : tr("去配置")} </button>
        </div>
      )}

      {result.status === 'needsConsent' && (
        <div className="ai-recall-consent">
          <p>{tr("仅在你点击时，将脱敏后的标签标题、精简网址、待办{0}发送给已配置的 AI 服务以匹配记忆。排除名单中的网站不会发送。", includeSnapshots ? tr("及近期快照标题") : '')}</p>
          <div className="ai-recall-consent-actions">
            <button type="button" className="ai-recall-link" onClick={onOpenAiSettings}>
              {tr("查看 AI 设置")} </button>
            <button
              type="button"
              className="ai-recall-trigger"
              onClick={() => void runSearch(result.mode)}
            >
              {tr("同意并找回")} </button>
          </div>
        </div>
      )}

      {result.status === 'error' && (
        <div className="ai-recall-notice is-err" role="alert">
          <span>{result.message}</span>
        </div>
      )}

      {result.status === 'done' && (
        result.matches.length === 0 ? (
          <div className="ai-recall-notice">
            <span>{tr("在 {0} 条记录中未找到与「{1}」明显匹配的记忆，可换个说法再试。", result.candidateCount, trimmed)}</span>
          </div>
        ) : (
          <ul className="ai-recall-list">
            {result.matches.map((item) => {
              const isSnap = item.kind === 'snapshot';
              const isTodo = item.kind === 'todo';
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    className={`ai-recall-item is-${item.kind}`}
                    onClick={() => {
                      if (isTodo) onSelectTodo(item);
                      else if (isSnap) onOpenSnapshot(item);
                      else onSelectTab(item);
                    }}
                  >
                    <span className="ai-recall-icon" aria-hidden="true">
                      {isTodo ? (
                        <CheckSquare size={14} />
                      ) : isSnap ? (
                        <History size={14} />
                      ) : (
                        <TabFavicon pageUrl={item.url || ''} src={item.favIconUrl} size={14} />
                      )}
                    </span>
                    <span className="ai-recall-main">
                      <span className="ai-recall-row-top">
                        <span className="ai-recall-item-title" title={item.title}>
                          {item.title}
                        </span>
                        {isSnap && <ExternalLink size={11} className="ai-recall-ext" aria-hidden="true" />}
                      </span>
                      <span className="ai-recall-reason">{item.reason}</span>
                      <span className="ai-recall-meta">
                        <span className="ai-recall-badge">
                          {isTodo
                            ? tr("待办 · {0}", item.workspaceName || tr("工作区"))
                            : isSnap
                              ? tr("快照 · {0}", item.snapshotLabel || formatShortTime(item.snapshotTime))
                              : item.workspaceName || tr("未分组")}
                        </span>
                        {item.url && <span className="ai-recall-domain">{getDomainLabel(item.url)}</span>}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )
      )}
    </section>
  );
};

import React, { useMemo, useRef, useState } from 'react';
import { GlobeLock, Plus, Search, Trash2, X } from 'lucide-react';
import {
  formatExcludedSites,
  mergeExcludedSites,
  parseExcludedSites,
} from '../shared/excludedSites';
import { SettingRowLead } from './SettingsParts';

interface ExcludedSitesEditorProps {
  value: string;
  onChange: (next: string) => void;
}

export const ExcludedSitesEditor: React.FC<ExcludedSitesEditorProps> = ({ value, onChange }) => {
  const sites = useMemo(() => parseExcludedSites(value), [value]);
  const [draft, setDraft] = useState('');
  const [filter, setFilter] = useState('');
  const [feedback, setFeedback] = useState<{ tone: 'info' | 'err'; text: string } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const commit = (raw: string) => {
    if (!raw.trim()) return;
    const { next, added, duplicates, invalid } = mergeExcludedSites(sites, raw);
    if (added.length > 0) {
      onChange(formatExcludedSites(next));
      requestAnimationFrame(() => {
        if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
      });
    }

    if (invalid.length > 0 && added.length === 0) {
      setFeedback({
        tone: 'err',
        text: `无法识别「${invalid.slice(0, 2).join('、')}${invalid.length > 2 ? ' 等' : ''}」，请输入有效域名（如 mail.example.com）。`,
      });
      return;
    }

    setDraft('');
    if (added.length > 0 && (duplicates.length > 0 || invalid.length > 0)) {
      const notes = [];
      if (duplicates.length > 0) notes.push(`跳过 ${duplicates.length} 个重复`);
      if (invalid.length > 0) notes.push(`忽略 ${invalid.length} 个无效项`);
      setFeedback({ tone: 'info', text: `已添加 ${added.length} 个网站（${notes.join('，')}）。` });
    } else if (added.length > 1) {
      setFeedback({ tone: 'info', text: `已批量添加 ${added.length} 个网站。` });
    } else if (added.length === 0 && duplicates.length > 0) {
      setFeedback({ tone: 'info', text: `${duplicates[0]} 已在排除名单中。` });
    } else {
      setFeedback(null);
    }
  };

  const removeSite = (target: string) => {
    const next = sites.filter((item) => item !== target);
    onChange(formatExcludedSites(next));
    if (next.length < 6) setFilter('');
    setFeedback(null);
  };

  const clearAll = () => {
    if (sites.length >= 2 && !window.confirm(`清空全部 ${sites.length} 个排除网站？清空后这些网站将允许全部 AI 功能读取。`)) {
      return;
    }
    onChange('');
    setFilter('');
    setFeedback(null);
  };

  const query = filter.trim().toLowerCase();
  const visibleSites = query
    ? sites.filter((site) => site.toLowerCase().includes(query))
    : sites;

  return (
    <div className="opt-row opt-row-block ai-exclusions-row">
      <div className="ai-exclusions-head">
        <SettingRowLead
          icon={<GlobeLock size={17} />}
          tint="orange"
          title="不让 AI 看的网站（全局生效）"
          description="填域名即可（自动含子域名），统一对全部 AI 功能（整理、清扫、标题精简、标签规则、虚拟页命名与语义找回）生效，支持一次粘贴多个。"
        />
        {sites.length > 0 && (
          <div className="ai-exclusions-meta">
            <span className="ai-exclusions-count">已排除 {sites.length} 个</span>
            <button type="button" className="btn-danger-text ai-exclusions-clear" onClick={clearAll}>
              <Trash2 size={12} aria-hidden="true" />
              清空
            </button>
          </div>
        )}
      </div>

      <div className="ai-exclusions-body">
        <form
          className="ai-exclusions-input-bar"
          onSubmit={(e) => {
            e.preventDefault();
            commit(draft);
          }}
        >
          <input
            type="text"
            className="ai-exclusions-input"
            aria-label="排除网站"
            placeholder="输入域名如 mail.example.com 按回车添加，或一次粘贴多个网址"
            autoComplete="off"
            spellCheck={false}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              if (feedback) setFeedback(null);
            }}
            onKeyDown={(e) => {
              if (e.key === ',' || e.key === '，' || e.key === ';' || e.key === '；') {
                e.preventDefault();
                commit(draft);
              }
            }}
            onPaste={(e) => {
              const pasted = e.clipboardData.getData('text');
              if (/[\s,，;；\n]/.test(pasted.trim()) || /^https?:\/\//i.test(pasted.trim())) {
                e.preventDefault();
                commit(draft ? `${draft} ${pasted}` : pasted);
              }
            }}
          />
          <button
            type="submit"
            className="btn-secondary ai-exclusions-add-btn"
            disabled={!draft.trim()}
          >
            <Plus size={14} aria-hidden="true" />
            添加
          </button>
        </form>

        {feedback && (
          <p
            className={`ai-exclusions-feedback ${feedback.tone === 'err' ? 'is-err' : 'is-info'}`}
            role={feedback.tone === 'err' ? 'alert' : 'status'}
          >
            {feedback.text}
          </p>
        )}

        {sites.length === 0 ? (
          <div className="ai-exclusions-empty">
            暂未添加排除网站。建议将邮箱、网银、公司内网等隐私域名加入此处。
          </div>
        ) : (
          <div className="ai-exclusions-panel">
            {sites.length >= 6 && (
              <div className="ai-exclusions-filter-bar">
                <div className="ai-exclusions-filter-wrap">
                  <Search size={13} className="rule-search-icon" aria-hidden="true" />
                  <input
                    type="search"
                    className="ai-exclusions-filter-input"
                    aria-label="筛选已排除的网站"
                    placeholder={`在 ${sites.length} 个已排除网站中筛选…`}
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                  />
                  {filter && (
                    <button
                      type="button"
                      className="rule-search-clear"
                      aria-label="清空筛选"
                      onClick={() => setFilter('')}
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
                {query && (
                  <span className="ai-exclusions-filter-stat">
                    匹配 {visibleSites.length} / {sites.length}
                  </span>
                )}
              </div>
            )}

            <div className="ai-exclusions-chips" ref={listRef} role="list" aria-label="已排除的网站列表">
              {visibleSites.length === 0 ? (
                <span className="ai-exclusions-no-match">没有匹配「{filter}」的已排除网站</span>
              ) : (
                visibleSites.map((site) => (
                  <span className="ai-exclusion-chip" key={site} role="listitem">
                    <span className="ai-exclusion-chip-text" title={site}>{site}</span>
                    <button
                      type="button"
                      className="ai-exclusion-chip-remove"
                      aria-label={`移除 ${site}`}
                      title={`移除 ${site}`}
                      onClick={() => removeSite(site)}
                    >
                      <X size={12} aria-hidden="true" />
                    </button>
                  </span>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

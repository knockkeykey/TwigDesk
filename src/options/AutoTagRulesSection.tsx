import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  GripVertical,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { TagRule, TagTone } from '../shared/types';
import { describeTagRule, matchesTagRuleQuery } from './ruleSummary';

const TONE_LIST: Array<{ value: TagTone; hint: string }> = [
  { value: 'deep', hint: '高醒目' },
  { value: 'medium', hint: '标准' },
  { value: 'soft', hint: '柔和' },
  { value: 'subtle', hint: '极浅描边' },
];

type RuleFilter = 'enabled' | 'all' | 'disabled';

interface AutoTagRulesSectionProps {
  rules: TagRule[];
  onUpdateRule: (id: string, patch: Partial<TagRule>) => void;
  onAddRule: () => string;
  onDeleteRule: (id: string) => void;
  onMoveRuleByDelta: (index: number, delta: -1 | 1) => void;
  onReorderRule: (sourceId: string, targetId: string, position: 'before' | 'after') => void;
  onResetDefaults: () => void;
}

export const AutoTagRulesSection: React.FC<AutoTagRulesSectionProps> = ({
  rules,
  onUpdateRule,
  onAddRule,
  onDeleteRule,
  onMoveRuleByDelta,
  onReorderRule,
  onResetDefaults,
}) => {
  const enabledCount = useMemo(() => rules.filter((r) => r.enabled).length, [rules]);
  const disabledCount = rules.length - enabledCount;

  const [filter, setFilter] = useState<RuleFilter>(() => (enabledCount > 0 ? 'enabled' : 'all'));
  const [query, setQuery] = useState('');
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [tonePickerRuleId, setTonePickerRuleId] = useState<string | null>(null);
  const [draggedRuleId, setDraggedRuleId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; position: 'before' | 'after' } | null>(
    null
  );

  useEffect(() => {
    if (!tonePickerRuleId) return;
    const handleDocClick = () => setTonePickerRuleId(null);
    document.addEventListener('click', handleDocClick);
    return () => document.removeEventListener('click', handleDocClick);
  }, [tonePickerRuleId]);

  const canReorder = !query.trim() && filter !== 'disabled';

  const visibleRules = useMemo(() => {
    return rules
      .map((rule, index) => ({ rule, index }))
      .filter(({ rule }) => {
        if (filter === 'enabled' && !rule.enabled && rule.id !== editingRuleId) return false;
        if (filter === 'disabled' && rule.enabled && rule.id !== editingRuleId) return false;
        return matchesTagRuleQuery(rule, query);
      });
  }, [rules, filter, query, editingRuleId]);

  const hasVisibleEditor = visibleRules.some(({ rule }) => rule.id === editingRuleId);

  const handleAdd = () => {
    const newId = onAddRule();
    setQuery('');
    if (filter === 'disabled') setFilter('enabled');
    setEditingRuleId(newId);
  };

  return (
    <section className="opt-section" id="auto-tags">
      <h2 className="opt-section-title-lg">自动打标签规则</h2>

      <div className="opt-card opt-card-visible" data-ws-color="blue">
        {/* Filter + Search Bar */}
        <div className="rule-toolbar">
          <div className="rule-filter-seg" role="tablist" aria-label="筛选标签规则">
            {(
              [
                { id: 'enabled', label: `已启用 (${enabledCount})` },
                { id: 'all', label: `全部 (${rules.length})` },
                { id: 'disabled', label: `未启用 (${disabledCount})` },
              ] as Array<{ id: RuleFilter; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={filter === tab.id}
                className={`rule-filter-btn ${filter === tab.id ? 'active' : ''}`}
                onClick={() => setFilter(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="rule-search-box">
            <Search size={13} className="rule-search-icon" aria-hidden="true" />
            <input
              type="text"
              className="rule-search-input"
              placeholder="搜索标签或网站（如 Figma、ONES、代码）"
              aria-label="搜索标签规则"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button
                type="button"
                className="rule-search-clear"
                aria-label="清空搜索"
                onClick={() => setQuery('')}
              >
                <X size={12} />
              </button>
            )}
          </div>
        </div>

        {/* Rule List */}
        {visibleRules.length === 0 ? (
          <div className="rule-empty-state">
            {query.trim() ? (
              <>
                <p>没有找到包含「{query.trim()}」的规则。</p>
                <button type="button" className="btn-secondary" onClick={() => setQuery('')}>
                  清空搜索
                </button>
              </>
            ) : filter === 'enabled' ? (
              <>
                <p>当前没有启用的自动标签规则。</p>
                <button type="button" className="btn-secondary" onClick={() => setFilter('all')}>
                  浏览全部 {rules.length} 条规则
                </button>
              </>
            ) : (
              <p>所有规则均已启用。</p>
            )}
          </div>
        ) : (
          <div className="rule-list-body">
            {visibleRules.map(({ rule, index }, visIdx) => {
              const hasDomConfig = Boolean(
                rule.domSelector?.trim() || rule.domTextPattern?.trim()
              );
              const prevVisible = visIdx > 0 ? visibleRules[visIdx - 1].rule : null;
              const nextVisible =
                visIdx < visibleRules.length - 1 ? visibleRules[visIdx + 1].rule : null;
              const isEditing = editingRuleId === rule.id;
              const canPickTone = !hasVisibleEditor || isEditing;
              const isPickerOpen = canPickTone && tonePickerRuleId === rule.id;
              const isDropBefore =
                dropTarget?.id === rule.id && dropTarget.position === 'before';
              const isDropAfter =
                dropTarget?.id === rule.id && dropTarget.position === 'after';

              return (
                <div
                  key={rule.id}
                  className={[
                    'rule-row-card',
                    !rule.enabled ? 'is-disabled' : '',
                    isEditing ? 'is-editing' : '',
                    draggedRuleId === rule.id ? 'is-dragging' : '',
                    isDropBefore ? 'drop-before' : '',
                    isDropAfter ? 'drop-after' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  draggable={canReorder && !isEditing}
                  onDragStart={(e) => {
                    if (!canReorder || isEditing) return;
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', rule.id);
                    setDraggedRuleId(rule.id);
                  }}
                  onDragEnd={() => {
                    setDraggedRuleId(null);
                    setDropTarget(null);
                  }}
                  onDragOver={(e) => {
                    if (!canReorder || !draggedRuleId || draggedRuleId === rule.id) return;
                    e.preventDefault();
                    const rect = e.currentTarget.getBoundingClientRect();
                    const position =
                      e.clientY - rect.top < rect.height / 2 ? 'before' : 'after';
                    setDropTarget({ id: rule.id, position });
                  }}
                  onDragLeave={(e) => {
                    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                    if (dropTarget?.id === rule.id) setDropTarget(null);
                  }}
                  onDrop={(e) => {
                    if (!canReorder) return;
                    e.preventDefault();
                    const sourceId = draggedRuleId || e.dataTransfer.getData('text/plain');
                    const rect = e.currentTarget.getBoundingClientRect();
                    const position =
                      e.clientY - rect.top < rect.height / 2 ? 'before' : 'after';
                    setDraggedRuleId(null);
                    setDropTarget(null);
                    if (sourceId) onReorderRule(sourceId, rule.id, position);
                  }}
                >
                  <div className="rule-summary-row">
                    {/* Left: Drag Handle + Tone Pill */}
                    <div className="rule-summary-left">
                      {canReorder ? (
                        <span className="rule-drag-handle" title="拖动调整匹配优先级">
                          <GripVertical size={14} />
                        </span>
                      ) : (
                        <span className="rule-drag-spacer" aria-hidden="true" />
                      )}

                      <div
                        className="tone-preview-cell"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          className="tone-preview-trigger"
                          disabled={!canPickTone}
                          aria-expanded={isPickerOpen}
                          title={canPickTone ? '点击切换标签深浅样式' : '请先完成当前规则的编辑'}
                          onClick={() =>
                            setTonePickerRuleId(isPickerOpen ? null : rule.id)
                          }
                        >
                          <span className="tag-pill" data-tone={rule.tone}>
                            {rule.name.trim() || '未命名标签'}
                          </span>
                        </button>

                        {isPickerOpen && (
                          <div className="tone-popover">
                            <div className="tone-popover-title">选择同色系深浅</div>
                            <div className="tone-popover-grid">
                              {TONE_LIST.map((t) => (
                                <button
                                  key={t.value}
                                  type="button"
                                  className={`tone-option-card ${
                                    rule.tone === t.value ? 'selected' : ''
                                  }`}
                                  onClick={() => {
                                    onUpdateRule(rule.id, { tone: t.value });
                                    setTonePickerRuleId(null);
                                  }}
                                >
                                  <span className="tag-pill" data-tone={t.value}>
                                    {rule.name.trim() || '标签'}
                                  </span>
                                  <span className="tone-option-hint">{t.hint}</span>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Middle: Human-readable site summary */}
                    <div className="rule-summary-info">
                      <span className="rule-summary-desc" title={rule.urlPattern || undefined}>
                        {describeTagRule(rule)}
                      </span>
                      {hasDomConfig && (
                        <span className="rule-meta-badge">页面识别</span>
                      )}
                    </div>

                    {/* Right: Switch + Edit trigger */}
                    <div className="rule-summary-actions">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={rule.enabled}
                        aria-label={`${rule.name || '新标签'}规则`}
                        className={`apple-switch apple-switch-sm ${rule.enabled ? 'on' : ''}`}
                        title={rule.enabled ? '关闭规则' : '启用规则'}
                        onClick={() => onUpdateRule(rule.id, { enabled: !rule.enabled })}
                      />
                      <button
                        type="button"
                        className={`rule-edit-toggle ${isEditing ? 'active' : ''}`}
                        aria-expanded={isEditing}
                        onClick={() => setEditingRuleId(isEditing ? null : rule.id)}
                      >
                        <Pencil size={12} />
                        <span>{isEditing ? '收起' : '编辑'}</span>
                      </button>
                    </div>
                  </div>

                  {/* Progressive Disclosure Inline Editor */}
                  {isEditing && (
                    <div className="rule-editor-drawer">
                      <div className="rule-editor-grid">
                        <label className="field">
                          <span>标签名称</span>
                          <input
                            className="rule-input"
                            placeholder="例如：设计稿"
                            value={rule.name}
                            onChange={(e) => onUpdateRule(rule.id, { name: e.target.value })}
                          />
                        </label>
                        <label className="field">
                          <span>匹配网址（填域名关键词或正则表达式）</span>
                          <input
                            className="rule-input rule-input-mono"
                            placeholder="例如 figma.com 或 github.com/pulls"
                            value={rule.urlPattern}
                            onChange={(e) => onUpdateRule(rule.id, { urlPattern: e.target.value })}
                          />
                        </label>
                      </div>

                      <details className="rule-advanced-disclosure" open={hasDomConfig}>
                        <summary>
                          <ChevronDown size={13} className="rule-adv-chevron" />
                          <span>高级：按页面内容细分（DOM 匹配，可选）</span>
                        </summary>
                        <div className="rule-editor-grid rule-adv-fields">
                          <label className="field">
                            <span>DOM 选择器（留空则扫描全文）</span>
                            <input
                              className="rule-input rule-input-mono"
                              placeholder="例如 .issue-type-badge"
                              value={rule.domSelector ?? ''}
                              onChange={(e) => onUpdateRule(rule.id, { domSelector: e.target.value })}
                            />
                          </label>
                          <label className="field">
                            <span>页面文本关键词 / 正则</span>
                            <input
                              className="rule-input rule-input-mono"
                              placeholder="例如 (缺陷|Bug)"
                              value={rule.domTextPattern ?? ''}
                              onChange={(e) =>
                                onUpdateRule(rule.id, { domTextPattern: e.target.value })
                              }
                            />
                          </label>
                        </div>
                      </details>

                      <div className="rule-editor-foot">
                        <div className="rule-editor-priority">
                          <span className="rule-priority-label">
                            {canReorder ? `优先顺序 #${visIdx + 1}` : `总顺序 #${index + 1}`}
                          </span>
                          <button
                            type="button"
                            className="btn-ghost-sm"
                            disabled={canReorder ? !prevVisible : index === 0}
                            onClick={() =>
                              canReorder && prevVisible
                                ? onReorderRule(rule.id, prevVisible.id, 'before')
                                : onMoveRuleByDelta(index, -1)
                            }
                          >
                            <ArrowUp size={12} />
                            上移
                          </button>
                          <button
                            type="button"
                            className="btn-ghost-sm"
                            disabled={canReorder ? !nextVisible : index === rules.length - 1}
                            onClick={() =>
                              canReorder && nextVisible
                                ? onReorderRule(rule.id, nextVisible.id, 'after')
                                : onMoveRuleByDelta(index, 1)
                            }
                          >
                            <ArrowDown size={12} />
                            下移
                          </button>
                        </div>

                        <div className="rule-editor-foot-right">
                          <button
                            type="button"
                            className="btn-danger-text"
                            onClick={() => {
                              setEditingRuleId(null);
                              onDeleteRule(rule.id);
                            }}
                          >
                            <Trash2 size={13} />
                            删除规则
                          </button>
                          <button
                            type="button"
                            className="btn-secondary"
                            onClick={() => setEditingRuleId(null)}
                          >
                            完成
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <div className="opt-toolbar">
          <div className="opt-toolbar-left">
            <button type="button" className="btn-secondary" onClick={handleAdd}>
              <Plus size={14} />
              新增标签规则
            </button>
            {filter === 'enabled' && disabledCount > 0 && !query.trim() && (
              <button
                type="button"
                className="btn-link-subtle"
                onClick={() => setFilter('disabled')}
              >
                还有 {disabledCount} 条规则可开启 →
              </button>
            )}
          </div>
          <button type="button" className="btn-secondary" onClick={onResetDefaults}>
            <RotateCcw size={13} />
            恢复默认标签
          </button>
        </div>
      </div>
    </section>
  );
};

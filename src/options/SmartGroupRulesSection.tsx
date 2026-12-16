import React, { useEffect, useMemo, useState } from 'react';
import { Check, Globe, Pencil, Plus, RotateCcw, Search, Trash2, X } from 'lucide-react';
import type { SmartGroupRule, TagRule } from '../shared/types';

const DomainKeywordsInput: React.FC<{
  keywords?: string[];
  onCommit: (keywords: string[]) => void;
}> = ({ keywords, onCommit }) => {
  const serialized = (keywords ?? []).join(', ');
  const [draft, setDraft] = useState(serialized);
  useEffect(() => {
    setDraft(serialized);
  }, [serialized]);

  const commit = () => {
    const parsed = draft
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean);
    onCommit(parsed);
  };

  return (
    <input
      className="rule-input sg-domains-input"
      placeholder="例如：figma.com, github.com, notion.so"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          commit();
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
};

interface SmartGroupRulesSectionProps {
  groups: SmartGroupRule[];
  tagRules: TagRule[];
  onUpdateGroup: (id: string, patch: Partial<SmartGroupRule>) => void;
  onToggleGroupTag: (groupId: string, tagRuleId: string) => void;
  onAddGroup: () => string;
  onDeleteGroup: (id: string) => void;
  onResetDefaults: () => void;
}

export const SmartGroupRulesSection: React.FC<SmartGroupRulesSectionProps> = ({
  groups,
  tagRules,
  onUpdateGroup,
  onToggleGroupTag,
  onAddGroup,
  onDeleteGroup,
  onResetDefaults,
}) => {
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [tagQuery, setTagQuery] = useState('');

  const tagById = useMemo(() => {
    const map = new Map<string, TagRule>();
    for (const rule of tagRules) map.set(rule.id, rule);
    return map;
  }, [tagRules]);

  const handleToggleEdit = (groupId: string) => {
    setTagQuery('');
    setEditingGroupId((prev) => (prev === groupId ? null : groupId));
  };

  const handleAdd = () => {
    const newId = onAddGroup();
    setTagQuery('');
    setEditingGroupId(newId);
  };

  return (
    <section className="opt-section" id="smart-groups">
      <h2 className="opt-section-title-lg">自定义分组映射</h2>

      <div className="opt-card opt-card-visible" data-ws-color="blue">
        {groups.length === 0 ? (
          <div className="rule-empty-state">
            <p>还没有自定义分组规则。</p>
            <button type="button" className="btn-secondary" onClick={handleAdd}>
              <Plus size={14} />
              新增分组规则
            </button>
          </div>
        ) : (
          <div className="sg-list">
            {groups.map((group) => {
              const isEditing = editingGroupId === group.id;
              const selectedTags = group.tagRuleIds
                .map((id) => tagById.get(id))
                .filter((rule): rule is TagRule => Boolean(rule));
              const domains = (group.domainKeywords ?? []).filter(Boolean);

              const filteredTags = isEditing
                ? [...tagRules]
                    .filter((tr) => {
                      const q = tagQuery.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        tr.name.toLowerCase().includes(q) ||
                        tr.urlPattern.toLowerCase().includes(q)
                      );
                    })
                    .sort((a, b) => {
                      const aSel = group.tagRuleIds.includes(a.id) ? 0 : 1;
                      const bSel = group.tagRuleIds.includes(b.id) ? 0 : 1;
                      return aSel - bSel;
                    })
                : [];

              return (
                <div
                  key={group.id}
                  className={`sg-card-row ${!group.enabled ? 'is-disabled' : ''} ${
                    isEditing ? 'is-editing' : ''
                  }`}
                >
                  <div className="sg-row-head">
                    <div className="sg-row-title-wrap">
                      <span className="sg-row-name">{group.name.trim() || '未命名分组'}</span>
                      <span className="sg-row-count">
                        {selectedTags.length > 0 && `${selectedTags.length} 个标签`}
                        {selectedTags.length > 0 && domains.length > 0 && ' · '}
                        {domains.length > 0 && `${domains.length} 个域名`}
                        {selectedTags.length === 0 && domains.length === 0 && '未关联条件'}
                      </span>
                    </div>

                    <div className="sg-item-actions">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={group.enabled}
                        aria-label={`${group.name || '新分组'}分组规则`}
                        className={`apple-switch apple-switch-sm ${group.enabled ? 'on' : ''}`}
                        title={group.enabled ? '已启用' : '已停用'}
                        onClick={() => onUpdateGroup(group.id, { enabled: !group.enabled })}
                      />
                      <button
                        type="button"
                        className={`rule-edit-toggle ${isEditing ? 'active' : ''}`}
                        aria-expanded={isEditing}
                        onClick={() => handleToggleEdit(group.id)}
                      >
                        <Pencil size={12} />
                        <span>{isEditing ? '收起' : '编辑'}</span>
                      </button>
                      <button
                        type="button"
                        className="btn-danger-icon"
                        title="删除分组规则"
                        aria-label={`删除${group.name || '分组'}规则`}
                        onClick={() => {
                          if (isEditing) setEditingGroupId(null);
                          onDeleteGroup(group.id);
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>

                  {/* Compact summary pills when collapsed */}
                  {!isEditing && (
                    <div className="sg-selected-summary">
                      {selectedTags.map((tr) => (
                        <span key={tr.id} className="tag-pill" data-tone={tr.tone}>
                          {tr.name.trim() || '未命名标签'}
                        </span>
                      ))}
                      {domains.map((domain) => (
                        <span key={domain} className="sg-domain-pill">
                          <Globe size={10} aria-hidden="true" />
                          {domain}
                        </span>
                      ))}
                      {selectedTags.length === 0 && domains.length === 0 && (
                        <button
                          type="button"
                          className="btn-link-subtle"
                          onClick={() => handleToggleEdit(group.id)}
                        >
                          + 选择关联标签或填写域名
                        </button>
                      )}
                    </div>
                  )}

                  {/* Expanded editor drawer */}
                  {isEditing && (
                    <div className="sg-editor-drawer">
                      <div className="sg-editor-top-fields">
                        <label className="field">
                          <span>分组 / 工作区名称</span>
                          <input
                            className="rule-input"
                            placeholder="例如：需求研发"
                            value={group.name}
                            onChange={(e) => onUpdateGroup(group.id, { name: e.target.value })}
                          />
                        </label>
                        <label className="field">
                          <span>域名关键词（可选，逗号分隔）</span>
                          <DomainKeywordsInput
                            keywords={group.domainKeywords}
                            onCommit={(domainKeywords) =>
                              onUpdateGroup(group.id, { domainKeywords })
                            }
                          />
                        </label>
                      </div>

                      <div className="sg-picker-block">
                        <div className="sg-picker-head">
                          <span className="sg-picker-label">
                            关联标签（已选 {selectedTags.length} 个）
                          </span>
                          <div className="sg-picker-search">
                            <Search size={12} className="rule-search-icon" aria-hidden="true" />
                            <input
                              type="text"
                              className="sg-picker-search-input"
                              placeholder="筛选标签…"
                              value={tagQuery}
                              onChange={(e) => setTagQuery(e.target.value)}
                            />
                            {tagQuery && (
                              <button
                                type="button"
                                className="rule-search-clear"
                                aria-label="清空标签筛选"
                                onClick={() => setTagQuery('')}
                              >
                                <X size={11} />
                              </button>
                            )}
                          </div>
                        </div>

                        {tagRules.length === 0 ? (
                          <span className="sg-empty-hint">
                            请先在「自动标签」中添加标签规则，或直接填写上方域名关键词
                          </span>
                        ) : filteredTags.length === 0 ? (
                          <span className="sg-empty-hint">没有匹配的标签</span>
                        ) : (
                          <div className="sg-tags-pool sg-tags-pool-scroll">
                            {filteredTags.map((tr) => {
                              const selected = group.tagRuleIds.includes(tr.id);
                              return (
                                <button
                                  key={tr.id}
                                  type="button"
                                  className={`sg-tag-chip ${selected ? 'is-selected' : ''}`}
                                  onClick={() => onToggleGroupTag(group.id, tr.id)}
                                >
                                  {selected && <Check size={11} />}
                                  <span>{tr.name.trim() || '未命名标签'}</span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      <div className="sg-editor-foot">
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={() => setEditingGroupId(null)}
                        >
                          完成
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <div className="opt-toolbar">
          <button type="button" className="btn-secondary" onClick={handleAdd}>
            <Plus size={14} />
            新增分组规则
          </button>
          <button type="button" className="btn-secondary" onClick={onResetDefaults}>
            <RotateCcw size={13} />
            恢复默认分组
          </button>
        </div>
      </div>
    </section>
  );
};

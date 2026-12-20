import React, { useMemo, useState } from 'react';
import { Check, FolderKanban, Globe, Pencil, Plus, RotateCcw, Search, Trash2, X } from 'lucide-react';
import { EmptyIllustration } from '../shared/EmptyIllustration';
import type { SmartGroupRule, TagRule } from '../shared/types';
import { DEFAULT_SMART_GROUP_RULES } from '../shared/tagEngine';
import { Modal } from './TagParts';
import { TagIllustration } from './TagIllustration';

function SmartGroupDialog({ initial, tagRules, close, save }: {
  initial?: SmartGroupRule;
  tagRules: TagRule[];
  close: () => void;
  save: (group: SmartGroupRule) => void;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [domains, setDomains] = useState(initial?.domainKeywords?.join(', ') ?? '');
  const [tagIds, setTagIds] = useState(initial?.tagRuleIds ?? []);
  const [tagQuery, setTagQuery] = useState('');
  const title = initial ? '编辑分组规则' : '新增分组规则';
  const query = tagQuery.trim().toLowerCase();
  const filteredTags = tagRules
    .filter((tag) => tag.name.toLowerCase().includes(query) || tag.urlPattern.toLowerCase().includes(query))
    .sort((a, b) => Number(tagIds.includes(b.id)) - Number(tagIds.includes(a.id)));
  const domainKeywords = [...new Set(domains.split(/[,，]/).map((value) => value.trim()).filter(Boolean))];
  const hasCondition = tagIds.length > 0 || domainKeywords.length > 0;

  return (
    <Modal title={title} close={close}>
      <div className="tg-scroll">
        <header className="tg-compact">
          <TagIllustration mood="look" />
          <div>
            <h2>{title}</h2>
            <p>至少选择一个标签或填写一个域名关键词。</p>
          </div>
        </header>
        <fieldset className="tg-form">
          <label>
            分组 / 工作区名称
            <input placeholder="例如：需求研发" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            域名关键词（可选，逗号分隔）
            <input
              placeholder="例如：figma.com, github.com, notion.so"
              value={domains}
              onChange={(e) => setDomains(e.target.value)}
            />
          </label>
          <div className="sg-picker-block">
            <div className="sg-picker-head">
              <span className="sg-picker-label">
                关联标签（已选 {tagIds.length} 个）
              </span>
              <div className="sg-picker-search">
                <Search size={12} className="rule-search-icon" aria-hidden="true" />
                <input
                  type="text"
                  aria-label="筛选标签"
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
                请先在「自动标签规则」中添加规则，或直接填写上方域名关键词
              </span>
            ) : filteredTags.length === 0 ? (
              <span className="sg-empty-hint">没有匹配的标签</span>
            ) : (
              <div className="sg-tags-pool sg-tags-pool-scroll">
                {filteredTags.map((tr) => {
                  const selected = tagIds.includes(tr.id);
                  return (
                    <button
                      key={tr.id}
                      type="button"
                      className={`sg-tag-chip ${selected ? 'is-selected' : ''}`}
                      aria-pressed={selected}
                      onClick={() => setTagIds(selected ? tagIds.filter((id) => id !== tr.id) : [...tagIds, tr.id])}
                    >
                      {selected && <Check size={11} />}
                      <span>{tr.name.trim() || '未命名标签'}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </fieldset>
      </div>
      <footer className="tg-footer">
        <button className="tg-secondary" onClick={close}>取消</button>
        <button
          className="tg-primary"
          disabled={!name.trim() || !hasCondition}
          onClick={() => save({
            ...initial,
            id: initial?.id ?? 'sg_' + crypto.randomUUID(),
            enabled: initial?.enabled ?? true,
            name: name.trim(),
            domainKeywords,
            tagRuleIds: tagIds,
          })}
        >
          {initial ? '保存修改' : '创建规则'}
        </button>
      </footer>
    </Modal>
  );
}

interface SmartGroupRulesSectionProps {
  groups: SmartGroupRule[];
  tagRules: TagRule[];
  onChange: (groups: SmartGroupRule[]) => void;
}

export const SmartGroupRulesSection: React.FC<SmartGroupRulesSectionProps> = ({ groups, tagRules, onChange }) => {
  const [editor, setEditor] = useState<SmartGroupRule | 'new' | null>(null);
  const tagById = useMemo(() => new Map(tagRules.map((rule) => [rule.id, rule])), [tagRules]);

  const handleAdd = () => setEditor('new');
  const updateGroup = (group: SmartGroupRule) => {
    onChange(groups.map((g) => g.id === group.id ? group : g));
  };

  return (
    <section className="opt-section" id="smart-groups" data-ws-color="blue">
      <h2 className="opt-section-title-lg">
        <FolderKanban size={16} aria-hidden="true" />
        自定义分组规则
      </h2>

      <div className="opt-card opt-card-visible">
        {groups.length === 0 ? (
          <div className="rule-empty-state">
            <EmptyIllustration variant="noContent" size={108} />
            <p>还没有自定义分组，点下面建一个，把同类标签和网站归到一起。</p>
            <button type="button" className="btn-secondary" aria-haspopup="dialog" onClick={handleAdd}>
              <Plus size={14} />
              新增分组规则
            </button>
          </div>
        ) : (
          <div className="sg-list">
            {groups.map((group) => {
              const selectedTags = group.tagRuleIds
                .map((id) => tagById.get(id))
                .filter((rule): rule is TagRule => Boolean(rule));
              const domains = (group.domainKeywords ?? []).filter(Boolean);

              return (
                <div key={group.id} className={`sg-card-row ${group.enabled ? '' : 'is-disabled'}`}>
                  <div className="sg-row-head">
                    <button
                      type="button"
                      className="sg-row-title-wrap"
                      aria-haspopup="dialog"
                      title={`编辑 ${group.name}`}
                      onClick={() => setEditor(group)}
                    >
                      <span className="sg-row-name">{group.name.trim() || '未命名分组'}</span>
                      <span className="sg-row-count">
                        {selectedTags.length > 0 && `${selectedTags.length} 个标签`}
                        {selectedTags.length > 0 && domains.length > 0 && ' · '}
                        {domains.length > 0 && `${domains.length} 个域名`}
                        {selectedTags.length === 0 && domains.length === 0 && '未关联条件'}
                      </span>
                    </button>

                    <div className="sg-item-actions">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={group.enabled}
                        aria-label={`${group.name || '新分组'}分组规则`}
                        className={`apple-switch apple-switch-sm ${group.enabled ? 'on' : ''}`}
                        title={group.enabled ? '已启用' : '已停用'}
                        onClick={() => updateGroup({ ...group, enabled: !group.enabled })}
                      />
                      <button
                        type="button"
                        className="rule-edit-toggle"
                        aria-haspopup="dialog"
                        onClick={() => setEditor(group)}
                      >
                        <Pencil size={12} />
                        <span>编辑</span>
                      </button>
                      <button
                        type="button"
                        className="btn-danger-icon"
                        title="删除分组规则"
                        aria-label={`删除${group.name || '分组'}规则`}
                        onClick={() => onChange(groups.filter((g) => g.id !== group.id))}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>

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
                        aria-haspopup="dialog"
                        onClick={() => setEditor(group)}
                      >
                        + 选择关联标签或填写域名
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="opt-toolbar">
          <button type="button" className="btn-secondary" aria-haspopup="dialog" onClick={handleAdd}>
            <Plus size={14} />
            新增分组规则
          </button>
          <button type="button" className="btn-secondary" onClick={() => onChange(DEFAULT_SMART_GROUP_RULES)}>
            <RotateCcw size={13} />
            恢复默认分组
          </button>
        </div>
      </div>

      {editor && (
        <SmartGroupDialog
          initial={editor === 'new' ? undefined : editor}
          tagRules={tagRules}
          close={() => setEditor(null)}
          save={(group) => {
            if (editor === 'new') onChange([...groups, group]);
            else updateGroup(group);
            setEditor(null);
          }}
        />
      )}
    </section>
  );
};

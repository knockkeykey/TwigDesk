import { tr } from '../shared/i18n';
import React, { useMemo, useState } from 'react';
import { Check, FolderKanban, Globe, Pencil, Plus, RotateCcw, Search, Trash2, X } from 'lucide-react';
import { EmptyIllustration } from '../shared/EmptyIllustration';
import type { SmartGroupRule, TagRule } from '../shared/types';
import { DEFAULT_SMART_GROUP_RULES, ruleDisplayName } from '../shared/tagEngine';
import { Modal } from './TagParts';
import { TagIllustration } from './TagIllustration';

function SmartGroupDialog({ initial, tagRules, close, save }: {
  initial?: SmartGroupRule;
  tagRules: TagRule[];
  close: () => void;
  save: (group: SmartGroupRule) => void;
}) {
  const [name, setName] = useState(initial ? ruleDisplayName(initial) : '');
  const [domains, setDomains] = useState(initial?.domainKeywords?.join(', ') ?? '');
  const [tagIds, setTagIds] = useState(initial?.tagRuleIds ?? []);
  const [tagQuery, setTagQuery] = useState('');
  const title = initial ? tr("编辑分组规则") : tr("新增分组规则");
  const query = tagQuery.trim().toLowerCase();
  const filteredTags = tagRules
    .filter((tag) => ruleDisplayName(tag).toLowerCase().includes(query) || tag.urlPattern.toLowerCase().includes(query))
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
            <p>{tr("至少选择一个标签或填写一个域名关键词。")}</p>
          </div>
        </header>
        <fieldset className="tg-form">
          <label>
            {tr("分组名称")} <input placeholder={tr("例如：需求研发")} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            {tr("域名关键词（可选，逗号分隔）")} <input
              placeholder={tr("例如：figma.com, github.com, notion.so")}
              value={domains}
              onChange={(e) => setDomains(e.target.value)}
            />
          </label>
          <div className="sg-picker-block">
            <div className="sg-picker-head">
              <span className="sg-picker-label">{tr("关联标签（已选 {0} 个）", tagIds.length)}</span>
              <div className="sg-picker-search">
                <Search size={12} className="rule-search-icon" aria-hidden="true" />
                <input
                  type="text"
                  aria-label={tr("筛选标签")}
                  placeholder={tr("筛选标签…")}
                  value={tagQuery}
                  onChange={(e) => setTagQuery(e.target.value)}
                />
                {tagQuery && (
                  <button
                    type="button"
                    className="rule-search-clear"
                    aria-label={tr("清空标签筛选")}
                    onClick={() => setTagQuery('')}
                  >
                    <X size={11} />
                  </button>
                )}
              </div>
            </div>

            {tagRules.length === 0 ? (
              <span className="sg-empty-hint">
                {tr("请先在「自动标签规则」中添加规则，或直接填写上方域名关键词")} </span>
            ) : filteredTags.length === 0 ? (
              <span className="sg-empty-hint">{tr("没有匹配的标签")}</span>
            ) : (
              <div className="sg-tags-pool sg-tags-pool-scroll">
                {filteredTags.map((tagRule) => {
                  const selected = tagIds.includes(tagRule.id);
                  return (
                    <button
                      key={tagRule.id}
                      type="button"
                      className={`sg-tag-chip ${selected ? 'is-selected' : ''}`}
                      aria-pressed={selected}
                      onClick={() => setTagIds(selected ? tagIds.filter((id) => id !== tagRule.id) : [...tagIds, tagRule.id])}
                    >
                      {selected && <Check size={11} />}
                      <span>{ruleDisplayName(tagRule).trim() || tr("未命名标签")}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </fieldset>
      </div>
      <footer className="tg-footer">
        <button className="tg-secondary" onClick={close}>{tr("取消")}</button>
        <button
          className="tg-primary"
          disabled={!name.trim() || !hasCondition}
          onClick={() => save({
            ...initial,
            id: initial?.id ?? 'sg_' + crypto.randomUUID(),
            enabled: initial?.enabled ?? true,
            name: initial && name.trim() === ruleDisplayName(initial) ? initial.name : name.trim(),
            domainKeywords,
            tagRuleIds: tagIds,
          })}
        >
          {initial ? tr("保存修改") : tr("创建规则")}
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
        {tr("自定义分组规则")} </h2>

      <div className="opt-card opt-card-visible">
        {groups.length === 0 ? (
          <div className="rule-empty-state">
            <EmptyIllustration variant="noContent" size={108} />
            <p>{tr("还没有自定义分组，点下面建一个，把同类标签和网站归到一起。")}</p>
            <button type="button" className="btn-secondary" aria-haspopup="dialog" onClick={handleAdd}>
              <Plus size={14} />
              {tr("新增分组规则")} </button>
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
                      title={tr("编辑 {0}", ruleDisplayName(group))}
                      onClick={() => setEditor(group)}
                    >
                      <span className="sg-row-name">{ruleDisplayName(group).trim() || tr("未命名分组")}</span>
                      <span className="sg-row-count">
                        {selectedTags.length > 0 && tr("{0} 个标签", selectedTags.length)}
                        {selectedTags.length > 0 && domains.length > 0 && ' · '}
                        {domains.length > 0 && tr("{0} 个域名", domains.length)}
                        {selectedTags.length === 0 && domains.length === 0 && tr("未关联条件")}
                      </span>
                    </button>

                    <div className="sg-item-actions">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={group.enabled}
                        aria-label={tr("{0}分组规则", ruleDisplayName(group) || tr("新分组"))}
                        className={`apple-switch apple-switch-sm ${group.enabled ? 'on' : ''}`}
                        title={group.enabled ? tr("已启用") : tr("已停用")}
                        onClick={() => updateGroup({ ...group, enabled: !group.enabled })}
                      />
                      <button
                        type="button"
                        className="rule-edit-toggle"
                        aria-haspopup="dialog"
                        onClick={() => setEditor(group)}
                      >
                        <Pencil size={12} />
                        <span>{tr("编辑")}</span>
                      </button>
                      <button
                        type="button"
                        className="btn-danger-icon"
                        title={tr("删除分组规则")}
                        aria-label={tr("删除{0}规则", ruleDisplayName(group) || tr("分组"))}
                        onClick={() => onChange(groups.filter((g) => g.id !== group.id))}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>

                  <div className="sg-selected-summary">
                    {selectedTags.map((tagRule) => (
                      <span key={tagRule.id} className="tag-pill" data-tone={tagRule.tone}>
                        {ruleDisplayName(tagRule).trim() || tr("未命名标签")}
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
                        {tr("+ 选择关联标签或填写域名")} </button>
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
            {tr("新增分组规则")} </button>
          <button type="button" className="btn-secondary" onClick={() => onChange(DEFAULT_SMART_GROUP_RULES)}>
            <RotateCcw size={13} />
            {tr("恢复默认分组")} </button>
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

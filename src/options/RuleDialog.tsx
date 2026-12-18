import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Copy, PanelsTopLeft, Sparkles, X } from 'lucide-react';
import type { AppState, Settings, TabNode, TagRule, TagTone } from '../shared/types';
import { getTagHost, isTagHost } from '../shared/domainTagging';
import { hasTagRuleCondition } from '../shared/tagEngine';
import { TagIllustration } from './TagIllustration';
import { Address, Modal, PagePicker, Pattern } from './TagParts';
import {
  manualPattern,
  parseAddress,
  sameConditions,
  suggest,
  validatePattern,
  type Suggestion,
} from './tagSuggestions';
import { previewRule } from './tagPreview';

type Props = {
  initial: TagRule;
  ai: boolean;
  settings: Settings;
  tabs: TabNode[];
  workspaces: AppState['workspaces'];
  close: () => void;
  save: (rule: TagRule, before?: string) => void;
};

const ranges = { host: '整个域名', url: '指定网址', title: '页面标题', content: '页面内容', combined: '组合条件' };
type Range = keyof typeof ranges;

function ruleRange(rule: TagRule): Range {
  if (rule.matchMode === 'host') return 'host';
  if ([rule.urlPattern, rule.titlePattern, rule.domTextPattern || rule.domSelector].filter(Boolean).length > 1)
    return 'combined';
  if (rule.titlePattern) return 'title';
  if (rule.domTextPattern || rule.domSelector) return 'content';
  return 'url';
}

const tones: [TagTone, string][] = [
  ['deep', '醒目'],
  ['medium', '标准'],
  ['soft', '柔和'],
  ['subtle', '描边'],
];
const lines = (text: string) => [
  ...new Set(
    text
      .split(/\n/)
      .map((s) => s.trim())
      .filter(Boolean),
  ),
];

function ExampleField({
  value,
  onChange,
  negative = false,
}: {
  value: string;
  onChange: (s: string) => void;
  negative?: boolean;
}) {
  const items = lines(value);
  return (
    <>
      <textarea
        aria-label={negative ? '排除网址' : '示例网址'}
        rows={negative || items.length ? 2 : 3}
        value={value}
        spellCheck={false}
        placeholder={negative ? '不想匹配的网址，每行一个' : '粘贴一个或多个网址，每行一个'}
        onChange={(e) => onChange(e.target.value)}
      />
      {!!items.length && (
        <div className="tg-samples">
          {items.map((item, i) => {
            const u = parseAddress(item);
            return (
              <div key={item}>
                {u ? <Address url={u} negative={negative} /> : <span>第 {i + 1} 行网址无效</span>}
                <button
                  aria-label={'移除第' + (i + 1) + '行'}
                  onClick={() => onChange(items.filter((s) => s !== item).join('\n'))}
                >
                  <X size={13} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}

export function RuleDialog({ initial, ai, settings, tabs, workspaces, close, save }: Props) {
  const rules = settings.tagRules;
  const existing = rules.find((r) => r.id === initial.id);
  const [assist, setAssist] = useState(ai);
  const [range, setRange] = useState(() => ruleRange(initial));
  const [hostInput, setHostInput] = useState(initial.matchMode === 'host' ? initial.urlPattern : '');
  const [typed, setTyped] = useState(initial.matchMode === 'host' ? '' : initial.urlPattern);
  const [fields, setFields] = useState<TagRule>(() => initial.matchMode === 'host'
    ? { ...initial, matchMode: 'regex', urlPattern: '' } : initial);
  // Keep edits when switching ranges, but never save or preview a hidden condition.
  const draft = useMemo<TagRule>(() => {
    if (range === 'combined') return fields;
    const rule = { ...fields };
    if (range !== 'title') delete rule.titlePattern;
    if (range !== 'content') {
      delete rule.domSelector;
      delete rule.domTextPattern;
    }
    if (range !== 'url') {
      rule.urlPattern = '';
      rule.matchMode = 'regex';
      delete rule.description;
    }
    if (range === 'host') {
      const address = parseAddress(hostInput);
      rule.matchMode = 'host';
      rule.urlPattern = address ? getTagHost(address.href) ?? '' : isTagHost(hostInput.trim()) ? hostInput.trim() : '';
    }
    return rule;
  }, [fields, range, hostInput]);
  const [raw, setRaw] = useState('');
  const [negative, setNegative] = useState('');
  const [note, setNote] = useState('');
  const [more, setMore] = useState(false);
  const [pick, setPick] = useState(false);
  const [pendingUrls, setPendingUrls] = useState<string[]>([]);
  const pickerTrigger = useRef<HTMLButtonElement>(null);
  function collapsePicker() {
    setPick(false);
    requestAnimationFrame(() => pickerTrigger.current?.focus());
  }
  const [busy, setBusy] = useState(false);
  const [options, setOptions] = useState<Suggestion[]>([]);
  const [selected, select] = useState(0);
  const [notice, setNotice] = useState('');
  const [scope, setScope] = useState('all');
  const [promote, setPromote] = useState(!existing);
  const [copied, setCopied] = useState(false);
  const named = useRef(!!initial.name);
  const request = useRef<AbortController>();
  const [expanded, expand] = useState(true);
  const scroll = useRef<HTMLDivElement>(null);
  const noteField = useRef<HTMLTextAreaElement>(null);
  const matchCounts = useMemo(
    () =>
      options.map((s) => {
        const re = new RegExp(s.pattern, 'i');
        return tabs.filter((t) => re.test(t.url)).length;
      }),
    [options, tabs],
  );
  useEffect(() => () => request.current?.abort(), []);
  const examples = useMemo(
    () => ({
      include: lines(raw)
        .map(parseAddress)
        .filter((u) => u !== null),
      exclude: lines(negative)
        .map(parseAddress)
        .filter((u) => u !== null),
    }),
    [raw, negative],
  );
  const invalid =
    examples.include.length !== lines(raw).length || examples.exclude.length !== lines(negative).length;
  const tooMany = examples.include.length + examples.exclude.length > 30;
  const suggestion = options[selected];
  const patch = (fields: Partial<TagRule>) => setFields((prev) => ({ ...prev, ...fields }));
  function changePattern(input: string) {
    setTyped(input);
    const urlPattern = assist ? input : manualPattern(input);
    patch({ urlPattern, description: undefined, matchMode: 'regex' });
    setCopied(false);
  }
  function choose(s: Suggestion, index: number) {
    select(index);
    setRange(draft.titlePattern || draft.domTextPattern || draft.domSelector ? 'combined' : 'url');
    setTyped(s.pattern);
    setPromote(!existing);
    setCopied(false);
    setFields({
      ...draft,
      name: named.current ? draft.name : s.name,
      description: s.description,
      urlPattern: s.pattern,
      matchMode: 'template',
    });
  }
  function clear() {
    setOptions([]);
    select(0);
    setNotice('');
  }
  async function generate() {
    setBusy(true);
    setNotice('');
    const controller = new AbortController();
    request.current = controller;
    try {
      const prompt = (suggestion ? '继续调整这个范围：' + suggestion.description + '\n' : '') + note;
      const { suggestions, reason } = await suggest(settings, examples, prompt, controller.signal);
      if (controller.signal.aborted) return;
      const fresh = suggestions.filter(
        (s) => !rules.some((r) => r.id !== draft.id && sameConditions(r, { ...draft, matchMode: 'template', urlPattern: s.pattern })),
      );
      setOptions(fresh);
      if (!fresh.length) expand(true);
      setNotice(fresh.length ? reason : '没有新的可用规则，请检查正反例，或手动编辑已有规则。');
      if (fresh.length) {
        const idx = Math.max(
          0,
          fresh.findIndex((s) => s.pattern === draft.urlPattern),
        );
        choose(fresh[idx], idx);
        expand(false);
        requestAnimationFrame(() => scroll.current?.scrollTo(0, 0));
      }
    } catch {
      if (!controller.signal.aborted) setNotice('生成失败，请重试或手动编辑');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  const editing = !assist || !!suggestion;
  const fieldError = (['titlePattern', 'domTextPattern'] as const).some(
    (k) => draft[k]?.trim() && draft[k] !== initial[k] && validatePattern(draft[k]!),
  );
  function validationError() {
    if (range === 'host')
      return isTagHost(draft.urlPattern) && !draft.urlPattern.includes('*') ? '' : '请填写有效的域名或网址';
    if (assist && suggestion && !draft.urlPattern.trim()) return '请填写匹配表达式';
    if (fieldError) return '请检查标题或页面文字中的正则表达式';
    if (!hasTagRuleCondition(draft)) return '请至少填写一项匹配条件';
    if (draft.urlPattern && (draft.urlPattern !== existing?.urlPattern || suggestion))
      return validatePattern(draft.urlPattern, assist && suggestion ? examples : undefined);
    return '';
  }
  const error = validationError();
  const duplicate =
    existing && sameConditions(existing, draft)
      ? undefined
      : rules.find((r) => r.id !== draft.id && sameConditions(r, draft));
  const preview = useMemo(
    () => (!editing || error ? null : previewRule(rules, draft, tabs, assist ? examples.include : [], promote)),
    [rules, draft, tabs, examples, promote, editing, error, assist],
  );
  const rows = preview?.rows.filter(({ tab }) => scope === 'all' || (tab.workspaceId ?? 'none') === scope) ?? [];
  const show = assist && !suggestion;
  const canSave =
    !(assist && expanded && suggestion) && !busy && editing && !error && !duplicate && !!draft.name.trim();
  const title = assist
    ? existing
      ? '用 AI 优化规则'
      : '让 AI 帮你写规则'
    : existing
      ? '编辑标签规则'
      : '手动创建规则';
  const pickerButton = (
    <button ref={pickerTrigger} className="tg-link" onClick={() => setPick(true)}>
      <PanelsTopLeft size={15} />
      从已打开的网页选择{assist && pendingUrls.length > 0 && '（' + pendingUrls.length + '）'}
    </button>
  );
  if (pick) return (
    <Modal title="从已打开的网页选择" picking close={collapsePicker}>
      <PagePicker
        tabs={tabs}
        workspaces={workspaces}
        ungrouped={settings.ungroupedAppearance}
        single={!assist}
        selected={pendingUrls}
        select={setPendingUrls}
        onPick={(urls) => {
          if (assist) {
            setRaw([...new Set([...lines(raw), ...urls])].join('\n'));
            setPendingUrls([]);
            clear();
          } else {
            setHostInput(getTagHost(urls[0]) ?? '');
          }
          collapsePicker();
        }}
      />
    </Modal>
  );
  return (
    <Modal title={title} close={close}>
      <div className="tg-scroll" ref={scroll}>
        <header className={show ? 'tg-intro' : 'tg-compact'}>
          <TagIllustration
            mood={busy ? 'think' : notice && settings.deepseekApiKey ? 'error' : suggestion ? 'done' : 'look'}
          />
          <div>
            <h2>{busy ? '正在寻找共同点…' : assist && suggestion ? '选择匹配范围' : title}</h2>
            {show && <p>粘贴网址，看看它们有什么共同点。</p>}
          </div>
        </header>
        {assist && suggestion && !expanded && (
          <div className="tg-between">
            <button className="tg-link" disabled={busy} onClick={() => expand(true)}>
              修改示例与要求（{examples.include.length} 个网址
              {examples.exclude.length ? '，排除 ' + examples.exclude.length + ' 个' : ''}）
            </button>
            <button className="tg-link" disabled={busy} onClick={generate}>
              重新生成
            </button>
          </div>
        )}
        {assist && (!suggestion || expanded) && (
          <fieldset disabled={busy} className="tg-inputs">
            <ExampleField
              value={raw}
              onChange={(v) => {
                setRaw(v);
                clear();
              }}
            />
            <div className="tg-between">
              {pickerButton}
              <button aria-expanded={more} onClick={() => setMore(!more)}>
                {more ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                {more ? '收起要求' : '补充要求'}
              </button>
            </div>
            {more && (
              <>
                <textarea
                  ref={noteField}
                  aria-label="补充要求"
                  maxLength={600}
                  rows={2}
                  placeholder="例如，只匹配 Issue 详情，不要列表页"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
                <ExampleField
                  negative
                  value={negative}
                  onChange={(v) => {
                    setNegative(v);
                    clear();
                  }}
                />
              </>
            )}
            {existing && <p>正在优化「{initial.name}」。仅调整网址条件，保留名称、分组和页面条件。</p>}
            {tooMany ? (
              <p>每次最多使用 30 个示例和排除网址。</p>
            ) : !settings.deepseekApiKey?.trim() ? (
              <p>
                可直接使用本地建议，或
                <a href="#ai-organize" onClick={close}>
                  配置 AI
                </a>
              </p>
            ) : (
              <p>只向 AI 发送脱敏后的网址和补充要求。请勿填写私密信息。</p>
            )}
            <button
              className={suggestion ? 'tg-secondary' : 'tg-primary tg-generate'}
              disabled={!examples.include.length || invalid || tooMany || busy}
              onClick={generate}
            >
              <Sparkles size={16} />
              {busy ? '正在生成…' : suggestion ? (more && note ? '按要求调整' : '重新生成') : '生成匹配建议'}
            </button>
          </fieldset>
        )}
        {assist && expanded && suggestion && (
          <button className="tg-link" disabled={busy} onClick={() => expand(false)}>
            返回当前建议
          </button>
        )}
        {assist && notice && (
          <p role="status" className="tg-notice">
            {notice}
          </p>
        )}
        {assist && suggestion && !expanded && (
          <div className="tg-suggestions">
            {options.map((s, i) => (
              <button key={s.pattern} aria-pressed={selected === i} onClick={() => choose(s, i)} disabled={busy}>
                <span className="tg-radio">{selected === i && <Check size={12} />}</span>
                <span>
                  {s.description}
                  {!i && <small>推荐</small>}
                  {s.local && <small>本地建议</small>}
                  <Pattern rule={{ ...draft, id: '', urlPattern: s.pattern }} />
                </span>
                <span className="tg-match-count">{matchCounts[i]} 个网页</span>
              </button>
            ))}
            <button
              className="tg-link"
              onClick={() => {
                expand(true);
                setMore(true);
                requestAnimationFrame(() => noteField.current?.focus());
              }}
            >
              调整这条建议
            </button>
          </div>
        )}
        {editing && !(assist && expanded) && (
          <fieldset disabled={busy} className="tg-form">
            <label>
              标签名称
              <input
                placeholder="例如，设计稿"
                maxLength={80}
                value={draft.name}
                onChange={(e) => {
                  named.current = !!e.target.value.trim();
                  patch({ name: e.target.value });
                }}
              />
            </label>
            {!assist && (
              <div className="tg-tones">
                {tones.map(([tone, hint]) => (
                  <button
                    key={tone}
                    className={'tone-option-card' + (tone === draft.tone ? ' selected' : '')}
                    onClick={() => patch({ tone })}
                  >
                    <span className="tag-pill" data-tone={tone}>
                      {draft.name || '标签'}
                    </span>
                    <small>{hint}</small>
                  </button>
                ))}
              </div>
            )}
            {assist ? (
              <details>
                <summary>查看或修改匹配表达式</summary>
                <textarea
                  spellCheck={false}
                  rows={3}
                  aria-label="匹配表达式"
                  value={draft.urlPattern}
                  onChange={(e) => changePattern(e.target.value)}
                />
                <button
                  className="tg-link"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(draft.urlPattern);
                      setCopied(true);
                    } catch {
                      setNotice('无法复制，请选中表达式手动复制');
                    }
                  }}
                >
                  <Copy size={14} />
                  {copied ? '已复制' : '复制表达式'}
                </button>
              </details>
            ) : (
              <>
                <div className="tg-range" role="group" aria-label="匹配范围">
                  {(Object.keys(ranges) as Range[]).map((value) => (
                    <button key={value} aria-pressed={range === value} onClick={() => {
                      setRange(value);
                    }}>
                      {ranges[value]}
                    </button>
                  ))}
                </div>
                {range === 'host' && (
                  <div className="tg-host">
                    <div className="tg-between">
                      <label htmlFor="tg-host-input">域名或网址</label>
                      {pickerButton}
                    </div>
                    <input id="tg-host-input" spellCheck={false} value={hostInput}
                      placeholder="例如 docs.example.com" onChange={(e) => setHostInput(e.target.value)} />
                    <p>{draft.urlPattern ? '匹配 ' + draft.urlPattern + ' 下的所有页面' : '自动提取域名'}，不含子域名。</p>
                  </div>
                )}
                {range === 'combined' && <p>只匹配同时满足所有已填条件的页面。</p>}
                {(range === 'url' || range === 'combined') && (
                  <>
                    <label>
                      匹配网址或正则表达式
                      <input
                        spellCheck={false}
                        value={typed}
                        placeholder="例如 figma.com 或 github.com/pulls"
                        onChange={(e) => changePattern(e.target.value)}
                      />
                    </label>
                    {typed !== draft.urlPattern && <Pattern rule={draft} />}
                  </>
                )}
                {(range === 'title' || range === 'combined') && (
                  <label>
                    标题关键词或正则
                    <input value={draft.titlePattern ?? ''}
                      onChange={(e) => patch({ titlePattern: e.target.value, description: undefined })} />
                  </label>
                )}
                {(range === 'content' || range === 'combined') && (
                  <>
                    <label>
                      页面文字关键词或正则
                      <input value={draft.domTextPattern ?? ''}
                        onChange={(e) => patch({ domTextPattern: e.target.value, description: undefined })} />
                    </label>
                    <label>
                      CSS 选择器（留空时查找全文）
                      <input value={draft.domSelector ?? ''} onChange={(e) => patch({ domSelector: e.target.value })} />
                    </label>
                  </>
                )}
              </>
            )}
            <div className="tg-between tg-protection">
              <span>清扫时保护这些网页</span>
              <button role="switch" aria-label="清扫时保护这些网页" aria-checked={!!draft.protectFromCleanup}
                className={'apple-switch apple-switch-sm' + (draft.protectFromCleanup ? ' on' : '')}
                onClick={() => patch({ protectFromCleanup: !draft.protectFromCleanup })} />
            </div>
            {error && (range === 'host' ? hostInput : draft.urlPattern || draft.name) && <p role="alert">{error}</p>}
            {duplicate && <p role="alert">与「{duplicate.name}」条件重复，请调整范围。</p>}
            {assist && suggestion?.pattern !== draft.urlPattern && (
              <p>已手动修改表达式，预览以修改后的内容为准。</p>
            )}
            {preview && (draft.urlPattern.endsWith('(?:[/?#]|$)') || /^\^?\.\*/.test(draft.urlPattern)) && (
              <p>这个范围会包含子页面，请核对是否过宽。</p>
            )}
            {preview?.conflict && (
              <label className="tg-rank">
                <input type="checkbox" checked={promote} onChange={(e) => setPromote(e.target.checked)} />
                放在「{preview.conflict.name}」前，避免被优先匹配
              </label>
            )}
            {preview && (
              <details className="tg-preview">
                <summary>
                  匹配 {rows.length} 个网页 · {rows.filter((r) => !r.reason).length} 个预计生效
                </summary>
                <select aria-label="预览范围" value={scope} onChange={(e) => setScope(e.target.value)}>
                  <option value="all">所有工作区</option>
                  <option value="none">未分组</option>
                  {workspaces.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
                <div className="tg-pages">
                  {rows.map(({ tab, reason }) => (
                    <div key={tab.tabId}>
                      <span>
                        {reason || '✓ 生效'} · {tab.title}
                        <Address url={new URL(tab.url)} />
                      </span>
                    </div>
                  ))}
                </div>
                {draft.domTextPattern && <p>页面文字需要在保存后重新核对。</p>}
              </details>
            )}
          </fieldset>
        )}
      </div>
      <footer className="tg-footer">
        <button className="tg-link" disabled={busy} onClick={() => { clear(); setAssist(!assist); }}>
          {assist ? (existing ? '手动编辑' : '手动创建') : '使用 AI 生成'}
        </button>
        {editing && (
          <>
            <button className="tg-secondary" onClick={close}>
              取消
            </button>
            <button
              className="tg-primary"
              disabled={!canSave}
              onClick={() => {
                if (existing && assist) setAssist(false);
                else save({ ...draft, name: draft.name.trim() }, preview?.before);
              }}
            >
              {existing ? (assist ? '采用并检查' : '保存修改') : '创建规则'}
            </button>
          </>
        )}
      </footer>
    </Modal>
  );
}

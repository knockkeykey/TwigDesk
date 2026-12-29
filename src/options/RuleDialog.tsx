import { tr } from '../shared/i18n';
import { trackUiEvent } from '../shared/analytics';
import { AiSetup } from '../shared/aiSetup';
import { aiProviderFor } from '../shared/aiProvider';
import { AiKeyDialog } from '../shared/AiKeyDialog';
import { isAiConfigured } from '../shared/aiClient';
import { fetchAppState } from '../shared/runtime';
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Copy, PanelsTopLeft, Sparkles, X } from 'lucide-react';
import type { AppState, Settings, TabNode, TagRule, TagTone } from '../shared/types';
import { getTagHost, isTagHost } from '../shared/domainTagging';
import { hasTagRuleCondition, ruleDisplayName } from '../shared/tagEngine';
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
import { matchingPages, previewRule } from './tagPreview';

type Props = {
  active: boolean;
  initial: TagRule;
  ai: boolean;
  settings: Settings;
  tabs: TabNode[];
  workspaces: AppState['workspaces'];
  close: () => void;
  save: (rule: TagRule, before?: string) => void;
};

const ranges = { get host() { return tr("整个域名"); }, get url() { return tr("指定网址"); }, get title() { return tr("页面标题"); }, get content() { return tr("页面内容"); }, get combined() { return tr("组合条件"); } };
type Range = keyof typeof ranges;

function ruleRange(rule: TagRule): Range {
  if (rule.matchMode === 'host') return 'host';
  if ([rule.urlPattern, rule.titlePattern, rule.domTextPattern || rule.domSelector].filter(Boolean).length > 1)
    return 'combined';
  if (rule.titlePattern) return 'title';
  if (rule.domTextPattern || rule.domSelector) return 'content';
  return 'url';
}

const tones = (): [TagTone, string][] => [
  ['deep', tr("醒目")],
  ['medium', tr("标准")],
  ['soft', tr("柔和")],
  ['subtle', tr("描边")],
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
        aria-label={negative ? tr("排除网址") : tr("示例网址")}
        rows={negative || items.length ? 2 : 3}
        value={value}
        spellCheck={false}
        placeholder={negative ? tr("不给这些网页打标签，每行一个") : tr("粘贴一个或多个网址，每行一个")}
        onChange={(e) => onChange(e.target.value)}
      />
      {!!items.length && (
        <div className="tg-samples">
          {items.map((item, i) => {
            const u = parseAddress(item);
            return (
              <div key={item}>
                {u ? <Address url={u} negative={negative} /> : <span>{tr("第 {0} 行网址无效", i + 1)}</span>}
                <button
                  aria-label={tr("移除第") + (i + 1) + tr("行")}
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

export function RuleDialog({ active, initial, ai, settings, tabs, workspaces, close, save }: Props) {
  const rules = settings.tagRules;
  const existing = rules.find((r) => r.id === initial.id);
  const aiDisabled = settings.aiEnabled === false;
  const hasKey = isAiConfigured(settings);
  const setup = useContext(AiSetup);
  const [resume, setResume] = useState(false);
  const [keyPrompt, setKeyPrompt] = useState(ai && !hasKey && !aiDisabled);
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
  const [inspected, inspect] = useState<number | null>(null);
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
    () => options.map((s) => matchingPages({
      ...initial, matchMode: 'template', urlPattern: s.pattern, titlePattern: draft.titlePattern,
    }, tabs).length),
    [options, tabs, initial, draft.titlePattern],
  );
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (!aiDisabled) return;
    request.current?.abort();
    setBusy(false);
    setKeyPrompt(false);
    setResume(false);
  }, [aiDisabled]);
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
  const hosts = [...new Set(examples.include.map((u) => u.host))];
  const custom = assist && suggestion && suggestion.pattern !== draft.urlPattern;
  const mixed = options.some((s) => s.local && !s.exact) && options.some((s) => !s.local);
  const patch = (fields: Partial<TagRule>) => setFields((prev) => ({ ...prev, ...fields }));
  function changePattern(input: string) {
    setTyped(input);
    const urlPattern = assist ? input : manualPattern(input);
    patch({ urlPattern, description: undefined, matchMode: 'regex' });
    setCopied(false);
  }
  function choose(s: Suggestion, index: number) {
    select(index);
    inspect(null);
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
    inspect(null);
    select(0);
    setNotice('');
  }
  async function generate() {
    setBusy(true);
    setNotice('');
    const controller = new AbortController();
    request.current = controller;
    try {
      const prompt = (suggestion ? tr("继续调整这个范围：") + suggestion.description + '\n' : '') + note;
      // Another settings tab can switch off AI while this editor is open.
      const latest = hasKey ? (await fetchAppState()).settings : settings;
      if (controller.signal.aborted) return;
      const { suggestions, reason } = await suggest(latest, examples, prompt, controller.signal);
      if (controller.signal.aborted) return;
      const fresh = suggestions.filter(
        (s) => !rules.some((r) => r.id !== draft.id && sameConditions(r, { ...draft, matchMode: 'template', urlPattern: s.pattern })),
      );
      const local = fresh.some(s => s.local);
      const ai = fresh.some(s => !s.local);
      trackUiEvent('tag_rule_suggestions', { result: ai ? local ? 'mixed' : 'ai' : local ? 'local' : 'empty' });
      setOptions(fresh);
      if (!fresh.length) expand(true);
      setNotice(fresh.length ? reason : tr("没有新的可用规则，请检查示例和排除的网址，或手动编辑已有规则。"));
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
      if (!controller.signal.aborted) {
        trackUiEvent('tag_rule_suggestions', { result: 'failed' });
        setNotice(tr("生成失败，请重试或手动编辑"));
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  const canGenerate = examples.include.length > 0 && !invalid && !tooMany;
  const configure = () => {
    setKeyPrompt(false);
    setup({ label: canGenerate ? tr("返回标签规则并根据示例生成建议") : tr("返回标签规则编辑器"), resume: () => {
      setAssist(true);
      setResume(true);
      location.hash = 'auto-tags';
    } });
  };
  useEffect(() => {
    if (!active || !resume) return;
    setResume(false);
    trackUiEvent('ai_setup', { feature: 'tagRules', action: hasKey ? 'resumed' : 'blocked' });
    if (hasKey && canGenerate) void generate();
  }, [active, resume, hasKey]);
  const editing = !assist || !!suggestion;
  const fieldError = (['titlePattern', 'domTextPattern'] as const).some(
    (k) => draft[k]?.trim() && draft[k] !== initial[k] && validatePattern(draft[k]!),
  );
  function validationError() {
    if (range === 'host')
      return isTagHost(draft.urlPattern) && !draft.urlPattern.includes('*') ? '' : tr("请填写有效的域名或网址");
    if (assist && suggestion && !draft.urlPattern.trim()) return tr("请填写匹配表达式");
    if (fieldError) return tr("请检查标题或页面文字中的正则表达式");
    if (!hasTagRuleCondition(draft)) return tr("请至少填写一项匹配条件");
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
  // Looking at another scope must not change the draft, priority or workspace filter.
  const inspectedRows = useMemo(() => {
    if (inspected === null || !options[inspected]) return [];
    if (inspected === selected && !custom && preview) return preview.rows;
    const rule: TagRule = { ...draft, matchMode: 'template', urlPattern: options[inspected].pattern };
    return previewRule(rules, rule, tabs, examples.include, !existing).rows;
  }, [inspected, selected, custom, preview, options, draft, rules, tabs, examples, existing]);
  const rows = preview?.rows.filter(({ tab }) => scope === 'all' || (tab.workspaceId ?? 'none') === scope) ?? [];
  const show = assist && !suggestion;
  const canSave =
    !(assist && expanded && suggestion) && !busy && editing && !error && !duplicate && !!draft.name.trim();
  // Keep the draft mounted when the user visits the key field in another settings category.
  if (!active) return null;
  if (keyPrompt && !aiDisabled) return (
    <AiKeyDialog provider={aiProviderFor(settings)} feature={'标签规则'} configure={configure} close={assist ? close : () => setKeyPrompt(false)}
      local={() => { clear(); setAssist(true); setKeyPrompt(false); }} />
  );
  const title = !assist ? (existing ? tr("编辑标签规则") : tr("手动创建规则"))
    : !hasKey ? tr("根据网址生成规则") : existing ? tr("用 AI 优化规则") : tr("让 AI 帮你写规则");
  const pickerButton = (
    <button ref={pickerTrigger} className="tg-link" onClick={() => setPick(true)}>
      <PanelsTopLeft size={15} />
      {tr("从已打开的网页选择")}{assist && pendingUrls.length > 0 && '（' + pendingUrls.length + '）'}
    </button>
  );
  function scopeOption(s: Suggestion, i: number) {
    const active = !custom && selected === i;
    const open = inspected === i && matchCounts[i] > 0;
    return (
      <div key={s.pattern} className="tg-scope">
        <div className="tg-scope-row">
          <button aria-pressed={active} onClick={() => choose(s, i)} disabled={busy}>
            <span className="tg-radio">{active && <Check size={12} />}</span>
            <span>
              <strong>{s.description}</strong>
              {mixed && !s.local && <small>{tr("AI 建议")}</small>}
              <span className="tg-scope-detail">{s.detail}</span>
            </span>
          </button>
          {matchCounts.some(Boolean) && (
            <button
              className="tg-match-count"
              disabled={busy || !matchCounts[i]}
              aria-expanded={open}
              aria-label={s.description + '，' + (open ? tr("收起") : tr("查看")) + tr("符合的 ") + matchCounts[i] + tr(" 个网页")}
              onClick={() => inspect(open ? null : i)}
            >
              <span><span>{tr("当前符合")} </span>{matchCounts[i]} {tr("页")}</span>
              {matchCounts[i] > 0 && (open ? <ChevronUp size={14} /> : <ChevronDown size={14} />)}
            </button>
          )}
        </div>
        {open && (
          <div className="tg-matches" role="region" aria-label={s.description + tr("的网页")}>
            {inspectedRows.map(({ tab, reason }) => (
              <div className="tg-match" key={tab.tabId}>
                <div>
                  <div title={tab.title}>{tab.title || tr("无标题网页")}</div>
                  <div title={tab.url}>{tab.url}</div>
                </div>
                <div>
                  <div>{reason === tr("手动标签") ? tr("保留手动标签") : reason || tr("预计生效")}</div>
                  <div>{workspaces.find((w) => w.id === tab.workspaceId)?.name || settings.ungroupedAppearance?.name || tr("未分组")}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }
  if (pick) return (
    <Modal title={tr("从已打开的网页选择")} picking close={collapsePicker}>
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
            mood={busy ? 'think' : notice && hasKey ? 'error' : suggestion ? 'done' : 'look'}
          />
          <div>
            <h2>{busy ? tr("正在寻找共同点…") : assist && suggestion && !expanded ? tr("给哪些网页自动打标签？") : title}</h2>
            {show && <p>{tr("粘贴想打标签的网址。多给几个例子，范围会更准确。")}</p>}
            {assist && suggestion && !expanded && <p>{hosts.join('、')}</p>}
          </div>
        </header>
        {assist && suggestion && !expanded && (
          <div className="tg-between">
            <button className="tg-link" disabled={busy} onClick={() => expand(true)}>{tr("修改示例与要求（{0} 个网址 {1}）", examples.include.length, examples.exclude.length ? tr("，排除 {0} 个", examples.exclude.length) : '')}</button>
            <button className="tg-link" disabled={busy} onClick={generate}>
              {tr("重新生成")} </button>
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
                {aiDisabled ? tr("排除网址") : more ? tr("收起要求") : tr("补充要求")}
              </button>
            </div>
            {more && (
              <>
                {!aiDisabled && <textarea
                  ref={noteField}
                  aria-label={tr("补充要求")}
                  maxLength={600}
                  rows={2}
                  placeholder={tr("例如，只给商品详情页打标签，跳过商品列表")}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />}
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
            {existing && <p>{tr("正在优化「{0}」。仅调整网址条件，保留名称、分组和页面条件。", ruleDisplayName(initial))}</p>}
            {tooMany ? (
              <p>{tr("每次最多使用 30 个示例和排除网址。")}</p>
            ) : aiDisabled ? (
              <p>{tr("AI 总开关已关闭")} · {tr("本地模式只参考网址。")}</p>
            ) : !hasKey ? (
              <p>
                {tr("本地模式只参考网址。")} <a href="#ai-organize" onClick={e => { e.preventDefault(); configure(); }}>
                  {canGenerate ? tr("配置 AI 并生成建议") : tr("配置 AI")}
                </a>
              </p>
            ) : (
              <p>{tr("只向 AI 发送脱敏后的网址和补充要求。请勿填写私密信息。")}</p>
            )}
            <button
              className={suggestion ? 'tg-secondary' : 'tg-primary tg-generate'}
              disabled={!canGenerate || busy}
              onClick={generate}
            >
              <Sparkles size={16} />
              {busy ? tr("正在生成…") : suggestion ? (more && note ? tr("按要求调整") : tr("重新生成")) : tr("看看可以给哪些网页打标签")}
            </button>
          </fieldset>
        )}
        {assist && expanded && suggestion && (
          <button className="tg-link" disabled={busy} onClick={() => expand(false)}>
            {tr("返回当前建议")} </button>
        )}
        {assist && notice && (
          <p role="status" className="tg-notice">
            {notice}
          </p>
        )}
        {assist && suggestion && !expanded && (
          <div className="tg-suggestions">
            {options.map((s, i) => (!s.exact || options.length === 1) && scopeOption(s, i))}
            {options.length > 1 && options.some((s) => s.exact) && (
              <details className="tg-exact" open={suggestion.exact}>
                <summary>{suggestion.exact && !custom ? tr("已选中完整网址") : tr("更多选项")}</summary>
                {options.map((s, i) => s.exact && scopeOption(s, i))}
              </details>
            )}
            {custom && <p>{tr("已改用自定义网址规则。选择上面的选项会替换你的修改。")}</p>}
            <button
              className="tg-link"
              onClick={() => {
                expand(true);
                setMore(true);
                requestAnimationFrame(() => noteField.current?.focus());
              }}
            >
              {aiDisabled ? tr("排除网址") : tr("补充要求或排除网址")} </button>
          </div>
        )}
        {editing && !(assist && expanded) && (
          <fieldset disabled={busy} className="tg-form">
            <label>
              {tr("标签名称")} <input
                placeholder={tr("例如，设计稿")}
                maxLength={80}
                value={ruleDisplayName(draft)}
                onChange={(e) => {
                  named.current = !!e.target.value.trim();
                  patch({ name: e.target.value });
                }}
              />
            </label>
            {!assist && (
              <div className="tg-tones">
                {tones().map(([tone, hint]) => (
                  <button
                    key={tone}
                    className={'tone-option-card' + (tone === draft.tone ? ' selected' : '')}
                    onClick={() => patch({ tone })}
                  >
                    <span className="tag-pill" data-tone={tone}>
                      {ruleDisplayName(draft) || tr("标签")}
                    </span>
                    <small>{hint}</small>
                  </button>
                ))}
              </div>
            )}
            {assist ? (
              <details>
                <summary>{tr("高级设置 · 查看或修改网址规则")}</summary>
                <Pattern rule={draft} />
                <textarea
                  spellCheck={false}
                  rows={3}
                  aria-label={tr("匹配表达式")}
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
                      setNotice(tr("无法复制，请选中表达式手动复制"));
                    }
                  }}
                >
                  <Copy size={14} />
                  {copied ? tr("已复制") : tr("复制表达式")}
                </button>
              </details>
            ) : (
              <>
                <div className="tg-range" role="group" aria-label={tr("匹配范围")}>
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
                      <label htmlFor="tg-host-input">{tr("域名或网址")}</label>
                      {pickerButton}
                    </div>
                    <input id="tg-host-input" spellCheck={false} value={hostInput}
                      placeholder={tr("例如 docs.example.com")} onChange={(e) => setHostInput(e.target.value)} />
                    <p>{tr("{0}，不含子域名。", draft.urlPattern ? tr("匹配 ") + draft.urlPattern + tr(" 下的所有页面") : tr("自动提取域名"))}</p>
                  </div>
                )}
                {range === 'combined' && <p>{tr("只匹配同时满足所有已填条件的页面。")}</p>}
                {(range === 'url' || range === 'combined') && (
                  <>
                    <label>
                      {tr("匹配网址或正则表达式")} <input
                        spellCheck={false}
                        value={typed}
                        placeholder={tr("例如 figma.com 或 github.com/pulls")}
                        onChange={(e) => changePattern(e.target.value)}
                      />
                    </label>
                    {typed !== draft.urlPattern && <Pattern rule={draft} />}
                  </>
                )}
                {(range === 'title' || range === 'combined') && (
                  <label>
                    {tr("标题关键词或正则")} <input value={draft.titlePattern ?? ''}
                      onChange={(e) => patch({ titlePattern: e.target.value, description: undefined })} />
                  </label>
                )}
                {(range === 'content' || range === 'combined') && (
                  <>
                    <label>
                      {tr("页面文字关键词或正则")} <input value={draft.domTextPattern ?? ''}
                        onChange={(e) => patch({ domTextPattern: e.target.value, description: undefined })} />
                    </label>
                    <label>
                      {tr("CSS 选择器（留空时查找全文）")} <input value={draft.domSelector ?? ''} onChange={(e) => patch({ domSelector: e.target.value })} />
                    </label>
                  </>
                )}
              </>
            )}
            <div className="tg-between tg-protection">
              <span>{tr("清扫时保护这些网页")}</span>
              <button role="switch" aria-label={tr("清扫时保护这些网页")} aria-checked={!!draft.protectFromCleanup}
                className={'apple-switch apple-switch-sm' + (draft.protectFromCleanup ? ' on' : '')}
                onClick={() => patch({ protectFromCleanup: !draft.protectFromCleanup })} />
            </div>
            {error && (range === 'host' ? hostInput : draft.urlPattern || draft.name) && <p role="alert">{error}</p>}
            {duplicate && <p role="alert">{tr("与「{0}」条件重复，请调整范围。", ruleDisplayName(duplicate))}</p>}
            {preview && (!assist || custom) && (draft.urlPattern.endsWith('(?:[/?#]|$)') || /^\^?\.\*/.test(draft.urlPattern)) && (
              <p>{tr("这个范围会包含子页面，请核对是否过宽。")}</p>
            )}
            {preview?.conflict && (
              <label className="tg-rank">
                <input type="checkbox" checked={promote} onChange={(e) => setPromote(e.target.checked)} />
                {tr("放在「")}{ruleDisplayName(preview.conflict)}{tr("」前，避免被优先匹配")} </label>
            )}
            {preview && (!assist || custom) && (
              <details className="tg-preview">
                <summary>
                  {tr("匹配")} {rows.length} {tr("个网页 ·")} {rows.filter((r) => !r.reason).length} {tr("个预计生效")} </summary>
                <select aria-label={tr("预览范围")} value={scope} onChange={(e) => setScope(e.target.value)}>
                  <option value="all">{tr("所有工作区")}</option>
                  <option value="none">{tr("未分组")}</option>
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
                        {reason || tr("✓ 生效")} · {tab.title}
                        <Address url={new URL(tab.url)} />
                      </span>
                    </div>
                  ))}
                </div>
                {draft.domTextPattern && <p>{tr("页面文字需要在保存后重新核对。")}</p>}
              </details>
            )}
          </fieldset>
        )}
      </div>
      <footer className="tg-footer">
        <button className="tg-link" disabled={busy} onClick={() => {
          if (!assist && !hasKey && !aiDisabled) { setKeyPrompt(true); return; }
          clear();
          setAssist(!assist);
        }}>
          {assist ? (existing ? tr("手动编辑") : tr("手动创建")) : aiDisabled ? tr("根据网址生成规则") : tr("使用 AI 生成")}
        </button>
        {editing && (
          <>
            <button className="tg-secondary" onClick={close}>
              {tr("取消")} </button>
            <button
              className="tg-primary"
              disabled={!canSave}
              onClick={() => {
                if (existing && assist) setAssist(false);
                else {
                  const via = !suggestion || suggestion.pattern !== draft.urlPattern ? 'manual' : suggestion.local ? 'local' : 'ai';
                  trackUiEvent('tag_rule_submitted', { via, editing: !!existing });
                  save({ ...draft, name: draft.name.trim() }, preview?.before);
                }
              }}
            >
              {existing ? (assist ? tr("采用并检查") : tr("保存修改")) : tr("创建规则")}
            </button>
          </>
        )}
      </footer>
    </Modal>
  );
}

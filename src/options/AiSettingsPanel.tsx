import { language, tr } from '../shared/i18n';
import { trackUiEvent } from '../shared/analytics';
import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  BookOpen,
  Bot,
  Check,
  CheckCircle2,
  Cpu,
  Database,
  ExternalLink,
  Eye,
  EyeOff,
  FolderClosed,
  FolderOutput,
  Heading1,
  KeyRound,
  Link2,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import {
  AI_PROVIDER_PRESETS,
  resolveAiConfig,
} from '../shared/aiClient';
import { recommendedAiProvider } from '../shared/aiProvider';
import { AI_USAGE_FEATURES, AI_USAGE_FEATURE_LABELS, createEmptyAiUsage } from '../shared/aiUsage';
import type { useAiSetup } from '../shared/aiSetup';
import { sendMessage } from '../shared/runtime';
import type { AiProviderPreset, AiUsageSnapshot, Settings } from '../shared/types';
import { ExcludedSitesEditor } from './ExcludedSitesEditor';
import { SettingRowLead } from './SettingsParts';

export type AiSubTab = 'core' | 'privacy' | 'titles';

interface AiSettingsPanelProps {
  settings: Settings;
  provider: AiProviderPreset;
  apiKey: string;
  setup: ReturnType<typeof useAiSetup>;
  activeSubTab: AiSubTab;
  aiTitlesEnabled: boolean;
  onToggleAiTitles: () => void;
  onOpenAiTitles: () => void;
  highlightAiSection: boolean;
  showKey: boolean;
  setShowKey: React.Dispatch<React.SetStateAction<boolean>>;
  testing: boolean;
  testResult: { ok: boolean; text: string; models?: string[] } | null;
  onClearTestResult: () => void;
  onTestConnection: () => void;
  onChangeSettings: (next: Settings) => void;
  onFlashStatus: (text: string) => void;
}

export const AiSettingsPanel: React.FC<AiSettingsPanelProps> = ({
  settings,
  provider,
  apiKey,
  setup,
  activeSubTab,
  aiTitlesEnabled,
  onToggleAiTitles,
  onOpenAiTitles,
  highlightAiSection,
  showKey,
  setShowKey,
  testing,
  testResult,
  onClearTestResult,
  onTestConnection,
  onChangeSettings,
  onFlashStatus,
}) => {
  const recommended = recommendedAiProvider();
  const providers: AiProviderPreset[] = [recommended, recommended === 'deepseek' ? 'openai' : 'deepseek', 'ollama', 'custom'];
  const fixedProvider = { aiProvider: provider, aiProviderAuto: false };
  const preset = AI_PROVIDER_PRESETS[provider];
  const resolved = resolveAiConfig({ ...settings, ...fixedProvider, deepseekApiKey: apiKey });
  const [usage, setUsage] = useState<AiUsageSnapshot>(() => createEmptyAiUsage());
  const [usageLoading, setUsageLoading] = useState(false);

  const loadUsage = async () => {
    setUsageLoading(true);
    try {
      const res = await sendMessage<{ ok: boolean; usage?: AiUsageSnapshot }>({ type: 'GET_AI_USAGE' });
      if (res?.ok && res.usage) setUsage(res.usage);
    } catch {
      // ignore in static/demo mode
    } finally {
      setUsageLoading(false);
    }
  };

  useEffect(() => {
    void loadUsage();
  }, []);

  const handleSelectProvider = (nextProvider: AiProviderPreset) => {
    if (nextProvider === provider && !settings.aiProviderAuto) return;
    if (nextProvider !== provider) setup.setDraft(undefined);
    onClearTestResult();
    const nextPreset = AI_PROVIDER_PRESETS[nextProvider];
    onChangeSettings({
      ...settings,
      aiProvider: nextProvider,
      aiProviderAuto: false,
      aiBaseUrl: nextPreset.defaultBaseUrl,
      aiModel: nextPreset.defaultModel,
    });
  };

  useEffect(() => {
    if (!resolved.enabled) {
      if (setup.pending) setup.end();
      onClearTestResult();
    }
  }, [resolved.enabled, setup.pending]);

  const canTest = resolved.enabled && Boolean(resolved.baseUrl && resolved.model && (!resolved.requiresApiKey || apiKey.trim()));

  const toggleSetting = (key: keyof Pick<
    Settings,
    'organizeUseAi' | 'organizeMoveToWorkspaces' | 'aiOrganizeVirtualFolder' | 'cleanupUseAi' | 'aiAutoNameVirtualTab' | 'aiSemanticSearch'
  >) => {
    onChangeSettings({ ...settings, [key]: !settings[key] });
  };

  return (
    <>
      <div className="opt-subtab-panel" hidden={activeSubTab !== 'core'}>
      {/* 1. Unified AI Client / Provider Config */}
      <section className="opt-section" id="ai-organize">
        <h2 className="opt-section-title-lg">
          <Bot size={16} aria-hidden="true" />
          {tr("AI 模型与连接")} </h2>

        <div className={`opt-card ${highlightAiSection ? 'is-highlighted' : ''}`}>
          <div className="opt-row opt-row-block">
            <SettingRowLead
              icon={<Cpu size={17} />}
              tint="indigo"
              title={tr("AI 服务预设")}
              description={tr("统一服务于全部 AI 功能。支持 DeepSeek、OpenAI 兼容接口以及本机 Ollama（数据不出本机）。")}
            />
            <div className="ai-provider-grid" role="radiogroup" aria-label={tr("AI 服务提供商")}>
              {providers.map((id) => {
                const info = AI_PROVIDER_PRESETS[id];
                const selected = provider === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    disabled={testing}
                    aria-checked={selected}
                    className={`ai-provider-chip ${selected ? 'is-selected' : ''}`}
                    onClick={() => handleSelectProvider(id)}
                  >
                    <span className="ai-provider-chip-head">
                      <strong>{info.label}</strong>
                      {id === recommended && <span className="ai-provider-badge">{tr("默认推荐")}</span>}
                      {selected && <Check size={13} aria-hidden="true" />}
                    </span>
                    <span className="ai-provider-chip-desc">{info.description}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="opt-row opt-row-stack-mobile">
            <SettingRowLead
              icon={<Link2 size={17} />}
              tint="blue"
              title={tr("接口地址（Base URL）")}
              description={
                provider === 'ollama'
                  ? tr("本地 Ollama 默认使用 http://localhost:11434/v1，请求直连本机。")
                  : tr("OpenAI 兼容协议根地址，扩展会自动拼接 /chat/completions 与 /models。")
              }
            />
            <input
              id="ai-base-url"
              type="url"
              className="ai-field-input"
              aria-label={tr("AI 接口地址")}
              placeholder={preset.placeholderBaseUrl}
              spellCheck={false}
              value={settings.aiBaseUrl ?? preset.defaultBaseUrl}
              onChange={(e) => {
                onClearTestResult();
                onChangeSettings({ ...settings, ...fixedProvider, aiBaseUrl: e.target.value });
              }}
            />
          </div>

          <div className="opt-row opt-row-stack-mobile">
            <SettingRowLead
              icon={<Sparkles size={17} />}
              tint="purple"
              title={tr("模型名称")}
              description={tr("当前将使用：{0}。", resolved.displayName || tr("未配置"))}
            />
            <div className="ai-model-col">
              <input
                id="ai-model-name"
                type="text"
                className="ai-field-input"
                aria-label={tr("AI 模型名称")}
                placeholder={preset.placeholderModel}
                spellCheck={false}
                value={settings.aiModel ?? preset.defaultModel}
                onChange={(e) => {
                  onClearTestResult();
                  onChangeSettings({ ...settings, ...fixedProvider, aiModel: e.target.value });
                }}
              />
              {testResult?.ok && testResult.models && testResult.models.length > 0 && (
                <div className="ai-detected-models" aria-label={tr("检测到的可用模型")}>
                  <span>{tr("可用模型：")}</span>
                  {testResult.models.slice(0, 8).map((m) => (
                    <button
                      key={m}
                      type="button"
                      className={`ai-model-pill ${resolved.model === m ? 'is-active' : ''}`}
                      onClick={() => onChangeSettings({ ...settings, ...fixedProvider, aiModel: m })}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="opt-row opt-row-stack-mobile">
            <SettingRowLead
              icon={<KeyRound size={17} />}
              tint="indigo"
              title={preset.requiresApiKey ? 'AI API Key' : tr("AI API Key（可选）")}
              description={
                preset.requiresApiKey
                  ? tr("密钥仅保存在本机，导出备份时不会包含密钥。")
                  : tr("本地 Ollama 或免鉴权兼容接口可留空；如需鉴权请填写。")
              }
              extra={
                preset.keyHelpUrl && (
                  <a
                    className="deepseek-key-link"
                    href={preset.keyHelpUrl}
                    onClick={() => trackUiEvent('ai_key_link_clicked', { provider: preset.id })}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {preset.keyHelpLabel} <ExternalLink size={13} aria-hidden="true" />
                  </a>
                )
              }
            />
            <div className="ai-key-controls">
              <div className="ai-key-input-wrap">
                <input
                  id="deepseek-key"
                  className="ai-key-input"
                  type={showKey ? 'text' : 'password'}
                  placeholder={preset.placeholderKey}
                  autoComplete="off"
                  spellCheck={false}
                  aria-label="AI API Key"
                  value={apiKey}
                  disabled={!!setup.pending && testing}
                  onChange={(e) => {
                    onClearTestResult();
                    if (setup.pending) setup.setDraft(e.target.value ? { provider, key: e.target.value } : undefined);
                    else onChangeSettings({ ...settings, ...fixedProvider, deepseekApiKey: e.target.value });
                  }}
                />
                <button
                  type="button"
                  className="inline-blank-icon-btn"
                  title={showKey ? tr("隐藏 Key") : tr("显示 Key")}
                  aria-label={showKey ? tr("隐藏 Key") : tr("显示 Key")}
                  onClick={() => setShowKey((v) => !v)}
                >
                  {showKey ? <EyeOff size={13} /> : <Eye size={13} />}
                </button>
              </div>
              <button
                type="button"
                className="btn-secondary"
                disabled={testing || !canTest}
                onClick={onTestConnection}
              >
                {!resolved.enabled ? tr("AI 总开关已关闭") : testing ? tr("测试中…") : tr("测试连接")}
              </button>
            </div>
          </div>

          {setup.pending && (
            <div className="opt-row ai-setup-return">
              <span>{tr("测试成功后保存配置，{0}。", setup.pending.label)}</span>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  setup.end();
                  onClearTestResult();
                  setShowKey(false);
                }}
              >
                {tr("取消续接")} </button>
            </div>
          )}
          {testResult && (
            <div className="opt-row ai-test-row">
              <div
                className={`deepseek-test-status ${testResult.ok ? 'is-ok' : 'is-err'}`}
                role="status"
              >
                {testResult.ok ? (
                  <CheckCircle2 size={15} aria-hidden="true" />
                ) : (
                  <AlertCircle size={15} aria-hidden="true" />
                )}
                <span>{testResult.text}</span>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* 2. Unified AI Feature Switches */}
      <section className="opt-section" id="ai-features">
        <h2 className="opt-section-title-lg">
          <SlidersHorizontal size={16} aria-hidden="true" />
          {tr("AI 功能开关总览")} </h2>
        {resolved.enabled && !resolved.ready && <div className="opt-section-hint">
          {tr("整理和清扫当前使用本地规则。配置 AI 服务后，按已保存的开关执行。")}
        </div>}
        <fieldset className="opt-card ai-features-card" disabled={!resolved.enabled}>
          <div className="opt-row">
            <SettingRowLead
              icon={<Sparkles size={17} />}
              tint="indigo"
              title={tr("AI 语义整理")}
              description={tr("工作区与「未分组」闪光菜单默认使用 AI 按任务跨站归类，先预览确认再应用。")}
            />
            <button
              type="button"
              role="switch"
              aria-label={tr("AI 语义整理")}
              aria-checked={settings.organizeUseAi === true}
              className={`apple-switch ${settings.organizeUseAi ? 'on' : ''}`}
              onClick={() => toggleSetting('organizeUseAi')}
            />
          </div>

          <div className="opt-row">
            <SettingRowLead
              icon={<FolderOutput size={17} />}
              tint="blue"
              title={tr("AI 整理移入已有或新建工作区")}
              description={tr("开启后，AI 整理和「清扫并整理」会建议将页面移入已有或新建工作区，也可在侧边栏「整理设置」中随时切换。需开启 AI 整理后生效。")}
            />
            <button
              type="button"
              role="switch"
              aria-label={tr("AI 整理移入已有或新建工作区")}
              aria-checked={settings.organizeMoveToWorkspaces === true}
              disabled={!settings.organizeUseAi}
              className={`apple-switch ${settings.organizeMoveToWorkspaces ? 'on' : ''}`}
              onClick={() => toggleSetting('organizeMoveToWorkspaces')}
            />
          </div>

          <div className="opt-row">
            <SettingRowLead
              icon={<FolderClosed size={17} />}
              tint="blue"
              title={tr("AI 整理支持虚拟父节点收纳")}
              description={tr("开启后，AI 整理遇到 2 页以上的同类参考资料或长尾页面时，可自动建议收进折叠的虚拟父标签页；预览中也可随时切换每组的收纳方式。")}
            />
            <button
              type="button"
              role="switch"
              aria-label={tr("AI 整理支持虚拟父节点收纳")}
              aria-checked={settings.aiOrganizeVirtualFolder === true}
              className={`apple-switch ${settings.aiOrganizeVirtualFolder ? 'on' : ''}`}
              onClick={() => toggleSetting('aiOrganizeVirtualFolder')}
            />
          </div>

          <div className="opt-row">
            <SettingRowLead
              icon={<Trash2 size={17} />}
              tint="orange"
              title={tr("AI 语义清扫")}
              description={tr("清扫菜单默认由 AI 识别已完成搜索、临时中转等不再需要的页面，默认不勾选、确认后关闭。")}
            />
            <button
              type="button"
              role="switch"
              aria-label={tr("AI 语义清扫")}
              aria-checked={settings.cleanupUseAi === true}
              className={`apple-switch ${settings.cleanupUseAi ? 'on' : ''}`}
              onClick={() => toggleSetting('cleanupUseAi')}
            />
          </div>

          <div className="opt-row">
            <SettingRowLead
              icon={<Wand2 size={17} />}
              tint="purple"
              title={tr("虚拟标签页自动命名")}
              description={tr("多选网页「在上方插入虚拟父标签页」或拖入多页到空白虚拟标签页时，自动用 AI 生成主题名称与表情；也可在虚拟页右键菜单随时手动触发。")}
            />
            <button
              type="button"
              role="switch"
              aria-label={tr("虚拟标签页自动命名")}
              aria-checked={settings.aiAutoNameVirtualTab === true}
              className={`apple-switch ${settings.aiAutoNameVirtualTab ? 'on' : ''}`}
              onClick={() => toggleSetting('aiAutoNameVirtualTab')}
            />
          </div>

          <div className="opt-row">
            <SettingRowLead
              icon={<Search size={17} />}
              tint="teal"
              title={tr("AI 语义搜索与「模糊记忆找回」")}
              description={tr("开启后，在侧边栏搜索框输入模糊印象时可点击「AI 语义找回」，按需检索当前标签页、待办与近期历史快照中的已关闭网页。")}
            />
            <button
              type="button"
              role="switch"
              aria-label={tr("AI 语义搜索与模糊记忆找回")}
              aria-checked={settings.aiSemanticSearch === true}
              className={`apple-switch ${settings.aiSemanticSearch ? 'on' : ''}`}
              onClick={() => toggleSetting('aiSemanticSearch')}
            />
          </div>

          <div className="opt-row">
            <SettingRowLead
              icon={<Heading1 size={17} />}
              tint="indigo"
              title={tr("AI 标题精简")}
              description={tr("自动为冗长或相似的网页起更短更好认的标题，支持批量处理、每日额度与自定义命名偏好。")}
            />
            <div className="opt-inline-control">
              <button
                type="button"
                className="btn-secondary"
                onClick={onOpenAiTitles}
              >
                {tr("详细设置")} </button>
              <button
                type="button"
                role="switch"
                aria-label={tr("AI 标题精简总开关")}
                aria-checked={aiTitlesEnabled}
                className={`apple-switch ${aiTitlesEnabled ? 'on' : ''}`}
                onClick={onToggleAiTitles}
              />
            </div>
          </div>
        </fieldset>
      </section>
      </div>

      <div className="opt-subtab-panel" hidden={activeSubTab !== 'privacy'}>
      {/* 3. Global AI Usage Statistics */}
      <section className="opt-section" id="ai-usage">
        <div className="ai-usage-head">
          <div>
            <h2 className="opt-section-title-lg">
              <BarChart3 size={16} aria-hidden="true" />
              {tr("全局 AI 用量统计")} </h2>
            <p className="opt-section-hint">{tr("汇总本机所有 AI 功能（含语义整理、清扫、标题精简、标签规则与语义找回）的请求与 Token 估算。")}</p>
          </div>
          <div className="ai-usage-actions">
            <button
              type="button"
              className="btn-secondary"
              disabled={usageLoading}
              onClick={() => void loadUsage()}
            >
              <RefreshCw size={12} className={usageLoading ? 'spin' : undefined} aria-hidden="true" />
              {tr("刷新")} </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={async () => {
                if (!window.confirm(tr("清零本机记录的今日与累计 AI 用量统计？不影响实际账户账单。"))) return;
                try {
                  const res = await sendMessage<{ ok: boolean; usage?: AiUsageSnapshot }>({ type: 'RESET_AI_USAGE' });
                  if (res?.ok && res.usage) {
                    setUsage(res.usage);
                    onFlashStatus(tr("AI 用量统计已重置"));
                  }
                } catch {
                  onFlashStatus(tr("重置失败，请重试"));
                }
              }}
            >
              <RotateCcw size={12} aria-hidden="true" />
              {tr("重置统计")} </button>
          </div>
        </div>

        <div className="opt-card">
          <div className="ai-usage-summary">
            <div className="ai-usage-metric">
              <span>{tr("今日请求")}</span>
              <strong>{tr("{0} 次", usage.totalRequests.toLocaleString(language))}</strong>
            </div>
            <div className="ai-usage-metric">
              <span>{tr("今日 Token")}</span>
              <strong>{usage.totalTokens.toLocaleString(language)}</strong>
            </div>
            <div className="ai-usage-metric">
              <span>{tr("累计请求")}</span>
              <strong>{tr("{0} 次", usage.allTimeRequests.toLocaleString(language))}</strong>
            </div>
            <div className="ai-usage-metric">
              <span>{tr("累计 Token")}</span>
              <strong>{usage.allTimeTokens.toLocaleString(language)}</strong>
            </div>
          </div>

          <div className="ai-usage-breakdown" aria-label={tr("今日各功能用量明细")}>
            {AI_USAGE_FEATURES.map((feat) => {
              const stat = usage.byFeature[feat];
              return (
                <div key={feat} className={`ai-usage-pill ${stat.requests > 0 ? 'is-active' : ''}`}>
                  <span className="ai-usage-pill-name">{AI_USAGE_FEATURE_LABELS[feat]}</span>
                  <span className="ai-usage-pill-val">{tr("{0} 次 · {1} tok", stat.requests, stat.tokens.toLocaleString(language))}</span>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 4. Global Privacy, Reading Scope & Unified Exclusions */}
      <section className="opt-section" id="ai-privacy">
        <h2 className="opt-section-title-lg">
          <ShieldCheck size={16} aria-hidden="true" />
          {tr("AI 隐私边界与全局排除名单")} </h2>

        <div className="opt-card">
          <ExcludedSitesEditor
            value={settings.aiExcludedSites ?? ''}
            onChange={(aiExcludedSites) => onChangeSettings({ ...settings, aiExcludedSites })}
          />

          <div className="opt-row">
            <SettingRowLead
              icon={<Heading1 size={17} />}
              tint="blue"
              title={tr("顺带读取网页大标题")}
              description={tr("帮 AI 看一眼未休眠页面的主标题（最多 80 字），判断主题更准。")}
            />
            <button
              type="button"
              role="switch"
              aria-label={tr("读取页面主标题辅助识别")}
              aria-checked={settings.aiReadPageHeading !== false}
              className={`apple-switch ${settings.aiReadPageHeading !== false ? 'on' : ''}`}
              onClick={() =>
                onChangeSettings({
                  ...settings,
                  aiReadPageHeading: settings.aiReadPageHeading === false,
                })
              }
            />
          </div>

          <div className="opt-row opt-row-block ai-reading-row">
            <SettingRowLead
              icon={<BookOpen size={17} />}
              tint="purple"
              title={tr("AI 可以看多少内容")}
              description={tr("决定 AI 整理、清扫与语义找回时可读取的网页信息范围。切换模式后会自动清空本地摘要缓存。")}
            />
            <div className="ai-reading-grid" role="radiogroup" aria-label={tr("数据读取范围")}>
              <label
                className={`ai-reading-card is-standard ${(settings.aiReading ?? 'deep') === 'standard' ? 'is-selected' : ''}`}
                data-mode="standard"
              >
                <input
                  type="radio"
                  name="ai-reading"
                  value="standard"
                  className="ai-reading-radio"
                  checked={(settings.aiReading ?? 'deep') === 'standard'}
                  onChange={() => onChangeSettings({ ...settings, aiReading: 'standard' })}
                />
                <div className="ai-reading-card-top">
                  <span className="ai-reading-card-icon" aria-hidden="true">
                    <Shield size={16} />
                  </span>
                  <div className="ai-reading-card-heading">
                    <span className="ai-reading-card-title">{tr("标准模式")}</span>
                    <span className="ai-reading-badge">{tr("更省隐私")}</span>
                  </div>
                  <span className="ai-reading-check" aria-hidden="true">
                    {(settings.aiReading ?? 'deep') === 'standard' && <Check size={12} strokeWidth={3} />}
                  </span>
                </div>
                <div className="ai-reading-meter" aria-hidden="true">
                  <span className="ai-reading-meter-label">{tr("读取范围：仅基础信息")}</span>
                  <span className="ai-reading-meter-bars">
                    <i className="is-filled" />
                    <i />
                  </span>
                </div>
                <ul className="ai-reading-points">
                  <li className="is-included">
                    <Check size={13} aria-hidden="true" />
                    <span>{tr("仅发送标题、精简网址、标签、工作区与访问统计")}</span>
                  </li>
                  <li className="is-excluded">
                    <X size={13} aria-hidden="true" />
                    <span>{tr("不读取也不缓存任何网页正文片段")}</span>
                  </li>
                </ul>
                <div className="ai-reading-fit">{tr("适合：标题本身足够清晰，或对正文隐私更敏感")}</div>
              </label>

              <label
                className={`ai-reading-card is-deep ${(settings.aiReading ?? 'deep') === 'deep' ? 'is-selected' : ''}`}
                data-mode="deep"
              >
                <input
                  type="radio"
                  name="ai-reading"
                  value="deep"
                  className="ai-reading-radio"
                  checked={(settings.aiReading ?? 'deep') === 'deep'}
                  onChange={() => onChangeSettings({ ...settings, aiReading: 'deep' })}
                />
                <div className="ai-reading-card-top">
                  <span className="ai-reading-card-icon" aria-hidden="true">
                    <Sparkles size={16} />
                  </span>
                  <div className="ai-reading-card-heading">
                    <span className="ai-reading-card-title">{tr("深度模式")}</span>
                    <span className="ai-reading-badge">{tr("默认推荐")}</span>
                  </div>
                  <span className="ai-reading-check" aria-hidden="true">
                    {(settings.aiReading ?? 'deep') === 'deep' && <Check size={12} strokeWidth={3} />}
                  </span>
                </div>
                <div className="ai-reading-meter" aria-hidden="true">
                  <span className="ai-reading-meter-label">{tr("读取范围：基础信息 + 按需正文")}</span>
                  <span className="ai-reading-meter-bars">
                    <i className="is-filled" />
                    <i className="is-filled" />
                  </span>
                </div>
                <ul className="ai-reading-points">
                  <li className="is-included">
                    <Check size={13} aria-hidden="true" />
                    <span>{tr("包含标准模式的全部基础信息")}</span>
                  </li>
                  <li className="is-highlight">
                    <Check size={13} aria-hidden="true" />
                    <span>{tr("标题不足时，按需提取最多 280 字脱敏正文，临时缓存 30 分钟")}</span>
                  </li>
                </ul>
                <div className="ai-reading-fit">{tr("适合：跨站按任务归类、精准清扫（自动跳过密码与表单）")}</div>
              </label>
            </div>
          </div>

          <div className="opt-row">
            <SettingRowLead
              icon={<Database size={17} />}
              tint="teal"
              title={tr("语义分析本地摘要缓存")}
              description={tr("整理、清扫与语义找回分析过的网页摘要临时记 30 分钟，换模式或改排除名单会自动清掉。标题精简缓存独立存放在「AI 标题精简」中。")}
            />
            <button
              type="button"
              className="btn-secondary"
              onClick={async () => {
                try {
                  const result = await sendMessage({ type: 'CLEAR_AI_CONTEXT' });
                  onFlashStatus(result.ok ? tr("摘要缓存已清除") : tr("清除失败，请重试"));
                } catch {
                  onFlashStatus(tr("清除失败，请重试"));
                }
              }}
            >
              <Trash2 size={13} aria-hidden="true" />
              {tr("清除缓存")} </button>
          </div>

          <div className="opt-privacy-note">
            <ShieldCheck size={16} className="opt-privacy-icon" aria-hidden="true" />
            <div className="opt-privacy-list">
              <strong>{tr("统一隐私保护")}</strong>
              <span>{tr("上方「不让 AI 看的网站」对所有 AI 功能统一生效；邮箱、网银、内网等敏感网站会自动跳过。")}</span>
              <span>
                {resolved.isLocal
                  ? tr("当前已选择本地接口，数据仅在本机处理，不会发往云端。")
                  : tr("仅在你手动触发或明确开启的 AI 功能中，才会把脱敏后的必要上下文发送到你配置的接口地址。")}
              </span>
            </div>
          </div>
        </div>
      </section>
      </div>
    </>
  );
};

import { AI_PROVIDER_PRESETS } from './aiClient';
import type { AiProviderPreset } from './types';
import { tr } from './i18n';
import { trackUiEvent } from './analytics';
import { useEffect, useId, useRef } from 'react';
import { ExternalLink, KeyRound } from 'lucide-react';
import './aiKeyDialog.css';

export function focusAiKey() {
  const input = document.getElementById('deepseek-key');
  input?.scrollIntoView({ block: 'center' });
  input?.focus({ preventScroll: true });
}

export function configureAiKey() {
  if (location.hash === '#ai-organize') requestAnimationFrame(focusAiKey);
  else location.hash = 'ai-organize';
}

const localHints = {
  get 清扫并整理() { return tr("本次使用本地规则清扫并整理，不更改两个 AI 开关。"); },
  get 整理() { return tr("本地模式按规则和网站归类，点「整理」执行。"); },
  get 清扫() { return tr("本地模式可查找重复、空白等页面，点「清扫」预览。"); },
  get 标签规则() { return tr("本地模式只根据示例网址生成建议。"); },
};

type Props = {
  provider: AiProviderPreset;
  close: () => void;
  configure: () => void;
} & ({ feature: keyof typeof localHints; local: () => void } | { feature: '标题精简' | '虚拟页命名' | '语义搜索'; local?: never });

export function AiKeyDialog({ provider, feature, close, configure, local }: Props) {
  const preset = AI_PROVIDER_PRESETS[provider];
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const key = { 清扫并整理: 'combined', 整理: 'organize', 清扫: 'cleanup', 标签规则: 'tagRules', 标题精简: 'titles',
    虚拟页命名: 'virtualName', 语义搜索: 'semanticSearch' }[feature];
  const record = (action: string) => trackUiEvent('ai_setup', { feature: key, action });
  const dismiss = () => { record('dismiss'); close(); };
  const shown = useRef(false);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    if (!shown.current) record('shown');
    shown.current = true;
    return () => dialog.close();
  }, []);
  const hasLocal = feature === '清扫并整理' || feature === '整理' || feature === '清扫' || feature === '标签规则';
  return <dialog className="ai-key-dialog" ref={ref} aria-labelledby={id} aria-describedby={id + '-info'}
    onCancel={e => { e.preventDefault(); dismiss(); }}>
    <h2 id={id}><KeyRound size={17} aria-hidden="true" />{tr("开启 AI 功能")}</h2>
    <p id={id + '-info'}>{tr("AI {0}需要先配置 AI 服务（支持 DeepSeek、OpenAI 兼容接口或本地 Ollama）。密钥仅保存在本机。", tr(feature))}</p>
    {preset.keyHelpUrl && <a onClick={() => record('link')} className="deepseek-key-link" href={preset.keyHelpUrl}
      target="_blank" rel="noopener noreferrer">
      {preset.keyHelpLabel} <ExternalLink size={13} aria-hidden="true" />
    </a>}
    {hasLocal && <p className="ai-local-hint">{localHints[feature]}</p>}
    <div className="ai-key-actions">
      <button type="button" onClick={dismiss}>{tr("暂不使用")}</button>
      {local && <button type="button" className="ai-key-local" onClick={() => { record('local'); local(); }}>{tr("使用本地模式")}</button>}
      <button type="button" className="ai-key-configure" onClick={() => { record('configure'); configure(); }}>{tr("去配置")}</button>
    </div>
  </dialog>;
}

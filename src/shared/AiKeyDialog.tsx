import { useEffect, useId, useRef } from 'react';
import { ExternalLink, KeyRound } from 'lucide-react';
import './aiKeyDialog.css';

export function DeepSeekKeyLink() {
  return <a className="deepseek-key-link" href="https://platform.deepseek.com/api_keys"
    target="_blank" rel="noopener noreferrer">
    前往 DeepSeek 获取 API Key <ExternalLink size={13} aria-hidden="true" />
  </a>;
}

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
  整理: '本地模式按规则和网站归类，点「整理」执行。',
  清扫: '本地模式可查找重复、空白等页面，点「清扫」预览。',
  标签规则: '本地模式只根据示例网址生成建议。',
};

type Props = {
  close: () => void;
  configure: () => void;
} & ({ feature: keyof typeof localHints; local: () => void } | { feature: '标题精简'; local?: never });

export function AiKeyDialog({ feature, close, configure, local }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog className="ai-key-dialog" ref={ref} aria-labelledby={id} aria-describedby={id + '-info'}
    onCancel={e => { e.preventDefault(); close(); }}>
    <h2 id={id}><KeyRound size={17} aria-hidden="true" />开启 AI 功能</h2>
    <p id={id + '-info'}>AI {feature}需要 DeepSeek API Key。密钥仅保存在本机，调用按量计费。</p>
    <DeepSeekKeyLink />
    {feature !== '标题精简' && <p className="ai-local-hint">{localHints[feature]}</p>}
    <div className="ai-key-actions">
      <button type="button" onClick={close}>暂不使用</button>
      {local && <button type="button" className="ai-key-local" onClick={local}>使用本地模式</button>}
      <button type="button" className="ai-key-configure" onClick={configure}>去配置</button>
    </div>
  </dialog>;
}

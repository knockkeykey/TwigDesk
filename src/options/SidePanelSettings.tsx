import { tr } from '../shared/i18n';
import { useEffect, useState } from 'react';
import { Check, ChevronDown, Copy, ExternalLink, PanelLeft } from 'lucide-react';
import { SettingRowLead } from './SettingsParts';

// EGO Lite also resolves this address, even when it identifies as Google Chrome.
const appearanceUrl = 'chrome://settings/appearance';
const chromePositionHint = () => <>
  {tr("在「外观 → 侧边栏位置」中，将")}<strong>{tr("「Chrome 面板」")}</strong>{tr("设为")}<strong>{tr("「向左」")}</strong>{tr("。")}
  <br />{tr("Google 搜索和 Gemini 保持原样。")}</>;
const commands = [
  { side: 'left', get label() { return tr("左侧"); }, text: "chrome.settingsPrivate.setPref('side_panel.is_right_aligned', false)" },
  { side: 'right', get label() { return tr("右侧"); }, text: "chrome.settingsPrivate.setPref('side_panel.is_right_aligned', true)" },
] as const;
type Side = typeof commands[number]['side'];
type CopyTarget = 'link' | Side;
type Feedback = { kind: 'copied' | 'copyFailed'; target: CopyTarget } | { kind: 'openFailed'; copiedSide?: Side };

async function isEgoLite() {
  const nav = navigator as Navigator & { userAgentData?: { brands: { brand: string }[] } };
  if (/\bego(?:[ -]?lite)?\b/i.test(nav.userAgent) ||
      nav.userAgentData?.brands.some(({ brand }) => /^ego(?:[ -]?lite)?$/i.test(brand))) return true;
  // EGO Lite 0.6.5.32 reports Google Chrome. Compare only the local 32px
  // version-page logo, without opening a tab or contacting a server.
  try {
    const icon = chrome.runtime.getURL('/_favicon/?pageUrl=chrome%3A%2F%2Fversion%2F&size=32');
    const response = await fetch(icon);
    if (response.ok) {
      const digest = await crypto.subtle.digest('SHA-256', await response.arrayBuffer());
      const hash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
      if (hash === '40d235dcf24186aeedb72ac48acea01ae53ecb662b1a29a9e21ca46201f81e3c') return true;
    }
  } catch {
    // The local favicon endpoint isn't available in all extension hosts.
  }
  // Keep the native settings page as a fallback if EGO changes its logo.
  try {
    const tabs = await chrome.tabs.query({ url: 'chrome://go-settings/*' });
    return tabs.some(tab => tab.favIconUrl?.startsWith('chrome://go-settings/'));
  } catch {
    return false;
  }
}

export function SidePanelSettings({ compact = false, showQuestTip = false }: { compact?: boolean; showQuestTip?: boolean }) {
  const [ego, setEgo] = useState(false);
  const [status, setStatus] = useState<Feedback>();

  const [side, setSide] = useState<Side>();
  const [showCommands, setShowCommands] = useState(false);

  useEffect(() => {
    void isEgoLite().then(setEgo);
    if (compact) return;
    // getLayout is newer than the project's Chrome type definitions.
    const panel = globalThis.chrome?.sidePanel as { getLayout?: () => Promise<{ side: Side }> } | undefined;
    const refresh = () => panel?.getLayout?.().then(layout => setSide(layout.side)).catch(() => setSide(undefined));
    refresh();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [compact]);

  useEffect(() => {
    if (status?.kind !== 'copied') return;
    const timer = window.setTimeout(() => setStatus(undefined), 2000);
    return () => window.clearTimeout(timer);
  }, [status]);

  async function copy(target: CopyTarget, text: string, openAfter = false) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      setStatus({ kind: 'copyFailed', target });
      if (target !== 'link') setShowCommands(true);
      return;
    }
    setStatus({ kind: 'copied', target });
    if (openAfter && target !== 'link') await openSettings(target);
  }

  async function openSettings(copiedSide?: Side) {
    if (!copiedSide) setStatus(undefined);
    try {
      const [existing] = await chrome.tabs.query({ currentWindow: true, url: appearanceUrl });
      if (existing?.id != null) await chrome.tabs.update(existing.id, { active: true });
      else await chrome.tabs.create({ url: appearanceUrl });
    } catch {
      setStatus({ kind: 'openFailed', copiedSide });
    }
  }

  const copied = status?.kind === 'copied' && status.target;
  const failed = status?.kind === 'copyFailed' && status.target;
  const actions = <span className="opt-appearance-actions">
    <button type="button" className={compact ? 'quest-link' : 'btn-secondary opt-copy-settings'}
      title={appearanceUrl} onClick={() => copy('link', appearanceUrl)} aria-live="polite">
      {copied === 'link' ? <><Check size={14} aria-hidden="true" />{tr("已复制")}</> :
        <><Copy size={14} aria-hidden="true" />{tr("复制链接")}</>}
    </button>
    <button type="button" className={compact ? 'quest-link' : 'btn-secondary opt-open-browser-settings'}
      title={appearanceUrl} onClick={() => openSettings()}>
      <ExternalLink size={13} aria-hidden="true" />
      {ego ? tr("打开 EGO Lite 外观设置") : tr("打开外观设置")}
    </button>
  </span>;
  const address = <code className="opt-settings-address-inline">{appearanceUrl}</code>;
  const error = (failed === 'link' || status?.kind === 'openFailed') && <span role="alert" className="opt-appearance-error">
    {failed === 'link' ? tr("复制失败，请手动选中链接复制。") :
      status?.kind === 'openFailed' && status.copiedSide ? tr("命令已复制，但未能打开外观设置。请手动输入上方地址，或重试打开。") :
        tr("未能打开，请复制链接并粘贴到地址栏。")}
    {compact && address}
  </span>;

  if (compact) return <>
    {actions}{error}
    {showQuestTip && <span className="quest-tip">{ego ? tr("如需调整位置，请查看 TwigDesk「设置 → 外观与侧边栏」中的 EGO Lite 专用教程。") : chromePositionHint()} {tr("回到这里点「确认位置」。")}</span>}
  </>;

  return <div className="opt-row opt-side-panel-position">
    <SettingRowLead
      icon={<PanelLeft size={17} />}
      title={tr("侧边栏放在哪一边")}
      description={ego ? tr("如果找不到「侧边栏位置」，可以按下方教程调整。") : chromePositionHint()}
      extra={<>{address}{error}</>}
    />
    {actions}
    <details className="opt-info-disclosure opt-ego-guide" open={ego}>
      <summary>
        <ChevronDown className="opt-info-chevron" size={14} aria-hidden="true" />
        {tr("EGO Lite 专用教程 · 切换侧边栏位置")} </summary>
      <div className="opt-info-body">
        <div className="opt-ego-switch">
          {side && <span>{tr("当前在{0}侧", side === 'left' ? tr("左") : tr("右"))}</span>}
          {commands.filter(cmd => cmd.side !== side).map(cmd =>
            <button className="btn-primary" type="button" key={cmd.side} data-target={cmd.side}
              onClick={() => copy(cmd.side, cmd.text, true)}>
              <Copy size={14} aria-hidden="true" />{tr("复制")}{cmd.label}{tr("命令并打开设置")} </button>
          )}
        </div>
        <div>
          <p className="opt-ego-shortcut">
            {tr("在外观设置页打开控制台")} <span className="opt-ego-keys">
              <kbd><span aria-hidden="true">⌘</span> Command</kbd> +
              <kbd><span aria-hidden="true">⌥</span> Option</kbd> +
              <kbd>J</kbd>
            </span>
          </p>
          <p>{tr("在控制台粘贴命令并按回车，即可切换侧边栏位置。")}</p>
        </div>
        <details className="opt-ego-manual" open={showCommands} onToggle={event => setShowCommands(event.currentTarget.open)}>
          <summary>
            <ChevronDown className="opt-info-chevron" size={14} aria-hidden="true" />
            {tr("查看或单独复制左右命令")} </summary>
          {commands.map(({ side, label, text }) => (
            <div key={side} className="opt-ego-command" data-side={side}>
              <code>{text}</code>
              <button className="btn-secondary" type="button" aria-live="polite" onClick={() => copy(side, text)}>
                {copied === side ? <><Check size={14} aria-hidden="true" />{tr("已复制")}{label}{tr("命令")}</> :
                  <><Copy size={14} aria-hidden="true" />{tr("复制")}{label}{tr("命令")}</>}
              </button>
              {failed === side && <span role="alert" className="opt-appearance-error">{tr("复制失败，请手动选中{0}命令复制。", label)}</span>}
            </div>
          ))}
          <p>{tr("也可从菜单栏选择「显示 → 开发者 → JavaScript 控制台」。仅在 EGO Lite 外观设置页运行，重启后保留。")}</p>
        </details>
      </div>
    </details>
  </div>;
}

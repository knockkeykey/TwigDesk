import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ChevronDown, Moon, PanelLeft, RotateCcw, Settings, Sun } from 'lucide-react';
import '../styles/tokens.css';
import { App as Panel } from '../sidepanel/App';
import { App as Options } from '../options/App';
import { createDemoRuntime } from '../demo/mockRuntime';
import { setMockRuntime } from '../shared/runtime';
import { applyTheme } from '../shared/theme';
import type { ThemeMode } from '../shared/types';
import { scenario, scenes, type Scene } from './scenes';
import { previewCommands } from './runtime';
import './preview.css';

declare const __PREVIEW_TIME__: string;
const updated = new Date(__PREVIEW_TIME__).toLocaleString('zh-CN', {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
});
const requested = new URLSearchParams(location.search).get('scene');
const shortLabels: Record<Scene, string> = {
  overview: '切换场景', ai: 'AI 模拟', 'todos-themes': '待办日历',
  widgets: '小组件', 'browser-groups': '未分组', empty: '空白场景',
};
const initial = requested && Object.hasOwn(scenes, requested) ? requested as Scene : 'overview';
const dark = matchMedia('(prefers-color-scheme: dark)');
const effectiveDark = (theme: ThemeMode) => theme === 'dark' || (theme === 'system' && dark.matches);

function start(scene: Scene, theme: ThemeMode) {
  const controller = createDemoRuntime(scenario(scene, theme), previewCommands());
  setMockRuntime(controller.bridge);
  applyTheme(theme);
  return controller;
}
let runtime = start(initial, 'system');

function Preview() {
  const [scene, setScene] = useState<Scene>(initial);
  const [options, setOptions] = useState(Boolean(location.hash));
  const [revision, setRevision] = useState(0);
  const [night, setNight] = useState(dark.matches);
  const [notice, setNotice] = useState('');
  const timer = useRef<number>();
  const show = (text: string) => {
    setNotice(text);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setNotice(''), 2300);
  };
  const navigate = (hash = '') => {
    history.replaceState(null, '', location.pathname + location.search + hash);
    setOptions(Boolean(hash));
  };
  const reset = (next: Scene) => {
    const theme = runtime.getState().settings.theme;
    runtime.destroy();
    runtime = start(next, theme);
    const url = new URL(location.href);
    if (next === 'overview') url.searchParams.delete('scene');
    else url.searchParams.set('scene', next);
    url.hash = '';
    history.replaceState(null, '', url);
    setScene(next);
    setOptions(false);
    setRevision(r => r + 1);
    show(next === 'ai' ? '点工作区的闪光图标，试试模拟整理与清扫' : next === scene ? '演示数据已重置' : scenes[next]);
  };
  const toggle = () => {
    const settings = runtime.getState().settings;
    void runtime.bridge.sendMessage({ type: 'UPDATE_SETTINGS', settings: { ...settings, theme: night ? 'light' : 'dark' } });
    if (options) setRevision(r => r + 1);
  };
  useEffect(() => {
    const update = (mode: ThemeMode) => {
      applyTheme(mode);
      setNight(effectiveDark(mode));
    };
    const sync = () => update(runtime.getState().settings.theme);
    sync();
    dark.addEventListener('change', sync);
    const off = runtime.bridge.subscribeEvents(e => {
      if (e.type === 'STATE_UPDATED') update(e.state.settings.theme);
    });
    return () => { off(); dark.removeEventListener('change', sync); };
  }, [revision]);

  useEffect(() => {
    const onHash = () => setOptions(Boolean(location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // Long press opens the extension's own row menu. Scrolling cancels the gesture.
  useEffect(() => {
    let pending: number | undefined;
    let held: Element | null = null;
    const cancel = () => window.clearTimeout(pending);
    let x = 0, y = 0;
    const move = (event: PointerEvent) => {
      if (Math.hypot(event.clientX - x, event.clientY - y) > 10) cancel();
    };
    const down = (event: PointerEvent) => {
      cancel();
      held = null;
      const target = event.target as Element;
      if (event.pointerType !== 'touch' || !event.isPrimary || target.closest('button,input,textarea')) return;
      const row = target.closest('.tab-row');
      if (!row) return;
      x = event.clientX; y = event.clientY;
      pending = window.setTimeout(() => {
        held = row;
        row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true,
          clientX: event.clientX, clientY: event.clientY }));
      }, 480);
    };
    const click = (e: MouseEvent) => {
      if (held && e.detail !== 0) { e.preventDefault(); e.stopPropagation(); }
      held = null;
    };
    document.addEventListener('pointermove', move, true);
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('pointerup', cancel, true);
    document.addEventListener('pointercancel', cancel, true);
    document.addEventListener('scroll', cancel, true);
    document.addEventListener('click', click, true);
    return () => {
      cancel();
      document.removeEventListener('pointermove', move, true);
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('pointerup', cancel, true);
      document.removeEventListener('pointercancel', cancel, true);
      document.removeEventListener('scroll', cancel, true);
      document.removeEventListener('click', click, true);
    };
  }, []);

  const blockFiles = (e: React.SyntheticEvent) => {
    e.preventDefault();
    e.stopPropagation();
    show('预览版不保存本地文件');
  };
  return <div className="preview"
    onPasteCapture={event => { if (event.clipboardData.files.length) blockFiles(event); }}
    onDropCapture={event => { if (event.dataTransfer.files.length) blockFiles(event); }}
    onClickCapture={event => {
    const el = event.target as Element;
    if (el.closest('input[type=file], .image-stash [aria-label="选择图片"]')) return blockFiles(event);
    if (el.closest('.quest-action')) {
      event.stopPropagation();
      navigate();
      show('预览版仅展示任务进度，已切回侧栏');
    }
  }}>
    <header className="preview-bar">
      <div className="preview-brand">
        <img src="./icons/icon-128.png" width="28" height="28" alt="" />
        <div><strong>TwigDesk</strong><small>演示 · {updated}</small></div>
      </div>
      <label className="preview-scene">
        <span>{shortLabels[scene]}</span><ChevronDown size={14}/>
        <select aria-label="切换场景" value={scene} onChange={e => reset(e.target.value as Scene)}>
          {Object.entries(scenes).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      <button aria-label={night ? '切换浅色' : '切换深色'} onClick={toggle}>{night ? <Sun/> : <Moon/>}</button>
      <button aria-label="重置演示数据" onClick={() => reset(scene)}><RotateCcw/></button>
      <button aria-label={options ? '返回侧栏' : '预览设置'} onClick={() => navigate(options ? '' : '#settings')}>
        {options ? <PanelLeft/> : <Settings/>}
      </button>
    </header>
    {options ? <div className="preview-options" key={'settings' + revision}>
      <button className="preview-return" onClick={() => navigate()}>‹ 返回侧栏</button>
      <Options/>
    </div> : <div className="preview-panel" key={revision}>
      <Panel embedded demoMode previewWindowId={1} onOpenPage={path => navigate('#' + (path.split('#')[1] || 'settings'))}/>
    </div>}
    {notice && <div role="status" className="preview-notice">{notice}</div>}
  </div>;
}

createRoot(document.getElementById('root')!).render(<Preview/>);

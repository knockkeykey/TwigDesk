import { ToolbarSettings } from './ToolbarSettings';
import { AiTitleSettings } from './AiTitleSettings';
import { PercentSliderRow, TreeColorOptions } from './TreeColorSettings';
import {
  clampPercent,
  DEFAULT_ORIGIN_RAIL_OPACITY,
  DEFAULT_VISIT_TRAIL_OPACITY,
} from '../shared/treeColors';
import { FeedbackPanel } from './FeedbackPanel';
import { StorageNotice } from '../shared/StorageNotice';
import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FolderKanban,
  HardDrive,
  MessageSquarePlus,
  Monitor,
  Moon,
  Redo2,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Tag,
  Undo2,
  Upload,
} from 'lucide-react';
import { fetchAppState, sendMessage } from '../shared/runtime';
import { collectStashedImages, deleteImageBlobs, exportImageBackup, prepareImageBackup } from '../shared/imageStash';
import { normalizeSnapshotBackup, type FullSnapshotBackup } from '../shared/snapshotBackup';
import { SNAPSHOT_LIMIT, type SnapshotList } from '../shared/snapshots';
import { DEFAULT_SMART_GROUP_RULES, DEFAULT_TAG_RULES } from '../shared/tagEngine';
import { applyTheme } from '../shared/theme';
import type { Settings, SmartGroupRule, TagRule, ThemeMode } from '../shared/types';
import { workspaceLimit } from '../shared/workspaceExpansion';
import { SettingsEditor } from './settingsEditor';
import { AutoTagRulesSection } from './AutoTagRulesSection';
import { DedupSettingsSection } from './DedupSettingsSection';
import { DomainTagSettings } from './DomainTagSettings';
import { SmartGroupRulesSection } from './SmartGroupRulesSection';
import { SnapshotSettings } from './SnapshotSettings';
import './options.css';

type SettingsCategory = 'general' | 'tags' | 'organize' | 'ai' | 'backup';

function categoryFromHash(hash: string): SettingsCategory | null {
  switch (hash.replace(/^#/, '')) {
    case 'toolbar':
    case 'appearance':
    case 'dedup':
    case 'todo-reminders':
    case 'links-reminders':
      return 'general';
    case 'auto-tags':
    case 'domain-tags':
      return 'tags';
    case 'organize-rules':
    case 'smart-groups':
      return 'organize';
    case 'ai-titles':
    case 'ai-organize':
      return 'ai';
    case 'snapshots':
    case 'backup':
      return 'backup';
    default:
      return null;
  }
}

type ImportPoints = Awaited<ReturnType<typeof normalizeSnapshotBackup>>;

export const App: React.FC = () => {
  const [locationHash, setLocationHash] = useState(window.location.hash);
  const activeTab = locationHash === '#feedback' ? 'feedback' : 'settings';
  const [activeCategory, setActiveCategory] = useState<SettingsCategory>(
    () => categoryFromHash(window.location.hash) ?? 'general'
  );
  const [settings, setSettings] = useState<Settings | null>(null);
  const [status, setStatus] = useState('');
  const [sidePanelSettingsError, setSidePanelSettingsError] = useState(false);
  const [showDeepSeekKey, setShowDeepSeekKey] = useState(false);
  const [deepseekTesting, setDeepseekTesting] = useState(false);
  const [deepseekTestResult, setDeepseekTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [highlightAiSection, setHighlightAiSection] = useState(false);
  const [pendingImport, setPendingImport] = useState<{ data: ImportPoints; capacity: number } | null>(null);
  const [importSelection, setImportSelection] = useState<Set<string>>(new Set());
  const [importBusy, setImportBusy] = useState(false);
  const importDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (pendingImport) importDialog.current?.showModal();
    return () => importDialog.current?.close();
  }, [pendingImport]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const editor = useRef<SettingsEditor | null>(null);
  const statusTimer = useRef<ReturnType<typeof setTimeout>>();
  const undoShortcut = navigator.platform.includes('Mac') ? '⌘Z' : 'Ctrl+Z';
  const redoShortcut = navigator.platform.includes('Mac') ? '⇧⌘Z' : 'Ctrl+Shift+Z';

  useEffect(() => {
    const updateHash = () => {
      setLocationHash(window.location.hash);
      const mapped = categoryFromHash(window.location.hash);
      if (mapped) setActiveCategory(mapped);
    };
    window.addEventListener('hashchange', updateHash);
    return () => window.removeEventListener('hashchange', updateHash);
  }, []);

  const flashStatus = (message: string, duration = 2400) => {
    clearTimeout(statusTimer.current);
    setStatus(message);
    if (duration > 0) statusTimer.current = setTimeout(() => setStatus(''), duration);
  };

  useEffect(() => {
    let cancelled = false;
    fetchAppState()
      .then((s) => {
        if (cancelled) return;
        editor.current = new SettingsEditor(
          s.settings,
          async (next) => {
            const result = await sendMessage<{ ok: boolean }>({ type: 'UPDATE_SETTINGS', settings: next });
            if (!result?.ok) throw new Error('设置更新失败');
          },
          (next) => {
            setSettings(next);
            applyTheme(next.theme);
          },
          flashStatus,
        );
        setSettings(editor.current.current);
        applyTheme(s.settings.theme);
      })
      .catch(() => { if (!cancelled) setStatus('未能加载设置，请刷新重试'); });
    return () => {
      cancelled = true;
      clearTimeout(statusTimer.current);
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (activeTab !== 'settings') return;
      if (event.defaultPrevented || event.isComposing || event.altKey || !(event.metaKey || event.ctrlKey)) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select'))) return;
      const key = event.key.toLowerCase();
      const action = key === 'z' ? (event.shiftKey ? 'redo' : 'undo')
        : !event.metaKey && key === 'y' ? 'redo' : null;
      if (!action) return;
      event.preventDefault();
      editor.current?.[action]();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeTab]);

  useEffect(() => {
    if (!settings || activeTab !== 'settings') return;
    const id = locationHash.slice(1);
    const mapped = categoryFromHash(locationHash);
    if (mapped) setActiveCategory(mapped);
    if (!id) return;
    const frame = requestAnimationFrame(() => {
      document.getElementById(id)?.scrollIntoView({ block: 'start' });
    });
    setHighlightAiSection(id === 'ai-organize');
    const timer = setTimeout(() => setHighlightAiSection(false), 2200);
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
  }, [Boolean(settings), locationHash, activeTab]);

  const handleTestDeepSeek = async () => {
    if (!settings) return;
    setDeepseekTesting(true);
    setDeepseekTestResult(null);
    try {
      const res = await sendMessage<{ ok: boolean; error?: string }>({
        type: 'TEST_DEEPSEEK_CONNECTION',
        apiKey: settings.deepseekApiKey ?? '',
      });
      if (res?.ok) {
        setDeepseekTestResult({ ok: true, text: '连接成功，DeepSeek API 可用' });
      } else {
        setDeepseekTestResult({ ok: false, text: res?.error || '连接失败，请检查 API Key' });
      }
    } catch {
      setDeepseekTestResult({ ok: false, text: '测试请求失败，请检查网络' });
    } finally {
      setDeepseekTesting(false);
    }
  };

  const changeSettings = (next: Settings, group?: string) => {
    editor.current?.update(next, group);
  };

  // ==================== Tag Rule Helpers ====================

  const updateRule = (id: string, patch: Partial<TagRule>) => {
    if (!settings) return;
    changeSettings({
      ...settings,
      tagRules: settings.tagRules.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    }, ['name', 'urlPattern', 'domSelector', 'domTextPattern'].includes(Object.keys(patch)[0])
      ? `tag:${id}:${Object.keys(patch)[0]}` : undefined);
  };

  const addRule = (): string => {
    const id = `rule_${Date.now().toString(36)}`;
    if (!settings) return id;
    const newRule: TagRule = {
      id,
      name: '新标签',
      tone: 'medium',
      enabled: true,
      urlPattern: '',
      domSelector: '',
      domTextPattern: '',
    };
    changeSettings({ ...settings, tagRules: [newRule, ...settings.tagRules] });
    return id;
  };

  const deleteRule = (id: string) => {
    if (!settings) return;
    changeSettings({
      ...settings,
      tagRules: settings.tagRules.filter((r) => r.id !== id),
      smartGroupRules: settings.smartGroupRules.map((sg) => ({
        ...sg,
        tagRuleIds: sg.tagRuleIds.filter((rid) => rid !== id),
      })),
    });
  };

  const moveRuleByDelta = (index: number, delta: -1 | 1) => {
    if (!settings) return;
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= settings.tagRules.length) return;
    const next = [...settings.tagRules];
    const [moved] = next.splice(index, 1);
    next.splice(targetIdx, 0, moved);
    changeSettings({ ...settings, tagRules: next });
  };

  const reorderRule = (sourceId: string, targetId: string, position: 'before' | 'after') => {
    if (!settings || sourceId === targetId) return;
    const list = [...settings.tagRules];
    const fromIdx = list.findIndex((r) => r.id === sourceId);
    if (fromIdx === -1) return;
    const [moved] = list.splice(fromIdx, 1);
    const toIdx = list.findIndex((r) => r.id === targetId);
    if (toIdx === -1) return;
    list.splice(position === 'before' ? toIdx : toIdx + 1, 0, moved);
    changeSettings({ ...settings, tagRules: list });
  };

  // ==================== Smart Group Helpers ====================

  const updateSmartGroup = (id: string, patch: Partial<SmartGroupRule>) => {
    if (!settings) return;
    changeSettings({
      ...settings,
      smartGroupRules: settings.smartGroupRules.map((g) => (g.id === id ? { ...g, ...patch } : g)),
    }, 'name' in patch ? `group:${id}:name` : undefined);
  };

  const toggleSmartGroupTag = (groupId: string, tagRuleId: string) => {
    if (!settings) return;
    changeSettings({
      ...settings,
      smartGroupRules: settings.smartGroupRules.map((g) => {
        if (g.id !== groupId) return g;
        const exists = g.tagRuleIds.includes(tagRuleId);
        return {
          ...g,
          tagRuleIds: exists
            ? g.tagRuleIds.filter((id) => id !== tagRuleId)
            : [...g.tagRuleIds, tagRuleId],
        };
      }),
    });
  };

  const addSmartGroup = (): string => {
    const id = `sg_${Date.now().toString(36)}`;
    if (!settings) return id;
    const newGroup: SmartGroupRule = {
      id,
      name: '新分组',
      enabled: true,
      tagRuleIds: [],
    };
    changeSettings({
      ...settings,
      smartGroupRules: [...settings.smartGroupRules, newGroup],
    });
    return id;
  };

  const deleteSmartGroup = (id: string) => {
    if (!settings) return;
    changeSettings({
      ...settings,
      smartGroupRules: settings.smartGroupRules.filter((g) => g.id !== id),
    });
  };

  // ==================== Export / Import ====================

  const handleExport = async () => {
    try {
      await editor.current?.flush();
      const res = await sendMessage<{ ok: boolean; titlesUnavailable?: boolean; data: FullSnapshotBackup }>({ type: 'EXPORT_SNAPSHOT_BACKUP' });
      if (!res?.ok) throw new Error('无法读取工作区数据');
      const backup = await exportImageBackup(res.data, true);
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `tabspace-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      flashStatus(res.titlesUnavailable ? '已导出工作区，但 AI 标题缓存读取失败，未包含标题记录' : backup.missingImages.length ? `完整备份已导出，但有 ${backup.missingImages.length} 张原图缺失；文件已记录缺失项` : '已导出完整备份（含历史快照与原图，不含 API Key）', backup.missingImages.length ? 0 : 6000);
    } catch (error) { flashStatus(`备份导出失败：${error instanceof Error ? error.message : '请重试'}`, 0); }
  };

  const importPoints = async (normalized: ImportPoints) => {
    if (importBusy) return;
    setImportBusy(true);
    let stagedIds: string[] = [];
    try {
      const prepared = await prepareImageBackup<typeof normalized>(normalized, true);
      stagedIds = prepared.stagedIds;
      await editor.current?.flush();
      const res = await sendMessage<{ ok: boolean; error?: string; added?: number; titlesUnavailable?: boolean; missingImages?: string[] }>({
        type: 'IMPORT_SNAPSHOT_BACKUP', aiTitles: prepared.payload.aiTitles, snapshots: prepared.payload.snapshots, invalid: prepared.payload.invalid,
      });
      if (!res?.ok) throw new Error(res?.error || '备份导入失败');
      setPendingImport(null);
      flashStatus(res.titlesUnavailable ? '工作区备份导入成功，但 AI 标题未能导入' : `备份导入成功，新增 ${res.added ?? 0} 份恢复点；可在「快照与恢复」预览，不会立即打开网页${res.missingImages?.length ? `；有 ${res.missingImages.length} 张原图缺失` : ''}`, res.missingImages?.length ? 0 : 8000);
    } catch (error) {
      flashStatus(`备份导入失败：${error instanceof Error ? error.message : '请重试'}`, 0);
    } finally {
      if (stagedIds.length) try {
        const res = await sendMessage<{ ok: boolean; titlesUnavailable?: boolean; data: FullSnapshotBackup }>({ type: 'EXPORT_SNAPSHOT_BACKUP' });
        if (res.ok) {
          const retained = collectStashedImages(res.data);
          await deleteImageBlobs(stagedIds.filter(id => !retained.has(id)));
        }
      } catch { /* Leases and background garbage collection handle a failed cleanup later. */ }
      setImportBusy(false);
    }
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target, file = input.files?.[0];
    if (!file || importBusy) return;
    try {
      const normalized = await normalizeSnapshotBackup(JSON.parse(await file.text()));
      const list = await sendMessage<SnapshotList & { ok: boolean; error?: string }>({ type: 'LIST_SNAPSHOTS' });
      if (!list.ok) throw new Error(list.error || '无法读取本地快照');
      const keys = new Set(list.snapshots.map(point => point.importKey ?? point.id));
      const incoming = normalized.snapshots.filter(point => !keys.has(point.importKey ?? point.id));
      const capacity = Math.max(0, SNAPSHOT_LIMIT - list.snapshots.length);
      if (incoming.length > capacity) {
        setImportSelection(new Set(incoming.map(point => point.id)));
        setPendingImport({ data: { ...normalized, snapshots: incoming }, capacity });
      } else await importPoints(normalized);
    } catch (error) {
      flashStatus(`备份导入失败：${error instanceof Error ? error.message : '请重试'}`, 0);
    } finally { input.value = ''; }
  };

  const openDemoPage = () => {
    const targetPath = 'demo.html';
    if (typeof chrome !== 'undefined' && chrome.tabs?.create && chrome.runtime?.getURL) {
      chrome.tabs.create({ url: chrome.runtime.getURL(targetPath) });
    } else {
      window.open(targetPath, '_blank', 'noopener');
    }
  };

  const openSidePanelSettings = async () => {
    setSidePanelSettingsError(false);
    try {
      await chrome.tabs.create({ url: 'chrome://settings/appearance' });
    } catch {
      setSidePanelSettingsError(true);
    }
  };

  const expandedLimit = workspaceLimit(settings?.maxExpandedWorkspaces);
  const enabledTagCount = settings ? settings.tagRules.filter((r) => r.enabled).length : 0;
  const enabledGroupCount = settings ? settings.smartGroupRules.filter((g) => g.enabled).length : 0;

  const categories: Array<{
    id: SettingsCategory;
    label: string;
    Icon: typeof SlidersHorizontal;
    badge?: string;
  }> = [
    { id: 'general', label: '常规与外观', Icon: SlidersHorizontal },
    { id: 'tags', label: '自动标签', Icon: Tag, badge: settings ? `${enabledTagCount}` : undefined },
    { id: 'organize', label: '整理与分组', Icon: FolderKanban, badge: settings ? `${enabledGroupCount}` : undefined },
    { id: 'ai', label: 'AI 整理与标题', Icon: Sparkles },
    { id: 'backup', label: '快照与备份', Icon: HardDrive },
  ];

  return (
    <div className="opt-shell" onBlurCapture={() => editor.current?.breakGroup()}>
      <div className="opt-container">
        <StorageNotice />
        <header className="opt-header">
          <h1 className="opt-title">TabSpace 设置</h1>
          <div className="opt-history" hidden={activeTab !== 'settings'}>
            <span className="opt-status" role="status" aria-live="polite">{status || '修改即时生效'}</span>
            <button
              type="button"
              className="btn-secondary"
              aria-label="撤销设置修改"
              title={`撤销设置修改（${undoShortcut}）`}
              disabled={!editor.current?.canUndo}
              onClick={() => editor.current?.undo()}
            >
              <Undo2 size={14} />
              撤销 <kbd>{undoShortcut}</kbd>
            </button>
            <button
              type="button"
              className="btn-secondary"
              aria-label="重做设置修改"
              title={`重做设置修改（${redoShortcut}）`}
              disabled={!editor.current?.canRedo}
              onClick={() => editor.current?.redo()}
            >
              <Redo2 size={14} />
              重做 <kbd>{redoShortcut}</kbd>
            </button>
          </div>
        </header>

        <nav className="opt-tabs" role="tablist" aria-label="设置与反馈"
          onKeyDown={event => {
            const ids = ['settings', 'feedback'];
            const index = ids.indexOf(activeTab);
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? ids.length - 1
              : event.key === 'ArrowRight' ? (index + 1) % ids.length
              : event.key === 'ArrowLeft' ? (index + ids.length - 1) % ids.length : null;
            if (next === null) return;
            event.preventDefault();
            window.location.hash = ids[next];
            document.getElementById(`opt-tab-${ids[next]}`)?.focus();
          }}>
          <button type="button" role="tab" id="opt-tab-settings" aria-controls="opt-panel-settings"
            aria-selected={activeTab === 'settings'} tabIndex={activeTab === 'settings' ? 0 : -1}
            onClick={() => { window.location.hash = 'settings'; }}><SlidersHorizontal size={15} />设置</button>
          <button type="button" role="tab" id="opt-tab-feedback" aria-controls="opt-panel-feedback"
            aria-selected={activeTab === 'feedback'} tabIndex={activeTab === 'feedback' ? 0 : -1}
            onClick={() => { window.location.hash = 'feedback'; }}><MessageSquarePlus size={15} />反馈与诊断</button>
        </nav>

        <div className="opt-tab-panel" role="tabpanel" id="opt-panel-feedback" aria-labelledby="opt-tab-feedback"
          hidden={activeTab !== 'feedback'} tabIndex={0}>
          <FeedbackPanel canReadLogs={activeTab === 'feedback' && (!!settings || !!status)} />
        </div>

        {!settings ? (
          <div role="status" hidden={activeTab !== 'settings'}>{status || '正在加载设置…'}</div>
        ) : (
          <div
            className="opt-settings-panel opt-tab-panel"
            role="tabpanel"
            id="opt-panel-settings"
            aria-labelledby="opt-tab-settings"
            hidden={activeTab !== 'settings'}
            tabIndex={0}
          >
            <div className="opt-layout">
              {/* Left Category Navigation */}
              <aside className="opt-sidebar" aria-label="设置分类">
                <div className="opt-nav-list" role="tablist" aria-orientation="vertical">
                  {categories.map(({ id, label, Icon, badge }) => {
                    const selected = activeCategory === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        className={`opt-nav-item ${selected ? 'active' : ''}`}
                        onClick={() => setActiveCategory(id)}
                      >
                        <Icon size={15} className="opt-nav-icon" aria-hidden="true" />
                        <span className="opt-nav-label">{label}</span>
                        {badge !== undefined && <span className="opt-nav-badge">{badge}</span>}
                      </button>
                    );
                  })}
                </div>
              </aside>

              {/* Right Focused Content Area (all panels stay mounted for hash links & tests) */}
              <main className="opt-content">
                {/* Category 1: General & Appearance */}
                <div className="opt-cat-panel" hidden={activeCategory !== 'general'}>
                  <section className="opt-section" id="appearance">
                    <h2 className="opt-section-title-lg">外观与显示</h2>
                    <div className="opt-card">
                      <div className="opt-row">
                        <div>
                          <div className="opt-row-title">主题模式</div>
                          <div className="opt-row-desc">切换浅色、深色或自动跟随系统外观</div>
                        </div>
                        <div className="theme-segmented">
                          {(
                            [
                              { id: 'system', label: '跟随系统', Icon: Monitor },
                              { id: 'light', label: '浅色', Icon: Sun },
                              { id: 'dark', label: '深色', Icon: Moon },
                            ] as Array<{ id: ThemeMode; label: string; Icon: typeof Monitor }>
                          ).map(({ id, label, Icon }) => (
                            <button
                              key={id}
                              type="button"
                              className={`theme-seg-btn ${(settings.theme ?? 'system') === id ? 'active' : ''}`}
                              onClick={() => changeSettings({ ...settings, theme: id })}
                            >
                              <Icon size={13} />
                              <span>{label}</span>
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="opt-row opt-side-panel-position">
                        <div className="opt-side-panel-help">
                          <div className="opt-row-title">侧边栏位置</div>
                          <p className="opt-row-desc">
                            在 Chrome「设置 → 外观 → 侧边栏」中选择左侧或右侧显示。
                          </p>
                          {sidePanelSettingsError && (
                            <p className="opt-row-desc" role="alert">
                              未能打开设置，请复制 <code className="opt-settings-address-inline">chrome://settings/appearance</code> 到地址栏打开。
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          className="btn-secondary opt-open-browser-settings"
                          onClick={openSidePanelSettings}
                        >
                          <ExternalLink size={13} aria-hidden="true" />
                          打开 Chrome 外观设置
                        </button>
                      </div>

                      <div className="opt-row">
                        <div>
                          <div className="opt-row-title">限制同时展开的工作区数量</div>
                          <div className="opt-row-desc" id="workspace-limit-desc">
                            每个窗口单独计算，包含「未分组」。超过上限时自动收起最早展开的工作区，标签页保持打开。
                          </div>
                        </div>
                        <div className="opt-inline-control">
                          <input
                            type="number"
                            min={1}
                            className="num-input"
                            aria-label="同时展开的工作区上限"
                            aria-describedby="workspace-limit-desc"
                            key={expandedLimit}
                            defaultValue={expandedLimit}
                            disabled={settings.limitExpandedWorkspaces === false}
                            onKeyDown={e => {
                              if (e.key === 'Enter') e.currentTarget.blur();
                            }}
                            onBlur={e => {
                              const value = e.currentTarget.valueAsNumber;
                              if (!Number.isSafeInteger(value) || value < 1) {
                                e.currentTarget.value = String(expandedLimit);
                                return;
                              }
                              changeSettings({ ...settings, maxExpandedWorkspaces: value });
                            }}
                          />
                          <span className="opt-unit-label">个</span>
                          <button
                            type="button"
                            role="switch"
                            aria-label="限制同时展开的工作区数量"
                            aria-checked={settings.limitExpandedWorkspaces !== false}
                            className={`apple-switch ${settings.limitExpandedWorkspaces !== false ? 'on' : ''}`}
                            onClick={() => changeSettings({ ...settings, limitExpandedWorkspaces: settings.limitExpandedWorkspaces === false })}
                          />
                        </div>
                      </div>

                      <div className="opt-row">
                        <div>
                          <div className="opt-row-title">新子标签紧跟父标签</div>
                          <div className="opt-row-desc" id="new-child-first-desc">
                            新建子标签或打开链接时，默认紧跟父标签，关闭后排在子树末尾。新建同级标签页和复制副本始终排在来源标签的整个分支之后。
                          </div>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-label="新子标签紧跟父标签"
                          aria-describedby="new-child-first-desc"
                          aria-checked={settings.newChildFirst !== false}
                          className={`apple-switch ${settings.newChildFirst !== false ? 'on' : ''}`}
                          onClick={() => changeSettings({ ...settings, newChildFirst: settings.newChildFirst === false })}
                        />
                      </div>

                      <div className="opt-row">
                        <div>
                          <div className="opt-row-title">最近访问轨迹</div>
                          <div className="opt-row-desc">在标签右侧用蓝色虚线标出最近两次访问的页面</div>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-label="最近访问轨迹"
                          aria-checked={settings.recentVisitRipples !== false}
                          className={`apple-switch ${settings.recentVisitRipples !== false ? 'on' : ''}`}
                          onClick={() => changeSettings({ ...settings, recentVisitRipples: settings.recentVisitRipples === false })}
                        />
                      </div>

                      {settings.recentVisitRipples !== false && (
                        <PercentSliderRow
                          label="右侧访问轨迹深浅"
                          description="调节右侧蓝色虚线与圆点在平时状态下的颜色深浅（悬停时自动高亮）"
                          value={clampPercent(settings.visitTrailOpacity, DEFAULT_VISIT_TRAIL_OPACITY)}
                          defaultValue={DEFAULT_VISIT_TRAIL_OPACITY}
                          onChange={(visitTrailOpacity) => changeSettings({ ...settings, visitTrailOpacity })}
                        />
                      )}

                      <PercentSliderRow
                        label="左侧来源轨道深浅"
                        description="调节左侧标签来源连线在平时状态下的颜色深浅（悬停关联页时自动高亮）"
                        value={clampPercent(settings.originRailOpacity, DEFAULT_ORIGIN_RAIL_OPACITY)}
                        defaultValue={DEFAULT_ORIGIN_RAIL_OPACITY}
                        onChange={(originRailOpacity) => changeSettings({ ...settings, originRailOpacity })}
                      />

                      <div className="opt-row">
                        <div>
                          <div className="opt-row-title">全屏时自动隐藏侧边栏</div>
                          <div className="opt-row-desc">
                            观看视频或网页全屏演示时自动收起 TabSpace
                          </div>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-label="全屏时自动隐藏侧边栏"
                          aria-checked={Boolean(settings.autoHideSidePanelOnFullscreen)}
                          className={`apple-switch ${settings.autoHideSidePanelOnFullscreen ? 'on' : ''}`}
                          onClick={() =>
                            changeSettings({
                              ...settings,
                              autoHideSidePanelOnFullscreen: !settings.autoHideSidePanelOnFullscreen,
                            })
                          }
                        />
                      </div>
                    </div>
                  </section>

                  <ToolbarSettings value={settings.toolbarOrder}
                    onChange={toolbarOrder => changeSettings({ ...settings, toolbarOrder })} />

                  <TreeColorOptions value={settings.treeColors}
                    onChange={treeColors => changeSettings({ ...settings, treeColors })} />

                  <DedupSettingsSection
                    dedupEnabled={settings.dedupEnabled}
                    dedupNormalizeUrl={settings.dedupNormalizeUrl}
                    cleanupNormalizeUrl={settings.cleanupNormalizeUrl}
                    onToggleDedup={() =>
                      changeSettings({ ...settings, dedupEnabled: !settings.dedupEnabled })
                    }
                    onToggleDedupNormalize={() =>
                      changeSettings({
                        ...settings,
                        dedupNormalizeUrl: !settings.dedupNormalizeUrl,
                      })
                    }
                    onToggleCleanupNormalize={() =>
                      changeSettings({
                        ...settings,
                        cleanupNormalizeUrl: !settings.cleanupNormalizeUrl,
                      })
                    }
                  />

                  <section className="opt-section" id="todo-reminders">
                    <h2 className="opt-section-title-lg">待办提醒</h2>
                    <div className="opt-card">
                      <div className="opt-row">
                        <div>
                          <div className="opt-row-title">待办到期前系统通知</div>
                          <div className="opt-row-desc">在工作区待办截止时间前发送桌面提醒</div>
                        </div>
                        <div className="opt-inline-control">
                          <input
                            type="number"
                            min={1}
                            max={120}
                            className="num-input"
                            aria-label="提前提醒分钟数"
                            title="提前提醒分钟数"
                            value={settings.todoReminderLeadMinutes}
                            onChange={(e) =>
                              changeSettings({
                                ...settings,
                                todoReminderLeadMinutes: Math.max(1, Number(e.target.value) || 15),
                              }, 'reminder-minutes')
                            }
                          />
                          <span className="opt-unit-label">分钟前</span>
                          <button
                            type="button"
                            role="switch"
                            aria-label="待办到期前系统通知"
                            aria-checked={settings.todoReminderEnabled}
                            className={`apple-switch ${settings.todoReminderEnabled ? 'on' : ''}`}
                            onClick={() =>
                              changeSettings({ ...settings, todoReminderEnabled: !settings.todoReminderEnabled })
                            }
                          />
                        </div>
                      </div>
                    </div>
                  </section>
                </div>

                {/* Category 2: Auto Tags & Domain Tags */}
                <div className="opt-cat-panel" hidden={activeCategory !== 'tags'}>
                  <AutoTagRulesSection
                    rules={settings.tagRules}
                    onUpdateRule={updateRule}
                    onAddRule={addRule}
                    onDeleteRule={deleteRule}
                    onMoveRuleByDelta={moveRuleByDelta}
                    onReorderRule={reorderRule}
                    onResetDefaults={() =>
                      changeSettings({
                        ...settings,
                        tagRules: DEFAULT_TAG_RULES.map((rule) => ({ ...rule })),
                      })
                    }
                  />
                  <DomainTagSettings />
                </div>

                {/* Category 3: Organize & Smart Groups */}
                <div className="opt-cat-panel" hidden={activeCategory !== 'organize'}>
                  <SmartGroupRulesSection
                    groups={settings.smartGroupRules}
                    tagRules={settings.tagRules}
                    onUpdateGroup={updateSmartGroup}
                    onToggleGroupTag={toggleSmartGroupTag}
                    onAddGroup={addSmartGroup}
                    onDeleteGroup={deleteSmartGroup}
                    onResetDefaults={() =>
                      changeSettings({
                        ...settings,
                        smartGroupRules: DEFAULT_SMART_GROUP_RULES,
                      })
                    }
                  />

                  <section className="opt-section" id="organize-rules">
                    <h2 className="opt-section-title-lg">噪音清理与整理规则</h2>
                    <div className="opt-card">
                      <div className="opt-row">
                        <div>
                          <div className="opt-row-title">长期未访问天数阈值</div>
                          <div className="opt-row-desc">
                            超过此天数未访问的页面会列入清理候选（默认不勾选，确认后才关闭）
                          </div>
                        </div>
                        <select
                          className="opt-select"
                          aria-label="长期未访问天数阈值"
                          value={settings.cleanupStaleDays}
                          onChange={(e) =>
                            changeSettings({
                              ...settings,
                              cleanupStaleDays: Number(e.target.value) || 7,
                            })
                          }
                        >
                          <option value={3}>3 天</option>
                          <option value={7}>7 天</option>
                          <option value={14}>14 天</option>
                          <option value={30}>30 天</option>
                        </select>
                      </div>

                      <details className="opt-info-disclosure">
                        <summary>
                          <ChevronDown size={14} className="opt-info-chevron" />
                          <span>查看整理顺序与清理保护机制</span>
                        </summary>
                        <div className="opt-info-body">
                          <div className="opt-info-item">
                            <strong>工作区整理顺序：</strong>
                            <span>
                              依次按「自定义分组映射 → 单个标签 → 站点与仓库路径」归组并生成分隔线；保留手动命名的分隔线边界，父子标签树整棵移动不拆散。
                            </span>
                          </div>
                          <div className="opt-info-item">
                            <strong>噪音清理默认项：</strong>
                            <span>
                              重复链接、空白 / 报错 / 登录回调页默认勾选；搜索结果页与长期未访问页默认不勾选，均支持撤销。
                            </span>
                          </div>
                          <div className="opt-info-item">
                            <strong>自动受保护（绝不清理）：</strong>
                            <span>当前活跃页、正在播放声音、已手动打标签、含有子标签的父页。</span>
                          </div>
                        </div>
                      </details>
                    </div>
                  </section>
                </div>

                {/* Category 4: AI Organize */}
                <div className="opt-cat-panel" hidden={activeCategory !== 'ai'}>
                  <section
                    className="opt-section"
                    id="ai-organize"
                  >
                    <h2 className="opt-section-title-lg">DeepSeek AI 整理与清扫</h2>

                    <div className={`opt-card ${highlightAiSection ? 'is-highlighted' : ''}`}>
                      <div className="opt-row opt-row-stack-mobile">
                        <div>
                          <div className="opt-row-title">DeepSeek API Key</div>
                          <div className="opt-row-desc">仅保存在本地浏览器，不会被包含在 JSON 备份中</div>
                        </div>
                        <div className="ai-key-controls">
                          <div className="ai-key-input-wrap">
                            <input
                              className="ai-key-input"
                              type={showDeepSeekKey ? 'text' : 'password'}
                              placeholder="sk-..."
                              autoComplete="off"
                              spellCheck={false}
                              aria-label="DeepSeek API Key"
                              value={settings.deepseekApiKey ?? ''}
                              onChange={(e) => {
                                setDeepseekTestResult(null);
                                changeSettings(
                                  { ...settings, deepseekApiKey: e.target.value },
                                  'deepseekApiKey'
                                );
                              }}
                            />
                            <button
                              type="button"
                              className="inline-blank-icon-btn"
                              title={showDeepSeekKey ? '隐藏 Key' : '显示 Key'}
                              aria-label={showDeepSeekKey ? '隐藏 Key' : '显示 Key'}
                              onClick={() => setShowDeepSeekKey((v) => !v)}
                            >
                              {showDeepSeekKey ? <EyeOff size={13} /> : <Eye size={13} />}
                            </button>
                          </div>
                          <button
                            type="button"
                            className="btn-secondary"
                            disabled={deepseekTesting || !(settings.deepseekApiKey ?? '').trim()}
                            onClick={handleTestDeepSeek}
                          >
                            {deepseekTesting ? '测试中…' : '测试连接'}
                          </button>
                        </div>
                      </div>

                      {deepseekTestResult && (
                        <div className="opt-row ai-test-row">
                          <div
                            className={`deepseek-test-status ${deepseekTestResult.ok ? 'is-ok' : 'is-err'}`}
                            role="status"
                          >
                            {deepseekTestResult.text}
                          </div>
                        </div>
                      )}

                      <div className="opt-row">
                        <div>
                          <div className="opt-row-title">读取页面主标题辅助识别</div>
                          <div className="opt-row-desc">
                            开启后读取未休眠页面的主标题（h1 / 描述，最多 80 字）帮助 AI 判断页面主题
                          </div>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-label="读取页面主标题辅助识别"
                          aria-checked={settings.aiReadPageHeading !== false}
                          className={`apple-switch ${settings.aiReadPageHeading !== false ? 'on' : ''}`}
                          onClick={() =>
                            changeSettings({
                              ...settings,
                              aiReadPageHeading: settings.aiReadPageHeading === false,
                            })
                          }
                        />
                      </div>

                      <div className="opt-row opt-row-stack-mobile">
                        <div>
                          <div className="opt-row-title">数据读取范围</div>
                          <div className="opt-row-desc">标准模式使用页面信息和近期访问统计。深度模式还会按需提取正文摘要。</div>
                        </div>
                        <select className="opt-select" aria-label="数据读取范围" value={settings.aiReading ?? 'deep'}
                          onChange={e => changeSettings({ ...settings, aiReading: e.target.value === 'standard' ? 'standard' : 'deep' })}>
                          <option value="standard">标准模式</option>
                          <option value="deep">深度模式（默认）</option>
                        </select>
                      </div>
                      <div className="opt-row opt-row-stack-mobile">
                        <div>
                          <div className="opt-row-title">排除网站</div>
                          <div className="opt-row-desc">用逗号分隔域名，包含子域名。仅作用于 AI 整理与清扫。</div>
                        </div>
                        <input className="ai-key-input ai-exclusions" aria-label="排除网站" placeholder="mail.example.com, bank.example.com"
                          value={settings.aiExcludedSites ?? ''} onChange={e => changeSettings({ ...settings, aiExcludedSites: e.target.value }, 'aiExcludedSites')} />
                      </div>
                      <div className="opt-row">
                        <div>
                          <div className="opt-row-title">本地摘要缓存</div>
                          <div className="opt-row-desc">只在当前浏览器会话中复用 30 分钟，切换模式或调整排除网站时清除。</div>
                        </div>
                        <button type="button" className="btn-secondary" onClick={async () => {
                          try {
                            const result = await sendMessage({ type: 'CLEAR_AI_CONTEXT' });
                            flashStatus(result.ok ? '摘要缓存已清除' : '清除失败，请重试');
                          } catch { flashStatus('清除失败，请重试'); }
                        }}>清除缓存</button>
                      </div>
                      <div className="opt-privacy-note">
                        首次使用需同意。开启 AI 后在本机统计近 7 天的访问次数与前台停留时间。手动分析时向 DeepSeek 发送标题、精简网址、标签、打开关系、统计、工作区与待办信息。深度模式还可能发送每页最多 280 字正文片段。请排除含私人信息的网站。
                      </div>
                    </div>
                  </section>
                  <AiTitleSettings hasKey={Boolean(settings.deepseekApiKey?.trim())}
                    flush={async () => { await editor.current?.flush(); }} />
                </div>

                {/* Category 5: Snapshots & Local Backup */}
                <div className="opt-cat-panel" hidden={activeCategory !== 'backup'}>
                  <SnapshotSettings
                    beforeRestore={async () => { await editor.current?.flush(); }}
                    afterRestore={async () => {
                      const fresh = await fetchAppState();
                      editor.current?.replace(fresh.settings);
                      applyTheme(fresh.settings.theme);
                    }}
                  />

                  <section className="opt-section" id="backup">
                    <h2 className="opt-section-title-lg">本地数据备份</h2>
                    <div className="opt-card">
                      <div className="opt-row">
                        <div>
                          <div className="opt-row-title">导出 / 导入 JSON</div>
                          <div className="opt-row-desc">
                            导出内容不含 API Key；导入时仅合并恢复点，预览后再选择恢复。
                          </div>
                        </div>
                        <div className="opt-inline-control">
                          <button type="button" className="btn-secondary" onClick={handleExport}>
                            <Download size={14} />
                            导出 JSON
                          </button>
                          <button
                            type="button"
                            className="btn-secondary"
                            disabled={importBusy}
                            onClick={() => fileInputRef.current?.click()}
                          >
                            <Upload size={14} />
                            导入 JSON
                          </button>
                          <input
                            ref={fileInputRef}
                            type="file"
                            accept="application/json"
                            style={{ display: 'none' }}
                            onChange={handleImport}
                          />
                        </div>
                      </div>
                    </div>
                  </section>
                </div>

                <footer className="opt-footer">
                  <button type="button" className="opt-demo-link" onClick={openDemoPage}>
                    演示示例
                  </button>
                </footer>
              </main>
            </div>

            {pendingImport && (
              <dialog
                ref={importDialog}
                className="snapshot-dialog"
                aria-labelledby="import-points-title"
                onCancel={(event) => {
                  if (importBusy) event.preventDefault();
                  else setPendingImport(null);
                }}
              >
                <header className="snapshot-dialog-head">
                  <h2 id="import-points-title">选择要导入的恢复点</h2>
                </header>
                <p className="snapshot-help">
                  备份超出当前 50 份上限，还能新增 {pendingImport.capacity} 份。请取消部分选择，或先取消导入并删除不需要的本地快照。未选记录仍保留在原备份文件中。
                </p>
                <div className="snapshot-preview-body">
                  {pendingImport.data.snapshots.map((point) => (
                    <label className="snapshot-choice" key={point.id}>
                      <input
                        type="checkbox"
                        disabled={importBusy}
                        checked={importSelection.has(point.id)}
                        onChange={(event) => {
                          setImportSelection((previous) => {
                            const next = new Set(previous);
                            if (event.target.checked) next.add(point.id);
                            else next.delete(point.id);
                            return next;
                          });
                        }}
                      />
                      {point.label} · {new Date(point.createdAt).toLocaleString('zh-CN')}
                    </label>
                  ))}
                </div>
                {status.startsWith('备份导入失败') && (
                  <p className="snapshot-error" role="alert">{status}</p>
                )}
                <footer className="snapshot-dialog-foot">
                  <span>
                    已选 {importSelection.size} 份 / 可新增 {pendingImport.capacity} 份
                  </span>
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={importBusy}
                    onClick={() => setPendingImport(null)}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={
                      importBusy ||
                      !importSelection.size ||
                      importSelection.size > pendingImport.capacity
                    }
                    onClick={() =>
                      void importPoints({
                        ...pendingImport.data,
                        snapshots: pendingImport.data.snapshots.filter((point) =>
                          importSelection.has(point.id)
                        ),
                      })
                    }
                  >
                    {importBusy ? '导入中…' : '导入所选恢复点'}
                  </button>
                </footer>
              </dialog>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

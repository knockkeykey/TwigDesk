import { AiSetup, useAiSetup } from '../shared/aiSetup';
import { completeQuest } from '../shared/quests';
import { DeepSeekKeyLink, focusAiKey } from '../shared/AiKeyDialog';
import { SidePanelSettings } from './SidePanelSettings';
import { QuestPanel, QuestReturn } from './QuestPanel';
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
  AlertCircle,
  ArrowDown,
  Bell,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  Clock,
  Database,
  Download,
  Eye,
  EyeOff,
  FileJson2,
  FolderKanban,
  GitBranch,
  GitFork,
  GitPullRequest,
  GlobeLock,
  HardDrive,
  Heading1,
  KeyRound,
  Layers,
  ListFilter,
  Maximize2,
  MessageSquarePlus,
  Monitor,
  Moon,
  Palette,
  Play,
  Route,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Sprout,
  Sun,
  Tag,
  Trash2,
  Upload,
} from 'lucide-react';
import { CategoryHero, SettingRowLead } from './SettingsParts';
import { fetchAppState, sendMessage } from '../shared/runtime';
import { collectStashedImages, deleteImageBlobs, exportImageBackup, prepareImageBackup } from '../shared/imageStash';
import { normalizeSnapshotBackup, type FullSnapshotBackup } from '../shared/snapshotBackup';
import { SNAPSHOT_LIMIT, type SnapshotList } from '../shared/snapshots';
import { applyTheme } from '../shared/theme';
import type { Settings, ThemeMode } from '../shared/types';
import { workspaceLimit } from '../shared/workspaceExpansion';
import { SettingsEditor } from './settingsEditor';
import { AutoTagRulesSection } from './AutoTagRulesSection';
import { DedupSettingsSection } from './DedupSettingsSection';
import { SmartGroupRulesSection } from './SmartGroupRulesSection';
import { SnapshotSettings } from './SnapshotSettings';
import './options.css';

const categoryIds = ['general', 'appearance', 'tags', 'organize', 'ai', 'backup'] as const;
type SettingsCategory = typeof categoryIds[number];

function categoryFromHash(hash: string): SettingsCategory | null {
  switch (hash.replace(/^#/, '')) {
    case 'toolbar':
    case 'appearance':
    case 'tree-colors':
      return 'appearance';
    case 'general':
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
    case 'quest-deepseek':
    case 'ai-organize':
      return 'ai';
    case 'quest-snapshot':
    case 'snapshots':
    case 'backup':
      return 'backup';
    default:
      return categoryIds.find(id => hash === `#settings/${id}`) ?? null;
  }
}

type ImportPoints = Awaited<ReturnType<typeof normalizeSnapshotBackup>>;

export const App: React.FC = () => {
  const [locationHash, setLocationHash] = useState(window.location.hash);
  const activeTab = locationHash === '#feedback' ? 'feedback' : locationHash === '#quests' ? 'quests' : 'settings';
  const [activeCategory, setActiveCategory] = useState<SettingsCategory>(
    () => categoryFromHash(window.location.hash) ?? 'general'
  );
  const [settings, setSettings] = useState<Settings | null>(null);
  const setup = useAiSetup(locationHash);
  const apiKey = setup.pending ? setup.draft : settings?.deepseekApiKey ?? '';
  const [backupNotice, setBackupNotice] = useState('');
  const [status, setStatus] = useState('');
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
    statusTimer.current = setTimeout(() => setStatus(''), duration);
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
    if (activeTab === 'quests') window.scrollTo(0, 0);
    if (!settings || activeTab !== 'settings') return;
    const id = locationHash === '#domain-tags' ? 'auto-tags' : locationHash.slice(1);
    const mapped = categoryFromHash(locationHash);
    if (mapped) setActiveCategory(mapped);
    if (!id) return;
    const frame = requestAnimationFrame(() => {
      if (id === 'ai-organize') focusAiKey();
      else document.getElementById(id)?.scrollIntoView({ block: 'start' });
    });
    setHighlightAiSection(id === 'ai-organize');
    const timer = setTimeout(() => setHighlightAiSection(false), 2200);
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
  }, [Boolean(settings), locationHash, activeTab]);

  const handleTestDeepSeek = async () => {
    if (!settings || !editor.current || deepseekTesting) return;
    const entry = setup.pending;
    const valid = () => setup.isCurrent(entry) && (entry
      ? location.hash === '#ai-organize'
      : editor.current?.current.deepseekApiKey === settings.deepseekApiKey);
    setDeepseekTesting(true);
    setDeepseekTestResult(null);
    try {
      await editor.current.flush();
      if (!valid()) return;
      const res = await sendMessage<{ ok: boolean; error?: string }>({ type: 'TEST_DEEPSEEK_CONNECTION', apiKey });
      if (!valid()) return;
      if (res?.ok) {
        if (entry) {
          // Do not let a partial or failed key wake an enabled title queue.
          const latest = (await fetchAppState()).settings;
          if (!valid()) return;
          if (latest.deepseekApiKey?.trim() && latest.deepseekApiKey !== settings.deepseekApiKey) {
            setDeepseekTestResult({ ok: false, text: '其他页面已修改密钥，请刷新后重试' });
            return;
          }
          editor.current.update({ ...latest, deepseekApiKey: apiKey.trim() });
          await editor.current.flush();
          if (!valid()) return;
          if (editor.current.current.deepseekApiKey !== apiKey.trim()) {
            setDeepseekTestResult({ ok: false, text: '连接成功，但密钥未保存，请重试' });
            return;
          }
          void completeQuest('deepseek').catch(() => {});
          setShowDeepSeekKey(false);
          setup.end(true);
        }
        setDeepseekTestResult({ ok: true, text: '连接成功，AI API 可用' });
      } else {
        setDeepseekTestResult({ ok: false, text: res?.error || '连接失败，请检查 API Key' });
      }
    } catch {
      if (valid()) setDeepseekTestResult({ ok: false, text: '测试请求失败，请检查网络' });
    } finally {
      setDeepseekTesting(false);
    }
  };

  const changeSettings = (next: Settings) => {
    editor.current?.update(next);
  };

  // ==================== Export / Import ====================

  const showBackupStatus = (message: string, duration = 0) => {
    // Keep persistent warnings next to the backup controls so they never cover the page.
    if (duration) {
      setBackupNotice('');
      flashStatus(message, duration);
    } else {
      clearTimeout(statusTimer.current);
      setStatus('');
      setBackupNotice(message);
    }
  };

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
      a.download = `twigdesk-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      showBackupStatus(res.titlesUnavailable ? '已导出工作区，但 AI 标题缓存读取失败，未包含标题记录' : backup.missingImages.length ? `完整备份已导出，但有 ${backup.missingImages.length} 张原图缺失；文件已记录缺失项` : '已导出完整备份（含历史快照与原图，不含 API Key）', backup.missingImages.length ? 0 : 6000);
    } catch (error) { showBackupStatus(`备份导出失败：${error instanceof Error ? error.message : '请重试'}`); }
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
      showBackupStatus(res.titlesUnavailable ? '工作区备份导入成功，但 AI 标题未能导入' : `备份导入成功，新增 ${res.added ?? 0} 份恢复点；可在「快照与恢复」预览，不会立即打开网页${res.missingImages?.length ? `；有 ${res.missingImages.length} 张原图缺失` : ''}`, res.missingImages?.length ? 0 : 8000);
    } catch (error) {
      showBackupStatus(`备份导入失败：${error instanceof Error ? error.message : '请重试'}`);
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
    setBackupNotice('');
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
      showBackupStatus(`备份导入失败：${error instanceof Error ? error.message : '请重试'}`);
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

  const expandedLimit = workspaceLimit(settings?.maxExpandedWorkspaces);
  const enabledTagCount = settings ? settings.tagRules.filter((r) => r.enabled).length : 0;
  const enabledGroupCount = settings ? settings.smartGroupRules.filter((g) => g.enabled).length : 0;

  const categories: Array<{
    id: SettingsCategory;
    label: string;
    Icon: typeof SlidersHorizontal;
    hint: string;
  }> = [
    { id: 'general', label: '常规', Icon: SlidersHorizontal, hint: '标签页顺序、重复页、提醒' },
    { id: 'appearance', label: '外观', Icon: Palette, hint: '主题、工具栏、标签树配色' },
    { id: 'tags', label: '标签规则', Icon: Tag, hint: `标签规则已启用 ${enabledTagCount} 条` },
    { id: 'organize', label: '分组与清扫', Icon: FolderKanban, hint: `已启用 ${enabledGroupCount} 条分组规则` },
    { id: 'ai', label: 'AI 整理与标题', Icon: Sparkles, hint: '连接 AI、精简标题' },
    { id: 'backup', label: '快照与备份', Icon: HardDrive, hint: '恢复工作区、导入和导出' },
  ];

  return (
    <div className="opt-shell">
      <div className="opt-container">
        <StorageNotice />
        <header className="opt-header">
          <img
            className="opt-brand-icon"
            src="/icons/icon-48.png"
            width={40}
            height={40}
            alt=""
            draggable={false}
          />
          <div className="opt-header-copy">
            <h1 className="opt-title">TwigDesk 设置</h1>
            <p className="opt-subtitle">{activeTab === 'settings' ? '选择要调整的功能，修改后会自动保存。' : activeTab === 'quests' ? '跟着任务熟悉侧边栏的常用操作。' : '提交使用反馈，查看诊断信息。'}</p>
          </div>
        </header>

        <nav className="opt-tabs" role="tablist" aria-label="设置、新手任务与反馈"
          onKeyDown={event => {
            const ids = ['settings', 'quests', 'feedback'];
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
          <button type="button" role="tab" id="opt-tab-quests" aria-controls="opt-panel-quests"
            aria-selected={activeTab === 'quests'} tabIndex={activeTab === 'quests' ? 0 : -1}
            onClick={() => { window.location.hash = 'quests'; }}><Sprout size={16} />新手任务</button>
          <button type="button" role="tab" id="opt-tab-feedback" aria-controls="opt-panel-feedback"
            aria-selected={activeTab === 'feedback'} tabIndex={activeTab === 'feedback' ? 0 : -1}
            onClick={() => { window.location.hash = 'feedback'; }}><MessageSquarePlus size={15} />反馈与诊断</button>
        </nav>

        <div className="opt-tab-panel" role="tabpanel" id="opt-panel-quests" aria-labelledby="opt-tab-quests"
          hidden={activeTab !== 'quests'} tabIndex={0}>
          {activeTab === 'quests' && <QuestPanel toolbar={settings?.toolbarOrder} searchHidden={settings?.toolbarSearchHidden} />}
        </div>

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
            <div className="opt-status" role="status">{status}</div>
            <div className="opt-layout">
              {/* Left Category Navigation */}
              <aside className="opt-sidebar" aria-label="设置分类">
                <div className="opt-nav-list" role="tablist" aria-orientation="vertical">
                  {categories.map(({ id, label, Icon, hint }) => {
                    const selected = activeCategory === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        className={`opt-nav-item ${selected ? 'active' : ''}`}
                        onClick={() => {
                          setActiveCategory(id);
                          const hash = `#settings/${id}`;
                          history.replaceState(null, '', hash);
                          setLocationHash(hash);
                          window.scrollTo(0, 0);
                        }}
                      >
                        <Icon size={15} className="opt-nav-icon" aria-hidden="true" />
                        <span className="opt-nav-copy">
                          <span className="opt-nav-label">{label}</span>
                          <span className="opt-nav-hint">{hint}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </aside>

              {/* Right Focused Content Area (all panels stay mounted for hash links & tests) */}
              <main className="opt-content">
                {/* General */}
                <div className="opt-cat-panel" hidden={activeCategory !== 'general'}>
                  <CategoryHero
                    art="general"
                    tint="blue"
                    title="常规设置"
                    description="调整侧边栏里标签页的排列方式，决定重复打开网页时是否保留新标签页。"
                  >
                    <nav className="opt-jump-links" aria-label="常规设置快捷导航">
                      <a href="#general">工作区与标签页<ArrowDown size={13} /></a>
                      <a href="#dedup">重复标签页<ArrowDown size={13} /></a>
                      <a href="#todo-reminders">待办提醒<ArrowDown size={13} /></a>
                    </nav>
                  </CategoryHero>
                  <section className="opt-section" id="general">
                    <h2 className="opt-section-title-lg">
                      <SlidersHorizontal size={16} aria-hidden="true" />
                      工作区与标签页
                    </h2>
                    <div className="opt-card">
                      <div className="opt-row">
                        <SettingRowLead
                          icon={<Layers size={17} />}
                          tint="blue"
                          title="限制同时展开的工作区数量"
                          description="超过上限会收起最早展开的工作区，网页仍保留。每个窗口单独计数，含「未分组」。"
                          descId="workspace-limit-desc"
                        />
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
                        <SettingRowLead
                          icon={<GitBranch size={17} />}
                          tint="teal"
                          title="新子标签页排在首位"
                          description="新子页紧跟父页。关掉此选项，新子页排在其他子页之后。"
                          descId="new-child-first-desc"
                        />
                        <button
                          type="button"
                          role="switch"
                          aria-label="新子标签页排在首位"
                          aria-describedby="new-child-first-desc"
                          aria-checked={settings.newChildFirst !== false}
                          className={`apple-switch ${settings.newChildFirst !== false ? 'on' : ''}`}
                          onClick={() => changeSettings({ ...settings, newChildFirst: settings.newChildFirst === false })}
                        />
                      </div>

                      <div className="opt-row">
                        <SettingRowLead
                          icon={<GitPullRequest size={17} />}
                          tint="blue"
                          title="新同级标签页紧跟当前分支"
                          description="新页和副本排在当前页及其子页之后。关掉此选项则排在同级末尾。"
                          descId="new-sibling-after-current-desc"
                        />
                        <button
                          type="button"
                          role="switch"
                          aria-label="新同级标签页紧跟当前分支"
                          aria-describedby="new-sibling-after-current-desc"
                          aria-checked={settings.newSiblingAfterCurrent !== false}
                          className={`apple-switch ${settings.newSiblingAfterCurrent !== false ? 'on' : ''}`}
                          onClick={() => changeSettings({ ...settings, newSiblingAfterCurrent: settings.newSiblingAfterCurrent === false })}
                        />
                      </div>

                      <div className="opt-row">
                        <SettingRowLead
                          icon={<Maximize2 size={17} />}
                          tint="purple"
                          title="全屏时自动隐藏侧边栏"
                          description="看视频或全屏演示时自动收起侧边栏，不挡画面。"
                        />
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

                  <DedupSettingsSection
                    dedupEnabled={settings.dedupEnabled}
                    dedupNormalizeUrl={settings.dedupNormalizeUrl}
                    cleanupNormalizeUrl={settings.cleanupNormalizeUrl}
                    onToggleDedup={() =>
                      changeSettings({ ...settings, dedupEnabled: !settings.dedupEnabled })
                    }
                    onDedupNormalizeChange={dedupNormalizeUrl => changeSettings({ ...settings, dedupNormalizeUrl })}
                    onCleanupNormalizeChange={cleanupNormalizeUrl => changeSettings({ ...settings, cleanupNormalizeUrl })}
                  />

                  <section className="opt-section" id="todo-reminders">
                    <h2 className="opt-section-title-lg">
                      <Bell size={16} aria-hidden="true" />
                      待办提醒
                    </h2>
                    <div className="opt-card">
                      <div className="opt-row">
                        <SettingRowLead
                          icon={<Bell size={17} />}
                          tint="orange"
                          title="待办到期前发送桌面通知"
                          description="为设了截止时间的工作区待办选择提前提醒的时间。"
                        />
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
                              })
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

                {/* Appearance */}
                <div className="opt-cat-panel" hidden={activeCategory !== 'appearance'}>
                  <CategoryHero
                    art="appearance"
                    tint="purple"
                    title="侧边栏外观"
                    description="切换明暗主题，调整顶部按钮的顺序和标签树的颜色。"
                  />
                  <section className="opt-section" id="appearance">
                    <h2 className="opt-section-title-lg">
                      <Palette size={16} aria-hidden="true" />
                      主题与界面线索
                    </h2>
                    <div className="opt-card">
                      <div className="opt-row">
                        <SettingRowLead
                          icon={<Sun size={17} />}
                          tint="orange"
                          title="主题模式"
                          description="选浅色、深色，或者跟着电脑系统自动切换。"
                        />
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

                      {activeTab === 'settings' && activeCategory === 'appearance' && <SidePanelSettings />}

                      <PercentSliderRow
                        icon={<Route size={17} />}
                        tint="blue"
                        label="右侧访问轨迹"
                        description="在右侧用蓝色虚线标出刚看过的两页，鼠标放上去会高亮。"
                        toggle={{
                          enabled: settings.recentVisitRipples !== false,
                          onChange: recentVisitRipples => changeSettings({ ...settings, recentVisitRipples }),
                        }}
                        value={clampPercent(settings.visitTrailOpacity, DEFAULT_VISIT_TRAIL_OPACITY)}
                        defaultValue={DEFAULT_VISIT_TRAIL_OPACITY}
                        onChange={(visitTrailOpacity) => changeSettings({ ...settings, visitTrailOpacity })}
                      />

                      <PercentSliderRow
                        icon={<GitFork size={17} />}
                        tint="teal"
                        label="左侧来源轨道"
                        description="在左侧用细线连出「谁打开了谁」，悬停时一眼看清来龙去脉。"
                        toggle={{
                          enabled: settings.originRailEnabled !== false,
                          onChange: originRailEnabled => changeSettings({ ...settings, originRailEnabled }),
                        }}
                        value={clampPercent(settings.originRailOpacity, DEFAULT_ORIGIN_RAIL_OPACITY)}
                        defaultValue={DEFAULT_ORIGIN_RAIL_OPACITY}
                        onChange={(originRailOpacity) => changeSettings({ ...settings, originRailOpacity })}
                      />
                    </div>
                  </section>

                  <ToolbarSettings value={settings.toolbarOrder} searchWidth={settings.toolbarSearchWidth}
                    searchIndex={settings.toolbarSearchIndex} searchHidden={settings.toolbarSearchHidden}
                    onChange={patch => changeSettings({ ...settings, ...patch })} />

                  <TreeColorOptions value={settings.treeColors}
                    onChange={treeColors => changeSettings({ ...settings, treeColors })} />
                </div>

                <AiSetup.Provider value={setup.begin}>
                {/* Auto Tags & Domain Tags */}
                <div className="opt-cat-panel" hidden={activeCategory !== 'tags'}>
                  <AutoTagRulesSection settings={settings} active={activeCategory === 'tags'}
                    onChange={changeSettings} />
                </div>

                {/* Organize & Smart Groups */}
                <div className="opt-cat-panel" hidden={activeCategory !== 'organize'}>
                  <CategoryHero
                    art="organize"
                    tint="green"
                    title="整理与清扫"
                    description="点「整理」时按规则给网页分组，点「清扫」时先预览可以关闭的标签页。"
                  />
                  <SmartGroupRulesSection
                    groups={settings.smartGroupRules}
                    tagRules={settings.tagRules}
                    onChange={(smartGroupRules) => changeSettings({ ...settings, smartGroupRules })}
                  />

                  <section className="opt-section" id="organize-rules">
                    <h2 className="opt-section-title-lg">
                      <ListFilter size={16} aria-hidden="true" />
                      清扫建议与保护范围
                    </h2>
                    <div className="opt-card">
                      <div className="opt-row">
                        <SettingRowLead
                          icon={<Clock size={17} />}
                          tint="orange"
                          title="多久没看算「长期未访问」"
                          description="清扫时会列出超过这个天数没看过的网页，默认不勾选。"
                        />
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
                          <span>整理时如何分组？清扫时会保留哪些网页？</span>
                        </summary>
                        <div className="opt-info-body">
                          <div className="opt-info-item">
                            <FolderKanban size={14} className="opt-info-item-icon" aria-hidden="true" />
                            <div>
                              <strong>整理顺序</strong>
                              <span>先按自定义分组，再按标签，最后按网站归类。手动命名的分隔线和父子标签树不会被拆散。</span>
                            </div>
                          </div>
                          <div className="opt-info-item">
                            <ListFilter size={14} className="opt-info-item-icon" aria-hidden="true" />
                            <div>
                              <strong>清扫建议</strong>
                              <span>本地清扫默认勾选重复页、空白页、报错页和登录跳转页。搜索页和久未访问页默认不勾选。AI 清扫需要手动勾选。</span>
                            </div>
                          </div>
                          <div className="opt-info-item">
                            <ShieldCheck size={14} className="opt-info-item-icon" aria-hidden="true" />
                            <div>
                              <strong>自动保护</strong>
                              <span>本地清扫会保留当前页、固定页、正在播放声音的页面、带手动标签、表情或命中清扫保护规则的页面，以及有子页的父标签页。</span>
                            </div>
                          </div>
                        </div>
                      </details>
                    </div>
                  </section>
                </div>

                {/* AI Organize */}
                <div className="opt-cat-panel" hidden={activeCategory !== 'ai'}>
                  {locationHash === '#quest-deepseek' && <QuestReturn id="deepseek" hasKey={Boolean(settings.deepseekApiKey?.trim())} />}
                  <CategoryHero
                    art="ai"
                    tint="indigo"
                    title="AI 整理与标题精简"
                    description="填写 API Key 后，AI 可以帮你归类网页、精简标题。"
                  />
                  <section
                    className="opt-section"
                    id="ai-organize"
                  >
                    <h2 className="opt-section-title-lg">
                      <Sparkles size={16} aria-hidden="true" />
                      AI 助手
                    </h2>

                    <div className={`opt-card ${highlightAiSection ? 'is-highlighted' : ''}`}>
                      <div className="opt-row opt-row-stack-mobile">
                        <SettingRowLead
                          icon={<KeyRound size={17} />}
                          tint="indigo"
                          title="AI API Key"
                          description="密钥保存在本机，导出备份时不会包含密钥。"
                          extra={<DeepSeekKeyLink />}
                        />
                        <div className="ai-key-controls">
                          <div className="ai-key-input-wrap">
                            <input
                              id="deepseek-key"
                              className="ai-key-input"
                              type={showDeepSeekKey ? 'text' : 'password'}
                              placeholder="sk-..."
                              autoComplete="off"
                              spellCheck={false}
                              aria-label="AI API Key"
                              value={apiKey}
                              disabled={!!setup.pending && deepseekTesting}
                              onChange={(e) => {
                                setDeepseekTestResult(null);
                                if (setup.pending) setup.setDraft(e.target.value);
                                else changeSettings({ ...settings, deepseekApiKey: e.target.value });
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
                            disabled={deepseekTesting || !apiKey.trim()}
                            onClick={handleTestDeepSeek}
                          >
                            {deepseekTesting ? '测试中…' : '测试连接'}
                          </button>
                        </div>
                      </div>

                      {setup.pending && (
                        <div className="opt-row ai-setup-return">
                          <span>测试成功后保存密钥，{setup.pending.label}。</span>
                          <button className="btn-secondary" onClick={() => {
                            setup.end();
                            setDeepseekTestResult(null);
                            setShowDeepSeekKey(false);
                          }}>取消续接</button>
                        </div>
                      )}
                      {deepseekTestResult && (
                        <div className="opt-row ai-test-row">
                          <div
                            className={`deepseek-test-status ${deepseekTestResult.ok ? 'is-ok' : 'is-err'}`}
                            role="status"
                          >
                            {deepseekTestResult.ok
                              ? <CheckCircle2 size={15} aria-hidden="true" />
                              : <AlertCircle size={15} aria-hidden="true" />}
                            <span>{deepseekTestResult.text}</span>
                          </div>
                        </div>
                      )}

                      <div className="opt-row">
                        <SettingRowLead
                          icon={<Heading1 size={17} />}
                          tint="blue"
                          title="顺带读取网页大标题"
                          description="帮 AI 看一眼未休眠页面的主标题（最多 80 字），判断主题更准。"
                        />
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
                        <SettingRowLead
                          icon={<BookOpen size={17} />}
                          tint="purple"
                          title="AI 可以看多少内容"
                          description="标准模式不读取正文。深度模式会按需提取部分网页正文供 AI 分析。"
                        />
                        <select className="opt-select" aria-label="数据读取范围" value={settings.aiReading ?? 'deep'}
                          onChange={e => changeSettings({ ...settings, aiReading: e.target.value === 'standard' ? 'standard' : 'deep' })}>
                          <option value="standard">标准模式</option>
                          <option value="deep">深度模式（默认）</option>
                        </select>
                      </div>
                      <div className="opt-row opt-row-stack-mobile">
                        <SettingRowLead
                          icon={<GlobeLock size={17} />}
                          tint="orange"
                          title="不让 AI 看的网站"
                          description="用逗号隔开域名（自动包含子域名），仅对 AI 整理和清扫生效。"
                        />
                        <input className="ai-key-input ai-exclusions" aria-label="排除网站" placeholder="mail.example.com, bank.example.com"
                          value={settings.aiExcludedSites ?? ''} onChange={e => changeSettings({ ...settings, aiExcludedSites: e.target.value })} />
                      </div>
                      <div className="opt-row">
                        <SettingRowLead
                          icon={<Database size={17} />}
                          tint="teal"
                          title="本地摘要缓存"
                          description="分析过的摘要临时记 30 分钟，换模式或改排除名单会自动清掉。"
                        />
                        <button type="button" className="btn-secondary" onClick={async () => {
                          try {
                            const result = await sendMessage({ type: 'CLEAR_AI_CONTEXT' });
                            flashStatus(result.ok ? '摘要缓存已清除' : '清除失败，请重试');
                          } catch { flashStatus('清除失败，请重试'); }
                        }}>
                          <Trash2 size={13} aria-hidden="true" />
                          清除缓存
                        </button>
                      </div>
                      <div className="opt-privacy-note">
                        <ShieldCheck size={16} className="opt-privacy-icon" aria-hidden="true" />
                        <div className="opt-privacy-list">
                          <strong>隐私说明</strong>
                          <span>仅在你手动分析时，才把标题、精简网址、标签、工作区与近 7 天访问统计发给 AI。</span>
                          <span>深度模式会额外附带每页最多 280 字正文片段；邮箱、网银等私人网站请先加到上方排除名单。</span>
                        </div>
                      </div>
                    </div>
                  </section>
                  <AiTitleSettings hasKey={Boolean(settings.deepseekApiKey?.trim())}
                    flush={async () => { await editor.current?.flush(); }} />
                </div>

                </AiSetup.Provider>
                {/* Snapshots & Local Backup */}
                <div className="opt-cat-panel" hidden={activeCategory !== 'backup'}>
                  {locationHash === '#quest-snapshot' && <QuestReturn id="snapshot" />}
                  <CategoryHero
                    art="backup"
                    tint="teal"
                    title="快照与本地备份"
                    description="从快照找回之前的工作区，或导出备份文件，在另一台电脑上恢复。"
                  />
                  <SnapshotSettings
                    beforeRestore={async () => { await editor.current?.flush(); }}
                    afterRestore={async () => {
                      const fresh = await fetchAppState();
                      editor.current?.replace(fresh.settings);
                      applyTheme(fresh.settings.theme);
                    }}
                  />

                  <section className="opt-section" id="backup">
                    <h2 className="opt-section-title-lg">
                      <FileJson2 size={16} aria-hidden="true" />
                      本地文件备份
                    </h2>
                    <div className="opt-card">
                      <div className="opt-row">
                        <SettingRowLead
                          icon={<HardDrive size={17} />}
                          tint="teal"
                          title="导出 / 导入备份文件"
                          description="备份不含 API Key。导入后会先生成恢复点，预览确认后再恢复。"
                        />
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
                    {backupNotice && !pendingImport && <p className="snapshot-error" role="alert">{backupNotice}</p>}
                  </section>
                </div>

                <footer className="opt-footer">
                  <button type="button" className="opt-demo-link" onClick={openDemoPage}>
                    <Play size={12} aria-hidden="true" />
                    打开演示示例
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
                {backupNotice.startsWith('备份导入失败') && (
                  <p className="snapshot-error" role="alert">{backupNotice}</p>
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

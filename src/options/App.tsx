import { WorkspaceBallSettings } from './WorkspaceBallSettings';
import { LanguageSetting } from './LanguageSetting';
import { language, tr } from '../shared/i18n';
import { isOfficialStoreInstall, trackUiEvent } from '../shared/analytics';
import { AiSetup, useAiSetup } from '../shared/aiSetup';
import { aiProviderFor } from '../shared/aiProvider';
import { isAiConfigured } from '../shared/aiClient';
import { completeQuest, quests } from '../shared/quests';
import { useQuests } from '../shared/useQuests';
import { focusAiKey } from '../shared/AiKeyDialog';
import { SidePanelSettings } from './SidePanelSettings';
import { QuestPanel, QuestReturn } from './QuestPanel';
import { ToolbarSettings } from './ToolbarSettings';
import { AiMasterSwitch } from './AiMasterSwitch';
import { AiSettingsPanel, type AiSubTab } from './AiSettingsPanel';
import { AiTitleSettings } from './AiTitleSettings';
import { useAiTitles } from '../shared/useAiTitles';
import { PercentSliderRow, TreeColorOptions } from './TreeColorSettings';
import { MotionSettings } from './MotionSettings';
import { useIconHover } from '../shared/iconMotion';
import { MotionCurveContext } from '../shared/motion';
import {
  clampPercent,
  DEFAULT_ORIGIN_RAIL_OPACITY,
  DEFAULT_VISIT_TRAIL_OPACITY,
} from '../shared/treeColors';
import { FeedbackPanel, type FeedbackTab } from './FeedbackPanel';
import { receipts } from './feedback';
import { StorageNotice } from '../shared/StorageNotice';
import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowRight,
  ArrowUpToLine,
  Bell,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Columns2,
  CornerUpLeft,
  Download,
  FileJson2,
  FilePlus2,
  FileText,
  FolderKanban,
  GitBranch,
  GitFork,
  GitPullRequest,
  HardDrive,
  Inbox,
  Layers,
  ListFilter,
  LocateFixed,
  Maximize2,
  Menu,
  MessageSquarePlus,
  Monitor,
  Moon,
  MousePointerClick,
  Palette,
  PanelTopOpen,
  Play,
  Route,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Sprout,
  Sun,
  Tag,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { CategoryHero, SettingRowLead } from './SettingsParts';
import { fetchAppState, sendMessage, subscribeEvents } from '../shared/runtime';
import { collectStashedImages, deleteImageBlobs, exportImageBackup, prepareImageBackup } from '../shared/imageStash';
import { normalizeSnapshotBackup, type FullSnapshotBackup } from '../shared/snapshotBackup';
import { SNAPSHOT_LIMIT, type SnapshotList } from '../shared/snapshots';
import { applyTheme } from '../shared/theme';
import { notifyOptionsPageReady } from '../shared/extensionPage';
import type { Settings, ThemeMode } from '../shared/types';
import { DEFAULT_EXPANDED_WORKSPACES, workspaceLimit } from '../shared/workspaceExpansion';
import { DEFAULT_EXPANDED_TREES, treeLimit } from '../shared/treeExpansion';
import { SettingsEditor } from './settingsEditor';
import { AutoTagRulesSection } from './AutoTagRulesSection';
import { CleanupDedupRows, DedupSettingsSection } from './DedupSettingsSection';
import { SmartGroupRulesSection } from './SmartGroupRulesSection';
import { SnapshotSettings } from './SnapshotSettings';
import './options.css';

const categoryIds = ['general', 'appearance', 'tags', 'organize', 'ai', 'backup'] as const;
type SettingsCategory = typeof categoryIds[number];

function categoryFromHash(hash: string): SettingsCategory | null {
  switch (hash.replace(/^#/, '')) {
    case 'toolbar':
    case 'appearance':
    case 'motion':
    case 'tree-colors':
      return 'appearance';
    case 'general':
    case 'dedup':
    case 'todo-reminders':
    case 'links-reminders':
    case 'privacy':
      return 'general';
    case 'auto-tags':
    case 'domain-tags':
      return 'tags';
    case 'organize-rules':
    case 'smart-groups':
      return 'organize';
    case 'ai-titles':
    case 'ai-master':
    case 'ai-features':
    case 'ai-usage':
    case 'ai-privacy':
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

function aiSubTabFromHash(hash: string): AiSubTab | null {
  switch (hash.replace(/^#/, '')) {
    case 'ai-titles':
      return 'titles';
    case 'ai-usage':
    case 'ai-privacy':
      return 'privacy';
    case 'ai-organize':
    case 'ai-features':
    case 'quest-deepseek':
      return 'core';
    default:
      return null;
  }
}

function feedbackTabFromHash(hash: string): FeedbackTab | null {
  switch (hash.replace(/^#/, '')) {
    case 'feedback':
    case 'feedback/submit':
      return '提交反馈';
    case 'feedback/history':
      return '我的反馈';
    case 'feedback/logs':
      return '诊断日志';
    default:
      return null;
  }
}

function hashForFeedbackTab(tab: FeedbackTab): string {
  if (tab === '我的反馈') return '#feedback/history';
  if (tab === '诊断日志') return '#feedback/logs';
  return '#feedback';
}

function isFeedbackHash(hash: string): boolean {
  return hash === '#feedback' || hash.startsWith('#feedback/');
}

type ImportPoints = Awaited<ReturnType<typeof normalizeSnapshotBackup>>;

export const App: React.FC = () => {
  const [storeInstall, setStoreInstall] = useState(false);
  useEffect(() => { void isOfficialStoreInstall().then(setStoreInstall); }, []);
  const [locationHash, setLocationHash] = useState(window.location.hash);
  const activeTab = isFeedbackHash(locationHash) ? 'feedback' : locationHash === '#quests' ? 'quests' : 'settings';
  const [activeCategory, setActiveCategory] = useState<SettingsCategory>(
    () => categoryFromHash(window.location.hash) ?? 'general'
  );
  const [activeAiSubTab, setActiveAiSubTab] = useState<AiSubTab>(
    () => aiSubTabFromHash(window.location.hash) ?? 'core'
  );
  const [feedbackTab, setFeedbackTab] = useState<FeedbackTab>(
    () => feedbackTabFromHash(window.location.hash) ?? '提交反馈'
  );
  const [feedbackBusy, setFeedbackBusy] = useState(false);
  const [receiptCount, setReceiptCount] = useState(() => receipts().length);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [initialSettled, setInitialSettled] = useState(false);
  const aiTitles = useAiTitles(true);
  const aiTitlesEnabled = Boolean(aiTitles.view?.config.enabled);
  const { done: questDone } = useQuests();
  const setup = useAiSetup(locationHash);
  const provider = setup.draft?.provider ?? aiProviderFor(settings);
  const apiKey = setup.pending ? setup.draft?.key ?? '' : settings?.deepseekApiKey ?? '';
  const [backupNotice, setBackupNotice] = useState('');
  const [status, setStatus] = useState('');
  const [showDeepSeekKey, setShowDeepSeekKey] = useState(false);
  const [deepseekTesting, setDeepseekTesting] = useState(false);
  const [deepseekTestResult, setDeepseekTestResult] = useState<{ ok: boolean; text: string; models?: string[] } | null>(null);
  const [highlightAiSection, setHighlightAiSection] = useState(false);
  const [pendingImport, setPendingImport] = useState<{ data: ImportPoints; capacity: number } | null>(null);
  const [importSelection, setImportSelection] = useState<Set<string>>(new Set());
  const [importBusy, setImportBusy] = useState(false);
  const importDialog = useRef<HTMLDialogElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (pendingImport) importDialog.current?.showModal();
    return () => importDialog.current?.close();
  }, [pendingImport]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const editor = useRef<SettingsEditor | null>(null);
  const statusTimer = useRef<ReturnType<typeof setTimeout>>();

  const scrollToTop = () => {
    mainRef.current?.scrollTo(0, 0);
    window.scrollTo(0, 0);
  };

  const section = activeTab === 'settings' ? activeCategory : activeTab;
  const previousSection = useRef<string>();
  useEffect(() => {
    if (!previousSection.current) trackUiEvent('options_opened', { initial_tab: activeTab });
    if (previousSection.current !== section) trackUiEvent('options_section_viewed', { section });
    previousSection.current = section;
  }, [activeTab, section]);

  useEffect(() => {
    const updateHash = () => {
      setLocationHash(window.location.hash);
      const mapped = categoryFromHash(window.location.hash);
      if (mapped) setActiveCategory(mapped);
      const aiSub = aiSubTabFromHash(window.location.hash);
      if (aiSub) setActiveAiSubTab(aiSub);
      const fb = feedbackTabFromHash(window.location.hash);
      if (fb) setFeedbackTab(fb);
    };
    window.addEventListener('hashchange', updateHash);
    return () => window.removeEventListener('hashchange', updateHash);
  }, []);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDrawerOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen]);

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
          async (next, preserveAnalytics, preserveAiEnabled) => {
            const result = await sendMessage<{ ok: boolean }>({ type: 'UPDATE_SETTINGS', settings: next, preserveAnalytics, aiMaster: preserveAiEnabled ? 'preserve' : 'only' });
            if (!result?.ok) throw new Error(tr("设置更新失败"));
          },
          (next) => {
            setSettings(next);
            applyTheme(next.theme);
          },
          flashStatus,
        );
        setSettings(editor.current.current);
        applyTheme(s.settings.theme);
        setInitialSettled(true);
      })
      .catch(() => {
        if (!cancelled) {
          setStatus(tr("未能加载设置，请刷新重试"));
          setInitialSettled(true);
        }
      });
    return () => {
      cancelled = true;
      clearTimeout(statusTimer.current);
    };
  }, []);

  useEffect(() => subscribeEvents(event => {
    if (event.type === 'STATE_UPDATED') editor.current?.syncAiSettings(event.state.settings);
  }), []);

  useEffect(() => {
    if (initialSettled) notifyOptionsPageReady();
  }, [initialSettled]);

  useEffect(() => {
    if (activeTab === 'quests') scrollToTop();
    if (!settings || activeTab !== 'settings') return;
    const id = locationHash === '#domain-tags' ? 'auto-tags' : locationHash.slice(1);
    const mapped = categoryFromHash(locationHash);
    if (mapped) setActiveCategory(mapped);
    const aiSub = aiSubTabFromHash(locationHash);
    if (aiSub) setActiveAiSubTab(aiSub);
    if (!id || id.startsWith('settings/')) return;
    // Setup opens in a background tab. Focus once it becomes visible, since
    // Chrome can defer the first animation frame while switching tabs.
    let frame: number | undefined;
    if (id === 'ai-organize' && settings.aiEnabled === false) {
      document.getElementById('ai-master')?.scrollIntoView({ block: 'center' });
    } else if (id === 'ai-organize') {
      focusAiKey();
      if (document.hidden) document.addEventListener('visibilitychange', focusAiKey, { once: true });
    } else {
      frame = requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: 'start' }));
    }
    setHighlightAiSection(id === 'ai-organize');
    const timer = setTimeout(() => setHighlightAiSection(false), 2200);
    return () => {
      document.removeEventListener('visibilitychange', focusAiKey);
      if (frame !== undefined) cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [Boolean(settings), locationHash, activeTab]);

  const handleTestDeepSeek = async () => {
    if (!settings || settings.aiEnabled === false || !editor.current || deepseekTesting) return;
    const entry = setup.pending;
    const valid = () => editor.current?.current.aiEnabled !== false && setup.isCurrent(entry) && (entry
      ? location.hash === '#ai-organize'
      : editor.current?.current.deepseekApiKey === settings.deepseekApiKey);
    setDeepseekTesting(true);
    setDeepseekTestResult(null);
    try {
      await editor.current.flush();
      if (!valid()) return;
      const isDefaultDeepSeek =
        provider === 'deepseek' &&
        !settings.aiBaseUrl?.trim() &&
        !settings.aiModel?.trim();
      const res = isDefaultDeepSeek
        ? await sendMessage<{ ok: boolean; error?: string; models?: string[] }>({
            type: 'TEST_DEEPSEEK_CONNECTION',
            apiKey,
          })
        : await sendMessage<{ ok: boolean; error?: string; models?: string[] }>({
            type: 'TEST_AI_CONNECTION',
            provider,
            baseUrl: settings.aiBaseUrl,
            model: settings.aiModel,
            apiKey,
          });
      if (!valid()) return;
      if (res?.ok) {
        if (entry) {
          // Do not let a partial or failed key wake an enabled title queue.
          const latest = (await fetchAppState()).settings;
          if (!valid()) return;
          if (latest.deepseekApiKey?.trim() && latest.deepseekApiKey !== settings.deepseekApiKey) {
            setDeepseekTestResult({ ok: false, text: tr("其他页面已修改密钥，请刷新后重试") });
            return;
          }
          editor.current.update({
            ...latest,
            aiProvider: provider,
            aiProviderAuto: false,
            aiBaseUrl: settings.aiBaseUrl,
            aiModel: settings.aiModel,
            deepseekApiKey: apiKey.trim(),
          });
          await editor.current.flush();
          if (!valid()) return;
          if (editor.current.current.deepseekApiKey !== apiKey.trim()) {
            setDeepseekTestResult({ ok: false, text: tr("连接成功，但密钥未保存，请重试") });
            return;
          }
          void completeQuest('deepseek').catch(() => {});
          setShowDeepSeekKey(false);
          trackUiEvent('ai_setup_saved', { provider });
          setup.end(true);
        } else {
          void completeQuest('deepseek').catch(() => {});
        }
        const modelCount = res.models?.length ? tr("（检测到 {0} 个模型）", res.models.length) : '';
        setDeepseekTestResult({
          ok: true,
          text: tr("连接成功，AI 服务可用{0}", modelCount),
          models: res.models,
        });
      } else {
        setDeepseekTestResult({ ok: false, text: res?.error || tr("连接失败，请检查配置与网络") });
      }
    } catch {
      if (valid()) setDeepseekTestResult({ ok: false, text: tr("测试请求失败，请检查网络") });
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
      if (!res?.ok) throw new Error(tr("无法读取工作区数据"));
      const backup = await exportImageBackup(res.data, true);
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `twigdesk-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      trackUiEvent('backup_exported', { full: true, partial: !!(res.titlesUnavailable || backup.missingImages.length) });
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      showBackupStatus(res.titlesUnavailable ? tr("已导出工作区，但 AI 标题缓存读取失败，未包含标题记录") : backup.missingImages.length ? tr("完整备份已导出，但有 {0} 张原图缺失；文件已记录缺失项", backup.missingImages.length) : tr("已导出完整备份（含历史快照与原图，不含 API Key）"), backup.missingImages.length ? 0 : 6000);
    } catch (error) {
      trackUiEvent('operation_failed', { operation: 'export', stage: 'execution' });
      showBackupStatus(tr("备份导出失败：{0}", error instanceof Error ? error.message : tr("请重试")));
    }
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
      if (!res?.ok) throw new Error(res?.error || tr("备份导入失败"));
      setPendingImport(null);
      showBackupStatus(res.titlesUnavailable ? tr("工作区备份导入成功，但 AI 标题未能导入") : tr("备份导入成功，新增 {0} 份恢复点；可在「快照与恢复」预览，不会立即打开网页{1}", res.added ?? 0, res.missingImages?.length ? tr("；有 {0} 张原图缺失", res.missingImages.length) : ''), res.missingImages?.length ? 0 : 8000);
    } catch (error) {
      showBackupStatus(tr("备份导入失败：{0}", error instanceof Error ? error.message : tr("请重试")));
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
      if (!list.ok) throw new Error(list.error || tr("无法读取本地快照"));
      const keys = new Set(list.snapshots.map(point => point.importKey ?? point.id));
      const incoming = normalized.snapshots.filter(point => !keys.has(point.importKey ?? point.id));
      const capacity = Math.max(0, SNAPSHOT_LIMIT - list.snapshots.length);
      if (incoming.length > capacity) {
        setImportSelection(new Set(incoming.map(point => point.id)));
        setPendingImport({ data: { ...normalized, snapshots: incoming }, capacity });
      } else await importPoints(normalized);
    } catch (error) {
      showBackupStatus(tr("备份导入失败：{0}", error instanceof Error ? error.message : tr("请重试")));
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
  const expandedTreeLimit = treeLimit(settings?.maxExpandedTrees);
  const enabledTagCount = settings ? settings.tagRules.filter((r) => r.enabled).length : 0;
  const enabledGroupCount = settings ? settings.smartGroupRules.filter((g) => g.enabled).length : 0;
  const appVersion = typeof chrome !== 'undefined' && chrome.runtime?.getManifest
    ? chrome.runtime.getManifest().version
    : '';
  const questBadge = questDone ? `${questDone.size}/${quests.length}` : '';

  const selectCategory = (id: SettingsCategory) => {
    if (feedbackBusy) return;
    setActiveCategory(id);
    const hash = `#settings/${id}`;
    history.replaceState(null, '', hash);
    setLocationHash(hash);
    setDrawerOpen(false);
    scrollToTop();
  };

  const selectQuests = () => {
    if (feedbackBusy) return;
    const hash = '#quests';
    history.replaceState(null, '', hash);
    setLocationHash(hash);
    setDrawerOpen(false);
    scrollToTop();
  };

  const selectFeedbackTab = (next: FeedbackTab) => {
    if (feedbackBusy) return;
    setFeedbackTab(next);
    const hash = hashForFeedbackTab(next);
    history.replaceState(null, '', hash);
    setLocationHash(hash);
    setDrawerOpen(false);
    scrollToTop();
  };

  const selectAiSubTab = (sub: AiSubTab, targetHash?: string) => {
    setActiveAiSubTab(sub);
    if (targetHash) {
      history.replaceState(null, '', targetHash);
      setLocationHash(targetHash);
      requestAnimationFrame(() => {
        const id = targetHash.replace(/^#/, '');
        document.getElementById(id)?.scrollIntoView({ block: 'start' });
      });
    } else {
      scrollToTop();
    }
  };

  const navigateToAnchor = (hash: string) => {
    window.location.hash = hash;
  };

  const handleToggleAiTitlesFromOverview = () => {
    if (aiTitlesEnabled && aiTitles.view) {
      void aiTitles.run({ kind: 'settings', config: { ...aiTitles.view.config, enabled: false } });
    } else {
      selectAiSubTab('titles', '#ai-titles');
    }
  };

  const enabledAiCount = settings && settings.aiEnabled !== false
    ? [
        settings.organizeUseAi,
        settings.aiOrganizeVirtualFolder,
        settings.cleanupUseAi,
        settings.aiAutoNameVirtualTab,
        settings.aiSemanticSearch,
        aiTitlesEnabled,
      ].filter(Boolean).length
    : 0;

  const iconHover = useIconHover(settings);
  const categories: Array<{
    id: SettingsCategory;
    domId: string;
    label: string;
    Icon: typeof SlidersHorizontal;
    badge?: string;
  }> = [
    { id: 'general', domId: 'opt-tab-general', label: tr("常规"), Icon: SlidersHorizontal },
    { id: 'appearance', domId: 'opt-tab-appearance', label: tr("外观与侧边栏"), Icon: Palette },
    { id: 'tags', domId: 'opt-tab-tags', label: tr("自动标签规则"), Icon: Tag, badge: enabledTagCount > 0 ? String(enabledTagCount) : undefined },
    { id: 'organize', domId: 'opt-tab-organize', label: tr("分组与清扫规则"), Icon: FolderKanban, badge: enabledGroupCount > 0 ? String(enabledGroupCount) : undefined },
    { id: 'ai', domId: 'opt-tab-ai', label: tr("AI 管理"), Icon: Sparkles, badge: enabledAiCount > 0 ? String(enabledAiCount) : undefined },
    { id: 'backup', domId: 'opt-tab-backup', label: tr("快照与本地备份"), Icon: HardDrive },
  ];

  const feedbackNavItems: Array<{
    id: FeedbackTab;
    domId: string;
    label: string;
    Icon: typeof MessageSquarePlus;
    badge?: string;
    matches: (tab: FeedbackTab) => boolean;
  }> = [
    {
      id: '提交反馈',
      domId: 'opt-tab-feedback-submit',
      label: tr("意见反馈"),
      Icon: MessageSquarePlus,
      badge: receiptCount > 0 ? String(receiptCount) : undefined,
      matches: (tab) => tab !== '诊断日志',
    },
    {
      id: '诊断日志',
      domId: 'opt-tab-feedback-logs',
      label: tr("本地诊断日志"),
      Icon: FileText,
      matches: (tab) => tab === '诊断日志',
    },
  ];

  const allNavItems: Array<{ domId: string; selected: boolean; activate: () => void }> = [
    ...categories.map((cat) => ({
      domId: cat.domId,
      selected: activeTab === 'settings' && activeCategory === cat.id,
      activate: () => selectCategory(cat.id),
    })),
    {
      domId: 'opt-tab-quests',
      selected: activeTab === 'quests',
      activate: selectQuests,
    },
    ...feedbackNavItems.map((item) => ({
      domId: item.domId,
      selected: activeTab === 'feedback' && item.matches(feedbackTab),
      activate: () => selectFeedbackTab(item.id),
    })),
  ];

  const handleSidebarKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (feedbackBusy) return;
    const index = allNavItems.findIndex((item) => item.selected);
    const next =
      event.key === 'Home' ? 0
      : event.key === 'End' ? allNavItems.length - 1
      : event.key === 'ArrowDown' ? (index + 1) % allNavItems.length
      : event.key === 'ArrowUp' ? (index - 1 + allNavItems.length) % allNavItems.length
      : null;
    if (next === null) return;
    event.preventDefault();
    const target = allNavItems[next];
    target.activate();
    document.getElementById(target.domId)?.focus();
  };

  const activeFeedbackDomId =
    feedbackNavItems.find((item) => item.matches(feedbackTab))?.domId ?? 'opt-tab-feedback-submit';
  const currentPageTitle =
    activeTab === 'quests'
      ? tr("新手任务")
      : activeTab === 'feedback'
        ? feedbackNavItems.find((item) => item.matches(feedbackTab))?.label ?? feedbackTab
        : categories.find((cat) => cat.id === activeCategory)?.label ?? tr("常规");

  return (
    <div className={`opt-shell ${drawerOpen ? 'is-drawer-open' : ''}`}>
      <header className="opt-mobile-bar">
        <button
          type="button"
          className="opt-menu-btn"
          aria-label={tr("打开导航菜单")}
          aria-expanded={drawerOpen}
          aria-controls="opt-sidebar-nav"
          onClick={() => setDrawerOpen((v) => !v)}
        >
          <Menu size={18} aria-hidden="true" />
        </button>
        <img
          className="opt-mobile-brand-icon"
          src="/icons/icon-48.png"
          width={22}
          height={22}
          alt=""
          draggable={false}
        />
        <span className="opt-mobile-title">{currentPageTitle}</span>
      </header>

      {drawerOpen && (
        <div
          className="opt-drawer-backdrop"
          aria-hidden="true"
          onClick={() => setDrawerOpen(false)}
        />
      )}

      <aside id="opt-sidebar-nav" className="opt-sidebar" aria-label={tr("设置与帮助导航")}>
        <div className="opt-sidebar-brand">
          <img
            className="opt-brand-icon"
            src="/icons/icon-48.png"
            width={26}
            height={26}
            alt=""
            draggable={false}
          />
          <h1 className="opt-brand-name">TwigDesk</h1>
          {appVersion && <span className="opt-brand-version">{appVersion}</span>}
          <button
            type="button"
            className="opt-drawer-close"
            aria-label={tr("关闭导航菜单")}
            onClick={() => setDrawerOpen(false)}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <nav
          {...iconHover}
          className="opt-sidebar-nav"
          role="tablist"
          aria-orientation="vertical"
          aria-label={tr("设置、新手任务与反馈")}
          onKeyDown={handleSidebarKeyDown}
        >
          <div className="opt-nav-group">
            <div className="opt-nav-group-title">{tr("设置")}</div>
            <div className="opt-nav-list">
              {categories.map(({ id, domId, label, Icon, badge }) => {
                const selected = activeTab === 'settings' && activeCategory === id;
                return (
                  <button
                    key={id}
                    id={domId}
                    type="button"
                    role="tab"
                    aria-controls="opt-panel-settings"
                    aria-selected={selected}
                    tabIndex={selected ? 0 : -1}
                    disabled={feedbackBusy}
                    className={`opt-nav-item ${selected ? 'active' : ''}`}
                    onClick={() => selectCategory(id)}
                  >
                    <Icon data-hover-icon={id} size={15} className="opt-nav-icon" aria-hidden="true" />
                    <span className="opt-nav-label">{label}</span>
                    {badge && <span className="opt-nav-badge">{badge}</span>}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="opt-nav-group">
            <div className="opt-nav-group-title">{tr("帮助与反馈")}</div>
            <div className="opt-nav-list">
              <button
                type="button"
                role="tab"
                id="opt-tab-quests"
                aria-controls="opt-panel-quests"
                aria-selected={activeTab === 'quests'}
                tabIndex={activeTab === 'quests' ? 0 : -1}
                disabled={feedbackBusy}
                className={`opt-nav-item ${activeTab === 'quests' ? 'active' : ''}`}
                onClick={selectQuests}
              >
                <Sprout data-hover-icon="quests" size={15} className="opt-nav-icon" aria-hidden="true" />
                <span className="opt-nav-label">{tr("新手任务")}</span>
                {questBadge && <span className="opt-nav-badge">{questBadge}</span>}
              </button>

              <div className="fb-nav">
                {feedbackNavItems.map(({ id, domId, label, Icon, badge, matches }) => {
                  const selected = activeTab === 'feedback' && matches(feedbackTab);
                  return (
                    <button
                      key={id}
                      id={domId}
                      type="button"
                      role="tab"
                      aria-controls="opt-panel-feedback"
                      aria-selected={selected}
                      tabIndex={selected ? 0 : -1}
                      disabled={feedbackBusy}
                      className={`opt-nav-item ${selected ? 'active' : ''}`}
                      onClick={() => selectFeedbackTab(id)}
                    >
                      <Icon data-hover-icon={id === '诊断日志' ? 'logs' : 'feedback'} size={15} className="opt-nav-icon" aria-hidden="true" />
                      <span className="opt-nav-label">{label}</span>
                      {badge && <span className="opt-nav-badge">{badge}</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </nav>

        <footer className="opt-sidebar-footer">
          <button type="button" className="opt-demo-link" onClick={openDemoPage}>
            <Play size={13} aria-hidden="true" />
            <span>{tr("打开演示示例")}</span>
          </button>
        </footer>
      </aside>

      <main className="opt-main" ref={mainRef}>
        <div className="opt-main-inner">
          <StorageNotice />
          <div className="opt-status" role="status">{status}</div>

          <div className="opt-tab-panel" role="tabpanel" id="opt-panel-quests" aria-labelledby="opt-tab-quests"
            hidden={activeTab !== 'quests'} tabIndex={0}>
            {activeTab === 'quests' && <LanguageSetting />}
            {activeTab === 'quests' && <QuestPanel toolbar={settings?.toolbarOrder} searchHidden={settings?.toolbarSearchHidden} />}
          </div>

          <div className="opt-tab-panel" role="tabpanel" id="opt-panel-feedback" aria-labelledby={activeFeedbackDomId}
            hidden={activeTab !== 'feedback'} tabIndex={0}>
            <FeedbackPanel
              canReadLogs={activeTab === 'feedback' && (!!settings || !!status)}
              tab={feedbackTab}
              receiptCount={receiptCount}
              onTabChange={selectFeedbackTab}
              onBusyChange={setFeedbackBusy}
              onReceiptCountChange={setReceiptCount}
            />
          </div>

          {!settings ? (
            <div className="opt-loading-status" role="status" hidden={activeTab !== 'settings'}>{status || tr("正在加载设置…")}</div>
          ) : (
            <div
              className="opt-settings-panel opt-tab-panel"
              role="tabpanel"
              id="opt-panel-settings"
              aria-labelledby={`opt-tab-${activeCategory}`}
              hidden={activeTab !== 'settings'}
              tabIndex={0}
            >
              {/* All panels stay mounted for hash links & tests */}
              <div className="opt-content">
                {/* General */}
                <div className="opt-cat-panel" hidden={activeCategory !== 'general'}>
                  <CategoryHero
                    art="general"
                    tint="blue"
                    title={tr("常规设置")}
                    description={tr("配置工作区和树的展开数量、标签页打开与关闭行为、重复网页自动去重，以及待办到期提醒。")}
                  >
                    <nav className="opt-jump-links" aria-label={tr("常规设置快捷导航")}>
                      <a href="#general">{tr("工作区与标签页")}<ArrowDown size={13} /></a>
                      <a href="#dedup">{tr("打开网页自动去重")}<ArrowDown size={13} /></a>
                      <a href="#todo-reminders">{tr("待办提醒")}<ArrowDown size={13} /></a>
                      <a href="#privacy">{tr("隐私与匿名统计")}<ArrowDown size={13} /></a>
                    </nav>
                  </CategoryHero>
                  {activeTab !== 'quests' && <LanguageSetting />}
                  <section className="opt-section" id="general">
                    <h2 className="opt-section-title-lg">
                      <SlidersHorizontal size={16} aria-hidden="true" />
                      {tr("工作区与标签页")} </h2>
                    <div className="opt-card">
                      <div className="opt-row">
                        <SettingRowLead
                          icon={<Layers size={17} />}
                          tint="blue"
                          title={tr("限制同时展开的工作区数量")}
                          description={tr("超过上限会收起最早展开的工作区，网页仍保留。每个窗口单独计数，含「未分组」。")}
                          descId="workspace-limit-desc"
                        />
                        <div className="opt-inline-control">
                          <input
                            type="number"
                            min={1}
                            className="num-input"
                            aria-label={tr("同时展开的工作区上限")}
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
                          <span className="opt-unit-label">{tr("个")}</span>
                          <button
                            type="button"
                            className="btn-secondary opt-reset-btn"
                            disabled={settings.limitExpandedWorkspaces === false || expandedLimit === DEFAULT_EXPANDED_WORKSPACES}
                            aria-label={tr("恢复同时展开的工作区上限默认值")}
                            title={tr("恢复默认（{0} 个）", DEFAULT_EXPANDED_WORKSPACES)}
                            onClick={() => changeSettings({ ...settings, maxExpandedWorkspaces: DEFAULT_EXPANDED_WORKSPACES })}
                          >
                            {tr("恢复默认")} </button>
                          <button
                            type="button"
                            role="switch"
                            aria-label={tr("限制同时展开的工作区数量")}
                            aria-checked={settings.limitExpandedWorkspaces !== false}
                            className={`apple-switch ${settings.limitExpandedWorkspaces !== false ? 'on' : ''}`}
                            onClick={() => changeSettings({ ...settings, limitExpandedWorkspaces: settings.limitExpandedWorkspaces === false })}
                          />
                        </div>
                      </div>

                      <div className="opt-row">
                        <SettingRowLead
                          icon={<GitBranch size={17} />}
                          tint="blue"
                          title={tr("限制同时展开的树数量")}
                          description={tr("每个工作区分别计数。超过上限会自动收起较早展开的树，网页和树结构都会保留。")}
                          descId="tree-limit-desc"
                        />
                        <div className="opt-inline-control">
                          <input
                            type="number"
                            min={1}
                            className="num-input"
                            aria-label={tr("同时展开的树上限")}
                            aria-describedby="tree-limit-desc"
                            key={expandedTreeLimit}
                            defaultValue={expandedTreeLimit}
                            disabled={settings.limitExpandedTrees === false}
                            onKeyDown={e => {
                              if (e.key === 'Enter') e.currentTarget.blur();
                            }}
                            onBlur={e => {
                              const value = e.currentTarget.valueAsNumber;
                              if (!Number.isSafeInteger(value) || value < 1) {
                                e.currentTarget.value = String(expandedTreeLimit);
                                return;
                              }
                              changeSettings({ ...settings, maxExpandedTrees: value });
                            }}
                          />
                          <span className="opt-unit-label">{tr("棵")}</span>
                          <button
                            type="button"
                            className="btn-secondary opt-reset-btn"
                            disabled={settings.limitExpandedTrees === false || expandedTreeLimit === DEFAULT_EXPANDED_TREES}
                            aria-label={tr("恢复同时展开的树上限默认值")}
                            title={tr("恢复默认（{0} 棵）", DEFAULT_EXPANDED_TREES)}
                            onClick={() => changeSettings({ ...settings, maxExpandedTrees: DEFAULT_EXPANDED_TREES })}
                          >
                            {tr("恢复默认")} </button>
                          <button
                            type="button"
                            role="switch"
                            aria-label={tr("限制同时展开的树数量")}
                            aria-checked={settings.limitExpandedTrees !== false}
                            className={`apple-switch ${settings.limitExpandedTrees !== false ? 'on' : ''}`}
                            onClick={() => changeSettings({ ...settings, limitExpandedTrees: settings.limitExpandedTrees === false })}
                          />
                        </div>
                      </div>

                      <div className="opt-row">
                        <SettingRowLead
                          icon={<ArrowUpToLine size={17} />}
                          tint="blue"
                          title={tr("新标签页排在工作区首位")}
                          description={tr("点击工作区（含「未分组」）的「＋」或从顶部工具栏新建标签页时，新页排在最前面。关闭后排在末尾。")}
                          descId="new-workspace-tab-first-desc"
                        />
                        <button
                          type="button"
                          role="switch"
                          aria-label={tr("新标签页排在工作区首位")}
                          aria-describedby="new-workspace-tab-first-desc"
                          aria-checked={settings.newWorkspaceTabFirst !== false}
                          className={`apple-switch ${settings.newWorkspaceTabFirst !== false ? 'on' : ''}`}
                          onClick={() => changeSettings({ ...settings, newWorkspaceTabFirst: settings.newWorkspaceTabFirst === false })}
                        />
                      </div>

                      <div className="opt-row">
                        <SettingRowLead
                          icon={<GitBranch size={17} />}
                          tint="teal"
                          title={tr("新子标签页排在首位")}
                          description={tr("新子页紧跟父页。关掉此选项，新子页排在其他子页之后。")}
                          descId="new-child-first-desc"
                        />
                        <button
                          type="button"
                          role="switch"
                          aria-label={tr("新子标签页排在首位")}
                          aria-describedby="new-child-first-desc"
                          aria-checked={settings.newChildFirst !== false}
                          className={`apple-switch ${settings.newChildFirst !== false ? 'on' : ''}`}
                          onClick={() => changeSettings({ ...settings, newChildFirst: settings.newChildFirst === false })}
                        />
                      </div>

                      <div className="opt-row">
                        <SettingRowLead
                          icon={<LocateFixed size={17} />}
                          tint="blue"
                          title={tr("后台开子标签页时自动定位当前页")}
                          description={tr("中键、⌘/Ctrl+点击或右键在后台打开子标签时，若当前页不在视野中则自动展开并滚到眼前。")}
                          descId="auto-locate-bg-child-desc"
                        />
                        <button
                          type="button"
                          role="switch"
                          aria-label={tr("后台开子标签页时自动定位当前页")}
                          aria-describedby="auto-locate-bg-child-desc"
                          aria-checked={settings.autoLocateOnBackgroundChild !== false}
                          className={`apple-switch ${settings.autoLocateOnBackgroundChild !== false ? 'on' : ''}`}
                          onClick={() =>
                            changeSettings({
                              ...settings,
                              autoLocateOnBackgroundChild: settings.autoLocateOnBackgroundChild === false,
                            })
                          }
                        />
                      </div>

                      <div className="opt-row">
                        <SettingRowLead
                          icon={<GitPullRequest size={17} />}
                          tint="blue"
                          title={tr("新同级标签页紧跟当前分支")}
                          description={tr("新页和副本排在当前页及其子页之后。关掉此选项则排在同级末尾。")}
                          descId="new-sibling-after-current-desc"
                        />
                        <button
                          type="button"
                          role="switch"
                          aria-label={tr("新同级标签页紧跟当前分支")}
                          aria-describedby="new-sibling-after-current-desc"
                          aria-checked={settings.newSiblingAfterCurrent !== false}
                          className={`apple-switch ${settings.newSiblingAfterCurrent !== false ? 'on' : ''}`}
                          onClick={() => changeSettings({ ...settings, newSiblingAfterCurrent: settings.newSiblingAfterCurrent === false })}
                        />
                      </div>

                      <WorkspaceBallSettings />
                      <div className="opt-row">
                        <SettingRowLead
                          icon={<FilePlus2 size={17} />}
                          tint="green"
                          title={tr("新建空白标签页自动归入当前工作区")}
                          description={tr("按 ⌘T / Ctrl+T 新建空白页时留在当前工作区；关掉此选项则放进「未分组」，适合随手临时搜索。")}
                          descId="new-blank-tab-follow-desc"
                        />
                        <button
                          type="button"
                          role="switch"
                          aria-label={tr("新建空白标签页自动归入当前工作区")}
                          aria-describedby="new-blank-tab-follow-desc"
                          aria-checked={settings.newBlankTabFollowWorkspace !== false}
                          className={`apple-switch ${settings.newBlankTabFollowWorkspace !== false ? 'on' : ''}`}
                          onClick={() =>
                            changeSettings({
                              ...settings,
                              newBlankTabFollowWorkspace: settings.newBlankTabFollowWorkspace === false,
                            })
                          }
                        />
                      </div>

                      <div className="opt-row">
                        <SettingRowLead
                          icon={<CornerUpLeft size={17} />}
                          tint="indigo"
                          title={tr("关闭标签页后切回上次浏览的页面")}
                          description={tr("关闭当前页时自动回到刚才看过的标签页；关掉此选项则跟随浏览器默认切换到相邻页。")}
                          descId="close-tab-return-desc"
                        />
                        <button
                          type="button"
                          role="switch"
                          aria-label={tr("关闭标签页后切回上次浏览的页面")}
                          aria-describedby="close-tab-return-desc"
                          aria-checked={settings.closeTabReturnToPrevious !== false}
                          className={`apple-switch ${settings.closeTabReturnToPrevious !== false ? 'on' : ''}`}
                          onClick={() =>
                            changeSettings({
                              ...settings,
                              closeTabReturnToPrevious: settings.closeTabReturnToPrevious === false,
                            })
                          }
                        />
                      </div>

                      <div className="opt-row">
                        <SettingRowLead
                          icon={<PanelTopOpen size={17} />}
                          tint="orange"
                          title={tr("拖出侧边栏拆分为新窗口")}
                          description={tr("把标签页拖出侧边栏边界时弹出预览并拆成独立窗口；担心误触可关掉此选项。")}
                          descId="drag-tab-new-window-desc"
                        />
                        <button
                          type="button"
                          role="switch"
                          aria-label={tr("拖出侧边栏拆分为新窗口")}
                          aria-describedby="drag-tab-new-window-desc"
                          aria-checked={settings.dragTabToNewWindow !== false}
                          className={`apple-switch ${settings.dragTabToNewWindow !== false ? 'on' : ''}`}
                          onClick={() =>
                            changeSettings({
                              ...settings,
                              dragTabToNewWindow: settings.dragTabToNewWindow === false,
                            })
                          }
                        />
                      </div>
                    </div>
                  </section>

                  <DedupSettingsSection
                    dedupEnabled={settings.dedupEnabled}
                    dedupNormalizeUrl={settings.dedupNormalizeUrl}
                    onToggleDedup={() =>
                      changeSettings({ ...settings, dedupEnabled: !settings.dedupEnabled })
                    }
                    onDedupNormalizeChange={dedupNormalizeUrl => changeSettings({ ...settings, dedupNormalizeUrl })}
                  />

                  <section className="opt-section" id="todo-reminders">
                    <h2 className="opt-section-title-lg">
                      <Bell size={16} aria-hidden="true" />
                      {tr("待办提醒")} </h2>
                    <div className="opt-card">
                      <div className="opt-row">
                        <SettingRowLead
                          icon={<Bell size={17} />}
                          tint="orange"
                          title={tr("待办到期前发送桌面通知")}
                          description={tr("为设了截止时间的工作区待办选择提前提醒的时间。")}
                        />
                        <div className="opt-inline-control">
                          <input
                            type="number"
                            min={1}
                            max={120}
                            className="num-input"
                            aria-label={tr("提前提醒分钟数")}
                            title={tr("提前提醒分钟数")}
                            value={settings.todoReminderLeadMinutes}
                            onChange={(e) =>
                              changeSettings({
                                ...settings,
                                todoReminderLeadMinutes: Math.max(1, Number(e.target.value) || 15),
                              })
                            }
                          />
                          <span className="opt-unit-label">{tr("分钟前")}</span>
                          <button
                            type="button"
                            role="switch"
                            aria-label={tr("待办到期前系统通知")}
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

                  <section className="opt-section" id="privacy">
                    <h2 className="opt-section-title-lg">
                      <ShieldCheck size={16} aria-hidden="true" />
                      {tr("隐私与匿名统计")} </h2>
                    <div className="opt-card">
                      <div className="opt-row">
                        <SettingRowLead
                          icon={<ShieldCheck size={17} />}
                          tint="teal"
                          title={tr("发送匿名使用统计")}
                          description={storeInstall ? tr("使用随机安装编号，记录功能使用时间、操作结果、部分开关、数量和设备环境，由 Cloudflare Workers 转发至 PostHog。优先通过 Netlify 发送，连接失败时依次尝试 Cloudflare Pages 和 Workers 直连。统计不含网址、标题、工作区名称、待办正文、搜索词或密钥。关闭后清空待发记录。")
                            : tr("仅 Chrome 应用商店的 TwigDesk 正式版支持使用统计。当前安装不会记录或发送统计数据。")}
                        />
                        <button
                          type="button"
                          role="switch"
                          aria-label={tr("发送匿名使用统计")}
                          disabled={!storeInstall}
                          aria-checked={storeInstall && settings.analyticsEnabled !== false}
                          className={`apple-switch ${storeInstall && settings.analyticsEnabled !== false ? 'on' : ''}`}
                          onClick={() =>
                            changeSettings({
                              ...settings,
                              analyticsEnabled: settings.analyticsEnabled === false,
                            })
                          }
                        />
                      </div>
                    </div>
                  </section>
                </div>

                {/* Appearance */}
                <div className="opt-cat-panel" hidden={activeCategory !== 'appearance'}>
                  <CategoryHero
                    art="appearance"
                    tint="purple"
                    title={tr("外观与侧边栏")}
                    description={tr("切换明暗主题、调整侧边栏位置与显示行为、自定义顶部工具栏按钮和标签树配色间距。")}
                  >
                    <nav className="opt-jump-links" aria-label={tr("外观与侧边栏快捷导航")}>
                      <a href="#appearance">{tr("主题与侧边栏")}<ArrowDown size={13} /></a>
                      <a href="#motion">{tr("动画曲线")}<ArrowDown size={13} /></a>
                      <a href="#toolbar">{tr("顶部工具栏")}<ArrowDown size={13} /></a>
                      <a href="#tree-colors">{tr("标签树配色与间距")}<ArrowDown size={13} /></a>
                    </nav>
                  </CategoryHero>
                  <section className="opt-section" id="appearance">
                    <h2 className="opt-section-title-lg">
                      <Palette size={16} aria-hidden="true" />
                      {tr("主题与侧边栏")} </h2>
                    <div className="opt-card">
                      <div className="opt-row">
                        <SettingRowLead
                          icon={<Sun size={17} />}
                          tint="orange"
                          title={tr("主题模式")}
                          description={tr("选浅色、深色，或者跟着电脑系统自动切换。")}
                        />
                        <div className="theme-segmented">
                          {(
                            [
                              { id: 'system', label: tr("跟随系统"), Icon: Monitor },
                              { id: 'light', label: tr("浅色"), Icon: Sun },
                              { id: 'dark', label: tr("深色"), Icon: Moon },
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

                      <div className="opt-row">
                        <SettingRowLead
                          icon={<Maximize2 size={17} />}
                          tint="purple"
                          title={tr("全屏时自动隐藏侧边栏")}
                          description={tr("看视频或全屏演示时自动收起侧边栏，不挡画面。")}
                        />
                        <button
                          type="button"
                          role="switch"
                          aria-label={tr("全屏时自动隐藏侧边栏")}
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

                      <div className="opt-row">
                        <SettingRowLead
                          icon={<Columns2 size={17} />}
                          tint="blue"
                          title={tr("宽屏侧边栏自动多列排布")}
                          description={tr("侧边栏拉宽时自动并排显示多列工作区卡片；关掉后始终单列，方便看清更长的网页标题。")}
                          descId="panel-auto-multicolumn-desc"
                        />
                        <button
                          type="button"
                          role="switch"
                          aria-label={tr("宽屏侧边栏自动多列排布")}
                          aria-describedby="panel-auto-multicolumn-desc"
                          aria-checked={settings.panelAutoMultiColumn !== false}
                          className={`apple-switch ${settings.panelAutoMultiColumn !== false ? 'on' : ''}`}
                          onClick={() =>
                            changeSettings({
                              ...settings,
                              panelAutoMultiColumn: settings.panelAutoMultiColumn === false,
                            })
                          }
                        />
                      </div>

                      <div className="opt-row">
                        <SettingRowLead
                          icon={<MousePointerClick size={17} />}
                          tint="teal"
                          title={tr("悬停显示网页详情浮卡")}
                          description={tr("鼠标停在标签页上时弹出完整标题、网址和来源路径；觉得遮挡视线可关掉。")}
                          descId="tab-hover-details-desc"
                        />
                        <button
                          type="button"
                          role="switch"
                          aria-label={tr("悬停显示网页详情浮卡")}
                          aria-describedby="tab-hover-details-desc"
                          aria-checked={settings.tabHoverDetails !== false}
                          className={`apple-switch ${settings.tabHoverDetails !== false ? 'on' : ''}`}
                          onClick={() =>
                            changeSettings({
                              ...settings,
                              tabHoverDetails: settings.tabHoverDetails === false,
                            })
                          }
                        />
                      </div>

                      <PercentSliderRow
                        icon={<Route size={17} />}
                        tint="blue"
                        label={tr("右侧访问轨迹")}
                        description={tr("在右侧用蓝色虚线标出刚看过的两页，鼠标放上去会高亮。")}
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
                        label={tr("左侧来源轨道")}
                        description={tr("在左侧用细线连出「谁打开了谁」，悬停时一眼看清来龙去脉。")}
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

                  <MotionSettings settings={settings} onChange={changeSettings} />

                  <MotionCurveContext.Provider value={settings.motionCurves}>
                    <ToolbarSettings value={settings.toolbarOrder} searchWidth={settings.toolbarSearchWidth}
                      searchIndex={settings.toolbarSearchIndex} searchHidden={settings.toolbarSearchHidden}
                      onChange={patch => changeSettings({ ...settings, ...patch })} />
                  </MotionCurveContext.Provider>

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
                    title={tr("分组与清扫规则")}
                    description={tr("配置点「整理」时的自定义分组规则、点「清扫」时的重复页与久未访问阈值，以及 AI 增强入口。")}
                  >
                    <nav className="opt-jump-links" aria-label={tr("分组与清扫快捷导航")}>
                      <a href="#smart-groups">{tr("自定义分组规则")}<ArrowDown size={13} /></a>
                      <a href="#organize-rules">{tr("清扫规则与保护")}<ArrowDown size={13} /></a>
                    </nav>
                  </CategoryHero>
                  <SmartGroupRulesSection
                    groups={settings.smartGroupRules}
                    tagRules={settings.tagRules}
                    onChange={(smartGroupRules) => changeSettings({ ...settings, smartGroupRules })}
                  />

                  <section className="opt-section" id="organize-rules">
                    <h2 className="opt-section-title-lg">
                      <ListFilter size={16} aria-hidden="true" />
                      {tr("清扫规则与保护范围")} </h2>
                    <div className="opt-card">
                      <CleanupDedupRows
                        cleanupNormalizeUrl={settings.cleanupNormalizeUrl}
                        onCleanupNormalizeChange={cleanupNormalizeUrl => changeSettings({ ...settings, cleanupNormalizeUrl })}
                      />

                      <div className="opt-row">
                        <SettingRowLead
                          icon={<Clock size={17} />}
                          tint="orange"
                          title={tr("多久没看算「长期未访问」")}
                          description={tr("清扫时会列出超过这个天数没看过的网页，默认不勾选。")}
                        />
                        <select
                          className="opt-select"
                          aria-label={tr("长期未访问天数阈值")}
                          value={settings.cleanupStaleDays}
                          onChange={(e) =>
                            changeSettings({
                              ...settings,
                              cleanupStaleDays: Number(e.target.value) || 7,
                            })
                          }
                        >
                          <option value={3}>{tr("3 天")}</option>
                          <option value={7}>{tr("7 天")}</option>
                          <option value={14}>{tr("14 天")}</option>
                          <option value={30}>{tr("30 天")}</option>
                        </select>
                      </div>

                      <div className="opt-row opt-ai-link-row">
                        <SettingRowLead
                          icon={<Sparkles size={17} />}
                          tint="indigo"
                          title={tr("AI 语义整理与清扫")}
                          description={
                            settings.aiEnabled === false
                              ? tr("AI 总开关已关闭")
                              : !isAiConfigured(settings)
                              ? tr("整理和清扫当前使用本地规则。配置 AI 服务后，按已保存的开关执行。")
                              : settings.organizeUseAi || settings.cleanupUseAi
                              ? tr("当前已开启：{0}。可在 AI 管理中调整开关或模型。", [settings.organizeUseAi && tr("AI 语义整理"), settings.cleanupUseAi && tr("AI 语义清扫")].filter(Boolean).join('、'))
                              : tr("默认使用本地规则。如需按任务语义跨站归类或由 AI 识别临时中转页，可在 AI 管理中开启。")
                          }
                        />
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={() => navigateToAnchor('#ai-features')}
                        >
                          {tr("去 AI 管理配置")} <ArrowRight size={13} aria-hidden="true" />
                        </button>
                      </div>

                      <details className="opt-info-disclosure">
                        <summary>
                          <ChevronDown size={14} className="opt-info-chevron" />
                          <span>{tr("整理时如何分组？清扫时会保留哪些网页？")}</span>
                        </summary>
                        <div className="opt-info-body">
                          <div className="opt-info-item">
                            <FolderKanban size={14} className="opt-info-item-icon" aria-hidden="true" />
                            <div>
                              <strong>{tr("整理顺序")}</strong>
                              <span>{tr("先按自定义分组，再按标签，最后按网站归类。手动命名的分隔线和父子标签树不会被拆散。")}</span>
                            </div>
                          </div>
                          <div className="opt-info-item">
                            <ListFilter size={14} className="opt-info-item-icon" aria-hidden="true" />
                            <div>
                              <strong>{tr("清扫建议")}</strong>
                              <span>{tr("本地清扫默认勾选重复页、空白页、报错页和登录跳转页。搜索页和久未访问页默认不勾选。AI 清扫需要手动勾选。")}</span>
                            </div>
                          </div>
                          <div className="opt-info-item">
                            <ShieldCheck size={14} className="opt-info-item-icon" aria-hidden="true" />
                            <div>
                              <strong>{tr("自动保护")}</strong>
                              <span>{tr("本地清扫会保留当前页、固定页、正在播放声音的页面、带手动标签、表情或命中")}<a href="#auto-tags">{tr("自动标签清扫保护规则")}</a>{tr("的页面，以及有子页的父标签页。")}</span>
                            </div>
                          </div>
                        </div>
                      </details>
                    </div>
                  </section>
                </div>

                {/* AI Management Center */}
                <div className="opt-cat-panel" hidden={activeCategory !== 'ai'}>
                  {locationHash === '#quest-deepseek' && settings.aiEnabled !== false && (
                    <QuestReturn id="deepseek" hasKey={isAiConfigured(settings)} />
                  )}
                  <CategoryHero
                    art="ai"
                    tint="indigo"
                    title={tr("AI 管理")}
                    description={tr("统一配置 AI 模型服务、集中开关全部 AI 能力（含标题精简）、管理全局隐私边界与用量统计。")}
                  />
                  <AiMasterSwitch enabled={settings.aiEnabled !== false} ready={isAiConfigured(settings)}
                    toggle={() => {
                      setDeepseekTestResult(null);
                      changeSettings({ ...settings, aiEnabled: settings.aiEnabled === false });
                    }} />
                  <div className="opt-subtabs ai-subtabs" role="tablist" aria-label={tr("AI 管理分类")}>
                    <button
                      type="button"
                      role="tab"
                      id="ai-subtab-core"
                      aria-selected={activeAiSubTab === 'core'}
                      className={`opt-subtab ${activeAiSubTab === 'core' ? 'active' : ''}`}
                      onClick={() => selectAiSubTab('core')}
                    >
                      <Bot size={14} aria-hidden="true" />
                      <span>{tr("模型与开关")}</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      id="ai-subtab-privacy"
                      aria-selected={activeAiSubTab === 'privacy'}
                      className={`opt-subtab ${activeAiSubTab === 'privacy' ? 'active' : ''}`}
                      onClick={() => selectAiSubTab('privacy')}
                    >
                      <ShieldCheck size={14} aria-hidden="true" />
                      <span>{tr("隐私与用量")}</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      id="ai-subtab-titles"
                      aria-selected={activeAiSubTab === 'titles'}
                      className={`opt-subtab ${activeAiSubTab === 'titles' ? 'active' : ''}`}
                      onClick={() => selectAiSubTab('titles')}
                    >
                      <Wand2 size={14} aria-hidden="true" />
                      <span>{tr("AI 标题精简")}</span>
                      {settings.aiEnabled !== false && aiTitlesEnabled && <span className="opt-subtab-badge">{tr("已开")}</span>}
                    </button>
                  </div>
                  <AiSettingsPanel
                    provider={provider}
                    settings={settings}
                    apiKey={apiKey}
                    setup={setup}
                    activeSubTab={activeAiSubTab}
                    aiTitlesEnabled={aiTitlesEnabled}
                    onToggleAiTitles={handleToggleAiTitlesFromOverview}
                    onOpenAiTitles={() => selectAiSubTab('titles', '#ai-titles')}
                    highlightAiSection={highlightAiSection}
                    showKey={showDeepSeekKey}
                    setShowKey={setShowDeepSeekKey}
                    testing={deepseekTesting}
                    testResult={deepseekTestResult}
                    onClearTestResult={() => setDeepseekTestResult(null)}
                    onTestConnection={handleTestDeepSeek}
                    onChangeSettings={changeSettings}
                    onFlashStatus={flashStatus}
                  />
                  <div className="opt-subtab-panel" hidden={activeAiSubTab !== 'titles'}>
                    <AiTitleSettings
                      aiDisabled={settings.aiEnabled === false}
                      provider={provider}
                      hasKey={isAiConfigured(settings)}
                      globalExcludedSites={settings.aiExcludedSites ?? ''}
                      flush={async () => { await editor.current?.flush(); }}
                      titlesState={aiTitles}
                      onJumpToPrivacy={() => selectAiSubTab('privacy', '#ai-privacy')}
                    />
                  </div>
                </div>

                </AiSetup.Provider>
                {/* Snapshots & Local Backup */}
                <div className="opt-cat-panel" hidden={activeCategory !== 'backup'}>
                  {locationHash === '#quest-snapshot' && <QuestReturn id="snapshot" />}
                  <CategoryHero
                    art="backup"
                    tint="teal"
                    title={tr("快照与本地备份")}
                    description={tr("从快照找回之前的工作区，或导出备份文件，在另一台电脑上恢复。")}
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
                      {tr("本地文件备份")} </h2>
                    <div className="opt-card">
                      <div className="opt-row">
                        <SettingRowLead
                          icon={<HardDrive size={17} />}
                          tint="teal"
                          title={tr("导出 / 导入备份文件")}
                          description={tr("备份不含 API Key。导入后会先生成恢复点，预览确认后再恢复。")}
                        />
                        <div className="opt-inline-control">
                          <button type="button" className="btn-secondary" onClick={handleExport}>
                            <Download size={14} />
                            {tr("导出 JSON")} </button>
                          <button
                            type="button"
                            className="btn-secondary"
                            disabled={importBusy}
                            onClick={() => fileInputRef.current?.click()}
                          >
                            <Upload size={14} />
                            {tr("导入 JSON")} </button>
                          <input
                            ref={fileInputRef}
                            type="file"
                            accept="application/json"
                            style={{ display: 'none' }}
                            onChange={handleImport}
                          />
                        </div>
                      </div>
                      <div className="opt-row opt-ai-link-row">
                        <SettingRowLead
                          icon={<Wand2 size={17} />}
                          tint="indigo"
                          title={tr("AI 标题独立快照")}
                          description={tr("导出 JSON 已包含 AI 标题缓存；如需单独恢复某次 AI 标题快照而不动工作区，请前往「AI 管理 → AI 标题精简」。")}
                        />
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={() => navigateToAnchor('#ai-titles')}
                        >
                          {tr("查看标题快照")} <ArrowRight size={13} aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                    {backupNotice && !pendingImport && <p className="snapshot-error" role="alert">{backupNotice}</p>}
                  </section>
                </div>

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
                  <h2 id="import-points-title">{tr("选择要导入的恢复点")}</h2>
                </header>
                <p className="snapshot-help">{tr("备份超出当前 50 份上限，还能新增 {0} 份。请取消部分选择，或先取消导入并删除不需要的本地快照。未选记录仍保留在原备份文件中。", pendingImport.capacity)}</p>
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
                      {point.label} · {new Date(point.createdAt).toLocaleString(language)}
                    </label>
                  ))}
                </div>
                {backupNotice.startsWith(tr("备份导入失败")) && (
                  <p className="snapshot-error" role="alert">{backupNotice}</p>
                )}
                <footer className="snapshot-dialog-foot">
                  <span>{tr("已选 {0} 份 / 可新增 {1} 份", importSelection.size, pendingImport.capacity)}</span>
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={importBusy}
                    onClick={() => setPendingImport(null)}
                  >
                    {tr("取消")} </button>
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
                    {importBusy ? tr("导入中…") : tr("导入所选恢复点")}
                  </button>
                </footer>
              </dialog>
            )}
          </div>
          )}
        </div>
      </main>
    </div>
  );
};

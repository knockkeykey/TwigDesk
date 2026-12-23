import { tr } from '../shared/i18n';
import React from 'react';
import { Broom } from '@phosphor-icons/react';
import {
  ArrowRight,
  Check,
  CheckSquare,
  ExternalLink,
  FolderClosed,
  GripVertical,
  History,
  Pencil,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { App as SidePanelApp } from '../sidepanel/App';
import type { AppState } from '../shared/types';
import { DEMO_ICONS } from './demoIcons';

interface AiOrganizeSceneProps {
  panelTheme: 'light' | 'dark';
  state: AppState;
}

export const AiOrganizeScene: React.FC<AiOrganizeSceneProps> = ({ panelTheme, state }) => {
  return (
    <div className="center-dual-todos center-dual-ai promo-ai-organize">
      {/* Left: Real AiOrganizePreviewDialog UI */}
      <div
        id="promo-ai-org-preview"
        className="promo-device-frame center-todo-frame promo-ai-dialog-frame"
        data-theme={panelTheme}
      >
        <div className="promo-ai-dialog smart-dialog ai-organize-dialog">
          <div className="smart-dialog-header">
            <h2 className="dialog-title-with-icon">
              <Sparkles size={14} className="dialog-title-icon" aria-hidden="true" />
              {tr("AI 语义整理预览")}
            </h2>
            <span className="icon-btn icon-btn-sm" aria-hidden="true">
              <X size={14} />
            </span>
          </div>

          <div className="ai-scope-switch" role="switch" aria-checked="true">
            <span>{tr("移入已有或新建工作区")}</span>
            <span className="ws-toggle-track" aria-hidden="true" />
          </div>

          <div className="smart-dialog-body ai-preview-body">
            <div className="ai-sections-list">
              <p className="ai-plan-hint">{tr("未分组 · 整棵树一起移动 · 先预览微调再应用")}</p>

              <div id="ai-org-sec-virtual" className="ai-section-card">
                <div className="ai-section-head">
                  <div className="ai-section-title-edit">
                    <Pencil size={11} className="ai-section-edit-icon" />
                    <span className="ai-section-title-input promo-ai-readonly-title">{tr("前端性能优化参考")}</span>
                  </div>
                  <span className="ai-virtual-toggle is-on">
                    <FolderClosed size={11} aria-hidden="true" />
                    <span>{tr("虚拟父页")}</span>
                  </span>
                  <span className="ai-section-count">3</span>
                </div>
                <ul className="ai-section-tabs">
                  <li className="ai-section-tab">
                    <GripVertical size={12} className="ai-section-grip" aria-hidden="true" />
                    <img src={DEMO_ICONS.mdn} alt="" className="promo-ai-favicon" />
                    <div className="ai-section-tab-info">
                      <span className="ai-section-tab-title">{tr("Performance 重排优化")}</span>
                      <span className="ai-section-tab-domain">developer.mozilla.org</span>
                    </div>
                  </li>
                  <li className="ai-section-tab">
                    <GripVertical size={12} className="ai-section-grip" aria-hidden="true" />
                    <img src={DEMO_ICONS.github} alt="" className="promo-ai-favicon" />
                    <div className="ai-section-tab-info">
                      <span className="ai-section-tab-title">{tr("PR #148 · 树形拖拽优化")}</span>
                      <span className="ai-section-tab-domain">github.com</span>
                    </div>
                  </li>
                  <li className="ai-section-tab">
                    <GripVertical size={12} className="ai-section-grip" aria-hidden="true" />
                    <img src={DEMO_ICONS.vercel} alt="" className="promo-ai-favicon" />
                    <div className="ai-section-tab-info">
                      <span className="ai-section-tab-title">{tr("React 18 并发渲染指南")}</span>
                      <span className="ai-section-tab-domain">vercel.com</span>
                    </div>
                  </li>
                </ul>
              </div>

              <div id="ai-org-sec-move" className="ai-section-card">
                <div className="ai-section-head">
                  <span className="ai-target promo-ai-target-pill">{tr("移入 · 产品研发 · v2.0")}</span>
                  <span className="ai-section-count">2</span>
                </div>
                <ul className="ai-section-tabs">
                  <li className="ai-section-tab">
                    <GripVertical size={12} className="ai-section-grip" aria-hidden="true" />
                    <img src={DEMO_ICONS.figma} alt="" className="promo-ai-favicon" />
                    <div className="ai-section-tab-info">
                      <span className="ai-section-tab-title">{tr("TwigDesk 2.0 视觉规范")}</span>
                      <span className="ai-section-tab-domain">figma.com</span>
                    </div>
                  </li>
                  <li className="ai-section-tab">
                    <GripVertical size={12} className="ai-section-grip" aria-hidden="true" />
                    <img src={DEMO_ICONS.notion} alt="" className="promo-ai-favicon" />
                    <div className="ai-section-tab-info">
                      <span className="ai-section-tab-title">{tr("v2.0 商店发布验收清单")}</span>
                      <span className="ai-section-tab-domain">notion.so</span>
                    </div>
                  </li>
                </ul>
              </div>
            </div>
          </div>

          <div className="smart-dialog-footer ws-dialog-footer">
            <span className="ws-dialog-btn-ghost">{tr("取消")}</span>
            <div className="ws-dialog-footer-right">
              <span className="ws-dialog-btn-secondary">
                <RefreshCw size={12} />
                {tr("重新整理")}
              </span>
              <span className="smart-dialog-button">{tr("应用方案")}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Right: Organized Tree with Virtual Parent + AI Title Shortening Compare */}
      <div
        id="promo-ai-org-result"
        className="promo-device-frame center-todo-frame promo-ai-result-frame"
        data-theme={panelTheme}
      >
        <div className="promo-device-chrome-mini">
          <span className="dot r" />
          <span className="dot y" />
          <span className="dot g" />
          <span className="promo-device-title">{tr("整理结果 · 虚拟父页已自动命名")}</span>
        </div>
        <div className="promo-device-body promo-ai-sidepanel-body">
          <SidePanelApp embedded demoMode staticState={state} />
        </div>
        <div id="ai-title-compare" className="promo-ai-title-strip">
          <div className="promo-ai-strip-head">
            <Sparkles size={12} aria-hidden="true" />
            <span>{tr("AI 标题精简")}</span>
            <span className="promo-ai-strip-sub">{tr("长标题自动提炼核心")}</span>
          </div>
          <div className="promo-ai-title-row">
            <span className="promo-ai-title-old">GitHub - TwigDesk: feat(tree): optimize drag...</span>
            <ArrowRight size={11} className="promo-ai-title-arrow" aria-hidden="true" />
            <span className="promo-ai-title-new">{tr("PR #148 · 树形拖拽优化")}</span>
          </div>
          <div className="promo-ai-title-row">
            <span className="promo-ai-title-old">MDN Web Docs — Optimizing Rendering Perf...</span>
            <ArrowRight size={11} className="promo-ai-title-arrow" aria-hidden="true" />
            <span className="promo-ai-title-new">{tr("Performance 重排优化")}</span>
          </div>
        </div>
      </div>
    </div>
  );
};

interface AiRecallCleanupSceneProps {
  panelTheme: 'light' | 'dark';
}

export const AiRecallCleanupScene: React.FC<AiRecallCleanupSceneProps> = ({ panelTheme }) => {
  return (
    <div className="center-dual-todos center-dual-ai promo-ai-recall-cleanup">
      {/* Left: AI Semantic Search / Fuzzy Memory Recall */}
      <div
        id="promo-ai-recall-frame"
        className="promo-device-frame center-todo-frame promo-ai-recall-frame"
        data-theme={panelTheme}
      >
        <div className="promo-device-chrome-mini">
          <span className="dot r" />
          <span className="dot y" />
          <span className="dot g" />
          <span className="promo-device-title">{tr("TwigDesk · AI 语义搜索")}</span>
        </div>

        <div className="promo-ai-recall-body">
          <div className="promo-ai-searchbar">
            <Search size={13} className="promo-ai-search-ico" aria-hidden="true" />
            <span className="promo-ai-search-text">{tr("上周看过的深色模式规范")}</span>
            <span className="promo-ai-search-caret" aria-hidden="true" />
          </div>

          <section className="ai-recall-card" aria-label={tr("AI 语义找回")}>
            <div className="ai-recall-header">
              <div className="ai-recall-title">
                <Sparkles size={13} aria-hidden="true" />
                <span>{tr("模糊记忆找回")}</span>
              </div>
              <span className="ai-recall-snap-toggle">
                <span className="promo-mini-chk" aria-hidden="true">
                  <Check size={9} strokeWidth={3} />
                </span>
                <span>{tr("含历史快照")}</span>
              </span>
              <span className="ai-recall-trigger">
                <Sparkles size={11} aria-hidden="true" />
                <span>{tr("重新找回")}</span>
              </span>
            </div>

            <ul className="ai-recall-list">
              <li>
                <div id="ai-recall-snap" className="ai-recall-item is-snapshot">
                  <span className="ai-recall-icon" aria-hidden="true">
                    <History size={14} />
                  </span>
                  <span className="ai-recall-main">
                    <span className="ai-recall-row-top">
                      <span className="ai-recall-item-title">{tr("Figma · TwigDesk 2.0 暗色配色规范")}</span>
                      <ExternalLink size={11} className="ai-recall-ext" aria-hidden="true" />
                    </span>
                    <span className="ai-recall-reason">{tr("与深色模式高度相关，来自历史快照")}</span>
                    <span className="ai-recall-meta">
                      <span className="ai-recall-badge is-snap-badge">{tr("快照 · 昨天 18:20")}</span>
                      <span className="ai-recall-domain">figma.com</span>
                    </span>
                  </span>
                </div>
              </li>

              <li>
                <div id="ai-recall-tab" className="ai-recall-item is-tab">
                  <span className="ai-recall-icon" aria-hidden="true">
                    <img src={DEMO_ICONS.mdn} alt="" className="promo-ai-favicon" />
                  </span>
                  <span className="ai-recall-main">
                    <span className="ai-recall-row-top">
                      <span className="ai-recall-item-title">{tr("prefers-color-scheme 适配指南")}</span>
                    </span>
                    <span className="ai-recall-reason">{tr("包含深色主题 CSS 变量与自动跟随切换方案")}</span>
                    <span className="ai-recall-meta">
                      <span className="ai-recall-badge">{tr("产品研发 · v2.0")}</span>
                      <span className="ai-recall-domain">developer.mozilla.org</span>
                    </span>
                  </span>
                </div>
              </li>

              <li>
                <div id="ai-recall-todo" className="ai-recall-item is-todo">
                  <span className="ai-recall-icon" aria-hidden="true">
                    <CheckSquare size={14} />
                  </span>
                  <span className="ai-recall-main">
                    <span className="ai-recall-row-top">
                      <span className="ai-recall-item-title">{tr("核对 Figma 2.0 深色模式视觉规范")}</span>
                    </span>
                    <span className="ai-recall-reason">{tr("关联工作区待办，含深色模式验收项")}</span>
                    <span className="ai-recall-meta">
                      <span className="ai-recall-badge">{tr("待办 · 产品研发")}</span>
                    </span>
                  </span>
                </div>
              </li>
            </ul>
            <div className="promo-ai-recall-foot">
              <span>{tr("已检索 42 条标签、待办与历史快照")}</span>
              <span>{tr("排除站点不发送")}</span>
            </div>
          </section>
        </div>

        <div id="ai-provider-bar" className="promo-ai-provider-bar">
          <ShieldCheck size={13} className="promo-ai-provider-ico" aria-hidden="true" />
          <span className="promo-ai-provider-text">{tr("DeepSeek · OpenAI · 本机 Ollama")}</span>
          <span className="promo-ai-local-pill">{tr("数据可控")}</span>
        </div>
      </div>

      {/* Right: Real WorkspaceCleanupDialog UI (AI Semantic Cleanup) */}
      <div
        id="promo-ai-cleanup-frame"
        className="promo-device-frame center-todo-frame promo-ai-dialog-frame"
        data-theme={panelTheme}
      >
        <div className="promo-ai-dialog smart-dialog ws-cleanup-dialog">
          <div className="smart-dialog-header ws-cleanup-header">
            <div className="dialog-title-stack">
              <h2 className="dialog-title-with-icon">
                <Broom size={15} className="dialog-title-icon" aria-hidden="true" />
                {tr("AI 语义清扫")}
              </h2>
              <span className="dialog-subtitle">{tr("未分组 · 已选 3 / 4")}</span>
            </div>
            <span className="icon-btn icon-btn-sm" aria-hidden="true">
              <X size={14} />
            </span>
          </div>

          <div className="smart-dialog-body ws-cleanup-body">
            <div className="cleanup-sections">
              <section id="ai-cleanup-search" className="cleanup-section">
                <div className="cleanup-section-head">
                  <div className="cleanup-section-title-row">
                    <h3 className="cleanup-section-title">{tr("搜索与临时页")}</h3>
                    <span className="cleanup-section-count">2</span>
                  </div>
                  <span className="cleanup-toggle-all">{tr("取消全选")}</span>
                </div>
                <div className="cleanup-list">
                  <div className="cleanup-row is-checked">
                    <span className="cleanup-checkbox checked" aria-hidden="true">
                      <Check size={10} strokeWidth={3} />
                    </span>
                    <img src={DEMO_ICONS.stackoverflow} alt="" className="promo-ai-favicon" />
                    <div className="cleanup-row-main">
                      <div className="cleanup-row-title-wrap">
                        <span className="cleanup-row-title">{tr("chrome sidePanel api resize 搜索")}</span>
                      </div>
                      <span className="cleanup-row-meta">{tr("已完成检索，可安心关闭")}</span>
                    </div>
                  </div>
                  <div className="cleanup-row is-checked">
                    <span className="cleanup-checkbox checked" aria-hidden="true">
                      <Check size={10} strokeWidth={3} />
                    </span>
                    <img src={DEMO_ICONS.github} alt="" className="promo-ai-favicon" />
                    <div className="cleanup-row-main">
                      <div className="cleanup-row-title-wrap">
                        <span className="cleanup-row-title">{tr("React 18 flushSync 报错排查")}</span>
                      </div>
                      <span className="cleanup-row-meta">{tr("临时排障页，已打开目标 PR")}</span>
                    </div>
                  </div>
                </div>
              </section>

              <section id="ai-cleanup-dup" className="cleanup-section">
                <div className="cleanup-section-head">
                  <div className="cleanup-section-title-row">
                    <h3 className="cleanup-section-title">{tr("重复与长期未访问")}</h3>
                    <span className="cleanup-section-count">2</span>
                  </div>
                  <span className="cleanup-toggle-all">{tr("全选")}</span>
                </div>
                <div className="cleanup-list">
                  <div className="cleanup-row is-checked">
                    <span className="cleanup-checkbox checked" aria-hidden="true">
                      <Check size={10} strokeWidth={3} />
                    </span>
                    <img src={DEMO_ICONS.figma} alt="" className="promo-ai-favicon" />
                    <div className="cleanup-row-main">
                      <div className="cleanup-row-title-wrap">
                        <span className="cleanup-row-title">{tr("TwigDesk 2.0 组件设计规范")}</span>
                        <span className="cleanup-row-count">×2</span>
                      </div>
                      <span className="cleanup-row-meta">{tr("figma.com · 重复打开的页面")}</span>
                    </div>
                  </div>
                  <div className="cleanup-row is-unchecked">
                    <span className="cleanup-checkbox" aria-hidden="true" />
                    <img src={DEMO_ICONS.notion} alt="" className="promo-ai-favicon" />
                    <div className="cleanup-row-main">
                      <div className="cleanup-row-title-wrap">
                        <span className="cleanup-row-title">{tr("v2.0 迭代需求评审记录")}</span>
                      </div>
                      <span className="cleanup-row-meta">{tr("notion.so · 默认不勾选，确认再关")}</span>
                    </div>
                  </div>
                </div>
              </section>
            </div>

            <section id="ai-cleanup-protected" className="cleanup-protected">
              <div className="cleanup-protected-toggle">
                <ShieldCheck size={14} className="cleanup-protected-icon" />
                <span className="cleanup-protected-title">{tr("已跳过 6 个受保护标签")}</span>
                <span className="cleanup-protected-chevron">{tr("当前浏览 · 已打标")}</span>
              </div>
            </section>
          </div>

          <div className="smart-dialog-footer ws-dialog-footer ws-cleanup-footer">
            <span className="ws-dialog-btn-ghost">{tr("取消")}</span>
            <span className="ws-dialog-btn-danger">
              <Trash2 size={13} />
              {tr("关闭所选 (3)")}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};

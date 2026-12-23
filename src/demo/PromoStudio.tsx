import { LanguageSelect } from '../shared/LanguageSelect';
import { tr, language, saveLanguage } from '../shared/i18n';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { capturePromoPng } from './promoExport';
import {
  Download,
  Eye,
  EyeOff,
  GripHorizontal,
  Layers,
  Lock,
  Maximize2,
  Minimize2,
  MousePointer2,
  PenTool,
  RotateCcw,
} from 'lucide-react';
import { App as SidePanelApp } from '../sidepanel/App';
import { AiOrganizeScene, AiRecallCleanupScene } from './AiPromoScenes';
import { createDemoState, type PromoSceneId } from './demoData';
import { DEMO_ICONS } from './demoIcons';

export type PromoCanvasSize = '440x280' | '1280x800' | '1400x560';
const PROMO_DIMENSIONS = { '440x280': [440, 280], '1280x800': [1280, 800], '1400x560': [1400, 560] } as const;
const compactHeadlines = (): Record<PromoSceneId, [string, string]> => ({
  'tree-tags': [tr("标签成树"), tr("工作有序")],
  'browser-groups': [tr("分组同步"), tr("一目了然")],
  'workspace-actions': [tr("快捷操作"), tr("管理工作区")],
  widgets: [tr("常用工具"), tr("触手可及")],
  'todos-themes': [tr("工作待办"), tr("尽在掌握")],
  'quick-drop': [tr("轻松一拖"), tr("即刻归位")],
  'ai-organize': [tr("AI 分组"), tr("杂乱秒清晰")],
  'ai-recall-cleanup': [tr("AI 记忆找回"), tr("安全清噪音")],
});
export type PromoBgStyle = 'paper' | 'aurora' | 'slate' | 'mint';

interface DoodleNote {
  id: string;
  text: string;
  sub?: string;
  x: number;
  y: number;
  width: number;
  rotate?: number;
  align: 'left' | 'right';
  /** CSS selector inside the promo canvas to auto-anchor the arrow tip */
  targetSelector: string;
  targetEdge: 'left' | 'right' | 'top' | 'bottom' | 'center';
  targetOffset?: [number, number];
  fallbackTip: [number, number];
  /** Optional second target for a forked 2-arrow line */
  secondaryTargetSelector?: string;
  secondaryTargetEdge?: 'left' | 'right' | 'top' | 'bottom';
  secondaryTargetOffset?: [number, number];
  curveSign?: 1 | -1;
  accent?: 'orange' | 'blue' | 'purple' | 'teal';
}

interface PromoSceneConfig {
  id: PromoSceneId;
  order: string;
  label: string;
  defaultBg: PromoBgStyle;
  notes: DoodleNote[];
}

const PROMO_SCENES: PromoSceneConfig[] = [
  {
    id: 'tree-tags',
    order: '01',
    get label() { return tr("01 树形与标签"); },
    defaultBg: 'paper',
    notes: [
      {
        id: 'c1_tree',
        get text() { return tr("父子页面自动成树"); },
        x: 78,
        y: 162,
        width: 356,
        rotate: -2,
        align: 'right',
        targetSelector: '#tab-row-1002',
        targetEdge: 'left',
        targetOffset: [10, 0],
        fallbackTip: [548, 240],
        curveSign: -1,
        accent: 'orange',
      },
      {
        id: 'c1_divider',
        get text() { return tr("分隔线清晰分段"); },
        get sub() { return tr("同一工作区内按阶段或模块清爽隔开"); },
        x: 78,
        y: 332,
        width: 356,
        rotate: -1,
        align: 'right',
        targetSelector: '.tree-divider-label',
        targetEdge: 'left',
        targetOffset: [-8, 0],
        fallbackTip: [660, 336],
        curveSign: 1,
        accent: 'teal',
      },
      {
        id: 'c1_tags',
        get text() { return tr("自动/手动打标签"); },
        x: 960,
        y: 164,
        width: 360,
        rotate: 2,
        align: 'left',
        targetSelector: '#tab-row-1001 .tag-pill',
        targetEdge: 'right',
        targetOffset: [6, 0],
        fallbackTip: [868, 206],
        curveSign: -1,
        accent: 'blue',
      },
    ],
  },
  {
    id: 'browser-groups',
    order: '02',
    get label() { return tr("02 分组与工作区"); },
    defaultBg: 'aurora',
    notes: [
      {
        id: 'c2_chrome',
        get text() { return tr("分组同步工作区"); },
        x: 24,
        y: 86,
        width: 288,
        rotate: -2,
        align: 'right',
        targetSelector: '.mock-tab-group.is-blue .mock-group-pill',
        targetEdge: 'left',
        targetOffset: [-6, 0],
        fallbackTip: [414, 38],
        curveSign: -1,
        accent: 'blue',
      },
      {
        id: 'c2_smart',
        get text() { return tr("一键整理标签页"); },
        x: 1086,
        y: 358,
        width: 288,
        rotate: -2,
        align: 'left',
        targetSelector: '.ungrouped-card .ws-organize',
        targetEdge: 'center',
        fallbackTip: [1028, 396],
        curveSign: 1,
        accent: 'orange',
      },
    ],
  },
  {
    id: 'workspace-actions',
    order: '03',
    get label() { return tr("03 工作区快捷操作"); },
    defaultBg: 'paper',
    notes: [
      {
        id: 'c3_opt',
        get text() { return tr("按住 Shift / Alt 关整棵子树"); },
        x: 72,
        y: 214,
        width: 364,
        rotate: -2,
        align: 'right',
        targetSelector: '#tab-row-1002',
        targetEdge: 'left',
        targetOffset: [6, 0],
        fallbackTip: [548, 240],
        curveSign: -1,
        accent: 'teal',
      },
      {
        id: 'c3_head',
        get text() { return tr("在工作区内新建标签页"); },
        x: 944,
        y: 66,
        width: 400,
        rotate: 1,
        align: 'left',
        targetSelector: '#ws-card-ws_dev .ws-new-tab',
        targetEdge: 'center',
        fallbackTip: [840, 124],
        curveSign: -1,
        accent: 'blue',
      },
      {
        id: 'c3_row',
        get text() { return tr("单行 4 个高频操作"); },
        get sub() { return tr("1. 新建同级标签页\n2. 复制副本\n3. 手动打标签\n4. 关闭标签"); },
        x: 960,
        y: 196,
        width: 360,
        rotate: -1,
        align: 'left',
        targetSelector: '#tab-row-1001 .tab-hover-actions-inner',
        targetEdge: 'right',
        targetOffset: [6, 0],
        fallbackTip: [870, 208],
        curveSign: 1,
        accent: 'orange',
      },
      {
        id: 'c3_menu',
        get text() { return tr("工作区管理"); },
        get sub() { return tr("1. 换色\n2. 重命名\n3. 添加分隔线"); },
        x: 960,
        y: 392,
        width: 360,
        rotate: 2,
        align: 'left',
        targetSelector: '#ws-card-ws_ai .popover-menu',
        targetEdge: 'right',
        targetOffset: [6, 12],
        fallbackTip: [870, 412],
        curveSign: 1,
        accent: 'purple',
      },
    ],
  },
  {
    id: 'widgets',
    order: '04',
    get label() { return tr("04 效率小组件"); },
    defaultBg: 'mint',
    notes: [
      {
        id: 'c4_create',
        get text() { return tr("添加工作区 / 小组件"); },
        x: 960,
        y: 28,
        width: 360,
        rotate: -1,
        align: 'left',
        targetSelector: '.sp-add-wrap > button',
        targetEdge: 'center',
        fallbackTip: [812, 77],
        curveSign: -1,
        accent: 'orange',
      },
      {
        id: 'c4_grid',
        get text() { return tr("高频网站一键直达"); },
        x: 78,
        y: 174,
        width: 356,
        rotate: -2,
        align: 'right',
        targetSelector: '.ql-grid',
        targetEdge: 'left',
        targetOffset: [-6, 0],
        fallbackTip: [534, 210],
        curveSign: -1,
        accent: 'teal',
      },
      {
        id: 'c4_sedentary',
        get text() { return tr("久坐倒计时"); },
        x: 78,
        y: 382,
        width: 356,
        rotate: -1,
        align: 'right',
        targetSelector: '.sedentary-time',
        targetEdge: 'left',
        targetOffset: [-8, 0],
        fallbackTip: [544, 418],
        curveSign: 1,
        accent: 'teal',
      },
      {
        id: 'c4_today',
        get text() { return tr("提前起身也能一键重计"); },
        x: 960,
        y: 384,
        width: 360,
        rotate: -2,
        align: 'left',
        targetSelector: '.sedentary-primary-btn',
        targetEdge: 'right',
        targetOffset: [6, 0],
        fallbackTip: [868, 414],
        curveSign: 1,
        accent: 'purple',
      },
    ],
  },
  {
    id: 'todos-themes',
    order: '05',
    get label() { return tr("05 工作区待办与双主题"); },
    defaultBg: 'slate',
    notes: [
      {
        id: 'c5_due',
        get text() { return tr("工作区专属待办"); },
        sub: '',
        x: 24,
        y: 354,
        width: 292,
        rotate: -2,
        align: 'right',
        targetSelector: '.center-todo-frame[data-theme="light"] .todo-item',
        targetEdge: 'left',
        targetOffset: [-6, 0],
        fallbackTip: [376, 368],
        curveSign: -1,
        accent: 'orange',
      },
      {
        id: 'c5_quick',
        get text() { return tr("快捷倒计时"); },
        sub: '',
        x: 24,
        y: 472,
        width: 292,
        rotate: 1,
        align: 'right',
        targetSelector: '.center-todo-frame[data-theme="light"] .todo-quick-times .time-chip',
        targetEdge: 'bottom',
        targetOffset: [0, 4],
        fallbackTip: [376, 488],
        curveSign: 1,
        accent: 'blue',
      },
      {
        id: 'c5_local',
        get text() { return tr("明暗双主题"); },
        get sub() { return tr("同一份待办，两种主题"); },
        x: 1086,
        y: 62,
        width: 288,
        rotate: 2,
        align: 'left',
        targetSelector: '.center-todo-frame[data-theme="dark"] .ws-segmented button:nth-child(2)',
        targetEdge: 'center',
        fallbackTip: [928, 64],
        curveSign: -1,
        accent: 'teal',
      },
    ],
  },
  {
    id: 'quick-drop',
    order: '06',
    get label() { return tr("06 快速拖入工作区"); },
    defaultBg: 'paper',
    notes: [
      {
        id: 'c6_drag',
        get text() { return tr("拖出原区域，展开快捷栏"); },
        x: 34, y: 244, width: 320, rotate: -2, align: 'right',
        targetSelector: '#tab-row-1005', targetEdge: 'left',
        targetOffset: [-4, 0], fallbackTip: [456, 320],
        curveSign: -1, accent: 'orange',
      },
      {
        id: 'c6_current',
        get text() { return tr("当前工作区自动避让"); },
        x: 1050, y: 58, width: 316, rotate: -1, align: 'left',
        targetSelector: '.quick-drop-chip.is-current', targetEdge: 'right',
        targetOffset: [5, 0], fallbackTip: [954, 146],
        curveSign: 1, accent: 'teal',
      },
      {
        id: 'c6_target',
        get text() { return tr("对准目标，松手即归位"); },
        x: 1050, y: 210, width: 316, rotate: 2, align: 'left',
        targetSelector: '.quick-drop-chip[data-ws-color="purple"]', targetEdge: 'right',
        targetOffset: [5, 0], fallbackTip: [954, 178],
        curveSign: -1, accent: 'purple',
      },
      {
        id: 'c6_more',
        get text() { return tr("拖入即可新建工作区"); },
        x: 1050, y: 380, width: 316, rotate: -2, align: 'left',
        targetSelector: '.quick-drop-chip.is-new', targetEdge: 'right',
        targetOffset: [5, 0], fallbackTip: [954, 290],
        curveSign: 1, accent: 'blue',
      },
    ],
  },
  {
    id: 'ai-organize',
    order: '07',
    get label() { return tr("07 AI 语义整理"); },
    defaultBg: 'aurora',
    notes: [
      {
        id: 'c7_preview',
        get text() { return tr("AI 按任务归类"); },
        get sub() { return tr("跨站分组，先预览微调再应用"); },
        x: 24,
        y: 120,
        width: 292,
        rotate: -2,
        align: 'right',
        targetSelector: '#ai-org-sec-virtual',
        targetEdge: 'left',
        targetOffset: [-6, -18],
        fallbackTip: [362, 195],
        curveSign: -1,
        accent: 'purple',
      },
      {
        id: 'c7_move',
        get text() { return tr("直达对应工作区"); },
        get sub() { return tr("支持移入已有或新建工作区"); },
        x: 24,
        y: 344,
        width: 292,
        rotate: 1,
        align: 'right',
        targetSelector: '#ai-org-sec-move',
        targetEdge: 'left',
        targetOffset: [-6, 0],
        fallbackTip: [362, 388],
        curveSign: 1,
        accent: 'orange',
      },
      {
        id: 'c7_virtual',
        get text() { return tr("虚拟父页收纳"); },
        get sub() { return tr("折进折叠节点，AI 自动命名"); },
        x: 1086,
        y: 102,
        width: 288,
        rotate: 2,
        align: 'left',
        targetSelector: '#tab-row-5000',
        targetEdge: 'right',
        targetOffset: [6, 0],
        fallbackTip: [1044, 152],
        curveSign: -1,
        accent: 'blue',
      },
      {
        id: 'c7_titles',
        get text() { return tr("AI 标题精简"); },
        get sub() { return tr("冗长网页标题自动提炼短标题"); },
        x: 1086,
        y: 378,
        width: 288,
        rotate: -1,
        align: 'left',
        targetSelector: '#ai-title-compare',
        targetEdge: 'right',
        targetOffset: [6, 0],
        fallbackTip: [1048, 468],
        curveSign: 1,
        accent: 'teal',
      },
    ],
  },
  {
    id: 'ai-recall-cleanup',
    order: '08',
    get label() { return tr("08 AI 找回清扫"); },
    defaultBg: 'mint',
    notes: [
      {
        id: 'c8_recall',
        get text() { return tr("按记忆找回"); },
        get sub() { return tr("搜标签、待办与历史快照"); },
        x: 24,
        y: 122,
        width: 292,
        rotate: -2,
        align: 'right',
        targetSelector: '#ai-recall-snap',
        targetEdge: 'left',
        targetOffset: [-6, 0],
        fallbackTip: [366, 210],
        curveSign: -1,
        accent: 'purple',
      },
      {
        id: 'c8_privacy',
        get text() { return tr("支持本机 Ollama"); },
        get sub() { return tr("DeepSeek / OpenAI / 本地模型\n密钥仅存本机，隐私可控"); },
        x: 24,
        y: 392,
        width: 292,
        rotate: 1,
        align: 'right',
        targetSelector: '#ai-provider-bar',
        targetEdge: 'left',
        targetOffset: [-6, 0],
        fallbackTip: [358, 505],
        curveSign: 1,
        accent: 'teal',
      },
      {
        id: 'c8_cleanup',
        get text() { return tr("识别临时噪音页"); },
        get sub() { return tr("已完成搜索、重复页一键揪出"); },
        x: 1086,
        y: 92,
        width: 288,
        rotate: 2,
        align: 'left',
        targetSelector: '#ai-cleanup-search',
        targetEdge: 'right',
        targetOffset: [6, 8],
        fallbackTip: [1046, 178],
        curveSign: -1,
        accent: 'orange',
      },
      {
        id: 'c8_protect',
        get text() { return tr("保护页绝不误关"); },
        get sub() { return tr("跳过当前页与已打标标签"); },
        x: 1086,
        y: 382,
        width: 288,
        rotate: -1,
        align: 'left',
        targetSelector: '#ai-cleanup-protected',
        targetEdge: 'right',
        targetOffset: [6, 0],
        fallbackTip: [1046, 444],
        curveSign: 1,
        accent: 'blue',
      },
    ],
  },
];

const ACCENT_COLORS: Record<NonNullable<DoodleNote['accent']>, { light: string; dark: string }> = {
  orange: { light: '#ea580c', dark: '#fb923c' },
  blue: { light: '#2563eb', dark: '#60a5fa' },
  purple: { light: '#7c3aed', dark: '#c084fc' },
  teal: { light: '#0d9488', dark: '#2dd4bf' },
};

function renderPromoText(text: string) {
  return text.split(/([0-9][0-9.:]*|&)/g).map((part, index) =>
    index % 2 ? <span key={index} className="promo-standard-glyph">{part}</span> : part
  );
}

function computeArrowPath(
  noteX: number,
  noteY: number,
  noteWidth: number,
  align: 'left' | 'right',
  tip: [number, number],
  curveSign: 1 | -1 = -1,
  isTopBannerNote = false
): { d: string; angleDeg: number } {
  const [tx, ty] = tip;
  let sx: number;
  let sy: number;

  if (isTopBannerNote) {
    sx = noteX + 112;
    sy = noteY + 34;
  } else if (align === 'right') {
    sx = noteX + noteWidth + 8;
    sy = noteY + 20;
  } else {
    sx = noteX - 8;
    sy = noteY + 20;
  }

  const dx = tx - sx;
  const dy = ty - sy;
  const dist = Math.hypot(dx, dy) || 1;
  const bend = Math.min(28, Math.max(10, dist * 0.16)) * curveSign;
  const nx = -dy / dist;
  const ny = dx / dist;
  const cx = (sx + tx) / 2 + nx * bend;
  const cy = (sy + ty) / 2 + ny * bend;

  const angleDeg = (Math.atan2(ty - cy, tx - cx) * 180) / Math.PI;
  const d = `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${tx.toFixed(
    1
  )} ${ty.toFixed(1)}`;
  return { d, angleDeg };
}

function renderArrowHead(
  tipX: number, tipY: number, angleDeg: number, color: string,
  len = 12, strokeWidth = 2.6
) {
  const rad = (angleDeg * Math.PI) / 180;
  const spread = 0.46;
  const x1 = tipX - len * Math.cos(rad - spread);
  const y1 = tipY - len * Math.sin(rad - spread);
  const x2 = tipX - len * Math.cos(rad + spread);
  const y2 = tipY - len * Math.sin(rad + spread);
  return (
    <path
      d={`M ${x1.toFixed(1)} ${y1.toFixed(1)} L ${tipX.toFixed(1)} ${tipY.toFixed(1)} L ${x2.toFixed(1)} ${y2.toFixed(1)}`}
      fill="none"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  );
}

interface PromoStudioProps {
  chromeHidden: boolean;
  onToggleChromeHidden: () => void;
}

export const PromoStudio: React.FC<PromoStudioProps> = ({
  chromeHidden,
  onToggleChromeHidden,
}) => {
  const initialScene: PromoSceneId = useMemo(() => {
    const param = new URLSearchParams(window.location.search).get('scene') as PromoSceneId | null;
    if (param && PROMO_SCENES.some((s) => s.id === param)) return param;
    return 'tree-tags';
  }, []);

  const [sceneId, setSceneId] = useState<PromoSceneId>(initialScene);
  const [canvasSize, setCanvasSize] = useState<PromoCanvasSize>('1280x800');
  const [exportScale, setExportScale] = useState<1 | 2>(1);
  const [bgStyle, setBgStyle] = useState<PromoBgStyle>('paper');
  const [showDoodles, setShowDoodles] = useState(true);
  const [panelTheme, setPanelTheme] = useState<'light' | 'dark'>('light');
  const [exporting, setExporting] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  // Auto-measured DOM anchor tips in 1400x560 canvas coordinates
  const [autoTips, setAutoTips] = useState<Record<string, [number, number]>>({});
  const [autoSecondaryTips, setAutoSecondaryTips] = useState<Record<string, [number, number]>>({});
  // Scene 2 direct color-coded bridges from top Chrome tab groups -> right TwigDesk workspaces
  const [syncBridges, setSyncBridges] = useState<
    Array<{ id: string; color: string; label: string; from: [number, number]; to: [number, number] }>
  >([]);
  // User manual overrides (text, note position, arrow tip)
  const [noteOverrides, setNoteOverrides] = useState<Record<string, { text?: string; sub?: string }>>(
    {}
  );
  const [posOverrides, setPosOverrides] = useState<Record<string, { x: number; y: number }>>({});
  const [tipOverrides, setTipOverrides] = useState<Record<string, [number, number]>>({});

  const stageWrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const [previewScale, setPreviewScale] = useState(0.8);

  const scene = useMemo(() => {
    const selected = PROMO_SCENES.find((s) => s.id === sceneId) ?? PROMO_SCENES[0];
    if (canvasSize !== '1280x800') return selected;
    return {
      ...selected,
      notes: selected.notes.map((note, index) => {
        if (sceneId === 'todos-themes') {
          return { ...note, x: note.align === 'right' ? 24 : 1046, y: note.y + 120, width: note.align === 'right' ? 200 : 210 };
        }
        if (sceneId === 'ai-organize' || sceneId === 'ai-recall-cleanup') {
          return {
            ...note,
            x: note.align === 'right' ? 20 : 1048,
            y: note.y + 122,
            width: note.align === 'right' ? 208 : 212,
          };
        }
        if (sceneId === 'browser-groups') {
          return { ...note, x: note.align === 'right' ? 24 : 1070, y: index === 0 ? 190 : 510, width: 186 };
        }
        if (sceneId === 'quick-drop') {
          return { ...note, x: index === 0 ? 24 : 980, y: [300, 130, 320, 550][index], width: 276 };
        }
        return { ...note, x: note.align === 'right' ? 24 : 930, y: note.y + 120, width: 326 };
      }),
    };
  }, [sceneId, canvasSize, language]);

  const [canvasW, canvasH] = PROMO_DIMENSIONS[canvasSize];
  const exportDimensions = `${canvasW * exportScale}×${canvasH * exportScale}`;
  const exportLanguage = language;
  const exportSuffix = `-${exportLanguage}` + (exportScale === 2 ? '@2x' : '');
  const compact = canvasSize === '440x280';

  const handleSelectScene = (id: PromoSceneId) => {
    setSceneId(id);
    const target = PROMO_SCENES.find((s) => s.id === id);
    if (target) {
      setBgStyle(target.defaultBg);
    }
  };

  useEffect(() => {
    const updateScale = () => {
      const wrap = stageWrapRef.current;
      if (!wrap) return;
      const availW = Math.max(320, wrap.clientWidth - 40);
      const availH = Math.max(240, wrap.clientHeight - 40);
      const scale = Math.min(1, availW / canvasW, availH / canvasH);
      setPreviewScale(scale);
    };
    updateScale();
    window.addEventListener('resize', updateScale);
    return () => window.removeEventListener('resize', updateScale);
  }, [canvasW, canvasH, chromeHidden, language]);

  const primaryState = useMemo(() => {
    const state = createDemoState(sceneId, panelTheme);
    if (!compact || sceneId !== 'tree-tags') return state;
    const workspace = state.workspaces.find((item) => item.id === 'ws_dev')!;
    state.workspaces = [workspace];
    state.panelOrder = [{ kind: 'workspace', id: workspace.id }];
    state.tabs = Object.fromEntries(Object.entries(state.tabs).filter(([, tab]) => tab.workspaceId === workspace.id));
    state.tabs[1006] = {
      ...state.tabs[1005], tabId: 1006, order: 5,
      title: tr("v2.0 发布计划 · Notion"), url: 'https://www.notion.so/twigdesk-release',
      favIconUrl: DEMO_ICONS.notion, autoTag: { label: tr("计划"), tone: 'soft' },
    };
    state.tabs[1007] = {
      ...state.tabs[1006], tabId: 1007, parentTabId: 1006, order: 6,
      title: tr("上线验收清单 · GitHub"), url: 'https://github.com/knockkeykey/TwigDesk/issues/152',
      favIconUrl: DEMO_ICONS.github, autoTag: { label: tr("清单"), tone: 'medium' },
    };
    state.tabs[1008] = {
      ...state.tabs[1005], tabId: 1008, order: 7,
      title: tr("性能优化指南 · MDN"), url: 'https://developer.mozilla.org/zh-CN/docs/Web/Performance',
      favIconUrl: DEMO_ICONS.mdn, autoTag: { label: tr("文档"), tone: 'subtle' },
    };
    workspace.rootOrder.splice(1, 0, { kind: 'tab', tabId: 1006 });
    workspace.rootOrder.push({ kind: 'tab', tabId: 1008 });
    return state;
  }, [sceneId, panelTheme, compact, language]);
  const todosLightState = useMemo(() => createDemoState('todos-themes', 'light'), [language]);
  const todosDarkState = useMemo(() => createDemoState('todos-themes', 'dark'), [language]);
  const isDarkBg = bgStyle === 'slate';

  // Auto-measure target DOM elements inside the canvas so arrows point with pixel precision
  const measureAnchors = useCallback(() => {
    const canvasEl = canvasRef.current;
    if (!canvasEl) return;
    const cRect = canvasEl.getBoundingClientRect();
    if (cRect.width <= 0 || cRect.height <= 0) return;
    const scaleX = cRect.width / canvasW;
    const scaleY = cRect.height / canvasH;

    const next: Record<string, [number, number]> = {};
    const nextSec: Record<string, [number, number]> = {};
    const measureOne = (
      selector: string,
      edge: DoodleNote['targetEdge'],
      offset?: [number, number]
    ): [number, number] | null => {
      const target = canvasEl.querySelector(selector) as HTMLElement | null;
      if (!target) return null;
      const tRect = target.getBoundingClientRect();
      if (tRect.width === 0 && tRect.height === 0) return null;
      let px = 0;
      let py = 0;
      if (edge === 'left') {
        px = tRect.left;
        py = tRect.top + tRect.height / 2;
      } else if (edge === 'right') {
        px = tRect.right;
        py = tRect.top + tRect.height / 2;
      } else if (edge === 'top') {
        px = tRect.left + tRect.width / 2;
        py = tRect.top;
      } else if (edge === 'bottom') {
        px = tRect.left + tRect.width / 2;
        py = tRect.bottom;
      } else {
        px = tRect.left + tRect.width / 2;
        py = tRect.top + tRect.height / 2;
      }
      const [ox, oy] = offset ?? [0, 0];
      return [
        Math.round((px - cRect.left) / scaleX + ox),
        Math.round((py - cRect.top) / scaleY + oy),
      ];
    };

    for (const note of scene.notes) {
      const p1 = measureOne(note.targetSelector, note.targetEdge, note.targetOffset);
      if (p1) next[note.id] = p1;
      if (note.secondaryTargetSelector && note.secondaryTargetEdge) {
        const p2 = measureOne(
          note.secondaryTargetSelector,
          note.secondaryTargetEdge,
          note.secondaryTargetOffset
        );
        if (p2) nextSec[note.id] = p2;
      }
    }
    setAutoTips(next);
    setAutoSecondaryTips(nextSec);

    if (scene.id === 'browser-groups') {
      const pairs = [
        {
          id: 'b_blue',
          color: '#007aff',
          label: tr("= 同一个分组"),
          fromSel: '.mock-tab-group.is-blue .mock-group-pill',
          toSel: '#ws-card-ws_dev .ws-header',
        },
      ];
      const bridges: Array<{
        id: string;
        color: string;
        label: string;
        from: [number, number];
        to: [number, number];
      }> = [];
      for (const p of pairs) {
        const fEl = canvasEl.querySelector(p.fromSel) as HTMLElement | null;
        const tEl = canvasEl.querySelector(p.toSel) as HTMLElement | null;
        if (!fEl || !tEl) continue;
        const fr = fEl.getBoundingClientRect();
        const targetRect = tEl.getBoundingClientRect();
        bridges.push({
          id: p.id,
          color: p.color,
          label: p.label,
          from: [
            Math.round((fr.left + fr.width / 2 - cRect.left) / scaleX),
            Math.round((fr.bottom - cRect.top) / scaleY + 4),
          ],
          to: [
            Math.round((targetRect.left - cRect.left) / scaleX - 6),
            Math.round((targetRect.top + targetRect.height / 2 - cRect.top) / scaleY),
          ],
        });
      }
      setSyncBridges(bridges);
    } else {
      setSyncBridges([]);
    }
  }, [scene, canvasW, canvasH, language]);
  // Batch export handlers outlive a scene render; always measure the current scene.
  const measureAnchorsRef = useRef(measureAnchors);
  measureAnchorsRef.current = measureAnchors;

  useLayoutEffect(() => {
    // The embedded sidebar can finish mounting after the first layout, especially
    // when a language switch also loads a new font. Recheck once its targets exist.
    const canvas = canvasRef.current;
    let active = true;
    const observer = new MutationObserver(() => {
      if (!scene.notes.every(note => canvas?.querySelector(note.targetSelector))) return;
      observer.disconnect();
      measureAnchors();
    });
    if (canvas && !compact && scene.notes.some(note => !canvas.querySelector(note.targetSelector))) {
      observer.observe(canvas, { childList: true, subtree: true });
    }
    void document.fonts.ready.then(() => {
      if (active) measureAnchors();
    });
    const raf = window.requestAnimationFrame(() => measureAnchors());
    const t1 = window.setTimeout(measureAnchors, 80);
    const t2 = window.setTimeout(measureAnchors, 220);
    return () => {
      active = false;
      observer.disconnect();
      window.cancelAnimationFrame(raf);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [measureAnchors, previewScale, panelTheme, scene, compact]);

  // Drag handler for note block
  const startDragNote = (e: React.PointerEvent, note: DoodleNote) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startY = e.clientY;
    const base = posOverrides[note.id] ?? { x: note.x, y: note.y };

    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) / previewScale;
      const dy = (ev.clientY - startY) / previewScale;
      setPosOverrides((prev) => ({
        ...prev,
        [note.id]: {
          x: Math.round(Math.max(8, Math.min(canvasW - 80, base.x + dx))),
          y: Math.round(Math.max(6, Math.min(canvasH - 40, base.y + dy))),
        },
      }));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Drag handler for arrow tip
  const startDragTip = (e: React.PointerEvent, note: DoodleNote, currentTip: [number, number]) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startY = e.clientY;
    const [bx, by] = currentTip;

    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) / previewScale;
      const dy = (ev.clientY - startY) / previewScale;
      setTipOverrides((prev) => ({
        ...prev,
        [note.id]: [
          Math.round(Math.max(8, Math.min(canvasW - 8, bx + dx))),
          Math.round(Math.max(8, Math.min(canvasH - 8, by + dy))),
        ],
      }));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const captureCurrentCanvas = async (filename: string) => {
    if (!canvasRef.current) return;
    await document.fonts.ready;
    // Background tabs suspend animation frames. Commit measured arrows before cloning the DOM.
    flushSync(() => measureAnchorsRef.current());
    if (language !== exportLanguage) throw new Error('Language changed during export');
    const dataUrl = await capturePromoPng(canvasRef.current, canvasW, canvasH, exportScale);
    if (language !== exportLanguage) throw new Error('Language changed during export');
    const a = document.createElement('a');
    a.download = filename;
    a.href = dataUrl;
    a.click();
  };

  const handleExportPng = async () => {
    if (!canvasRef.current || exporting) return;
    setExporting(true);
    setStatusMsg(tr("正在生成高清 PNG…"));
    await new Promise((r) => window.setTimeout(r, 40));
    try {
      await captureCurrentCanvas(
        `twigdesk-${scene.order}-${scene.id}-${canvasW}x${canvasH}${exportSuffix}.png`
      );
      setStatusMsg(tr("已导出 {0} PNG", exportDimensions));
      window.setTimeout(() => setStatusMsg(''), 2800);
    } catch (err) {
      console.error('Export PNG failed:', err);
      setStatusMsg(tr("导出失败，可切换纯净模式使用系统截图"));
      window.setTimeout(() => setStatusMsg(''), 3500);
    } finally {
      setExporting(false);
    }
  };

  const handleExportAll = async () => {
    if (exporting) return;
    setExporting(true);
    const prevScene = sceneId;
    const prevBg = bgStyle;
    try {
      for (let i = 0; i < PROMO_SCENES.length; i++) {
        const item = PROMO_SCENES[i];
        setStatusMsg(tr("正在导出第 {0}/{1} 张（{2}）…", i + 1, PROMO_SCENES.length, item.label));
        setSceneId(item.id);
        setBgStyle(item.defaultBg);
        await new Promise((r) => window.setTimeout(r, 320));
        await captureCurrentCanvas(
          `twigdesk-${item.order}-${item.id}-${canvasW}x${canvasH}${exportSuffix}.png`
        );
        await new Promise((r) => window.setTimeout(r, 180));
      }
      setSceneId(prevScene);
      setBgStyle(prevBg);
      setStatusMsg(tr("全部 {0} 张 {1} PNG 导出完成", PROMO_SCENES.length, exportDimensions));
      window.setTimeout(() => setStatusMsg(''), 3200);
    } catch (err) {
      console.error('Batch export failed:', err);
      setSceneId(prevScene);
      setBgStyle(prevBg);
      setStatusMsg(tr("批量导出中断，请重试单张导出"));
      window.setTimeout(() => setStatusMsg(''), 3500);
    } finally {
      setExporting(false);
    }
  };

  const resetAllEdits = () => {
    setNoteOverrides({});
    setPosOverrides({});
    setTipOverrides({});
    window.setTimeout(measureAnchors, 40);
  };

  return (
    <div className="promo-studio">
      {!chromeHidden && (
        <div className="promo-toolbar">
          <label className="promo-toolbar-group">
            <span className="promo-tb-label">{tr("界面语言")}</span>
            <LanguageSelect className="promo-language" disabled={exporting}
              onChange={event => {
                setStatusMsg('');
                void saveLanguage(event.target.value).catch(() => setStatusMsg(tr("语言设置保存失败，请重试")));
              }} />
          </label>
          <div className="promo-toolbar-group">
            <span className="promo-tb-label">{tr("{0} 张套图", PROMO_SCENES.length)}</span>
            <div className="promo-seg">
              {PROMO_SCENES.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  disabled={exporting}
                  className={`promo-seg-btn ${sceneId === s.id ? 'active' : ''}`}
                  onClick={() => handleSelectScene(s.id)}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          <div className="promo-toolbar-group">
            <span className="promo-tb-label">{tr("尺寸")}</span>
            <div className="promo-seg">
              {(Object.keys(PROMO_DIMENSIONS) as PromoCanvasSize[]).map((size) => (
                <button key={size} type="button" className={`promo-seg-btn ${canvasSize === size ? 'active' : ''}`}
                  disabled={exporting} onClick={() => setCanvasSize(size)}>
                  {size.replace('x', '×')}
                </button>
              ))}
            </div>
          </div>

          <div className="promo-toolbar-group">
            <span className="promo-tb-label">{tr("清晰度")}</span>
            <div className="promo-seg" role="group" aria-label={tr("导出清晰度")}>
              {([1, 2] as const).map((scale) => (
                <button key={scale} type="button"
                  className={`promo-seg-btn ${exportScale === scale ? 'active' : ''}`}
                  aria-label={`${scale}x`}
                  aria-pressed={exportScale === scale}
                  title={tr("导出 {0}×{1} PNG", canvasW * scale, canvasH * scale)}
                  disabled={exporting} onClick={() => setExportScale(scale)}>
                  {scale}x
                </button>
              ))}
            </div>
          </div>

          <div className="promo-toolbar-group">
            <span className="promo-tb-label">{tr("底色")}</span>
            <div className="promo-bg-dots">
              {(
                [
                  { id: 'paper', label: tr("暖白手账纸"), swatch: '#faf8f4' },
                  { id: 'aurora', label: tr("柔光蓝紫"), swatch: 'linear-gradient(135deg,#eef4ff,#f3ecff)' },
                  { id: 'mint', label: tr("清新薄荷"), swatch: 'linear-gradient(135deg,#ecfdf5,#eff6ff)' },
                  { id: 'slate', label: tr("暗夜深灰"), swatch: '#14151a' },
                ] as Array<{ id: PromoBgStyle; label: string; swatch: string }>
              ).map((bg) => (
                <button
                  key={bg.id}
                  type="button"
                  title={bg.label}
                  className={`promo-bg-dot ${bgStyle === bg.id ? 'active' : ''}`}
                  style={{ background: bg.swatch }}
                  onClick={() => setBgStyle(bg.id)}
                />
              ))}
            </div>
          </div>

          {sceneId !== 'todos-themes' && (
            <div className="promo-toolbar-group">
              <span className="promo-tb-label">{tr("面板")}</span>
              <div className="promo-seg">
                <button
                  type="button"
                  className={`promo-seg-btn ${panelTheme === 'light' ? 'active' : ''}`}
                  onClick={() => setPanelTheme('light')}
                >
                  {tr("浅色")}
                </button>
                <button
                  type="button"
                  className={`promo-seg-btn ${panelTheme === 'dark' ? 'active' : ''}`}
                  onClick={() => setPanelTheme('dark')}
                >
                  {tr("深色")}
                </button>
              </div>
            </div>
          )}

          <div className="promo-toolbar-group">
            <button
              type="button"
              className={`demo-pill-btn ${showDoodles ? 'is-on' : ''}`}
              onClick={() => setShowDoodles((v) => !v)}
              title={tr("显示/隐藏手写批注与涂鸦箭头")}
            >
              <PenTool size={13} />
              <span>{tr("手写涂鸦")}</span>
            </button>
            <button
              type="button"
              className="demo-pill-btn"
              onClick={resetAllEdits}
              title={tr("重置所有文字、位置与箭头落点")}
            >
              <RotateCcw size={13} />
            </button>
            <button
              type="button"
              className="demo-pill-btn"
              onClick={onToggleChromeHidden}
              title={tr("隐藏工具栏全屏预览")}
            >
              <Maximize2 size={13} />
            </button>
          </div>

          <div className="promo-toolbar-right">
            {statusMsg && <span className="promo-status">{statusMsg}</span>}
            <button
              type="button"
              className="promo-export-btn"
              disabled={exporting}
              onClick={handleExportPng}
            >
              <Download size={14} />
              <span>{tr("导出当前")}</span>
            </button>
            <button
              type="button"
              className="promo-export-all-btn"
              disabled={exporting}
              onClick={handleExportAll}
              title={tr("依次自动导出全部 {0} 张宣传图 PNG", PROMO_SCENES.length)}
            >
              <Layers size={14} />
              <span>{tr("一键导出 {0} 张", PROMO_SCENES.length)}</span>
            </button>
          </div>
        </div>
      )}

      {chromeHidden && (
        <button
          type="button"
          className="demo-floating-restore"
          onClick={onToggleChromeHidden}
        >
          <Minimize2 size={14} />
          <span>{tr("退出纯净预览")}</span>
        </button>
      )}

      <div className="promo-stage-wrap" ref={stageWrapRef}>
        <div
          className="promo-stage-scaler"
          style={{
            width: canvasW * previewScale,
            height: canvasH * previewScale,
          }}
        >
          <div
            ref={canvasRef}
            className={`promo-canvas bg-${bgStyle} size-${canvasSize} scene-${scene.id} ${
              exporting ? 'is-exporting' : ''
            }`}
            style={{
              width: canvasW,
              height: canvasH,
              transform: `scale(${previewScale})`,
              transformOrigin: 'top left',
            }}
          >
            <div className="promo-bg-pattern" />
            {compact && (
              <div className="promo-compact-copy">
                <div className="promo-compact-brand"><img src="/icons/icon-48.png" alt="" />TwigDesk</div>
                <h1>{compactHeadlines()[sceneId].map((line) => <span key={line}>{line}</span>)}</h1>
                <p>{tr("浏览器工作区助手")}</p>
                <span className="promo-compact-feature">{scene.label.slice(3)}</span>
              </div>
            )}

            {/* ==================== CENTERED CLEAN SUBJECT ==================== */}
            {scene.id === 'browser-groups' ? (
              <div className="center-chrome-window" data-theme={panelTheme}>
                <div className="mock-chrome-tabstrip">
                  <div className="mock-chrome-dots">
                    <span className="dot r" />
                    <span className="dot y" />
                    <span className="dot g" />
                  </div>
                  <div className="mock-tab-group is-blue">
                    <span className="mock-group-pill">{tr("产品研发 · v2.0")}</span>
                    <span className="mock-tab is-active">
                      <img src={DEMO_ICONS.github} alt="" />
                      <span>PR #148</span>
                    </span>
                    <span className="mock-tab">
                      <img src={DEMO_ICONS.github} alt="" />
                      <span>CI #92841</span>
                    </span>
                  </div>
                  <div className="mock-tab-group is-purple">
                    <span className="mock-group-pill">{tr("AI 与技术调研")}</span>
                  </div>
                  <div className="mock-tab-group is-teal">
                    <span className="mock-group-pill">{tr("灵感与阅读")}</span>
                  </div>
                  <span className="mock-tab">
                    <img src={DEMO_ICONS.huggingface} alt="" />
                    <span>Hugging Face</span>
                  </span>
                  <span className="mock-tab">
                    <img src={DEMO_ICONS.stackoverflow} alt="" />
                    <span>Stack...</span>
                  </span>
                </div>

                <div className="mock-chrome-omnibox">
                  <div className="mock-url-pill">
                    <Lock size={11} />
                    <span>github.com/knockkeykey/TwigDesk/pull/148</span>
                  </div>
                </div>

                <div className="mock-chrome-body">
                  <div className="mock-webpage-pane mock-webpage-minimal">
                    <div className="mock-page-skeleton is-faded">
                      <div className="sk-line w-60" />
                      <div className="sk-line w-80" />
                      <div className="sk-line w-70" />
                    </div>
                    <div className="mock-page-skeleton is-faded">
                      <div className="sk-line w-80" />
                      <div className="sk-line w-60" />
                      <div className="sk-line w-70" />
                    </div>
                  </div>
                  <div className="mock-sidepanel-pane">
                    <SidePanelApp embedded demoMode staticState={primaryState} />
                  </div>
                </div>
              </div>
            ) : scene.id === 'todos-themes' ? (
              <div className="center-dual-todos promo-real-todos">
                <div className="promo-device-frame center-todo-frame" data-theme="light">
                  <div className="promo-device-chrome">
                    <span className="dot r" />
                    <span className="dot y" />
                    <span className="dot g" />
                    <span className="promo-device-title">{tr("TwigDesk · 浅色")}</span>
                  </div>
                  <div className="promo-device-body">
                    <SidePanelApp embedded demoMode staticState={todosLightState} />
                  </div>
                  {/* Show the countdown presets normally opened in a body-level portal. */}
                  <div className="todo-quick-times promo-countdown">
                    {tr("倒计时")} {[tr("10分钟后"), tr("半小时后"), tr("自定义")].map(label =>
                      <button type="button" key={label} className="time-chip" tabIndex={-1}>{label}</button>)}
                  </div>
                </div>

                <div className="promo-device-frame center-todo-frame" data-theme="dark">
                  <div className="promo-device-chrome is-dark">
                    <span className="dot r" />
                    <span className="dot y" />
                    <span className="dot g" />
                    <span className="promo-device-title">{tr("TwigDesk · 深色")}</span>
                  </div>
                  <div className="promo-device-body">
                    <SidePanelApp embedded demoMode staticState={todosDarkState} />
                  </div>
                </div>
              </div>
            ) : scene.id === 'ai-organize' ? (
              <AiOrganizeScene panelTheme={panelTheme} state={primaryState} />
            ) : scene.id === 'ai-recall-cleanup' ? (
              <AiRecallCleanupScene panelTheme={panelTheme} />
            ) : (
              <div
                className={`center-single-panel ${scene.id === 'quick-drop' ? 'promo-quick-drop-panel' : ''} ${
                  scene.id === 'workspace-actions' ? 'promo-reveal-row-actions' : ''
                }`}
              >
                <div className="promo-device-frame" data-theme={panelTheme}>
                  <div
                    className={`promo-device-chrome ${panelTheme === 'dark' ? 'is-dark' : ''}`}
                  >
                    <span className="dot r" />
                    <span className="dot y" />
                    <span className="dot g" />
                    <span className="promo-device-title">{tr("TwigDesk 侧边栏")}</span>
                  </div>
                  <div className="promo-device-body">
                    <SidePanelApp
                      embedded
                      demoMode
                      staticState={primaryState}
                      forceOpenMenuWorkspaceId={
                        scene.id === 'workspace-actions' ? 'ws_ai' : undefined
                      }
                      demoQuickDropTabId={scene.id === 'quick-drop' ? 1005 : undefined}
                      demoInlineActionsTabId={scene.id === 'workspace-actions' ? 1001 : undefined}
                      forceOpenAddMenu={scene.id === 'widgets'}
                    />
                  </div>
                </div>
              </div>
            )}

            {scene.id === 'quick-drop' && (
              <div className="promo-drag-preview" aria-label={tr("拖动中的标签页示意")}>
                <GripHorizontal size={14} />
                <img src={DEMO_ICONS.figma} alt="" />
                <span>{tr("TwigDesk 2.0 组件设计规范")}</span>
                <MousePointer2 className="promo-drag-cursor" size={30} fill="currentColor" />
              </div>
            )}

            {/* ==================== Auto-Anchored + Draggable Handwritten Doodles ==================== */}
            {showDoodles && !compact && (
              <div className="promo-doodle-layer">
                <svg
                  className="promo-doodle-svg"
                  viewBox={`0 0 ${canvasW} ${canvasH}`}
                  width={canvasW}
                  height={canvasH}
                >
                  {/* Single clean 1-to-1 sync curve for Scene 02 (Blue Top Group <-> Blue Workspace) */}
                  {scene.id === 'browser-groups' &&
                    syncBridges.map((b) => {
                      const [fx, fy] = b.from;
                      const [tx, ty] = b.to;
                      const pathD = `M ${fx} ${fy} Q ${fx} ${ty}, ${tx} ${ty}`;
                      return (
                        <g key={b.id}>
                          <circle cx={fx} cy={fy} r="4.5" fill={b.color} />
                          <path
                            d={pathD}
                            fill="none"
                            stroke={b.color}
                            strokeWidth="2.8"
                            strokeDasharray="6 5"
                            strokeLinecap="round"
                          />
                          {renderArrowHead(tx, ty, 0, b.color)}
                        </g>
                      );
                    })}

                  {scene.notes.map((note) => {
                    const palette = ACCENT_COLORS[note.accent ?? 'orange'];
                    const strokeColor = isDarkBg ? palette.dark : palette.light;
                    const pos = posOverrides[note.id] ?? { x: note.x, y: note.y };
                    const tip = tipOverrides[note.id] ?? autoTips[note.id] ?? note.fallbackTip;
                    const secTip = autoSecondaryTips[note.id];
                    const isTopNote = note.targetEdge === 'top' && !note.secondaryTargetSelector;

                    if (scene.id === 'quick-drop') {
                      const direction = note.align === 'right' ? 1 : -1;
                      const sx = direction === 1 ? pos.x + note.width + 14 : pos.x - 16;
                      const sy = pos.y + 16;
                      const bracketX = secTip ? Math.max(tip[0], secTip[0]) + 10 : 0;
                      const tx = secTip ? bracketX + 4 : tip[0];
                      const ty = secTip ? (tip[1] + secTip[1]) / 2 : tip[1];
                      const reach = Math.min(48, Math.abs(tx - sx) * 0.5);
                      const cx = sx + direction * reach;
                      const d = `M ${sx} ${sy} Q ${cx} ${sy}, ${tx} ${ty}`;
                      const angle = Math.atan2(ty - sy, tx - cx) * 180 / Math.PI;
                      return (
                        <g key={note.id} data-promo-arrow={note.id} data-promo-target={note.targetSelector}>
                          {secTip && (
                            <path
                              d={`M ${bracketX - 7} ${Math.min(tip[1], secTip[1]) - 10} H ${bracketX} V ${Math.max(tip[1], secTip[1]) + 10} H ${bracketX - 7}`}
                              fill="none" stroke={strokeColor} strokeWidth="1.5"
                              strokeLinecap="round" strokeLinejoin="round" opacity="0.65"
                            />
                          )}
                          <path d={d} fill="none" stroke={strokeColor} strokeWidth="1.7" strokeLinecap="round" />
                          {renderArrowHead(tx, ty, angle, strokeColor, 7, 1.7)}
                          {!exporting && (
                            <circle
                              cx={tip[0]} cy={tip[1]} r="11" className="doodle-tip-handle"
                              onPointerDown={(e) => startDragTip(e, note, tip)}
                            />
                          )}
                        </g>
                      );
                    }

                    // True Y-shaped forked arrow when two targets exist (one stem -> two clean downward prongs)
                    if (secTip) {
                      const sx = note.align === 'right' ? pos.x + note.width + 8 : pos.x - 8;
                      const sy = pos.y + 20;
                      const forkX = Math.round((tip[0] + secTip[0]) / 2);
                      const forkY = Math.min(tip[1], secTip[1]) - 26;
                      const stemD = `M ${sx} ${sy} Q ${Math.round((sx + forkX) / 2)} ${Math.min(sy, forkY) - 6} ${forkX} ${forkY}`;
                      const prong1D = `M ${forkX} ${forkY} Q ${tip[0]} ${forkY + 6} ${tip[0]} ${tip[1]}`;
                      const prong2D = `M ${forkX} ${forkY} Q ${secTip[0]} ${forkY + 6} ${secTip[0]} ${secTip[1]}`;
                      return (
                        <g key={note.id} data-promo-arrow={note.id} data-promo-target={note.targetSelector}>
                          <path
                            d={stemD}
                            fill="none"
                            stroke={strokeColor}
                            strokeWidth="2.5"
                            strokeLinecap="round"
                          />
                          <path
                            d={prong1D}
                            fill="none"
                            stroke={strokeColor}
                            strokeWidth="2.4"
                            strokeLinecap="round"
                          />
                          <path
                            d={prong2D}
                            fill="none"
                            stroke={strokeColor}
                            strokeWidth="2.4"
                            strokeLinecap="round"
                          />
                          {renderArrowHead(tip[0], tip[1], 90, strokeColor)}
                          {renderArrowHead(secTip[0], secTip[1], 90, strokeColor)}
                          {!exporting && (
                            <circle
                              cx={tip[0]}
                              cy={tip[1]}
                              r="11"
                              className="doodle-tip-handle"
                              onPointerDown={(e) => startDragTip(e, note, tip)}
                            />
                          )}
                        </g>
                      );
                    }

                    const { d, angleDeg } = computeArrowPath(
                      pos.x,
                      pos.y,
                      note.width,
                      note.align,
                      tip,
                      note.curveSign ?? -1,
                      isTopNote
                    );
                    return (
                      <g key={note.id} data-promo-arrow={note.id} data-promo-target={note.targetSelector}>
                        {/* Subtle anchor halo & dot right at the target control edge */}
                        <circle cx={tip[0]} cy={tip[1]} r="7" fill={strokeColor} opacity="0.16" />
                        <circle cx={tip[0]} cy={tip[1]} r="3.2" fill={strokeColor} />
                        <path
                          d={d}
                          fill="none"
                          stroke={strokeColor}
                          strokeWidth="2.5"
                          strokeLinecap="round"
                        />
                        {renderArrowHead(tip[0], tip[1], angleDeg, strokeColor)}

                        {/* Draggable tip handle (hidden during PNG export) */}
                        {!exporting && (
                          <circle
                            cx={tip[0]}
                            cy={tip[1]}
                            r="11"
                            className="doodle-tip-handle"
                            onPointerDown={(e) => startDragTip(e, note, tip)}
                          >
                            <title>{tr("拖动箭头尖端自由调整指向")}</title>
                          </circle>
                        )}
                      </g>
                    );
                  })}
                </svg>

                {scene.notes.map((note) => {
                  const palette = ACCENT_COLORS[note.accent ?? 'orange'];
                  const color = isDarkBg ? palette.dark : palette.light;
                  const copyKey = language + '/' + note.id;
                  const ov = noteOverrides[copyKey];
                  const pos = posOverrides[note.id] ?? { x: note.x, y: note.y };
                  const text = ov?.text ?? note.text;
                  const sub = ov?.sub ?? note.sub;
                  return (
                    <div
                      key={copyKey}
                      data-promo-note={note.id}
                      className={`doodle-note align-${note.align}`}
                      style={{
                        left: pos.x,
                        top: pos.y,
                        width: note.width,
                        transform: `rotate(${note.rotate ?? 0}deg)`,
                        color,
                      }}
                    >
                      {!exporting && (
                        <button
                          type="button"
                          className="doodle-drag-handle"
                          title={tr("拖动移动手写标注位置")}
                          onPointerDown={(e) => startDragNote(e, note)}
                        >
                          <GripHorizontal size={13} />
                        </button>
                      )}
                      <div
                        className="doodle-note-title"
                        contentEditable
                        suppressContentEditableWarning
                        onBlur={event => {
                          const value = event.currentTarget.textContent ?? note.text;
                          setNoteOverrides(prev => ({ ...prev, [copyKey]: { ...prev[copyKey], text: value } }));
                        }}
                      >
                        {renderPromoText(text)}
                      </div>
                      {sub && (
                        <div
                          className="doodle-note-sub"
                          contentEditable
                          suppressContentEditableWarning
                          onBlur={event => {
                            const value = event.currentTarget.textContent ?? note.sub;
                            setNoteOverrides(prev => ({ ...prev, [copyKey]: { ...prev[copyKey], sub: value } }));
                          }}
                        >
                          {renderPromoText(sub)}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {!chromeHidden && (
        <div className="promo-footer-hint">
          <span>
            {tr("自动 DOM 精准锚定 · 悬停手写文字可拖顶部把手挪位，拖动箭头尖端圆点可任意调整指向（导出 PNG 自动隐藏手柄）")}
          </span>
          <span className="promo-footer-toggle" onClick={() => setShowDoodles((v) => !v)}>
            {showDoodles ? <Eye size={12} /> : <EyeOff size={12} />}
            <span>{showDoodles ? tr("手写涂鸦已开启") : tr("手写涂鸦已隐藏")}</span>
          </span>
        </div>
      )}
    </div>
  );
};

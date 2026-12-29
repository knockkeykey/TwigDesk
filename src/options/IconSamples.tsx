import {
  AppWindow, ChevronRight, Copy, Globe, MoreHorizontal, Smile, X,
  ArrowLeft, ChevronsDownUp, ChevronsUpDown, FileText, FolderKanban, HardDrive,
  LocateFixed, MessageSquarePlus, Palette, Plus, Redo2, Search, Settings, SlidersHorizontal,
  Sparkles, Sprout, Tag, Undo2, Volume2, VolumeX, type LucideIcon,
} from 'lucide-react';
import { tabMenuIcons } from '../shared/TabMenuIcon';
import { tr } from '../shared/i18n';
import { useIconHover, type IconName } from '../shared/iconMotion';
import type { CurvePreset } from '../shared/motionCurves';

type Sample = [IconName, string, LucideIcon | null];

export function IconSamples({ preset, enabled, onPlay }: {
  preset: CurvePreset;
  enabled: boolean;
  onPlay: (svg: SVGSVGElement, animations: Animation[]) => void;
}) {
  const hover = useIconHover({ iconHoverEnabled: enabled, motionCurves: { iconHover: preset } }, onPlay);
  const menuLabels: Record<keyof typeof tabMenuIcons, string> = {
    add: tr("新建同级标签页"), child: tr("新建子标签页"), sibling: tr("新建同级标签页"),
    parent: tr("在上方插入虚拟父标签页"), replace: tr("替换为虚拟标签页"),
    copy: tr("复制副本"), link: tr("复制链接"), ai: tr("重新生成标题"), pencil: tr("自定义标题"),
    restore: tr("恢复原标题"), tags: tr("手动设置标签"), emoji: tr("添加标签表情"),
    appearance: tr("树颜色"), close: tr("关闭标签"),
  };
  const menuKeys = Object.keys(tabMenuIcons) as (keyof typeof tabMenuIcons)[];
  const groups: [string, Sample[]][] = [
    [tr("顶部工具栏"), [
      ['search', tr("搜索"), Search], ['undo', tr("撤回"), Undo2], ['redo', tr("重做"), Redo2],
      ['collapse', tr("全部折叠工作区"), ChevronsDownUp], ['expand', tr("全部展开工作区"), ChevronsUpDown],
      ['playing', tr("正在播放"), Volume2], ['muted', tr("已静音"), VolumeX],
      ['locate', tr("定位当前标签所在工作区"), LocateFixed], ['recent', tr("返回"), ArrowLeft], ['add', tr("新建"), Plus],
    ]],
    [tr("标签页操作"), [
      ['favicon', tr("网站图标"), AppWindow], ['globe', tr("默认网页图标"), Globe],
      ['branch', tr("展开子标签"), ChevronRight], ['add', tr("新建子标签页"), Plus],
      ['smile', tr("添加标签表情"), Smile], ['copy', tr("复制副本"), Copy],
      ['tags', tr("手动打标签"), Tag], ['more', tr("更多操作"), MoreHorizontal], ['close', tr("关闭标签"), X],
    ]],
    [tr("标签页菜单"), menuKeys.map(name => [name, menuLabels[name], tabMenuIcons[name]])],
    [tr("侧栏底部"), [
      ['progress', tr("新手任务"), null], ['feedback', tr("反馈问题"), MessageSquarePlus], ['settings', tr("设置"), Settings],
    ]],
    [tr("设置导航"), [
      ['general', tr("常规"), SlidersHorizontal], ['appearance', tr("外观与侧边栏"), Palette],
      ['tags', tr("自动标签规则"), Tag], ['organize', tr("分组与清扫规则"), FolderKanban],
      ['ai', tr("AI 管理"), Sparkles], ['backup', tr("快照与本地备份"), HardDrive],
      ['quests', tr("新手任务"), Sprout], ['feedback', tr("意见反馈"), MessageSquarePlus],
      ['logs', tr("本地诊断日志"), FileText],
    ]],
  ];
  return <div className="icon-samples" {...hover}>
    {groups.map(([label, items]) => <div key={label} role="group" aria-label={label}>
      <div className="icon-sample-label">{label}</div>
      <div className="icon-sample-grid">
        {items.map(([name, title, Icon]) => (
          <button key={name} type="button" title={title} aria-label={title} disabled={!enabled}>
            {Icon ? <Icon data-hover-icon={name} size={18} aria-hidden="true" /> :
              <svg data-hover-icon="progress" width="18" height="18" viewBox="0 0 16 16" fill="none"
                stroke="currentColor" strokeWidth="2.1" aria-hidden="true">
                <circle cx="8" cy="8" r="5.5" opacity=".2" />
                <circle cx="8" cy="8" r="5.5" stroke="#34c759" pathLength="100" strokeDasharray="60 100"
                  strokeLinecap="round" transform="rotate(-90 8 8)" />
              </svg>}
          </button>
        ))}
      </div>
    </div>)}
  </div>;
}

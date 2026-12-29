import { useState } from 'react';
import { Activity, Gauge, Check } from 'lucide-react';
import { tr } from '../shared/i18n';
import { ANIMATION_SPEED, animationSpeed } from '../shared/animationSpeed';
import { curvePresets, motionActions, motionEasing, type CurvePreset, type MotionAction } from '../shared/motionCurves';
import type { Settings } from '../shared/types';
import { PercentSliderRow } from './TreeColorSettings';
import { CurvePlot, MotionPreview } from './MotionPreview';
import './motionSettings.css';

export function MotionSettings({ settings, onChange }: { settings: Settings; onChange: (next: Settings) => void }) {
  const [action, selectAction] = useState<MotionAction>('close');
  const [speedGraph, setSpeedGraph] = useState(true);
  const [revision, setRevision] = useState(0);
  const iconHoverEnabled = settings.iconHoverEnabled !== false;
  const curves = settings.motionCurves ?? {};
  const global = curves.global ?? 'original';
  const override = curves[action];
  const preset = override ?? global;
  const labels = {
    close: tr("关闭标签页"), treeExpand: tr("树展开"), treeCollapse: tr("树收起"),
    workspaceExpand: tr("工作区展开"), workspaceCollapse: tr("工作区收起"),
    insert: tr("新增与恢复"), reorder: tr("列表重排"), drag: tr("拖放让位"),
    iconHover: tr("图标悬停"),
  };
  const names = {
    original: tr("原始曲线"), gentle: tr("柔和起停"), out: tr("快起慢收"),
    in: tr("慢起快收"), smooth: tr("先慢后快再慢"), linear: tr("匀速"),
  };
  const speeds = {
    close: {
      key: 'tabRemovalSpeed', label: tr("关闭标签页动画速度"), description: tr("拖动预览，向左减速，向右加速。100% 为原速。"),
    },
    treeExpand: {
      key: 'treeExpandSpeed', label: tr("树展开动画速度"), description: tr("拖动预览子标签展开的速度。100% 为原速。"),
    },
    treeCollapse: {
      key: 'treeCollapseSpeed', label: tr("树收起动画速度"), description: tr("手动收起和自动收起都使用这个速度。"),
    },
  } as const;
  const speedControl = action === 'close' || action === 'treeExpand' || action === 'treeCollapse' ? speeds[action] : null;

  function setCurve(key: MotionAction | 'global', value?: CurvePreset) {
    const next = { ...curves };
    if (value) next[key] = value;
    else delete next[key];
    onChange({ ...settings, motionCurves: next });
    setRevision(n => n + 1);
  }

  function preview(speed: number, dragging: boolean) {
    return <MotionPreview action={action} iconHoverEnabled={iconHoverEnabled} label={labels[action]} speed={speed} dragging={dragging}
      preset={preset} easing={motionEasing(curves, action)} speedGraph={speedGraph} revision={revision} />;
  }

  return (
    <section className="opt-section" id="motion">
      <h2 className="opt-section-title-lg"><Activity size={16} />{tr("动画曲线")}</h2>
      <div className="opt-card motion-card">
        <div className="opt-row">
          <div>
            <div className="opt-row-title">{tr("全局曲线")}</div>
            <div className="opt-row-desc">{tr("只影响跟随全局的动作。原始曲线保留每个动作原有的节奏。")}</div>
          </div>
          <select aria-label={tr("全局曲线")} value={global} onChange={e => setCurve('global', e.target.value as CurvePreset)}>
            {curvePresets.map(key => <option key={key} value={key}>{names[key]}</option>)}
          </select>
        </div>
        <div className="opt-row">
          <div>
            <div className="opt-row-title">{labels.iconHover}</div>
            <div className="opt-row-desc">{tr("鼠标移入或键盘聚焦时播放一次。选择「图标悬停」可预览和调整曲线。")}</div>
          </div>
          <button type="button" role="switch" aria-label={labels.iconHover} aria-checked={iconHoverEnabled}
            className={`apple-switch ${iconHoverEnabled ? 'on' : ''}`}
            onClick={() => onChange({ ...settings, iconHoverEnabled: !iconHoverEnabled })} />
        </div>
        <div className="motion-tools">
          <select aria-label={tr("选择动作")} value={action} onChange={e => {
            selectAction(e.target.value as MotionAction);
            setRevision(n => n + 1);
          }}>
            {motionActions.map(key => <option key={key} value={key}>{labels[key]}{curves[key] ? ' •' : ''}</option>)}
          </select>
          <label><input type="checkbox" checked={!override}
            onChange={e => setCurve(action, e.target.checked ? undefined : preset)} />{tr("跟随全局")}</label>
          <div className="motion-switch">
            <button type="button" aria-pressed={speedGraph} onClick={() => setSpeedGraph(true)}>{tr("速度图")}</button>
            <button type="button" aria-pressed={!speedGraph} onClick={() => setSpeedGraph(false)}>{tr("进度图")}</button>
          </div>
        </div>
        <div className="motion-presets" role="group" aria-label={labels[action]}>
          {curvePresets.map(key => (
            <button key={key} type="button" data-preset={key} aria-pressed={key === preset} onClick={() => setCurve(action, key)}>
              {key === preset && <Check size={12} strokeWidth={3} />}
              <CurvePlot action={action} preset={key} speedGraph={speedGraph} mini />
              {names[key]}
            </button>
          ))}
        </div>
        {speedControl ? (
          <PercentSliderRow key={action} icon={<Gauge size={17} />} tint="purple"
            label={speedControl.label} description={speedControl.description}
            {...ANIMATION_SPEED} saveOnRelease preview={preview}
            value={animationSpeed(settings[speedControl.key])}
            onChange={speed => onChange({ ...settings, [speedControl.key]: speed })} />
        ) : preview(100, false)}
      </div>
    </section>
  );
}

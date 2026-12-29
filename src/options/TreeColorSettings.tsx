import { tr } from '../shared/i18n';
import React from 'react';
import { Droplets, Paintbrush, Rows3, Sparkles, Trees } from 'lucide-react';
import {
  DEFAULT_TREE_BACKGROUND_OPACITY,
  DEFAULT_TREE_COLORS,
  resolveTreeBackgroundOpacity,
  type TreeColorSettings,
} from '../shared/treeColors';
import { SettingRowLead, type IconTint } from './SettingsParts';

export function PercentSliderRow({
  icon,
  tint = 'blue',
  label,
  description,
  toggle,
  min = 0,
  max = 100,
  saveOnRelease = false,
  preview,
  value,
  defaultValue,
  onChange,
}: {
  icon?: React.ReactNode;
  tint?: IconTint;
  label: string;
  description: string;
  toggle?: { enabled: boolean; onChange: (enabled: boolean) => void };
  min?: number;
  max?: number;
  saveOnRelease?: boolean;
  preview?: (value: number, dragging: boolean) => React.ReactNode;
  value: number;
  defaultValue: number;
  onChange: (next: number) => void;
}) {
  const disabled = toggle?.enabled === false;
  const sliderLabel = toggle ? tr("{0}深浅", label) : label;
  const [draft, setDraft] = React.useState<number | null>(null);
  const displayed = draft ?? value;
  const finishDrag = () => {
    if (draft === null) return;
    setDraft(null);
    if (draft !== value) onChange(draft);
  };
  const row = (
    <div className="opt-row opt-slider-row">
      {icon ? (
        <SettingRowLead icon={icon} tint={tint} title={label} description={description} />
      ) : (
        <div>
          <div className="opt-row-title">{label}</div>
          <div className="opt-row-desc">{description}</div>
        </div>
      )}
      <div className="opt-slider-control">
        <input
          type="range"
          min={min}
          max={max}
          step={1}
          value={displayed}
          aria-label={sliderLabel}
          aria-valuetext={`${displayed}%`}
          disabled={disabled}
          className="opt-range"
          onPointerDown={e => {
            if (!saveOnRelease || !e.isPrimary || e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            setDraft(value);
          }}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          onBlur={finishDrag}
          onChange={e => {
            if (draft === null) onChange(e.target.valueAsNumber);
            else setDraft(e.target.valueAsNumber);
          }}
        />
        <span className="opt-range-value">{displayed}%</span>
        <button
          type="button"
          className="btn-secondary opt-reset-btn"
          disabled={disabled || value === defaultValue}
          aria-label={tr("恢复{0}默认值", sliderLabel)}
          onClick={() => onChange(defaultValue)}
        >
          {tr("恢复默认")} </button>
        {toggle && (
          <button
            type="button"
            role="switch"
            aria-label={label}
            aria-checked={toggle.enabled}
            className={`apple-switch ${toggle.enabled ? 'on' : ''}`}
            onClick={() => toggle.onChange(!toggle.enabled)}
          />
        )}
      </div>
    </div>
  );
  return preview ? <>{preview(displayed, draft !== null)}{row}</> : row;
}

export function TreeColorOptions({ value, onChange }: {
  value?: TreeColorSettings;
  onChange: (value: TreeColorSettings) => void;
}) {
  const settings = { ...DEFAULT_TREE_COLORS, ...value };
  const backgroundOpacity = resolveTreeBackgroundOpacity(value);
  const toggle = (key: 'enabled' | 'automatic', label: string, description: string, icon: React.ReactNode, tint: IconTint) => (
    <div className="opt-row">
      <SettingRowLead icon={icon} tint={tint} title={label} description={description} />
      <button type="button" role="switch" aria-label={label} aria-checked={settings[key]}
        className={`apple-switch ${settings[key] ? 'on' : ''}`}
        onClick={() => onChange({ ...settings, [key]: !settings[key] })} />
    </div>
  );
  const segments = <K extends 'spacing'>(key: K, label: string, description: string, items: [TreeColorSettings[K], string][]) => (
    <div className="opt-row">
      <SettingRowLead icon={<Rows3 size={17} />} tint="teal" title={label} description={description} />
      <div className="theme-segmented" role="group" aria-label={label}>
        {items.map(([id, text]) => (
          <button type="button" key={id} aria-pressed={settings[key] === id}
            className={`theme-seg-btn ${settings[key] === id ? 'active' : ''}`}
            onClick={() => onChange({ ...settings, [key]: id })}>{text}</button>
        ))}
      </div>
    </div>
  );
  return (
    <section className="opt-section" id="tree-colors">
      <h2 className="opt-section-title-lg">
        <Trees size={16} aria-hidden="true" />
        {tr("标签树配色与间距")} </h2>
      <div className="opt-card">
        {toggle('enabled', tr("显示树颜色"), tr("只有带子页面的标签树才上色；右键任意一页就能换整棵树的颜色。"), <Paintbrush size={17} />, 'green')}
        {settings.enabled && <>
          {toggle('automatic', tr("自动分配颜色"), tr("新建标签树时自动配色，不会覆盖你手动选过的颜色。"), <Sparkles size={17} />, 'purple')}
          <PercentSliderRow
            icon={<Droplets size={17} />}
            tint="blue"
            label={tr("底色浓度")}
            description={tr("调淡或调深整棵树的背景色（0% 为透明，默认 33%）。")}
            value={backgroundOpacity}
            defaultValue={DEFAULT_TREE_BACKGROUND_OPACITY}
            onChange={(next) =>
              onChange({
                ...settings,
                intensity: next <= 35 ? 'subtle' : next <= 70 ? 'soft' : 'strong',
                backgroundOpacity: next,
              })
            }
          />
        </>}
        {segments('spacing', tr("树间距"), tr("调整相邻标签树之间的留白大小。"), [['compact', tr("紧凑")], ['regular', tr("适中")], ['loose', tr("宽松")]])}
      </div>
    </section>
  );
}

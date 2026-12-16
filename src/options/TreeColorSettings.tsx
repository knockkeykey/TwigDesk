import React from 'react';
import {
  DEFAULT_TREE_BACKGROUND_OPACITY,
  DEFAULT_TREE_COLORS,
  resolveTreeBackgroundOpacity,
  type TreeColorSettings,
} from '../shared/treeColors';

export function PercentSliderRow({
  label,
  description,
  value,
  defaultValue,
  onChange,
}: {
  label: string;
  description: string;
  value: number;
  defaultValue: number;
  onChange: (next: number) => void;
}) {
  const isDefault = value === defaultValue;
  return (
    <div className="opt-row opt-slider-row">
      <div>
        <div className="opt-row-title">{label}</div>
        <div className="opt-row-desc">{description}</div>
      </div>
      <div className="opt-slider-control">
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={value}
          aria-label={label}
          className="opt-range"
          onChange={(e) => onChange(Number(e.target.value))}
        />
        <span className="opt-range-value">{value}%</span>
        <button
          type="button"
          className="btn-secondary opt-reset-btn"
          disabled={isDefault}
          aria-label={`恢复${label}默认值`}
          onClick={() => onChange(defaultValue)}
        >
          恢复默认
        </button>
      </div>
    </div>
  );
}

export function TreeColorOptions({ value, onChange }: {
  value?: TreeColorSettings;
  onChange: (value: TreeColorSettings) => void;
}) {
  const settings = { ...DEFAULT_TREE_COLORS, ...value };
  const backgroundOpacity = resolveTreeBackgroundOpacity(value);
  const toggle = (key: 'enabled' | 'automatic', label: string, description: string) => (
    <div className="opt-row">
      <div>
        <div className="opt-row-title">{label}</div>
        <div className="opt-row-desc">{description}</div>
      </div>
      <button type="button" role="switch" aria-label={label} aria-checked={settings[key]}
        className={`apple-switch ${settings[key] ? 'on' : ''}`}
        onClick={() => onChange({ ...settings, [key]: !settings[key] })} />
    </div>
  );
  const segments = <K extends 'spacing'>(key: K, label: string, items: [TreeColorSettings[K], string][]) => (
    <div className="opt-row">
      <div className="opt-row-title">{label}</div>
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
      <h2 className="opt-section-title-lg">标签树色块</h2>
      <div className="opt-card">
        {toggle('enabled', '显示标签树色块', '在所有工作区和未分组中显示。右键点击标签页可设置整棵树的颜色。')}
        {settings.enabled && <>
          {toggle('automatic', '自动分配颜色', '为有子页面的标签树分配颜色，保留手动设置。')}
          <PercentSliderRow
            label="树卡片底色浓度"
            description="按百分比调节树卡片底色深浅（0% 为无底色，默认 33%）"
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
          {segments('spacing', '色块间距', [['compact', '紧凑'], ['regular', '适中'], ['loose', '宽松']])}
        </>}
      </div>
    </section>
  );
}

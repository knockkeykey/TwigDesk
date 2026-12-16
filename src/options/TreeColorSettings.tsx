import React from 'react';
import { DEFAULT_TREE_COLORS, type TreeColorSettings } from '../shared/treeColors';

export function TreeColorOptions({ value, onChange }: {
  value?: TreeColorSettings;
  onChange: (value: TreeColorSettings) => void;
}) {
  const settings = { ...DEFAULT_TREE_COLORS, ...value };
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
  const segments = <K extends 'intensity' | 'spacing'>(key: K, label: string, items: [TreeColorSettings[K], string][]) => (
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
          {segments('intensity', '背景颜色浓度', [['subtle', '极浅'], ['soft', '柔和'], ['strong', '明显']])}
          {segments('spacing', '色块间距', [['compact', '紧凑'], ['regular', '适中'], ['loose', '宽松']])}
        </>}
      </div>
    </section>
  );
}

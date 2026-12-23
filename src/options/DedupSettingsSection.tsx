import { tr } from '../shared/i18n';
import React from 'react';
import { ArrowLeftRight, ChevronDown, CopyCheck, Sparkles } from 'lucide-react';
import { Broom } from '@phosphor-icons/react';
import { SettingRowLead } from './SettingsParts';

interface DedupSettingsSectionProps {
  dedupEnabled: boolean;
  dedupNormalizeUrl: boolean;
  onToggleDedup: () => void;
  onDedupNormalizeChange: (normalize: boolean) => void;
}

export function MatchRule({ scope, normalize, onChange }: {
  scope: 'open' | 'cleanup';
  normalize: boolean;
  onChange: (normalize: boolean) => void;
}) {
  return (
    <div className="dedup-rule" role="radiogroup"
      aria-label={scope === 'open' ? tr("打开链接时如何判断重复") : tr("手动清扫时如何判断重复")}>
      {([false, true] as const).map(value => (
        <label key={String(value)}>
          <input type="radio" name={`dedup-${scope}`} value={value ? 'normalized' : 'exact'}
            checked={normalize === value} onChange={() => onChange(value)} />
          {value ? tr("只差分享来源也算重复") : tr("网址完全相同才算重复")}
        </label>
      ))}
    </div>
  );
}

export const DedupSettingsSection: React.FC<DedupSettingsSectionProps> = ({
  dedupEnabled,
  dedupNormalizeUrl,
  onToggleDedup,
  onDedupNormalizeChange,
}) => (
  <section className="opt-section" id="dedup">
    <h2 className="opt-section-title-lg">
      <CopyCheck size={16} aria-hidden="true" />
      {tr("打开网页自动去重")} </h2>
    <div className="opt-card">
      <div className="opt-row dedup-scenario">
        <SettingRowLead
          icon={<ArrowLeftRight size={17} />}
          title={tr("自动关闭新开的重复页")}
          description={tr("在同一窗口、同一工作区再次打开网页时，自动切回原标签页。关掉此选项可保留两页。")}
          titleId="dedup-label"
          descId="dedup-description"
          extra={dedupEnabled && (
            <MatchRule scope="open" normalize={dedupNormalizeUrl} onChange={onDedupNormalizeChange} />
          )}
        />
        <button
          type="button"
          role="switch"
          aria-checked={dedupEnabled}
          aria-labelledby="dedup-label"
          aria-describedby="dedup-description"
          className={`apple-switch ${dedupEnabled ? 'on' : ''}`}
          onClick={onToggleDedup}
        />
      </div>

      <details className="opt-info-disclosure dedup-example">
        <summary>
          <ChevronDown size={14} className="opt-info-chevron" aria-hidden="true" />
          {tr("同一篇文章从不同地方打开，算重复吗？")} </summary>
        <div className="opt-info-body">
          <div className="dedup-urls">
            <code>example.com/post/123<mark>?from=home</mark></code>
            <code>example.com/post/123<mark>?from=share</mark></code>
          </div>
          <div aria-live="polite">
            <p><strong>{tr("打开链接时")}</strong>{!dedupEnabled
              ? tr("两个标签页都会保留，因为没有开启自动关闭。")
              : dedupNormalizeUrl ? tr("只差来源参数，会关闭新开的标签页并切回原页。") : tr("网址不同，两个标签页都会保留。")}</p>
          </div>
          <p>{tr("选择「只差分享来源也算重复」时，比较网址会忽略常见来源参数、普通页内锚点、参数顺序和末尾斜杠。ONES 按工作项编号识别，Figma 按链接类型、文件和节点识别。原网址不会被修改。")}</p>
          <p>{tr("需要单独调整手动清扫的重复判定？前往")} <a href="#organize-rules">{tr("分组与清扫规则 → 清扫规则")}</a>{tr("。")}</p>
        </div>
      </details>
    </div>
  </section>
);

export const CleanupDedupRows: React.FC<{
  cleanupNormalizeUrl: boolean;
  onCleanupNormalizeChange: (normalize: boolean) => void;
}> = ({ cleanupNormalizeUrl, onCleanupNormalizeChange }) => (
  <>
    <div className="opt-row dedup-scenario">
      <SettingRowLead
        icon={<Broom size={18} />}
        tint="teal"
        title={tr("手动清扫时，如何判断重复页")}
        description={
          <>{tr("点工作区旁的")} <Sparkles size={14} aria-label={tr("整理与清扫")} />{tr("，选「清扫」预览重复页。点「关闭所选」才会关闭勾选的页面。")}</>
        }
        extra={<MatchRule scope="cleanup" normalize={cleanupNormalizeUrl} onChange={onCleanupNormalizeChange} />}
      />
    </div>
    <details className="opt-info-disclosure dedup-example">
      <summary>
        <ChevronDown size={14} className="opt-info-chevron" aria-hidden="true" />
        {tr("清扫时，只差分享来源的同一篇文章算重复吗？")} </summary>
      <div className="opt-info-body">
        <div className="dedup-urls">
          <code>example.com/post/123<mark>?from=home</mark></code>
          <code>example.com/post/123<mark>?from=share</mark></code>
        </div>
        <div aria-live="polite">
          <p><strong>{tr("手动清扫时")}</strong>{cleanupNormalizeUrl
            ? tr("只差来源参数，会建议关闭其中一个。") : tr("网址不同，不会列为重复页。")}</p>
        </div>
        <p>{tr("选择「只差分享来源也算重复」时，比较网址会忽略常见来源参数、普通页内锚点、参数顺序和末尾斜杠。ONES 按工作项编号识别，Figma 按链接类型、文件和节点识别。打开网页时的自动去重在")} <a href="#dedup">{tr("常规 → 打开网页自动去重")}</a> {tr("中设置。")}</p>
      </div>
    </details>
  </>
);

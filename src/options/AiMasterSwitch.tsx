import React from 'react';
import { ChevronDown, Power } from 'lucide-react';
import { tr } from '../shared/i18n';
import { SettingRowLead } from './SettingsParts';

export function AiMasterSwitch({ enabled, ready, toggle }: {
  enabled: boolean; ready: boolean; toggle: () => void;
}) {
  const rows = [
    [tr("整理"), tr("按规则、标签和网站原地归类"), tr("按主题跨站分组，可建议移入其他工作区或收进虚拟父标签页")],
    [tr("清扫"), tr("查找重复、空白、异常、搜索结果和久未访问的页面"), tr("结合页面内容和使用情况，说明哪些页面可以关闭")],
    [tr("清扫并整理"), tr("先选要关闭的页面，再预览剩余页面的本地分组"), tr("清扫和整理分别按各自开关使用 AI，共用一次预览")],
    [tr("标题精简"), tr("显示原标题或手动设置的标题"), tr("自动或批量缩短标题，区分相似页面")],
    [tr("虚拟页命名"), tr("手动命名虚拟标签页"), tr("根据子页面生成名称和表情")],
    [tr("标签规则"), tr("手动编写，或根据示例网址生成规则"), tr("结合示例网址和文字要求生成或优化规则")],
    [tr("语义找回"), tr("按关键词搜索"), tr("用描述找回网页和待办，可包含近期快照")],
  ];
  return <section className="opt-card ai-master" id="ai-master">
    <div className="opt-row">
      <SettingRowLead icon={<Power size={17} />} tint={enabled ? 'indigo' : 'neutral'} title={tr("AI 总开关")}
        description={!enabled ? tr("AI 总开关已关闭。仅使用本地功能，保留密钥和单项设置。")
          : ready ? tr("按下方单项设置使用 AI。关闭后停止所有模型请求，包括本机 Ollama。")
          : tr("尚未配置 AI 服务，当前使用本地功能。配置后按单项设置使用 AI。")} />
      <button type="button" role="switch" aria-label={tr("AI 总开关")} aria-checked={enabled}
        className={'apple-switch' + (enabled ? ' on' : '')} onClick={toggle} />
    </div>
    <details className="ai-comparison">
      <summary>{tr("本地功能和 AI 功能有什么区别？")}<ChevronDown size={15} aria-hidden="true" /></summary>
      <table>
        <thead><tr><th scope="col">{tr("功能")}</th><th scope="col">{tr("仅本地")}</th><th scope="col">{tr("开启 AI 后")}</th></tr></thead>
        <tbody>{rows.map(([name, local, ai]) => <tr key={name}>
          <th scope="row">{name}</th>
          <td data-label={tr("仅本地")}>{local}</td><td data-label={tr("开启 AI 后")}>{ai}</td>
        </tr>)}</tbody>
      </table>
    </details>
  </section>;
}

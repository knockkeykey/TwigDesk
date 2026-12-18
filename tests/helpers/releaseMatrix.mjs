export const suites = [
  ['构建与类型检查', 'build'],
  ['逻辑回归', 'test'],
  ['AI 整理、清扫与撤销（模拟响应）', 'test:browser:planning'],
  ['AI 标题与缓存（模拟响应）', 'test:browser:titles'],
  ['标签颜色', 'test:browser:tag-tone'],
  ['树卡片颜色与浓度', 'test:browser:tree-colors'],
  ['工作区展开上限与顺序', 'test:browser:expansion'],
  ['吸顶标题与拖动（Vite 模拟数据）', 'test:browser:sticky'],
  ['休眠标签图标与缓存', 'test:browser:favicon'],
  ['普通、未分组与虚拟标签表情', 'test:browser:emoji'],
  ['顶部工具栏自定义', 'test:browser:toolbar'],
  ['窄侧栏可读性', 'test:browser:readability'],
  ['最近访问轨迹', 'test:browser:visits'],
  ['反馈与诊断（离线）', 'test:browser:feedback'],
  ['历史缺陷与停靠侧栏', 'test:browser:history'],
  ['虚拟标签页与重启恢复', 'test:browser:virtual'],
  ['日常操作', 'test:browser:daily'],
  ['树、跨窗口与解散', 'test:browser:tabs'],
  ['拖出新窗口与焦点', 'test:browser:drag'],
  ['快照与备份', 'test:browser:snapshots'],
  ['浏览器原生会话恢复与持久化', 'test:browser:persistence'],
  ['虚拟树无原生会话时补回', 'test:browser:virtual', '--extension-recovery'],
  ['浏览器未恢复时扩展补回', 'test:browser:persistence', '--extension-recovery'],
];

// These need a desktop, ego task space or existing promo session.
export const separate = {
  'macOS 原生窗口和系统输入': ['nativeTabs'],
  'ego 独立进程或任务空间': ['egoDaily', 'egoRestart'],
  'ego + Vite 模拟页面': ['externalTabReturn', 'imageStash', 'panelOrder', 'playingTabs',
    'tabCreation', 'tabMenu', 'tabRemoval', 'treeLayout'],
  'ego 商店宣传图': ['promoLayout', 'promoExport'],
};

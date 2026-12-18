import { HISTORY_LABELS } from './history';
import type { RuntimeMessage } from './types';

// Never echo a message type supplied by a caller into the log.
const actions: Partial<Record<RuntimeMessage['type'], string>> = {
  ...HISTORY_LABELS, UNDO: '撤销操作', REDO: '重做操作', RETRY_SAVE: '重新保存',
  UPDATE_SETTINGS: '修改设置', RESTORE_SNAPSHOT: '恢复快照', CREATE_SNAPSHOT: '创建快照',
  RECOVER_WORKSPACE_TABS: '找回工作区标签', RECOVER_UNGROUPED_TABS: '找回未分组标签',
  REPAIR_GROUPS: '原位修复分组', IMPORT_STATE: '导入备份', EXPORT_STATE: '导出备份', PREVIEW_AI_ORGANIZE_WORKSPACE: 'AI 整理预览',
  CLEAR_AI_CONTEXT: '清除摘要缓存', PREVIEW_AI_CLEANUP: 'AI 清扫预览',
  GET_STATE: '读取状态', LIST_SNAPSHOTS: '快照列表', GET_SNAPSHOT: '读取快照',
  CHECK_SNAPSHOT_IMAGES: '检查快照图片', CONFIGURE_SNAPSHOTS: '配置快照', DELETE_SNAPSHOT: '删除快照',
  RENAME_SNAPSHOT: '重命名快照', EXPORT_SNAPSHOT_BACKUP: '导出完整备份', IMPORT_SNAPSHOT_BACKUP: '导入快照',
  CREATE_WIDGET: '新建小组件', UPDATE_WIDGET: '更新小组件', DELETE_WIDGET: '删除小组件',
  SEDENTARY_ACTION: '久坐提醒', QUICK_LINK_ADD: '添加收藏', QUICK_LINK_UPDATE: '修改收藏',
  QUICK_LINK_DELETE: '删除收藏', QUICK_LINK_REORDER: '收藏排序', QUICK_LINK_IMPORT: '导入收藏',
  OPEN_QUICK_LINK: '打开收藏', ACTIVATE_TAB: '激活标签', SET_TABS_MUTED: '设置静音',
  RETURN_TO_RECENT_TAB: '返回最近标签', SET_TAB_POSITION_PINNED: '设置标签固定',
  SET_DOMAIN_TAG: '设置域名标签', PREVIEW_WORKSPACE_CLEANUP: '预览清理',
  TEST_DEEPSEEK_CONNECTION: '测试 AI 连接', PREVIEW_SMART_ORGANIZE: '预览智能整理',
  LOCATE_ACTIVE_TAB: '定位当前标签',
};

export function messageAction(msg: RuntimeMessage) {
  if (msg.type === 'EXECUTE_WORKSPACE_CLEANUP' && msg.aiActions) return 'AI 清扫执行';
  return actionName(msg.type);
}

export function actionName(type: RuntimeMessage['type']) {
  return Object.hasOwn(actions, type) ? actions[type] ?? '扩展请求' : '扩展请求';
}

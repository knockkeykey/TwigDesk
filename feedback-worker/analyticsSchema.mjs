export const STORE_EXTENSION_ID = 'pcbpobadajhbekkjhmbblaeeoceigjke';
export const isStoreVersion = value => typeof value === 'string' && /^\d{1,5}(\.\d{1,5}){0,3}$/.test(value);

const eventUuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export const isEventUuid = value => typeof value === 'string' && eventUuid.test(value);

// Shared by the extension and the proxy. Never accept free-form labels or error strings.
const oneOf = list => {
  const options = new Set(list.split(' '));
  return value => options.has(value);
};
const flag = value => typeof value === 'boolean';
const count = value => Number.isSafeInteger(value) && value >= 0;
const bucket = oneOf('0 1-3 4-10 11-30 31-80 81+');
const provider = oneOf('deepseek openai ollama custom');
const feature = oneOf('organize cleanup titles tagRules virtualName semanticSearch');
const target = oneOf('workspace ungrouped');
const quest = { quest_id: oneOf('panel tree workspace tag todo widget snapshot search undo redo collapse playing locate recent add settings deepseek') };
const scope = { target, move_to_workspaces: flag };
const env = {
  app_version: isStoreVersion, channel: oneOf('store'), source: oneOf('background sidepanel options'),
  os: oneOf('macOS Windows ChromeOS Linux Other'), browser: oneOf('Chrome Edge Chromium'),
  locale: value => typeof value === 'string' && /^(unknown|[a-z]{2,3}(-[a-zA-Z0-9]{2,8}){0,2})$/.test(value),
};
const schema = {
  extension_installed: {}, extension_updated: { previous_version: isStoreVersion },
  daily_active: { workspace_bucket: bucket, tab_bucket: bucket, widget_bucket: bucket, theme: oneOf('light dark system'),
    dedup_enabled: flag, smart_group_enabled: flag, ai_configured: flag, ai_provider: provider },
  sidepanel_opened: {}, options_opened: { initial_tab: oneOf('settings quests feedback') },
  options_section_viewed: { section: oneOf('general appearance tags organize ai backup quests feedback') },
  quest_started: quest, quest_completed: quest, quest_stopped: quest, quest_open_failed: quest,
  feedback_submitted: { kind: oneOf('bug enhancement suggestion question'), has_images: flag, has_logs: flag },
  workspace_created: { via: oneOf('blank from_tab'), with_new_tab: flag },
  workspace_deleted: { close_tabs: flag }, workspace_organized: { mode: oneOf('smart tag domain recent'), changed: flag },
  workspace_updated: { renamed: flag, recolored: flag, view: oneOf('tree todos'), todos_enabled: flag },
  workspace_moved_window: {}, panel_reordered: { item: oneOf('workspace ungrouped widget') },
  all_collapsed_toggled: { collapsed: flag },
  smart_organize_previewed: { group_bucket: bucket }, smart_organize_applied: { group_count: count },
  workspace_cleanup_previewed: { target, candidate_bucket: bucket },
  workspace_cleanup_executed: { target, use_ai: flag, closed_bucket: bucket },
  ai_organize_previewed: { ...scope, section_bucket: bucket },
  ai_organize_applied: { ...scope, section_count: count, created_count: count, has_virtual: flag, has_tree: flag },
  ai_cleanup_previewed: { target, candidate_bucket: bucket, local_only: flag },
  ai_plan_action: { ...scope, feature, action: oneOf('start cancel retry consent regenerate scope confirm'), adjusted: flag },
  ai_setup: { feature, action: oneOf('shown link configure local dismiss resumed blocked') },
  ai_semantic_search_used: { include_snapshots: flag, result_bucket: bucket },
  ai_virtual_tab_named: { auto: flag }, ai_connection_tested: { provider },
  ai_title_batch: { result: oneOf('paused saved save_failed'), generated_bucket: bucket, skipped_bucket: bucket },
  ai_setup_saved: { provider }, ai_key_link_clicked: { provider },
  preferences_changed: {
    organize_ai: flag, cleanup_ai: flag, semantic_search: flag, virtual_name: flag, virtual_folder: flag,
    dedup: flag, smart_group: flag, columns: flag, visit_trail: flag, origin_rail: flag, limit_expanded: flag,
    toolbar_changed: flag, tag_rules: oneOf('added removed edited'), theme: oneOf('light dark system'),
  },
  ai_title_action: { action: oneOf('generate batch edit settings snapshot recover resume pause cancel') },
  ai_consent_required: { feature },
  tag_rule_suggestions: { result: oneOf('ai local mixed empty failed') },
  tag_rule_submitted: { via: oneOf('ai local manual'), editing: flag },
  search_started: {}, search_result_selected: { via: oneOf('keyboard row semantic'), kind: oneOf('tab todo snapshot') },
  visit_trail_clicked: { reveal: flag },
  virtual_tab_created: { mode: oneOf('create wrap replace'), target },
  child_tab_created: { entry: oneOf('row menu tab') }, sibling_tab_created: {}, workspace_tab_created: { target },
  tab_moved: { target, nested: flag, cross_workspace: flag, virtual_parent: flag },
  tab_moved_window: {}, tab_position_pinned: { pinned: flag },
  tree_reordered: { target, item: oneOf('tab divider') }, divider_created: { target },
  tab_tag_set: { cleared: flag }, tab_emoji_set: { cleared: flag },
  tree_color_set: { color: oneOf('green purple orange blue pink yellow none auto') },
  todo_added: { has_due: flag, is_countdown: flag }, todo_completed: {},
  image_stashed: { count_bucket: bucket }, widget_created: { widget_type: oneOf('sedentary quickLinks') },
  quick_link_added: { imported: flag, count_bucket: bucket }, quick_link_opened: {},
  sedentary_action: { action: oneOf('start standUp stop') },
  snapshot_created: {}, snapshot_restored: { workspace_bucket: bucket, include_ungrouped: flag, restored_bucket: bucket, partial: flag, resumed: flag },
  backup_exported: { full: flag, partial: flag }, backup_imported: { full: flag, added_bucket: bucket, partial: flag },
  tabs_recovered: { target, restored_bucket: bucket }, groups_repaired: { restored_bucket: bucket, skipped: flag }, save_retried: {},
  startup_recovery: { result: oneOf('reopened retry exhausted'), restored_bucket: bucket },
  history_action: { direction: oneOf('undo redo'), skipped: flag, changed: flag },
  recent_tab_returned: {}, active_tab_located: {}, tabs_mute_toggled: { muted: flag },
  operation_failed: {
    operation: oneOf('create_workspace delete_workspace move_tab smart_organize organize_preview organize_apply cleanup_preview cleanup_apply connection semantic_search virtual_name snapshot restore recover repair import export undo redo save title'),
    stage: oneOf('snapshot persistence validation execution transport'),
    partial: flag, closed_bucket: bucket, restored_bucket: bucket, use_ai: flag, target, provider,
  },
};

export function knownEvent(event) {
  return typeof event === 'string' && Object.hasOwn(schema, event);
}

export function allowedProperty(event, key, value) {
  if (!knownEvent(event)) return false;
  const fields = Object.hasOwn(env, key) ? env : schema[event];
  return Object.hasOwn(fields, key) && fields[key](value);
}

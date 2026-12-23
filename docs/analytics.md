# TwigDesk 使用统计

优先看用户有没有成功整理、找到或恢复页面。功能曝光、点击、后台执行结果和真实页面内容是四件不同的事。前三类按下表记录，页面内容始终留在统计范围之外。

## 第一版看板

默认筛选 `channel=store`，排除联调版本 `app_version=0.0.0.0`，按版本比较，展示样本量。随机安装编号对应一个浏览器配置中的一次安装。重装、多设备及关闭统计会影响样本，不能用它推算真实人数或全量安装量。

| 要回答的问题 | 计算方式 | 容易误读的地方 |
| --- | --- | --- |
| 新用户有没有用起来 | 以首次记录 `extension_installed` 的安装为一组，看 24 小时内首次建工作区、成树或完成整理的比例，再看第 7 天的 `daily_active` | 成树用 `quest_completed(tree)`，已有父子关系也可能触发。首装自动打开任务页不算活跃 |
| 每个活跃安装建了几个工作区 | 手动成功次数 `workspace_created` ＋ AI 整理的 `ai_organize_applied.created_count` 之和，除以同期去重活跃安装数 | 手动建区按 `via=blank/from_tab` 拆分。AI 分组可能沿用已有工作区。只统计成功操作，导入、恢复副本、原生分组同步和中途失败不计 |
| 用户更常用什么功能 | 按周看成功使用某功能的去重安装数占活跃安装数的比例、每个使用安装的成功次数，以及下一周复用率 | 只比较同一时间范围、版本和渠道。排除自动命名、后台恢复等自动行为。使用频率不能直接代表满意度 |
| AI 配置卡在哪里 | 同安装按时间顺序看 `ai_setup(shown → configure)` → `ai_connection_tested` → `ai_setup_saved` → `ai_setup(resumed)` | 配置链接、暂不使用、本地模式、原目标失效单独分析。语义找回当前只跳转设置。续接到确认页也算 resumed，模型成功另看 |
| 整理建议是否有用 | 分工作区、未分组原地、未分组跨区，看开始 → 非空预览 → 确认 → 应用成功。确认时看 `adjusted`，再看应用后短期撤销 | `adjusted` 是整理预览草稿是否被编辑过。重新生成、改范围会产生新预览。撤销可能针对其他操作 |
| 失败后能否恢复 | 按 `operation_failed.operation` 和 `stage` 分组，看部分执行、重试、恢复、撤销以及后续成功 | 无工作区 ID、请求关联 ID 或页面 ID。建议用 30 分钟内同安装有序漏斗估算，不能精确归因到单次请求 |

## 事件与触发位置

[字段白名单](../feedback-worker/analyticsSchema.mjs)列出全部事件及取值。[消息映射](../src/shared/analytics.ts)只读取必要字段。[后台入口](../src/background/index.ts)在最外层请求结束后记录结果，包括业务拒绝和抛错。嵌套调用不重复计数。大部分写操作须先通过保存检查。

| 场景 | 关键事件及口径 |
| --- | --- |
| 活跃与引导 | `daily_active` 按安装本地自然日首次有效交互记录，含失败尝试。后台唤醒、定时器、状态读取、页面打开不计。普通激活标签仅触发日活判断。入口看 `options_opened`、`options_section_viewed`、`sidepanel_opened`。按 `quest_id` 看 `quest_started / quest_open_failed / quest_stopped / quest_completed`，完成按首次写入计，允许自然完成 |
| 工作区与树 | `workspace_updated / workspace_deleted / workspace_moved_window / panel_reordered`。用 `tab_moved` 区分跨区、子级、虚拟父级。另看 `virtual_tab_created` 的创建、包裹和替换，以及 `child_tab_created / tree_reordered / divider_created / tab_position_pinned` |
| 查找与回访 | `search_started` 仅从空输入变为有效文字时触发。`search_result_selected` 区分回车、点行、语义结果及结果类型，仅表示选择。`ai_semantic_search_used` 包含结果数量区间。回访看 `recent_tab_returned / active_tab_located / visit_trail_clicked` |
| 整理与清扫 | `ai_plan_action` 记录开始、授权、切换范围、重试、重生成、取消、确认。`ai_consent_required` 是等待授权。`ai_organize_previewed / ai_organize_applied` 区分预览和实际应用。本地看 `workspace_organized.changed`。清扫看 `workspace_cleanup_previewed / ai_cleanup_previewed / workspace_cleanup_executed`，AI 入口可能只用了本地建议。关闭数来自执行结果，部分关闭记失败 |
| AI 标题与规则 | `ai_title_action` 是命令处理成功。`ai_title_batch` 是包含手动任务的一批处理结果，包括暂停、已保存和保存失败，自动任务独立运行时不上报。`tag_rule_suggestions` 区分 AI、本地、混合、无候选和异常。`tag_rule_submitted` 记录提交来源，实际规则列表变化看 `preferences_changed.tag_rules` |
| 设置与日常工具 | `preferences_changed` 仅在成功写入且选定字段变化后记录，忽略滑轨连续调节与密钥内容。另看标签、树色、待办、图片暂存、组件、收藏和久坐提醒。收藏导入按实际新增数分桶。反馈仅记提交成功、类型及是否附带图片或日志 |
| 数据保护 | `snapshot_created` 仅手动快照。`snapshot_restored` 区分续接、部分完成与补开数量。`tabs_recovered / groups_repaired / startup_recovery` 分开看手动补开、原位修复和后台启动补开或重试。补开零页可能是复用现有页面。完整 `backup_exported` 表示触发下载，无法确认文件落盘。`backup_imported` 表示导入恢复点。`history_action` 记录撤回和重做是否生效及有无跳过项 |

## 传输与验收

- 只统计从 Chrome 应用商店正常安装的官方版本。通过 `chrome.management.getSelf()` 同时核对官方 ID `pcbpobadajhbekkjhmbblaeeoceigjke`、正常安装类型 `normal`、商店更新地址 `https://clients2.google.com/service/update2/crx` 和数字版本。开发、侧载、策略安装、其他 ID、来源信息不可用时停用统计，初始化时清除旧统计队列、安装编号及补发定时器。正式版也不会补发旧的非商店事件。
- 扩展向 `https://twigdesk-feedback.netlify.app/analytics` 发送 POST 请求，Netlify 将原始请求正文和来源转发给 Cloudflare Worker。仅当返回成功状态码、`ok=true` 且 `accepted` 等于本批事件数时计为发送成功。网络错误、超时、HTTP 402/404/408、5xx、HTML 成功页或异常回执会先切换至 `https://twigdesk-feedback.pages.dev/analytics`，仍然失败时再尝试 `https://tabspace-feedback.knockkeykey.workers.dev/analytics`。每条线路最多尝试一次，沿用同一批事件和 UUID。每次超时为 10 秒，切换前再次检查统计开关。限流直接退避，三条线路均临时失败后也进入退避。多个用户可能共用 Netlify 出口，需关注 Worker 的 429 响应。
- Worker 要求请求来源是官方扩展，每条事件必须包含 `channel=store` 和有效的 `app_version`。这些检查用于过滤非官方构建的正常流量，无法证明任意客户端请求的真实性。
- 正式版默认开启统计。关闭后清空待发事件，保留随机安装编号。恢复工作区、导入旧设置或旧页面保存无关设置时保留当前选择。不会撤回已经发送的请求。
- 扩展和 Worker 共用白名单。统计不传 URL、标题、名称、搜索词、输入正文、模型回复、错误原文、连接地址、密钥、标签或工作区标识。诊断日志与统计队列分开。详情见[隐私政策](../PRIVACY.md)。
- 本机最多 100 条，处理时丢弃超过 7 天的记录。每批最多 50 条，队列达到 15 条触发发送，安装更新和当日首次活跃另有延迟发送，定时任务每 10 分钟补发。批量请求减少网络次数，转发的事件仍按条计算。并发发送共用一次请求，按本机事件 ID 移除已处理项。超限、长期离线和格式拒绝会丢数，每条事件沿用队列中的随机 UUID，Worker 校验格式后传入 PostHog 事件顶层的 `uuid`，兼容未传该字段的旧版。[PostHog 后台合并重复事件](https://posthog.com/docs/data/events#event-deduplication)前可能短暂重复计数。
- 新事件先更新 [Worker](../feedback-worker/README.md) 白名单，再发布扩展。未知字段会导致整批被拒。正式发布前核对商店披露、开关默认值、项目区域及保留期，使用隔离测试项目确认实际入库。
- 本地运行 `npm run build` 和 `npm test`。设置 `CHROME_BIN` 后可逐项运行下列命令。浏览器使用临时配置，统计请求在本机截获或阻断，模型响应模拟。统计测试先用真实本地加载版本验证禁用和清理，再在临时副本中模拟商店安装元数据。涉及统计断言的 AI 和快照测试也使用该临时副本。商店发版后需单独核验正式安装的首次事件。

```sh
npm run test:browser:analytics
npm run test:browser:planning
npm run test:browser:titles
npm run test:browser:quests
npm run test:browser:settings
npm run test:browser:snapshots -- "$CHROME_BIN"
```

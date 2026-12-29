# TwigDesk 隐私政策 / Privacy Policy

最后更新 / Last updated: 2026-12-23

## 1. 用途 / Purpose

TwigDesk 的用途是：**在侧边栏整理浏览工作区**。树形标签、标签分组、快捷链接、待办和休息提醒用于支持该工作区体验。

TwigDesk helps you **organize browsing workspaces in the side panel**. Tab trees, tab groups, quick links, to-do lists, and break reminders support this workspace experience.

## 2. 在本机处理的数据 / Data processed on your device

TwigDesk 会通过 Chrome 扩展 API 在本机读取、使用或保存以下数据：

- 标签页的网址、标题、图标信息、窗口与分组关系，用于展示标签树、识别标签、去重和恢复标签页。
- 工作区、快照、标签规则、快捷链接、待办内容、提醒设置和界面偏好，用于保存你的配置。
- 你主动粘贴、拖入或选择的暂存图片原文件及其名称、格式、大小，用于本机图片暂存、预览、复制和下载。扩展只在你粘贴图片时接收剪贴板内容，不在后台读取剪贴板；暂存图片不参与 AI 整理请求。
- 匹配已启用网页内容规则的页面文字，用于识别标签。规则包括按需启用的 ONES 类型识别规则，也包括你自行配置的规则。网页文字在内存中匹配；扩展保存匹配后的标签结果，不保存原始网页文字。
- 页面路由和全屏状态，用于更新标签信息，以及在启用相应设置时自动收起侧边栏。
- 常用网站标签提醒开启后，仅在本机记录域名、最近 7 天用于判断访问频率的时间和你的标签、暂停或不再提醒选择；不读取已有浏览历史，此提醒功能不向 AI 或服务器发送记录。关闭提醒后停止新增统计，已命名或不再提醒的域名也停止统计。

TwigDesk locally reads, uses, or stores tab URLs, titles, favicon information, window/group relationships, workspaces, snapshots, tagging rules, quick links, to-do content, reminder settings, and preferences. These support tab display, tagging, deduplication, session restoration, and your workspace configuration.

Original images you explicitly paste, drop, or select, together with their names, formats, and sizes, are stored locally for image staging, preview, copying, and downloading. Clipboard content is received when you paste; the extension does not read the clipboard in the background. Staged images are not included in AI organization requests.

Enabled DOM rules inspect page text locally, including ONES type rules you choose to enable and rules you configure. Raw page text is matched in memory and is not saved; resulting tags may be saved. Page route and fullscreen events support tab updates and automatic side-panel hiding when enabled.

When frequent-site tagging reminders are enabled, domain names, visit times needed for the rolling seven-day threshold, and your label or reminder choices are stored locally. This feature does not read existing browser history or send records to AI or servers. Collection stops when reminders are disabled or a domain is labeled or ignored.

## 3. 存储、传输与分享 / Storage, transmission, and sharing

扩展设置和工作区记录保存在当前 Chrome 配置的 `chrome.storage.local` 中，暂存原图保存在扩展的本机 IndexedDB 中，不使用 `chrome.storage.sync`。TwigDesk 不含广告 SDK，不出售数据，也不用于广告定向。除下文说明的匿名使用统计、你主动提交的反馈和可选的 AI 功能外，工作区数据和网页文字仅在本机处理。

点击链接、打开或恢复标签页时，Chrome 会按你的操作访问对应网站；网站自身的数据处理受其隐私政策约束。拖放网页图片到悬浮球并确认收纳后，若浏览器仅提供图片地址，扩展会向图片来源请求原图，不携带 Cookie 或来源页地址。显示站点图标使用 Chrome 提供的 favicon 接口。

Settings and workspace records are stored in `chrome.storage.local` for your Chrome profile; original staged images are stored in the extension's local IndexedDB, not `chrome.storage.sync`. TwigDesk does not include advertising SDKs, sell data, or use it for ad targeting. Workspace data and inspected page text are processed locally except for the anonymous usage analytics described below, feedback you submit, and optional AI features.

Opening links or restoring tabs causes Chrome to visit the corresponding websites at your direction. Those websites have their own privacy practices. When you drop a web image onto the floating button and the browser supplies only an image URL, TwigDesk fetches the image from its source without cookies or a referrer. Site icons use Chrome's favicon API.

### 匿名使用统计 / Anonymous usage analytics

仅从 Chrome 应用商店正常安装的 TwigDesk 官方正式版默认开启匿名使用统计。本地加载、侧载、其他扩展 ID 或无法验证来源的版本不记录或发送使用统计，并在初始化时清理历史待发队列及安装编号。正式版可在「设置 → 常规 → 隐私与匿名统计」中随时关闭。关闭后会立即停止记录新事件并清空本机尚未发送的事件队列。

开启状态下，扩展会使用本机生成的随机匿名安装编号（卸载扩展后重置），将扩展版本、安装渠道（商店版）、操作系统类型、浏览器类型、界面语言、随机事件编号、功能事件名称和发生时间、操作入口、部分设置开关、任务进度、AI 服务类型、操作结果、失败阶段、整理时的分组数和新增工作区数，以及工作区、标签和恢复数量所在的区间批量发送至 Netlify（twigdesk-feedback.netlify.app）。Netlify 会接收请求 IP 和事件批次，并将事件转发给 Cloudflare Workers。若主线路不可用或回执异常，扩展会使用相同的事件编号，依次尝试 Cloudflare Pages（twigdesk-feedback.pages.dev）和 Cloudflare Workers 直连（tabspace-feedback.knockkeykey.workers.dev）。服务端校验格式、拦截敏感字段后，将事件发送至 PostHog 用于产品功能改进与版本留存分析。Cloudflare Workers 仅使用请求 IP 进行防滥用限流，转发至 PostHog 时不附带用户 IP 且禁用 GeoIP 定位。统计数据绝不包含网址、网页标题、工作区名称、待办正文、搜索词、暂存图片或 API Key。匿名安装编号与事件队列单独保存在本机，不随工作区备份导出。队列最多保留 100 条，下次处理时会丢弃超过 7 天的事件。关闭统计不会撤回已发出的请求或删除安装编号。

Anonymous usage analytics are enabled by default only for normal installations of the official TwigDesk release from the Chrome Web Store. Unpacked, sideloaded, other extension IDs and installations with unverified origin do not record or send usage analytics. They clear any existing analytics queue and installation ID at initialization. On the official release, you can turn analytics off at any time under **Settings → General → Privacy & anonymous analytics**. Turning this off immediately stops recording new events and clears any queued unsent events on your device.

When enabled, the extension uses a randomly generated per-install anonymous ID (reset upon uninstall) to send batched product events containing extension version, release channel (store), OS family, browser family, UI locale, random event IDs, event names and timestamps, entry points, selected preference flags, task progress, AI provider type, operation outcomes, failure stages, counts of groups and workspaces created during organization, and bucketed workspace, tab and recovery counts to Netlify (twigdesk-feedback.netlify.app). Netlify receives the request IP address and event batch and forwards the batch to Cloudflare Workers. If this route fails or returns an invalid receipt, the extension retries with the same event IDs through Cloudflare Pages (twigdesk-feedback.pages.dev), then directly with Cloudflare Workers (tabspace-feedback.knockkeykey.workers.dev) if needed. Cloudflare Workers validates the batch and blocks sensitive fields before forwarding events to PostHog for product improvement and retention analysis. Cloudflare Workers uses request IP addresses solely for rate limiting and strips IP addresses / disables GeoIP before forwarding to PostHog. Analytics never collect URLs, page titles, workspace names, to-do text, search queries, staged images, or API keys. The anonymous ID and event queue are stored separately on your device and excluded from workspace backups. The queue holds up to 100 events and drops events older than seven days when next processed. Turning off analytics does not recall requests already sent or delete the installation ID.

### 反馈与诊断 / Feedback and diagnostics

本地诊断默认开启。扩展使用独立的 IndexedDB 保存操作时间、扩展版本、操作类型和来源、临时批次和请求编号、窗口与标签的临时编号、层级和焦点变化、自动去重开关、恢复数量、处理阶段与耗时、执行结果及脱敏后的异常类别和代码位置。日志不记录网址、网页标题、工作区名称、待办正文或密钥。读取和记录时清理超过 7 天的数据，最多保存 10,000 条、5 MB 的日志内容。在「反馈与诊断 → 诊断日志」可关闭记录、查看、复制、导出或清空。复制和导出会附带当前扩展及浏览器版本、系统类型和记录开关状态，不会自动提交。日志与反馈查询凭证不随工作区备份导出。

只有点击「提交反馈」才会将反馈类型、描述、扩展及浏览器版本、系统类型，以及你自愿添加的联系方式和截图通过 Netlify（twigdesk-feedback.netlify.app）转发到 Cloudflare Workers。Netlify 在转发时会接收请求 IP、反馈内容和随机查询凭证。提交或查询时若主线路不可用或回执异常，扩展会携带同一凭证，依次尝试 Cloudflare Pages（twigdesk-feedback.pages.dev）和 Cloudflare Workers 直连（tabspace-feedback.knockkeykey.workers.dev）。表单默认勾选附带最多 80 条脱敏日志，优先选取异常前后的记录和近期操作，提交前可预览或取消勾选。服务使用请求 IP 限流，将文字和截图访问链接写入 GitHub 私有仓库，供开发者排查和跟进。请自行遮挡截图和文字中的隐私信息。截图经压缩后存放在 Cloudflare Durable Objects，持有访问链接的人可在 30 天内查看，到期失效并安排清理。反馈文字和处理记录会保留至开发者删除。

本机保存反馈编号、标题摘要、时间、状态及随机查询凭证。打开「我的反馈」或刷新时，扩展优先通过 Netlify 转发凭证查询状态。Cloudflare 保留对应的编号映射。删除本机记录或卸载会失去查询凭证，不会撤回提交。需要删除远端内容时，请通过扩展反馈并提供原编号，切勿公开查询凭证或截图链接。

Local diagnostics are enabled by default. A separate IndexedDB stores timestamps, extension version, action types and sources, temporary run, request, window and tab references, structural and focus changes, the auto-deduplication setting, recovery counts, processing stages and durations, results, sanitized error categories and code positions. It excludes URLs, page titles, workspace names, task text and keys. Reads and writes prune entries older than seven days, with a maximum of 10,000 entries and 5 MB of log content. You can disable, review, copy, export or clear diagnostics. Copies and exports include current extension and browser versions, OS family and logging status. Neither action submits a report. Logs and receipt credentials are excluded from workspace backups.

Only submitting feedback sends the category, description, extension and browser versions, OS family and any contact details and screenshots you add through Netlify (twigdesk-feedback.netlify.app) to Cloudflare Workers. Netlify receives the request IP address, report content and random receipt credential when forwarding the submission. If this route fails or returns an invalid receipt during submission or status checks, the extension retries with the same credential through Cloudflare Pages (twigdesk-feedback.pages.dev), then directly with Cloudflare Workers (tabspace-feedback.knockkeykey.workers.dev) if needed. The default selection includes up to 80 sanitized entries, prioritizing recent actions and context around failures and warnings. You can preview them or uncheck the option before submitting. The service uses IP addresses for rate limiting. Text and screenshot links are stored in a private GitHub repository for the developer to investigate and follow up. Remove sensitive content first. Compressed images in Cloudflare Durable Objects can be viewed by anyone with their link for 30 days, after which access expires and deletion is scheduled. Feedback text and issue history remain until deleted by the developer.

This browser stores a receipt number, title excerpt, timestamp, status and random credential. Opening or refreshing My Feedback first sends that credential through Netlify to check status. Cloudflare retains the corresponding issue number mapping. Removing a local receipt or uninstalling the extension loses access without retracting the submission. To request remote deletion, submit feedback with the original number. Never share credentials or screenshot links publicly.

### 可选 AI 标签规则建议 / Optional AI tag rule suggestions

手动点击生成或调整建议时（包括选择「配置 AI 并生成建议」并通过连接测试后），扩展使用已配置的 DeepSeek API Key 发送选定的示例与排除网址的域名、脱敏路径、参数名、补充要求和所选建议的范围描述。请求可能产生费用。扩展会隐藏查询参数值和可识别的敏感路径片段。域名、路径和要求仍可能含私人信息，请勿填入凭据或机密。命中预览、日常规则匹配及升级转换均在本机完成，不向模型发送其他已打开的网址、网页标题或正文。升级和重置前的标签规则与分组备份仅保留在本机。

Generating or refining suggestions, including after a successful connection test when you choose to configure AI and generate suggestions, uses your DeepSeek key and may incur charges. The request includes example and exclusion hosts, redacted paths, parameter names, your instructions and the selected suggestion's scope. Query values and recognizable sensitive path segments are masked. Hosts, paths and instructions may still reveal private information. Do not enter secrets. Previews, matching, migration and pre-reset rule and group backups are local. Other open URLs, page titles and page contents are not included in this request.

### 可选 DeepSeek AI 整理与清扫 / Optional DeepSeek AI organization and cleanup

「清扫并整理」沿用两个独立的 AI 开关。两者均关闭时仅在本机处理。预览所需的页面信息、网址和分类建议保存在本机的浏览器会话存储中，用于确认前核对页面和五分钟内复用结果。清除摘要缓存会一并清除这些预览。预览缓存不随备份导出。

Combined cleanup and organization respects both AI switches. With both off, processing stays on your device. The extension keeps page details, URLs and suggested groups in local browser session storage to validate your selection and reuse results for five minutes. Clearing the page summary cache also clears these previews. Backups exclude the preview cache.

整理和清扫的 AI 开关默认开启。向模型发送页面信息前，需要先配置 AI 服务并同意分析。开启任一开关并授权后，本机按网址指纹汇总近 7 天的前台访问次数和估算停留时间，不读取浏览器已有历史。切换到后台或连续 60 秒没有交互时暂停计时。关闭两个开关可停止新增统计。统计、授权与页面摘要缓存不随工作区备份导出。

手动请求 AI 分析时，扩展直接通过 HTTPS 向 `api.deepseek.com` 发送标题、去除查询参数的精简站点路径、标签、子树摘要、打开来源关系、最近访问间隔、访问统计、工作区名称和部分待办、分组规则名称、手动分隔线名称。仅在未分组整理开启「移入已有或新建工作区」时，才额外提供同窗口候选工作区名称及每个工作区最多 5 个页面标题。标签页和工作区用本次请求内的临时编号表示。

页面主标题辅助默认开启，最多读取 80 字主标题或描述。深度模式默认选中，可能额外提取并发送每页最多 280 字正文片段。页面摘要可在浏览时预先提取，在本机当前浏览器会话中复用 30 分钟。标准模式不提取或发送正文片段。可以排除域名及其子域名、清除摘要缓存。标题、路径、待办和片段仍可能含私人或业务信息。请先排除敏感网站，确认愿意将其余信息交给 DeepSeek 处理后再使用。AI 清扫只关闭你确认勾选的页面，不会将页面添加到常用链接。

API Key 保存在本机，直接用于 DeepSeek 认证。测试连接仅请求模型列表。使用可能产生费用，DeepSeek 根据其服务条款和隐私政策处理收到的信息。

Both AI switches default to on. Sending page information to a model requires a configured AI service and your consent. Once you consent and enable either switch, the extension aggregates foreground visits and estimated active time locally by URL fingerprint for the most recent seven days. It does not read existing browser history. Time tracking pauses in the background or after 60 seconds without interaction. Turn off both switches to stop recording. Statistics, consent and page excerpts are excluded from workspace backups.

Only manual AI analysis sends requests to `api.deepseek.com` over HTTPS. Inputs can include titles, shortened paths without query parameters, labels, child summaries, opener relationships, recency, visit totals, workspace names and selected tasks, rule names and divider names. Organizing ungrouped tabs can include candidate workspaces in the same window and up to five titles per workspace. Tab and workspace IDs are temporary aliases.

Heading assistance is on by default and can include up to 80 characters from a heading or description. Deep mode, selected by default, can also extract and send up to 280 characters of body text per page when needed. Excerpts may be prepared as you browse and reused locally for 30 minutes within a browser session. Standard mode excludes body excerpts. You can exclude sites and their subdomains or clear the local cache. Titles, paths, tasks and snippets can contain sensitive information. Exclude sensitive sites before use. AI cleanup closes only the tabs you select and confirm. It does not add them to quick links.

Your API key is stored locally and authenticates requests directly to DeepSeek. Testing the connection requests only the model list. Usage charges may apply. DeepSeek handles the information under its own terms and privacy policy.

### 可选 AI 标题精简 / Optional AI tab titles

确认启用后，扩展使用你的 API Key 直接连接 DeepSeek，按实际调用计费。默认自动处理当前和新打开的网页，也可仅手动处理。默认开启的 10 项来源包括网页原标题、域名与部分路径、搜索词、主副标题、摘要与分享信息、网站专属信息、正文片段、工作区名称、父级网页标题和已有标签。可分别关闭或排除域名。所选内容可能涉及邮件、对话或内部文档。每页最多发送 600 字符的网页信息，另附命名偏好和生成指令，不发送完整网页。无痕窗口及浏览器内部页面不参与。

标题设置、页面指纹、短标题、锁定状态、处理队列和使用统计保存在独立的本机 IndexedDB。闲置 AI 缓存最多保留 5,000 条，超过 90 天自动清理。清空缓存保留手动标题与锁定。本机另存最近 5 份标题快照，含标题、页面指纹、偏好、排除名单及锁定状态。清理或清空缓存不会删除这些副本，可在「标题快照」中删除全部快照。完整备份包含当前标题记录及偏好，不包含历史标题快照、队列、调用授权或 API Key。

After you confirm activation, TwigDesk sends requests directly to DeepSeek using your API key. Usage charges may apply. Processing covers existing and new pages automatically by default, with a manual mode available. You can exclude domains or switch off any of ten default sources: original title, domain and partial path, search terms, headings, metadata, site-specific details, text excerpts, workspace name, parent title and labels. These may include email, chat or internal document content. Each page contributes up to 600 characters, plus shared instructions and naming preferences. Full pages, incognito windows and internal browser pages are excluded.

A separate local IndexedDB holds preferences, page fingerprints, titles, locks, queued jobs and usage counts. Automatic cleanup retains up to 5,000 idle AI records for up to 90 days. Clearing the cache preserves manual titles and locks. The five most recent local title snapshots retain titles, page fingerprints, preferences, exclusions and locks. Clearing the cache leaves these copies intact. You can delete them in Title snapshots. Full backups include current title records and preferences, excluding title snapshot history, jobs, authorization and API keys.

## 4. 权限用途 / Permissions

| 权限 / Permission | 用途 / Use |
| --- | --- |
| `tabs`, `tabGroups` | 读取标签信息，管理标签、窗口中的标签关系及分组，进行去重与标签页恢复。Read and manage tabs and tab groups for workspace organization, deduplication, and restoration. |
| `webNavigation` | 识别新标签页的来源页，在本机建立父子关系。Identify which tab opened a new page to organize parent and child tabs locally. |
| `sidePanel` | 显示侧边栏工作区。Display the workspace side panel. |
| `storage` | 保存本机配置、工作区数据和你填写的 DeepSeek API Key。Store local settings, workspace data, and your DeepSeek API key. |
| `sessions` | 识别和恢复最近关闭的标签页，衔接工作区树形关系与分类。Identify and restore recently closed tabs and reconnect workspace hierarchy and categories. |
| `alarms`, `notifications` | 调度并显示待办、倒计时和休息提醒。Schedule and display task, countdown, and break reminders. |
| `favicon` | 通过 Chrome 接口显示站点图标。Display site icons through Chrome's API. |
| `scripting`, `http://*/*`, `https://*/*` | 在允许访问的 HTTP/HTTPS 页面运行随扩展打包的内容脚本，用于网页文字规则、路由变化和全屏事件检测。还可按启用的 DOM 规则、AI 整理和 AI 标题设置读取指定网页信息。Run bundled scripts on permitted HTTP/HTTPS pages for route and fullscreen changes, DOM rules and selected page context for enabled AI features. |

## 5. 保留、导出与删除 / Retention, export, and deletion

本机数据会保留至被删除、扩展存储被清除或扩展被卸载。你可以在界面中删除相应待办、快捷链接或快照，也可以卸载扩展以清除其本机存储。旧版归档数据仍保留在本机，可随完整备份导出。暂存图片可在界面中删除。撤回历史、快照或旧记录仍引用的原图会保留至引用清除。

你主动导出的备份是未加密的 JSON 文件，可能包含网址、标题、待办、暂存原图、历史快照和其他工作区数据。当前版本导出的完整备份排除 DeepSeek API Key 等凭据；旧版备份可能包含 API Key。备份由你自行保管；卸载扩展不会删除导出的文件，需另行删除。不要把含私人信息的备份上传到公开仓库或公开 Issue。

Local data remains until deleted, extension storage is cleared, or the extension is uninstalled. You can delete individual to-do items, quick links, and snapshots in the interface. Existing archives from earlier versions remain on this device and are included in full backups. Staged images can also be deleted in the interface. Originals referenced by undo history, snapshots, or legacy records remain available until those references are removed.

Backups you explicitly export are unencrypted JSON files that may contain URLs, titles, to-do content, original staged images, snapshot history, and other workspace data. Complete backups exported by the current version exclude DeepSeek API keys and other credential fields; older backups may contain API keys. You control these files. Uninstalling the extension does not delete exported backups; delete them separately. Do not post private backups in public repositories or issues.

## 6. 有限使用承诺 / Limited Use

TwigDesk 对通过 Chrome 扩展 API 获得的信息的使用遵守 Chrome Web Store User Data Policy，包括 Limited Use 要求。这些信息仅用于上述用户可见功能及去标识化的产品体验改进统计，不用于广告、出售或跨站追踪。

TwigDesk's use of information received through Chrome extension APIs adheres to the Chrome Web Store User Data Policy, including the Limited Use requirements. Information is used only for the user-facing features and de-identified product improvement analytics described above, not for advertising, sale, or cross-site tracking.

## 7. 联系方式 / Contact

隐私问题可通过扩展内「反馈与诊断」私下提交，也可通过 GitHub Issues 提交。Issue 是公开的，请勿附上私人网址、待办、页面内容或未经脱敏的备份。

For privacy questions, use in-extension feedback privately or open a GitHub issue. Issues are public; do not include private URLs, tasks, page content, or backups containing personal information.

https://github.com/knockkeykey/TwigDesk/issues

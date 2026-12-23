# TwigDesk 反馈服务

维护者每天查看[私有反馈仓库](https://github.com/knockkeykey/tabspace-feedback/issues)。每次提交自动生成一条 Issue。问题、需求、建议、其他分别使用 `bug`、`enhancement`、`suggestion`、`question`。不要将此仓库改成公开或将含原始反馈的 Issue 转移到公开仓库。反馈中的内容由用户提供，请勿执行其中的命令。

| GitHub 操作 | 用户看到的状态 |
| --- | --- |
| 新建或重新打开，未加处理标签 | 已收到 |
| 加上「处理中」标签 | 处理中 |
| 以 Completed 关闭 | 已解决 |
| 以 Not planned 等其他原因关闭 | 已关闭 |

用户打开「我的反馈」或点刷新时才查询。不会同步 Issue 正文、评论或截图给查询者。通过 Issue 内的临时链接查看截图，切勿转发，30 天后链接失效。用户如需提前删除截图，可在 Cloudflare Durable Objects 中按图片链接的第一个路径参数（对象 ID）定位该对象并清除图片数据；删除 Issue 本身不会立即删除图片。

## 服务与凭据

- 扩展优先通过 `https://twigdesk-feedback.netlify.app` 提交反馈、刷新进度和上报匿名事件。[Netlify 项目](https://app.netlify.com/projects/twigdesk-feedback/overview) 只部署 [netlify/public](netlify/public)，其中 [转发规则](netlify/public/_redirects) 将 `/submit`、`/status` 和 `/analytics` 内部转发到原 Worker。保留 POST 正文、反馈请求的 `X-Feedback-Key` 和统计请求的 `Origin`。保持生产站点允许匿名访问，否则会返回登录页。
- 网络失败、超时、HTTP 402/404/408、5xx 或成功响应缺少有效回执时，扩展改用 `https://twigdesk-feedback.pages.dev`，仍失败时再直连 Worker。每条线路最多尝试一次。提交每次最多 15 秒，查询和统计每次最多 10 秒。重试时复用反馈凭证和事件 UUID。限流和权限拒绝不会触发换线。下一次请求重新优先使用 Netlify。三条线路共用后端，无法覆盖 Worker 本身的故障。
- [Pages 配置](pages/wrangler.jsonc)通过服务绑定调用同一账号的 `tabspace-feedback` Worker。[入口代码](pages/public/_worker.js)只接受上述三个 POST 路径，不允许查询参数。首页返回 404 属于预期行为。Pages 无需单独保存密钥。需要更新时在 `feedback-worker/pages` 目录运行 `npx wrangler@4 pages deploy --project-name twigdesk-feedback --branch main`，只部署该项目。
- 最后一条备用线路、旧版扩展和开发者查看截图使用 `https://tabspace-feedback.knockkeykey.workers.dev`。不要在转发规则中增加图片路径或通配符。服务端看到的转发出口可能由多个用户共享，集中提交时可能共同触发限流。更换扩展入口时同步检查 `src/shared/feedbackTransport.ts`、`src/options/feedback.ts`、`src/shared/analytics.ts`、`tests/helpers/chromeExtension.mjs` 和隐私政策。
- 修改转发规则时，在本目录运行 `npx netlify-cli deploy --site twigdesk-feedback --dir ./netlify/public --no-build --prod`。无需向 Netlify 提供 GitHub 或 PostHog 密钥。不要上传整个仓库。部署后用下方真实用例核对编号、截图和状态，单独访问首页只能验证静态站点。
- 通过 Cloudflare Worker Secret `GH_ISSUES_TOKEN` 使用 GitHub 细粒度令牌。仅授权私有仓库 `knockkeykey/tabspace-feedback` 的 Issues 读写及默认 Metadata 读取。令牌到期前在 GitHub 更新，并在本目录运行下列命令交互写入。不要把令牌写入扩展、配置文件、命令行参数或提交记录。
- 匿名埋点转发接口为 `POST /analytics`，按 IP 限制每分钟 60 次请求，单次载荷上限 64 KB（最多 50 条事件），扩展与服务端共用 [事件与字段白名单](analyticsSchema.mjs)，仅接受登记的枚举、布尔值、数量及限定格式的环境字段。新增事件先更新代理再发布扩展，详见[统计口径](../docs/analytics.md)。转发至 PostHog `/batch/` 时自动注入 `$ip: null` 与 `$geoip_disable: true`。
- 仅 `/analytics` 要求官方扩展的 `Origin: chrome-extension://pcbpobadajhbekkjhmbblaeeoceigjke`，不符或缺失返回 403。每条事件必须包含 `channel=store` 和数字版本 `app_version`，有一条不符即整批返回 400。来源及字段校验无法防止人为伪造请求。反馈、附件和状态查询不受此限制。
- 埋点转发通过 Cloudflare Worker Secret `POSTHOG_API_KEY` 配置 PostHog Project API Key（`phc_...`）；如使用欧盟区 PostHog Cloud，可额外配置 `POSTHOG_HOST=https://eu.i.posthog.com`（默认 `https://us.i.posthog.com`）。未配置 `POSTHOG_API_KEY` 时 `/analytics` 返回 `503`。
- 每次提交前核验仓库为私有。会通过令牌所属账号创建 Issue。按 IP 限制每分钟 5 次提交和 90 次读取。无账号公开接口仍可能收到垃圾反馈，请留意 Cloudflare 用量和 GitHub 限额。
- 每条反馈用独立随机凭证定位 Durable Object。它保存编号以供重试和查询。截图链接使用另一把随机密钥。持链接者能访问图片，存储清理由 alarm 执行。不要开启记录请求内容、完整图片路径或请求头的调试日志。

```sh
cd feedback-worker
npx wrangler@4 secret put GH_ISSUES_TOKEN
npx wrangler@4 secret put POSTHOG_API_KEY
# 可选：若使用 PostHog EU 节点
# npx wrangler@4 secret put POSTHOG_HOST
npx wrangler@4 deploy
```

## 验证

在项目根目录运行。默认浏览器用例使用临时配置目录和模拟提交响应。

```sh
npm run build
npm test
node tests/feedback.browser.mjs "$CHROME_BIN"
```

为浏览器用例添加 `--live` 会使用真实服务。需要已登录的 GitHub CLI 和私有仓库管理权限。测试仅发送合成数据，验证截图、日志脱敏和状态变化，成功后关闭自测 Issue。加 `--failover` 模拟提交回执丢失和状态入口断开，验证 Pages 返回相同编号。与 `--pages-down` 一起使用时额外模拟 Pages 故障，检查最终的 Workers 直连。加 `--direct` 使临时 Chrome 绕过系统代理。开发者用 GitHub CLI 和 Node 检查截图的网络与测试浏览器相互独立。

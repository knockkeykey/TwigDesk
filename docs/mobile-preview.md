# TwigDesk 手机预览

[打开预览](https://knockkeykey.github.io/TwigDesk/) · [AI 整理与清扫](https://knockkeykey.github.io/TwigDesk/?scene=ai) · [待办与日历](https://knockkeykey.github.io/TwigDesk/?scene=todos-themes) · [设置](https://knockkeykey.github.io/TwigDesk/#settings)

长按标签打开菜单。顶部可以切换场景、切换深浅色和重置演示数据。切换场景或刷新会清空当前操作。左上角显示构建时间。

页面直接渲染侧栏和设置组件。数据来自示例，AI 分组和清扫使用本地模拟结果。任务进度是示例，浏览器分组、跨窗口操作、反馈、凭据、文件、快照恢复与模型调用需在桌面扩展中验证。请勿输入私人信息。

## 构建与部署

- 本地运行 `npm run typecheck && ./node_modules/.bin/vite build --config vite.preview.config.ts`，用静态服务器打开 `dist-preview/`。例如 `python3 -m http.server 5174 -b 127.0.0.1 -d dist-preview`。
- 推送主分支的相关代码后，GitHub Actions 自动更新预览。扩展商店版本独立发布。
- 需要查看本地未提交的效果时，运行 `bash scripts/publish-preview.sh`。脚本把当前工作区构建的公开网页产物推至独立的 `preview-build` 分支并触发部署。操作前检查演示数据和组件内容适合公开。不会将工作区源码或扩展安装包推至该分支。
- 在 [部署记录](https://github.com/knockkeykey/TwigDesk/actions/workflows/preview.yml) 查看结果。手动运行工作流时，默认重新构建所选版本，勾选 prebuilt 使用最近一次本地预览产物。

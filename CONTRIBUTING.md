# 共建 WorkBuddy 主题库

这里既欢迎设计师和普通用户投稿，也欢迎 Agent 自动完成主题开发。每次合并到 `main` 后，Theme Manager 都能从 GitHub 索引发现新版本。

## 投稿一个主题

1. Fork 仓库并新建分支。
2. 在 `workbuddy-theme/assets/<theme-id>/` 创建主题目录。`theme-id` 只能使用小写英文、数字和连字符。
3. 至少提供以下文件：

   ```text
   <theme-id>/
   ├── theme.json
   ├── theme.css
   ├── preview.png
   └── artwork.png       # 仅在主题需要背景图时提供
   ```

4. 运行校验并重建同步索引：

   ```bash
   node workbuddy-theme/scripts/validate-theme.mjs workbuddy-theme/assets/<theme-id>
   node workbuddy-theme/scripts/workbuddy-theme.mjs dry-run workbuddy-theme/assets/<theme-id>
   node workbuddy-theme/scripts/build-registry.mjs
   node workbuddy-theme/scripts/build-registry.mjs --check
   ```

5. 提交主题目录和更新后的 `workbuddy-theme/registry.json`，然后发起 Pull Request。

## 主题包格式

Theme Manager 支持导入 `.zip`。压缩包根目录可以直接放主题文件，也可以只有一个主题文件夹。一个压缩包只能包含一个 `theme.json`。主题包不能包含脚本、可执行文件、远程 CSS、路径穿越、符号链接或主题目录以外的文件。

`theme.json` 的 `version` 必须使用 `x.y.z`：

- 修复细节：增加补丁版本，例如 `1.0.0` → `1.0.1`
- 明显视觉更新：增加次版本，例如 `1.0.1` → `1.1.0`
- 不兼容的主题协议变化：增加主版本

## 预览与隐私

- `preview.png` 推荐 16:10，至少 1200×750，必须是真实设计预览或明确标注的设计稿。
- 不要提交真实 WorkBuddy 对话、任务名、账号、头像、令牌、调试日志或本机路径。
- 所有背景图必须位于主题目录，CSS 使用 `__WORKBUDDY_THEME_ART__` 占位符，不允许加载远程资源。
- 投稿者应确保自己有权分发图片、字体和品牌素材。

## 给 Agent 的发布流程

让 Agent 安装本仓库的 `workbuddy-theme` Skill，然后提出：

```text
使用 $workbuddy-theme 创建并验证这个主题，更新社区 registry，并准备一个主题投稿 PR。
```

Agent 的完整检查清单见 [`workbuddy-theme/references/community-publishing.md`](workbuddy-theme/references/community-publishing.md)。Agent 应准备修改和 PR 说明，但在提交、推送或创建 PR 前仍需遵循其宿主环境的授权规则。

## Pull Request 检查清单

- [ ] 主题 ID 与目录名一致，版本已递增
- [ ] CSS 全部限制在主题 body 作用域内
- [ ] 不隐藏、移动或缩小 WorkBuddy 原生控件和命中区
- [ ] 深色和浅色文字、输入框、菜单、代码及终端均可读
- [ ] 宽屏和窄窗口预览正常
- [ ] 静态校验、dry-run 和 registry check 全部通过
- [ ] 不含敏感信息、远程依赖或未获授权的分发素材

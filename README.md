# WorkBuddy Theme Skill

给 WorkBuddy Electron 桌面应用创建、验证、预览、切换和恢复 CSS 主题的 Agent Skill。

它通过仅监听 `127.0.0.1` 的 Chrome DevTools Protocol，把一个受控的 `<style>` 元素注入当前 WorkBuddy 会话；不会修改 `WorkBuddy.app`、`app.asar`、代码签名、账号数据或用户任务。

> 当前实机适配：macOS + WorkBuddy 5.2.6。主题源码和静态校验逻辑可跨平台使用，但 Windows 自动启动/重启适配器尚未实现和验证。

## 主题预览

### 2026 AI 产品大会

![2026 AI 产品大会主题设计预览](workbuddy-theme/assets/ai-product-conference-2026/preview.png)

### 王者荣耀风格

![王者荣耀风格主题设计预览](workbuddy-theme/assets/honor-of-kings/preview.png)

## 能做什么

- 从视觉参考、海报或 CSS 创建 WorkBuddy 主题
- 通过语义色统一侧栏、输入框、菜单、代码、Diff 和终端表面
- 将本地 PNG/JPEG/WebP 安全嵌入运行时样式，不依赖远程资源
- 静态检查主题目录、Manifest、CSS 作用域和危险规则
- 探测真实 WorkBuddy DOM、计算样式、几何和页面溢出
- 热切换已有主题，并由本地守护进程处理渲染器刷新
- 一键恢复 WorkBuddy 原生界面

## 快速开始

需要 Node.js 20+。在项目根目录运行：

```bash
# 查看已收录主题
node workbuddy-theme/scripts/switch-theme.mjs --list

# 交互式选择主题
node workbuddy-theme/scripts/switch-theme.mjs

# 直接切换
node workbuddy-theme/scripts/switch-theme.mjs honor-of-kings
node workbuddy-theme/scripts/switch-theme.mjs ai-product-conference-2026

# 查看状态或恢复原生主题
node workbuddy-theme/scripts/switch-theme.mjs --status
node workbuddy-theme/scripts/switch-theme.mjs --restore
```

macOS 也可以双击根目录的 [`switch-theme.command`](switch-theme.command)。如果 WorkBuddy 尚未开放本地调试端口，切换器会重启一次 WorkBuddy，并用 `127.0.0.1:9339` 启动安全主题会话。

## 作为 Agent Skill 安装

把 `workbuddy-theme` 目录复制或链接到 Agent 的 Skills 目录：

```bash
mkdir -p ~/.agents/skills
ln -s "$(pwd)/workbuddy-theme" ~/.agents/skills/workbuddy-theme
```

重新启动 Agent 后，可以直接提出：

```text
参考这张图，为 WorkBuddy 创建一套主题，校验后帮我应用。
```

Skill 会要求 Agent 在首次重启 WorkBuddy 前取得明确许可；已有调试会话中可以热切换。

## 创建自己的主题

每个主题是 `workbuddy-theme/assets/` 下的独立目录：

```text
my-theme/
├── theme.json
├── theme.css
├── artwork.png       # 可选
└── preview.html
```

若使用背景图，在 `theme.json` 声明相对 `art` 路径，并在 CSS 中使用：

```css
body[data-workbuddy-theme="my-theme"] .main-content {
  background-image: url("__WORKBUDDY_THEME_ART__") !important;
}
```

验证和试运行：

```bash
node workbuddy-theme/scripts/validate-theme.mjs workbuddy-theme/assets/my-theme
node workbuddy-theme/scripts/workbuddy-theme.mjs dry-run workbuddy-theme/assets/my-theme
```

完整的设计、安全边界和实机 QA 流程见 [`workbuddy-theme/SKILL.md`](workbuddy-theme/SKILL.md)。

## 安全设计

- 不修改或解包应用安装文件
- 调试端口只绑定回环地址，不监听局域网
- 只注入项目拥有的单个 `<style>` 元素
- `restore` 会移除样式并停止主题守护进程
- 背景资源必须位于主题目录内，禁止远程 CSS、脚本和可执行 URL
- `.gitignore` 默认排除实机截图、日志、状态和环境变量文件，避免任务名或账号信息进入仓库

## 项目结构

```text
.
├── README.md
├── switch-theme.command
└── workbuddy-theme/
    ├── SKILL.md
    ├── agents/openai.yaml
    ├── assets/
    ├── references/workbuddy-contract.md
    └── scripts/
        ├── switch-theme.mjs
        ├── validate-theme.mjs
        └── workbuddy-theme.mjs
```

## 声明

本项目是社区实验项目，与 WorkBuddy、腾讯或相关游戏品牌不存在官方关联。软件代码采用 [MIT License](LICENSE)。示例主题中的品牌名称、角色概念和商标归各自权利人所有；生成式视觉资产用于主题能力演示，请在再发布或商业使用前自行确认适用权限。

## 贡献

欢迎提交 Issue 或 Pull Request。新增主题请至少提供 `theme.json`、作用域完整的 `theme.css`、设计预览，并确保：

1. 不修改原生几何和控件命中区域；
2. 不包含远程脚本、跟踪、密钥或个人信息；
3. `validate-theme.mjs` 零错误；
4. Manifest 版本随可见改动递增。


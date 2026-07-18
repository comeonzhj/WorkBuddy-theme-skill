# WorkBuddy theme contract

## Contents

1. Verified application facts
2. Safety and lifecycle
3. AI PM Course design contract
4. Selector and token strategy
5. QA matrix
6. Version-update procedure
7. Windows adapter status

## 1. Verified application facts

Observed on 2026-07-17:

- Application: `/Applications/WorkBuddy.app`
- Bundle id: `com.workbuddy.workbuddy`
- WorkBuddy version: `5.2.6`
- Electron: `37.10.3`; Chrome: `138.0.7204.251`; Node: `22.21.1`
- Renderer URL: `file:///Applications/WorkBuddy.app/Contents/Resources/app.asar/renderer/index.html#`
- User data: `~/.workbuddy/app`
- Package: signed and notarized, with SHA-256 `ElectronAsarIntegrity` for `Resources/app.asar`
- Renderer base styles use VS Code-compatible `--vscode-*` variables and `data-vscode-theme-*` attributes.

The visible native contract includes a left navigation/task/project sidebar, a conversation header, scrollable message content, a persistent composer, optional agent tabs, and a right workspace/file pane. Accessibility-visible controls and their hit areas are invariants.

## 2. Safety and lifecycle

Use Chrome DevTools Protocol runtime injection only. Bind the debugging endpoint to `127.0.0.1`. Own exactly one style element (`workbuddy-theme-runtime`) and two body attributes (`data-workbuddy-theme` and `data-workbuddy-theme-version`).

Do not edit or unpack back into `app.asar`; doing so breaks integrity and the signed bundle. Do not touch user tasks, messages, credentials, MCP configuration, or `~/.workbuddy/app` databases.

Application requires an existing debugging endpoint or one explicit-permission restart. Applying with `--launch` may interrupt active tasks. Restore removes the style but cannot remove Chromium's port from a running process; relaunch WorkBuddy normally to close it.

Runtime state lives at `~/.workbuddy/themes/state/runtime.json` and the guard log at `~/.workbuddy/themes/state/guard.log`. Theme source may live elsewhere.

## 3. AI PM Course design contract

- Mode: light. The Figma source is predominantly white and `#E0E8FF`.
- Layout: native immersive; geometry remains unchanged.
- Decoration density: balanced.
- Palette: canvas `#F5F8FF`, surface `#FFFFFF`, raised `#FFFFFF`, input `#FBFCFF`, primary `#101526`, muted `#66708A`, accent `#3450E4`, secondary accent `#5478EB`, border `#CAD5F6`, focus `#3450E4`, success `#238A5A`, warning `#A56A00`, danger `#C63E4F`.
- Motifs: pale vertical blue wash, fine blueprint grid, bold cobalt frames, rectangular blue title tabs, modest 10px corner radius.
- Text-safe region: all native content surfaces; grid and glow remain behind them.
- Allowed changes: color tokens, backgrounds, borders, shadows, scoped typography, focus/hover/selected states, scrollbars, and pointer-transparent decoration.
- Preserve: layout, widths, heights, overflow behavior, visibility, hit targets, keyboard focus, hover-only actions, routes, task content, and all native controls.
- Viewports: 1440x900 and 980x760.

The Figma export is a poster description, not valid standalone CSS. Ignore its 1920x1080 absolute coordinates. Translate its hierarchy and palette into application materials.

## 4. Selector and token strategy

Prefer tokens first. WorkBuddy 5.2.6 exposes families for editor, input, list, menu, badge, buttons, panels, tabs, terminal, diff, focus, scrollbar, and text.

Verified stable roots available in packaged renderer CSS include:

- `.conversation-sidebar`
- `.teams-container`, `.teams-content-wrapper`, `.teams-main-content`
- `.detail-panel-container`
- `.cbChat`
- `.claw-agent-chat-pane`, `.claw-agent-chat-topbar`
- `.codebuddy-menubar`, `.codebuddy-menu-container`
- `.sidebar-collapsed`, `.sidebar-animating`

Use roles for portal surfaces only when a stable root is unavailable: `[role="dialog"]`, `[role="menu"]`, `[role="tooltip"]`, `[role="tablist"]`, and `[role="tab"]`.

Avoid localized text, arbitrary child order, generated asset hashes, or broad selectors that change layout or opacity.

## 5. QA matrix

Reject the theme for any P0 failure:

- sidebar text/action overlap or newly exposed hidden actions
- unreadable message, placeholder, icon, focus, code, menu, or terminal contrast
- clipped composer, header controls, task content, or right panel
- decoration intercepting pointer or keyboard input
- accidental dark menu, dialog, diff, output, or terminal surface in this light contract
- duplicate borders, horizontal overflow, or route-specific artwork leaking into a system surface
- native geometry or visibility changes

Verify these states:

- sidebar: idle, hover, selected, long title, collapsed group, collapsed sidebar
- header: normal and narrow; search/share/history controls
- messages: user, assistant, headings, tables, code, file/diff cards, tool states
- composer: empty, focused, running, disabled, model and permission controls
- portals: menu, tooltip, dropdown, dialog, disabled item
- right pane: file tree, preview, collapsed and fullscreen states
- terminal: host, tab strip, xterm viewport, selection, cursor
- lifecycle: cold launch, route change, renderer reload, restore, reapply

At desktop and narrow widths require zero horizontal overflow, zero clipped controls, and zero title/action overlap.

## 6. Version-update procedure

1. Run `node scripts/workbuddy-theme.mjs inspect`.
2. Confirm bundle id, renderer URL, Electron major version, and WorkBuddy version.
3. Read packaged CSS without modifying it and confirm the stable roots and `--vscode-*` token surface remain.
4. Validate the theme and review any compatibility-range warning.
5. Ask before applying/restarting.
6. Run the full real-app matrix. Update `testedWorkBuddy` only after it passes.

## 7. Windows adapter status

The CSS token, artwork embedding, CDP injection, validation, status, guard, and restore strategy is platform-neutral. The legacy CLI launcher remains macOS-only because it uses the macOS WorkBuddy bundle path, `plutil`, `osascript`, and `open`.

Theme Manager implements a separate Windows adapter that resolves common `WorkBuddy.exe` locations or a user-selected executable, reads its file version through PowerShell, reuses a live endpoint, or uses `taskkill.exe` and relaunches WorkBuddy with `--remote-debugging-address=127.0.0.1 --remote-debugging-port=<port>` after confirmation. Manager state and imported themes live under Electron's per-user `userData` directory. The renderer match is case-insensitive so both macOS `Resources` and Windows `resources` paths work.

Theme Manager owns the active runtime while it is open. It runs as a single instance and safely stops a legacy CLI guard only after verifying that the recorded PID command is `workbuddy-theme.mjs __guard`; stale or unrelated PIDs are never terminated. Apply, reapply, and restore repeat this takeover check so CLI and Manager guards cannot continuously overwrite each other.

Windows installers are built on a native Windows GitHub Actions runner. This is implementation and packaging support, not evidence of a completed real-app QA pass: before claiming a specific WorkBuddy Windows version as visually verified, run the full matrix above on that installation and add it to `testedWorkBuddy`.

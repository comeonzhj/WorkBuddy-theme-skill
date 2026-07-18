const api = window.themeManager;
const elements = {
  grid: document.querySelector("#themeGrid"),
  count: document.querySelector("#themeCount"),
  empty: document.querySelector("#emptyState"),
  statusDot: document.querySelector("#statusDot"),
  statusTitle: document.querySelector("#statusTitle"),
  statusDetail: document.querySelector("#statusDetail"),
  choose: document.querySelector("#chooseWorkBuddyButton"),
  sync: document.querySelector("#syncButton"),
  import: document.querySelector("#importButton"),
  repository: document.querySelector("#repositoryButton"),
  refresh: document.querySelector("#refreshButton"),
  restoreHidden: document.querySelector("#restoreHiddenButton"),
  restore: document.querySelector("#restoreButton"),
  footer: document.querySelector("#footerMeta"),
  toast: document.querySelector("#toast"),
  modal: document.querySelector("#restartModal"),
  confirmRestart: document.querySelector("#confirmRestartButton"),
  cancelRestart: document.querySelector("#cancelRestartButton")
};
let state = null;
let pendingThemeId = null;
let toastTimer = null;

function toast(message, error = false) {
  clearTimeout(toastTimer);
  elements.toast.textContent = message;
  elements.toast.classList.toggle("error", error);
  elements.toast.classList.add("show");
  toastTimer = setTimeout(() => elements.toast.classList.remove("show"), 3200);
}

function setBusy(button, busy) {
  button.disabled = busy;
  button.classList.toggle("is-busy", busy);
}

function renderStatus() {
  const info = state.workbuddy;
  elements.statusDot.className = "status-dot";
  elements.choose.hidden = true;
  if (!info.installed) {
    elements.statusDot.classList.add("warning");
    elements.statusTitle.textContent = "没有找到 WorkBuddy";
    elements.statusDetail.textContent = "请选择 WorkBuddy 的安装位置";
    elements.choose.hidden = false;
    return;
  }
  if (info.endpoint) {
    elements.statusDot.classList.add("online");
    elements.statusTitle.textContent = "WorkBuddy 已连接";
    elements.statusDetail.textContent = `${info.version ? `v${info.version} · ` : ""}支持热切换，无需重启`;
  } else {
    elements.statusDot.classList.add("warning");
    elements.statusTitle.textContent = "WorkBuddy 已安装";
    elements.statusDetail.textContent = `${info.version ? `v${info.version} · ` : ""}首次应用主题需要重启一次`;
  }
}

function themeCard(theme) {
  const card = document.createElement("article");
  card.className = `theme-card${state.activeThemeId === theme.id ? " active" : ""}`;
  const preview = theme.preview
    ? `<img src="${theme.preview}" alt="${escapeHtml(theme.name)} 主题预览">`
    : `<div class="preview-placeholder">✦</div>`;
  const activeBadge = state.activeThemeId === theme.id ? `<span class="badge active">正在使用</span>` : `<span></span>`;
  const removeDisabled = state.activeThemeId === theme.id;
  card.innerHTML = `
    <div class="preview-wrap">${preview}<div class="badge-row"><span class="badge">${theme.mode === "dark" ? "深色" : "浅色"}</span>${activeBadge}</div></div>
    <div class="theme-body"><div><h3>${escapeHtml(theme.name)}</h3><p>${escapeHtml(theme.description || "一个 WorkBuddy 社区主题")}</p><div class="theme-meta">v${escapeHtml(theme.version)} · ${theme.source === "user" ? "已安装" : "内置"}</div></div><div class="theme-actions"><button class="button ${state.activeThemeId === theme.id ? "secondary" : "primary"} apply-button" data-theme-id="${theme.id}">${state.activeThemeId === theme.id ? "重新应用" : "应用"}</button><button class="text-button remove-theme-button" data-remove-theme-id="${theme.id}"${removeDisabled ? " disabled" : ""}>${removeDisabled ? "使用中" : "移除"}</button></div></div>`;
  return card;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>'"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[character]);
}

function render() {
  renderStatus();
  elements.grid.replaceChildren(...state.themes.map(themeCard));
  elements.empty.hidden = state.themes.length > 0;
  elements.grid.hidden = state.themes.length === 0;
  elements.count.textContent = `${state.themes.length} 套可用主题`;
  elements.restoreHidden.hidden = !state.hiddenThemeCount;
  elements.restoreHidden.textContent = state.hiddenThemeCount ? `恢复已隐藏主题 (${state.hiddenThemeCount})` : "恢复已隐藏主题";
  elements.footer.textContent = `Theme Manager v${state.managerVersion} · ${state.platform === "darwin" ? "macOS" : "Windows"}`;
  elements.restore.disabled = !state.activeThemeId;
}

async function refresh() {
  state = await api.refresh();
  render();
}

async function apply(id, allowRestart = false) {
  const button = document.querySelector(`[data-theme-id="${CSS.escape(id)}"]`);
  if (button) setBusy(button, true);
  try {
    const result = await api.applyTheme(id, allowRestart);
    if (result.requiresRestart) {
      pendingThemeId = id;
      elements.modal.hidden = false;
      return;
    }
    state = result.snapshot;
    render();
    toast("主题已经应用到 WorkBuddy");
  } catch (error) {
    toast(error.message || "应用主题失败", true);
  } finally {
    if (button?.isConnected) setBusy(button, false);
  }
}

elements.grid.addEventListener("click", (event) => {
  const removeButton = event.target.closest("[data-remove-theme-id]");
  if (removeButton) {
    removeTheme(removeButton.dataset.removeThemeId);
    return;
  }
  const button = event.target.closest("[data-theme-id]");
  if (button) apply(button.dataset.themeId);
});

async function removeTheme(id) {
  const theme = state.themes.find((item) => item.id === id);
  if (!theme) return;
  const description = theme.source === "user"
    ? "将删除这套主题的本地文件。以后仍可重新导入或从 GitHub 同步。"
    : "内置主题会在这台电脑上隐藏，不会修改已签名的应用程序。";
  if (!window.confirm(`确定移除“${theme.name}”吗？\n\n${description}`)) return;
  try {
    const result = await api.removeTheme(id);
    state = result.snapshot;
    render();
    toast(theme.source === "user" ? "主题本地副本已删除" : "内置主题已隐藏");
  } catch (error) { toast(error.message || "移除主题失败", true); }
}

elements.restoreHidden.addEventListener("click", async () => {
  setBusy(elements.restoreHidden, true);
  try {
    const result = await api.restoreHiddenThemes();
    state = result.snapshot;
    render();
    toast("已恢复隐藏的内置主题");
  } catch (error) { toast(error.message || "恢复隐藏主题失败", true); }
  finally { setBusy(elements.restoreHidden, false); }
});
elements.sync.addEventListener("click", async () => {
  setBusy(elements.sync, true);
  try {
    const result = await api.syncThemes();
    state = result.snapshot;
    render();
    toast(result.installed.length ? `已同步 ${result.installed.length} 套新主题` : "主题库已经是最新版本");
  } catch (error) { toast(error.message || "同步失败", true); }
  finally { setBusy(elements.sync, false); }
});
elements.import.addEventListener("click", async () => {
  setBusy(elements.import, true);
  try {
    const result = await api.importTheme();
    if (!result.canceled) {
      if (result.conflict) toast(`已存在 ${result.id} v${result.currentVersion}，未覆盖较旧或相同版本`, true);
      else { state = result.snapshot; render(); toast(`主题 ${result.id} 已添加`); }
    }
  } catch (error) { toast(error.message || "导入失败", true); }
  finally { setBusy(elements.import, false); }
});
elements.restore.addEventListener("click", async () => {
  setBusy(elements.restore, true);
  try { const result = await api.restoreTheme(); state = result.snapshot; render(); toast("已恢复 WorkBuddy 原生主题"); }
  catch (error) { toast(error.message || "恢复失败", true); }
  finally { setBusy(elements.restore, false); }
});
elements.choose.addEventListener("click", async () => {
  try { const result = await api.chooseWorkBuddy(); if (!result.canceled) { state = result.snapshot; render(); } }
  catch (error) { toast(error.message || "选择应用失败", true); }
});
elements.refresh.addEventListener("click", () => refresh().catch((error) => toast(error.message, true)));
elements.repository.addEventListener("click", () => api.openRepository());
elements.cancelRestart.addEventListener("click", () => { elements.modal.hidden = true; pendingThemeId = null; });
elements.confirmRestart.addEventListener("click", async () => {
  const id = pendingThemeId;
  elements.modal.hidden = true;
  pendingThemeId = null;
  if (id) await apply(id, true);
});

api.bootstrap().then((snapshot) => { state = snapshot; render(); }).catch((error) => toast(error.message || "应用初始化失败", true));

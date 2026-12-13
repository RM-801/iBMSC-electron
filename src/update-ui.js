const day = 24 * 60 * 60 * 1000;
const automaticKey = "ibmsc-update-auto";
const lastCheckKey = "ibmsc-update-last";

export function createUpdateUI($, ui, desktop) {
  const api = desktop.updates;
  const dialog = $("update-dialog"), notice = $("update-notice");
  const action = $("update-action"), close = $("update-close");
  const auto = $("update-auto"), progress = $("update-progress");
  const mac = desktop.nativePlatform === "darwin";
  let current = "", storage, checking, downloading = false, offer;

  function save(key, value) {
    try { storage?.setItem(key, String(value)); } catch { /* Session only. */ }
  }

  function render(status) {
    const messages = {
      checking: "正在检查更新…",
      current: "当前已是最新版本。",
      offline: "无法获取版本信息，请检查网络或稍后重试。",
      unavailable: "已发布 {0}，暂时没有适合本机的可验证安装包。",
      available: "发现新版本 {0}",
      downloading: "正在下载并校验…",
      cancelled: "下载已取消。",
      failed: "下载失败，请检查网络和下载目录后重试。",
      integrity: "文件校验失败，请重新下载。",
      ready: "已通过 SHA-256 校验。安装前请保存谱面并退出编辑器。",
      opening: "正在重新校验文件…",
      opened: "请将 iBMSC 拖到「应用程序」完成更新。",
      revealed: "已在下载目录中显示文件，请手动完成更新。",
      busy: "更新操作尚未结束，请稍后重试。",
    };
    ui.text($("update-current"), "当前版本 {0}", current);
    ui.text($("update-status"), messages[status], offer?.version);
    const file = $("update-package");
    file.hidden = !offer?.name;
    if (offer?.name) ui.raw(file, offer.name + " · " + (offer.size / 1048576).toFixed(1) + " MiB");
    downloading = status === "downloading";
    progress.hidden = !downloading;
    if (downloading) progress.value = 0;
    ui.text(close, downloading ? "取消下载" : "关闭");
    $("update-releases").disabled = downloading || status === "opening";
    const next = {
      available: ["下载更新", download],
      cancelled: ["重新下载", download],
      integrity: ["重新下载", download],
      failed: ["重新下载", download],
      ready: [mac ? "打开安装包" : "显示文件", open],
      offline: ["重试", () => check()],
      busy: ["重试", () => check()],
    }[status];
    action.hidden = !next;
    action.onclick = next?.[1] ?? null;
    if (next) ui.text(action, next[0]);
  }

  async function download() {
    render("downloading");
    try { render((await api.download()).status); }
    catch { render("failed"); }
  }
  async function open() {
    render("opening");
    try { render((await api.open()).status); }
    catch { render("busy"); }
  }
  function show() {
    notice.hidden = true;
    if (!dialog.open) dialog.showModal();
  }
  async function check(background = false) {
    if (!background) {
      show();
      offer = null;
      render("checking");
    }
    if (checking) return checking;
    save(lastCheckKey, Date.now());
    checking = api.check()
      .catch(() => ({ status: "offline" }))
      .then(result => {
        offer = result;
        render(result.status);
        if (background && !dialog.open && result.name && auto.checked) {
          ui.text($("update-show"), "发现新版本 {0}", result.version);
          notice.hidden = false;
        }
      })
      .finally(() => { checking = null; });
    return checking;
  }

  api.onProgress(percent => { if (downloading) progress.value = percent; });
  $("update-releases").onclick = () => desktop.website().catch(() => render("offline"));
  $("update-show").onclick = show;
  $("update-dismiss").onclick = () => { notice.hidden = true; };
  auto.onchange = () => save(automaticKey, auto.checked);
  close.onclick = () => {
    if (downloading) api.cancel().catch(() => render("failed"));
    else dialog.close();
  };
  dialog.oncancel = event => {
    if (downloading) {
      event.preventDefault();
      close.click();
    }
  };

  return {
    get current() { return current; },
    check,
    async start(preferences) {
      storage = preferences;
      const info = await api.info().catch(() => null);
      if (!info) return;
      current = info.current;
      ui.text($("update-current"), "当前版本 {0}", current);
      let last;
      try {
        auto.checked = storage?.getItem(automaticKey) !== "false";
        last = Number(storage?.getItem(lastCheckKey));
      } catch { return; }
      const elapsed = Date.now() - last;
      if (info.startup && auto.checked && !(elapsed >= 0 && elapsed < day) && !dialog.open)
        await check(true);
    },
  };
}

import test from "node:test";
import assert from "node:assert/strict";
import { createLocalization } from "../src/localization.js";
import { createUpdateUI } from "../src/update-ui.js";

const offer = { status: "available", version: "1.1.0", name: "iBMSC-1.1.0-mac-arm64.dmg", size: 10485760 };

function setup(t, startup = true) {
  const elements = new Map();
  function get(id) {
    if (!elements.has(id)) elements.set(id, {
      hidden: true, open: false,
      showModal() { this.open = true; },
      close() { this.open = false; },
      click() { return this.onclick?.(); },
    });
    return elements.get(id);
  }
  const updates = {
    info: async () => ({ current: "1.0.0", startup }),
    check: t.mock.fn(async () => offer),
    onProgress: listener => { updates.progress = listener; },
    download: t.mock.fn(async () => ({ status: "ready" })),
    open: t.mock.fn(async () => ({ status: "opened" })),
  };
  const ui = createLocalization();
  ui.setLanguage("chs");
  const app = createUpdateUI(get, ui, { nativePlatform: "darwin", updates });
  return { updates, app, el: name => get("update-" + name) };
}
function preferences() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, v) => values.set(key, v) };
}

test("startup offers an update without interrupting editing, downloading or opening a file", async t => {
  const prefs = preferences();
  const { app, updates, el } = setup(t);
  await app.start(prefs);
  assert.equal(el("notice").hidden, false);
  assert.equal(el("dialog").open, false);
  assert.equal(updates.download.mock.callCount(), 0);
  el("show").click();
  assert.equal(el("dialog").open, true);
  assert.match(el("current").textContent, /1\.0\.0/);
  assert.match(el("package").textContent, /mac-arm64\.dmg · 10.0 MiB/);
  await el("action").click();
  assert.equal(updates.download.mock.callCount(), 1);
  assert.equal(updates.open.mock.callCount(), 0);
  assert.equal(el("action").textContent, "打开安装包");
  await el("action").click();
  assert.equal(updates.open.mock.callCount(), 1);
  const later = setup(t);
  await later.app.start(prefs);
  assert.equal(later.updates.check.mock.callCount(), 0);
  await later.app.check();
  assert.equal(later.updates.check.mock.callCount(), 1);
});

test("disabled, development and offline startup are quiet, manual checks still work", async t => {
  const prefs = preferences();
  const dev = setup(t, false);
  await dev.app.start(prefs);
  assert.equal(dev.updates.check.mock.callCount(), 0);
  dev.el("auto").checked = false;
  dev.el("auto").onchange();
  const { app, updates, el } = setup(t);
  await app.start(prefs);
  assert.equal(updates.check.mock.callCount(), 0);
  updates.check = async () => { throw Error("offline"); };
  await app.check();
  assert.match(el("status").textContent, /网络/);
  updates.check = async () => ({ status: "current" });
  await el("action").click();
  assert.match(el("status").textContent, /最新/);
  assert.equal(el("action").hidden, true);
  const offline = setup(t);
  offline.updates.check = async () => ({ status: "offline" });
  await offline.app.start(preferences());
  assert.equal(offline.el("notice").hidden, true);
  assert.equal(offline.el("dialog").open, false);
});

test("Escape cancels a pending download and offers retry without opening an unverified file", async t => {
  const { app, updates, el } = setup(t, false);
  await app.start(preferences());
  await app.check();
  const transfer = Promise.withResolvers();
  updates.download = () => transfer.promise;
  updates.cancel = async () => transfer.resolve({ status: "cancelled" });
  const pending = el("action").click();
  updates.progress(55);
  assert.equal(el("progress").value, 55);
  const preventDefault = t.mock.fn();
  el("dialog").oncancel({ preventDefault });
  await pending;
  assert.equal(preventDefault.mock.callCount(), 1);
  assert.equal(el("action").textContent, "重新下载");
  updates.download = async () => ({ status: "integrity" });
  await el("action").click();
  assert.match(el("status").textContent, /校验失败/);
  assert.equal(updates.open.mock.callCount(), 0);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter, once } from "node:events";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createUpdater } from "../electron/updater.cjs";

const payload = "verified";
const digest = "sha256:" + createHash("sha256").update(payload).digest("hex");
const cdn = "https://release-assets.githubusercontent.com/signed-download";

async function setup(t, platform = "darwin") {
  const downloads = await mkdtemp(path.join(tmpdir(), "ibmsc-tests-"));
  t.after(() => rm(downloads, { recursive: true, force: true }));
  const name = platform === "darwin" ? "iBMSC-1.1.0-mac-x64.dmg" : "iBMSC-1.1.0-setup-x64.exe";
  const url = "https://github.com/RM-801/iBMSC-electron/releases/download/v1.1.0/" + name;
  const asset = { name, state: "uploaded", browser_download_url: url, size: payload.length, digest };
  const release = { tag_name: "v1.1.0", draft: false, prerelease: false, assets: [asset] };
  const session = new EventEmitter();
  const opened = [], revealed = [], progress = [];
  session.fetch = t.mock.fn(async () => ({ ok: true, json: async () => [release] }));
  session.downloadURL = t.mock.fn(request => session.emit("request", request));
  const updater = createUpdater({
    session, downloads, target: { current: "1.0.0", platform, arch: "x64" },
    progress: percent => progress.push(percent),
    shell: {
      openPath: async file => { opened.push(file); return ""; },
      showItemInFolder: file => revealed.push(file),
    },
  });
  t.after(() => updater.cancel());
  function deliver(redirect = cdn) {
    const item = Object.assign(new EventEmitter(), {
      getURLChain: () => [url, redirect],
      setSavePath(file) { this.file = file; },
      getReceivedBytes: () => payload.length / 2,
      cancel: t.mock.fn(),
    });
    const event = { preventDefault: t.mock.fn() };
    session.emit("will-download", event, item);
    return { item, blocked: event.preventDefault.mock.callCount() > 0 };
  }
  async function start() {
    const request = once(session, "request");
    const done = updater.download();
    assert.deepEqual(await Promise.race([request, done]), [url]);
    return { done };
  }
  async function complete(bytes = payload) {
    const { done } = await start();
    const { item } = deliver();
    await writeFile(item.file, bytes);
    item.emit("updated", {}, "progressing");
    item.emit("done", {}, "completed");
    return done;
  }
  return { updater, session, opened, revealed, progress, downloads, name, start, deliver, complete };
}

test("concurrent checks share one request and a failed recheck clears the offer", async t => {
  const { updater, session } = await setup(t);
  const checks = await Promise.all([updater.check(), updater.check()]);
  assert.equal(session.fetch.mock.callCount(), 1);
  assert.equal(checks[0].status, "available");
  assert.deepEqual(checks[0], checks[1]);
  session.fetch = async () => ({ ok: false });
  assert.equal((await updater.check()).status, "offline");
  assert.equal((await updater.download()).status, "busy");
  assert.equal(session.downloadURL.mock.callCount(), 0);
});

test("verified DMG is reused and opened only on request, with a fresh integrity check", async t => {
  const { updater, session, progress, complete, name, opened, revealed } = await setup(t);
  await updater.check();
  assert.equal((await complete()).status, "ready");
  assert.deepEqual(progress, [50]);
  assert.equal((await updater.check()).status, "ready");
  assert.equal((await updater.download()).status, "ready");
  assert.equal(session.downloadURL.mock.callCount(), 1);
  assert.deepEqual(opened, []);
  assert.equal((await updater.open()).status, "opened");
  assert.equal(path.basename(opened[0]), name);
  assert.equal(await readFile(opened[0], "utf8"), payload);
  await writeFile(opened[0], "tampered");
  assert.equal((await updater.open()).status, "integrity");
  assert.equal(opened.length, 1);
  assert.deepEqual(revealed, []);
});

test("Windows handoff reveals the verified installer without executing it", async t => {
  const { updater, opened, revealed, complete, name } = await setup(t, "win32");
  await updater.check();
  await complete();
  assert.deepEqual(revealed, []);
  assert.equal((await updater.open()).status, "revealed");
  assert.equal(path.basename(revealed[0]), name);
  assert.deepEqual(opened, []);
});

test("wrong lengths, wrong hashes and untrusted redirects leave no installer or partial files", async t => {
  const { updater, downloads, start, deliver, complete } = await setup(t);
  await updater.check();
  for (const bytes of ["short", "tampered"])
    assert.equal((await complete(bytes)).status, "integrity");
  const { done } = await start();
  assert.ok(deliver("https://github.com.example.org/file").blocked);
  assert.equal((await done).status, "failed");
  assert.deepEqual(await readdir(downloads), []);
});

test("cancelling before or during a transfer ignores late events and permits retry", async t => {
  const { updater, start, deliver, complete, downloads, progress } = await setup(t);
  await updater.check();
  const first = await start();
  updater.cancel();
  assert.equal((await first.done).status, "cancelled");
  assert.ok(deliver().blocked);
  const second = await start();
  const { item } = deliver();
  await writeFile(item.file, "partial");
  updater.cancel();
  assert.equal((await second.done).status, "cancelled");
  assert.equal(item.cancel.mock.callCount(), 1);
  item.emit("updated", {}, "progressing");
  item.emit("done", {}, "completed");
  assert.deepEqual(progress, []);
  assert.deepEqual(await readdir(downloads), []);
  assert.equal((await complete()).status, "ready");
});

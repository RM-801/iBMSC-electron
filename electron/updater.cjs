const path = require("node:path");
const fs = require("node:fs/promises");
const { createReadStream } = require("node:fs");
const { createHash } = require("node:crypto");
const { selectRelease } = require("./release.cjs");

const feed = "https://api.github.com/repos/RM-801/iBMSC-electron/releases?per_page=100";

async function verify(filename, asset) {
  const stat = await fs.lstat(filename);
  if (!stat.isFile() || stat.size !== asset.size) return false;
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filename)) hash.update(chunk);
  return hash.digest("hex") === asset.sha256;
}

// Use an isolated Chromium session so other downloads can never use this path.
// A cancelled request can still produce a late will-download event.
function downloadManager(session) {
  let pending;
  session.on("will-download", (event, item) => {
    const job = pending;
    const urls = item.getURLChain();
    if (!job || job.item || urls[0] !== job.asset.url ||
        !urls.every(url => /^https:\/\/(github\.com|release-assets\.githubusercontent\.com|objects\.githubusercontent\.com)\//.test(url))) {
      event.preventDefault();
      if (job && !job.item && urls[0] === job.asset.url) job.finish("failed");
      return;
    }
    job.item = item;
    item.setSavePath(job.filename);
    item.once("done", (_, state) => job.finish(state));
    item.on("updated", (_, state) => {
      if (pending !== job) return;
      const bytes = item.getReceivedBytes();
      if (state === "interrupted" || bytes > job.asset.size) {
        job.cancel("failed");
        return;
      }
      job.resetTimeout();
      job.progress(Math.floor(100 * bytes / job.asset.size));
    });
  });
  return (asset, filename, signal, progress) => new Promise((resolve, reject) => {
    signal.throwIfAborted();
    let timer;
    const abort = () => job.cancel("cancelled");
    const job = {
      asset, filename, progress,
      resetTimeout() {
        clearTimeout(timer);
        timer = setTimeout(() => job.cancel("failed"), 60000);
      },
      cancel(reason) {
        job.finish(reason);
        job.item?.cancel();
      },
      finish(state) {
        if (pending !== job) return;
        pending = undefined;
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        if (state === "completed") resolve();
        else reject(Error(state));
      },
    };
    pending = job;
    signal.addEventListener("abort", abort, { once: true });
    job.resetTimeout();
    try { session.downloadURL(asset.url); }
    catch { job.finish("failed"); }
  });
}

function createUpdater({ session, downloads, target, shell, progress }) {
  const transfer = downloadManager(session);
  let candidate, checking, controller, ready, opening;
  async function lookup() {
    candidate = null;
    const response = await session.fetch(feed, {
      signal: AbortSignal.timeout(15000),
      headers: { Accept: "application/vnd.github+json" },
      credentials: "omit", cache: "no-store", redirect: "error",
    });
    if (!response.ok) throw Error("release feed unavailable");
    const releases = await response.json();
    candidate = selectRelease(releases, target);
    if (!candidate) return { status: "current" };
    const { version, asset } = candidate;
    if (!asset) return { status: "unavailable", version };
    if (ready?.sha256 !== asset.sha256 || ready.name !== asset.name) ready = null;
    return { status: ready ? "ready" : "available", version, name: asset.name, size: asset.size };
  }
  return {
    check() {
      if (controller || opening) return { status: "busy" };
      return checking ??= lookup()
        .catch(() => ({ status: "offline" }))
        .finally(() => { checking = null; });
    },
    async download() {
      if (checking || controller || opening || !candidate?.asset) return { status: "busy" };
      if (ready) return { status: "ready" };
      const { asset } = candidate;
      controller = new AbortController();
      const { signal } = controller;
      let directory, temporary;
      try {
        directory = await fs.mkdtemp(path.join(downloads, "iBMSC-"));
        temporary = path.join(directory, asset.name + ".part");
        await transfer(asset, temporary, signal, progress);
        if (!await verify(temporary, asset)) return { status: "integrity" };
        signal.throwIfAborted();
        const filename = path.join(directory, asset.name);
        await fs.rename(temporary, filename);
        ready = { ...asset, filename };
        return { status: "ready" };
      } catch {
        return { status: signal.aborted ? "cancelled" : "failed" };
      } finally {
        if (temporary && !ready) {
          await fs.unlink(temporary).catch(() => {});
          await fs.rmdir(directory).catch(() => {});
        }
        controller = null;
      }
    },
    cancel() { controller?.abort(); },
    async open() {
      if (!ready || checking || controller || opening || candidate?.asset?.sha256 !== ready.sha256)
        return { status: "busy" };
      opening = true;
      try {
        if (!await verify(ready.filename, ready).catch(() => false)) {
          ready = null;
          return { status: "integrity" };
        }
        // Mount the DMG on request. Never run an executable or force the editor to quit.
        if (target.platform === "darwin" && !await shell.openPath(ready.filename))
          return { status: "opened" };
        shell.showItemInFolder(ready.filename);
        return { status: "revealed" };
      } finally {
        opening = false;
      }
    },
  };
}

module.exports = { createUpdater };

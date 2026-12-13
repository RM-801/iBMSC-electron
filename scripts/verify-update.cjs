// Opt-in network smoke test. Run with Electron, not Node. No installer is opened.
const { app, session } = require("electron");
const { createUpdater } = require("../electron/updater.cjs");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const assert = require("node:assert/strict");

async function run() {
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), "ibmsc-update-"));
  try {
    const updater = createUpdater({
      session: session.fromPartition("update-test"),
      downloads: scratch,
      target: { current: "0.1.38-beta.1", platform: process.platform, arch: process.arch },
      progress() {},
    });
    const offer = await updater.check();
    console.log(offer);
    assert.equal(offer.status, "available");
    const result = await updater.download();
    assert.equal(result.status, "ready");
    const [subdir] = await fs.readdir(scratch);
    assert.deepEqual(await fs.readdir(path.join(scratch, subdir)), [offer.name]);
    console.log("Verified", offer.name, offer.size);
  } finally {
    await fs.rm(scratch, { recursive: true, force: true });
  }
}
app.whenReady().then(run).then(() => app.exit(0), e => {
  console.error(e);
  app.exit(1);
});

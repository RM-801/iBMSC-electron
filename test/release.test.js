import { test } from "node:test";
import assert from "node:assert/strict";
import { releasesUrl, selectRelease } from "../electron/release.cjs";

const mac = { current: "0.1.38-beta.1", platform: "darwin", arch: "arm64" };
const tag = "v0.1.39-beta.2";
const download = "https://github.com/RM-801/iBMSC-electron/releases/download/" + tag + "/";
const hash = "373bdb642db2d5335c67724d09ae25725cce50b9cecf643b0a7d24294a268df6";
const names = [
  "iBMSC-0.1.39-mac-arm64.dmg",
  "iBMSC-0.1.39-mac-x64.dmg",
  "iBMSC-0.1.39-setup-x64.exe",
  "iBMSC-0.1.39-portable-x64.exe",
  "iBMSC-0.1.39-linux-x64.AppImage",
  "iBMSC-0.1.39-linux-x64.deb",
];
function release(tag_name, assets = []) {
  return { tag_name, assets, draft: false, prerelease: tag_name.includes("-beta.") };
}
const packages = names.map(name => ({
  name,
  state: "uploaded",
  browser_download_url: download + name,
  size: 147836991,
  digest: "sha256:" + hash,
}));

test("Beta 2 packages match the architecture and installation format", () => {
  assert.equal(releasesUrl, "https://github.com/RM-801/iBMSC-electron/releases");
  for (const [platform, arch, flags, name] of [
    ["darwin", "arm64", {}, names[0]],
    ["darwin", "x64", {}, names[1]],
    ["win32", "x64", { portable: false }, names[2]],
    ["win32", "x64", { portable: true }, names[3]],
    ["linux", "x64", { appImage: true }, names[4]],
    ["linux", "x64", { appImage: false }, names[5]],
  ]) {
    const options = { ...mac, platform, arch, ...flags };
    assert.deepEqual(selectRelease([release(tag, packages)], options), {
      version: "0.1.39-beta.2",
      asset: { name, url: download + name, size: 147836991, sha256: hash },
    });
  }
});

test("numeric version ordering respects beta channels and stable promotion", () => {
  const beta = { ...mac, current: "1.2.3-beta.9" };
  const stable = { ...mac, current: "1.2.3" };
  const versions = [
    release("v1.2.3-beta.9"),
    release("v1.2.3-beta.10"),
    release("v1.2.2"),
  ];
  assert.equal(selectRelease(versions, beta).version, "1.2.3-beta.10");
  versions.push(release("v1.2.3"));
  assert.equal(selectRelease(versions, beta).version, "1.2.3");
  versions.push(release("v1.11.0-beta.1"));
  assert.equal(selectRelease(versions, beta).version, "1.11.0-beta.1");
  assert.equal(selectRelease(versions, stable), null);
  versions.push(release("v1.10.0"), release("v1.9.99"));
  assert.equal(selectRelease(versions, stable).version, "1.10.0");
  assert.equal(selectRelease(versions, beta).version, "1.11.0-beta.1");
});

test("malformed, mismatched and draft releases cannot offer an update", () => {
  const invalid = [
    null, {}, { ...release(tag), draft: true }, { ...release(tag), prerelease: false },
    { ...release("v2.0.0"), prerelease: true },
    ...["2.0.0", "v1.0", "v1.01.1", "v1.0.1-beta.01", "v1.0.0-dev",
      "v1.0.0/other", "v1.0.0-beta.2+extra", "v999999999999999999.0.0"].map(t => release(t)),
  ];
  assert.equal(selectRelease(invalid, mac), null);
  assert.throws(() => selectRelease({ message: "rate limit" }, mac), TypeError);
  assert.throws(() => selectRelease([], { ...mac, current: "broken" }), TypeError);
});

test("incompatible or absent packages never silently switch build or downgrade", () => {
  const full = release(tag, packages);
  const unavailable = { version: "0.1.39-beta.2", asset: null };
  for (const platform of ["linux", "win32", "unknown"])
    assert.deepEqual(selectRelease([full], { ...mac, platform }), unavailable);
  assert.deepEqual(selectRelease([release(tag, packages.slice(1))], mac), unavailable);
  assert.deepEqual(selectRelease([release("v0.1.40"), full], mac), {
    version: "0.1.40", asset: null,
  });
});

test("rejects look-alike URLs, partial uploads and unusable integrity metadata", () => {
  const original = packages[0];
  for (const changes of [
    { state: "new" }, { name: original.name + ".zip" },
    { browser_download_url: original.browser_download_url.replace("github.com", "github.com.example.org") },
    { browser_download_url: original.browser_download_url.replace(tag, "v0.1.38-beta.1") },
    { browser_download_url: original.browser_download_url.replace("https:", "http:") },
    { browser_download_url: original.browser_download_url + "?other" },
    ...[null, "sha1:" + hash, "sha256:bad", "sha256:" + "z".repeat(64)].map(digest => ({ digest })),
    ...[0, -1, 1.5, "100", 1024 ** 3 + 1].map(size => ({ size })),
  ]) {
    const result = selectRelease([release(tag, [{ ...original, ...changes }])], mac);
    assert.equal(result.asset, null, JSON.stringify(changes));
  }
});

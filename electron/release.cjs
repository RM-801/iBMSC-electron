const releasesUrl = "https://github.com/RM-801/iBMSC-electron/releases";

// Release tags include the beta number. Bundles and filenames only use X.Y.Z.
function parseVersion(version) {
  if (typeof version !== "string") return null;
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-beta\.(0|[1-9]\d*))?$/.exec(version);
  if (!match) return null;
  const parts = match.slice(1, 4).map(Number);
  const beta = match[4] !== undefined;
  if (beta) parts.push(Number(match[4]));
  if (!parts.every(Number.isSafeInteger)) return null;
  if (!beta) parts.push(Infinity); // A final release supersedes every beta of that version.
  return { version, base: parts.slice(0, 3).join("."), beta, parts };
}

function newer(candidate, current) {
  for (let i = 0; i < candidate.parts.length; i++) {
    if (candidate.parts[i] !== current.parts[i])
      return candidate.parts[i] > current.parts[i];
  }
  return false;
}

function packageName(base, { platform, arch, portable, appImage }) {
  const prefix = `iBMSC-${base}`;
  if (platform === "darwin" && (arch === "arm64" || arch === "x64"))
    return `${prefix}-mac-${arch}.dmg`;
  if (platform === "win32" && arch === "x64")
    return `${prefix}-${portable ? "portable" : "setup"}-x64.exe`;
  if (platform === "linux" && arch === "x64")
    return `${prefix}-linux-x64.${appImage ? "AppImage" : "deb"}`;
  return null;
}

function matchingAsset(release, name) {
  if (!name || !Array.isArray(release.assets)) return null;
  const url = `${releasesUrl}/download/${release.tag_name}/${name}`;
  const asset = release.assets.find(a => a?.name === name);
  if (
    asset?.state !== "uploaded" ||
    asset.browser_download_url !== url ||
    !Number.isSafeInteger(asset.size) ||
    asset.size <= 0 ||
    asset.size > 1024 ** 3 ||
    typeof asset.digest !== "string" ||
    !/^sha256:[0-9a-fA-F]{64}$/.test(asset.digest)
  ) return null;
  return { name, size: asset.size, sha256: asset.digest.slice(7).toLowerCase(), url };
}

function selectRelease(releases, options) {
  const installed = parseVersion(options.current);
  if (!installed || !Array.isArray(releases)) throw new TypeError("Invalid update metadata");
  let best = installed;
  let selected = null;
  for (const release of releases) {
    if (release?.draft !== false || typeof release.tag_name !== "string" || !release.tag_name.startsWith("v"))
      continue;
    const parsed = parseVersion(release.tag_name.slice(1));
    if (!parsed || parsed.beta !== release.prerelease || (parsed.beta && !installed.beta))
      continue;
    if (newer(parsed, best)) {
      best = parsed;
      selected = release;
    }
  }
  if (!selected) return null;
  return {
    version: best.version,
    asset: matchingAsset(selected, packageName(best.base, options)),
  };
}

module.exports = { releasesUrl, selectRelease };

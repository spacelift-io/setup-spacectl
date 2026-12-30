import * as core from "@actions/core";
import * as tc from "@actions/tool-cache";
import * as github from "@actions/github";
import { createHash } from "crypto";
import { readFile } from "fs/promises";
import os from "os";
import path from "path";

const octokit = github.getOctokit(core.getInput("github-token"), {
  baseUrl: "https://api.github.com",
});
const downloadURL = "https://github.com/spacelift-io/spacectl/releases/download";

/**
 * Downloads the Spacectl binary from GitHub.
 * It also caches it, so that subsequent runs of the action can use the cached version.
 * @returns The path of the extracted binary.
 */
export async function installAndGetFolder(): Promise<string> {
  const version = await getVersion();
  const arch = getArchitecture();
  core.setOutput("version", version);

  const cached = tc.find("spacectl", version, arch);
  if (cached) {
    core.info(`Found cached Spacectl at ${cached}`);
    return cached;
  }

  const zipName = getZipName(version, arch);
  const assetURL = getAssetURL(version, zipName);
  core.info(`Downloading Spacectl from ${assetURL}`);

  const zipPath = await tc.downloadTool(assetURL);
  await verifyChecksum(zipPath, zipName, version);

  const extractedFolder = await tc.extractZip(zipPath, path.join(os.homedir(), "spacectl"));
  core.info(`Extracted Spacectl to ${extractedFolder}`);

  await saveToCache(extractedFolder, version, arch);

  return extractedFolder;
}

/**
 * Saves the extracted binary's parent folder to the cache.
 */
async function saveToCache(extractedFolder: string, version: string, arch: string): Promise<void> {
  const cachedPath = await tc.cacheDir(extractedFolder, "spacectl", version, arch);

  core.info(`Cached Spacectl to ${cachedPath}`);
}

/**
 * Verifies the downloaded zip file against the SHA256SUMS file of the same release.
 * Throws if the checksum doesn't match, or if the release has no checksum for the zip file.
 */
async function verifyChecksum(zipPath: string, zipName: string, version: string): Promise<void> {
  const checksumsURL = getAssetURL(version, `spacectl_${version.substring(1)}_SHA256SUMS`);
  const checksumsPath = await tc.downloadTool(checksumsURL);
  const checksums = await readFile(checksumsPath, "utf8");

  // Each line has the format of "<sha256>  <file name>"
  const expected = checksums
    .split("\n")
    .map((line) => line.trim().split(/\s+/))
    .find(([, fileName]) => fileName === zipName)?.[0];

  if (!expected) {
    const errMsg = `Could not find a checksum for ${zipName} in ${checksumsURL}`;
    core.setFailed(errMsg);
    throw new Error(errMsg);
  }

  const actual = createHash("sha256")
    .update(await readFile(zipPath))
    .digest("hex");

  if (actual !== expected) {
    const errMsg = `Checksum mismatch for ${zipName}: expected ${expected}, got ${actual}`;
    core.setFailed(errMsg);
    throw new Error(errMsg);
  }

  core.info(`Verified the SHA-256 checksum of ${zipName}`);
}

/**
 * Returns the name of the Spacectl zip file for the given version and architecture.
 * @example "spacectl_0.12.0_linux_arm64.zip"
 */
function getZipName(version: string, arch: string): string {
  const versionWithoutLeadingV = version.substring(1);
  const platform = getPlatform();

  return `spacectl_${versionWithoutLeadingV}_${platform}_${arch}.zip`;
}

/**
 * Returns the download URL of a file attached to the given Spacectl release.
 * @example "https://github.com/spacelift-io/spacectl/releases/download/v0.12.0/spacectl_0.12.0_linux_arm64.zip"
 */
function getAssetURL(version: string, fileName: string): string {
  return `${downloadURL}/${version}/${fileName}`;
}

/**
 * Determines the version of Spacectl to download.
 * If the user didn't explicitly provide any, we'll use the latest version.
 * @returns The version of Spacectl to download.
 * @example "v0.1.0"
 */
async function getVersion(): Promise<string> {
  let version = core.getInput("version");

  // If version is specified, let's prepend a "v" to it
  if (version && version !== "latest" && version[0] !== "v") {
    version = `v${version}`;
  }

  // If version is not specified, we default to the latest
  if (!version || version === "latest") {
    version = await getLatestVersion();
  }

  core.info(`Installing version ${version} of Spacectl`);

  return version;
}

/**
 * Gets the latest version of Spacectl from GitHub.
 * We filter out drafts and pre-releases.
 * @returns The latest version of Spacectl with a "v" prefix.
 * @example "v0.1.0"
 */
async function getLatestVersion(): Promise<string> {
  const releaseResponse = await octokit.rest.repos.getLatestRelease({
    owner: "spacelift-io",
    repo: "spacectl",
  });

  if (!releaseResponse.data?.tag_name) {
    const errMsg = "Could not find any releases for Spacectl. GitHub outage perhaps? https://www.githubstatus.com/";
    core.setFailed(errMsg);
    throw new Error(errMsg);
  }

  return releaseResponse.data.tag_name;
}

/**
 * Copy-pasta of:
 * https://github.com/actions/setup-go/blob/30b9ddff1180797dbf0efc06837929f98bdf7af7/src/system.ts
 * @returns The platform name.
 * @example "linux"
 */
function getPlatform(): string {
  let platform = os.platform().toString();

  if (platform === "win32") {
    platform = "windows";
  }

  return platform;
}

/**
 * Copy-pasta of:
 * https://github.com/actions/setup-go/blob/30b9ddff1180797dbf0efc06837929f98bdf7af7/src/system.ts
 * @returns The architecture name.
 * @example "amd64"
 */
function getArchitecture(): string {
  let arch: string = os.arch();

  switch (arch) {
    case "x64":
      arch = "amd64";
      break;
    case "x32":
      arch = "386";
      break;
    case "arm":
      arch = "armv6l";
      break;
  }

  return arch;
}

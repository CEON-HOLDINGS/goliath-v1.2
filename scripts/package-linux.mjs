import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { downloadArtifact } = require("@electron/get");
const { extract } = require("@electron-internal/extract-zip");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const arch = process.env.GOLIATH_ARCH || "x64";
const outputDir =
  process.env.GOLIATH_OUT_DIR ||
  (process.platform === "win32"
    ? "C:\\GOLIATHv1-linux"
    : path.join(root, "GOLIATH-linux"));
const resourcesDir = path.join(outputDir, "resources");
const appDir = path.join(resourcesDir, "app");
const cacheDir = path.join(os.tmpdir(), `goliath-electron-linux-${arch}`);
const markerPath = path.join(cacheDir, "release-version.txt");
const electronVersion = require(path.join(root, "node_modules", "electron", "package.json")).version;
const cloudflaredVersion = "2026.11.1";
const skipRootEntries = new Set([".build", ".git", "dist-linux", "GOLIATH-linux"]);

function copy(source, destination) {
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.cpSync(source, destination, { recursive: true, force: true });
}

function clean(pathToRemove) {
  fs.rmSync(pathToRemove, { recursive: true, force: true });
}

async function prepareElectronRuntime() {
  const binary = path.join(cacheDir, "electron");
  const cachedVersion = (() => {
    try { return fs.readFileSync(markerPath, "utf8").trim(); } catch { return null; }
  })();
  if (cachedVersion === electronVersion && fs.existsSync(binary)) return binary;

  console.log(`Downloading Electron ${electronVersion} for linux/${arch}...`);
  clean(cacheDir);
  fs.mkdirSync(cacheDir, { recursive: true });
  const zipPath = await downloadArtifact({
    version: electronVersion,
    artifactName: "electron",
    platform: "linux",
    arch,
    cacheRoot: process.env.electron_config_cache,
    checksums: require(path.join(root, "node_modules", "electron", "checksums.json")),
  });
  await extract(zipPath, { dir: cacheDir });
  fs.writeFileSync(markerPath, electronVersion, "utf8");
  if (!fs.existsSync(binary)) throw new Error("Electron linux runtime is missing its executable");
  return binary;
}

async function ensureCloudflaredBinary() {
  const name = arch === "arm64" ? "cloudflared-linux-arm64" : "cloudflared-linux-amd64";
  const destination = path.join(root, "bin", "cloudflared");
  if (fs.existsSync(destination)) return destination;
  const url = `https://github.com/cloudflare/cloudflared/releases/download/${cloudflaredVersion}/${name}`;
  console.log(`Downloading ${name} ${cloudflaredVersion}...`);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`cloudflared download failed: HTTP ${response.status}`);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, Buffer.from(await response.arrayBuffer()), { mode: 0o755 });
  try { fs.chmodSync(destination, 0o755); } catch { /* Windows ignores POSIX mode bits */ }
  return destination;
}

if (!fs.existsSync(path.join(root, "dist", "index.html"))) {
  throw new Error("Run npm run build before packaging.");
}

const electronBinary = await prepareElectronRuntime();
try {
  await ensureCloudflaredBinary();
} catch (error) {
  console.warn(`cloudflared binary unavailable: ${error.message}`);
}

console.log(`Packaging GOLIATH v1.2 (linux/${arch}) into ${outputDir}`);
clean(outputDir);
fs.mkdirSync(resourcesDir, { recursive: true });

// Electron runtime, minus its bundled default app.
for (const entry of fs.readdirSync(cacheDir)) {
  if (entry === "resources" || entry === "release-version.txt") continue;
  copy(path.join(cacheDir, entry), path.join(outputDir, entry));
}
const launcher = path.join(outputDir, "GOLIATH");
fs.renameSync(path.join(outputDir, "electron"), launcher);
fs.chmodSync(launcher, 0o755);

// Full project source, built UI, and runtime dependencies.
for (const entry of fs.readdirSync(root)) {
  if (skipRootEntries.has(entry)) continue;
  if (entry === "node_modules") {
    const modulesDir = path.join(root, "node_modules");
    fs.mkdirSync(path.join(appDir, "node_modules"), { recursive: true });
    for (const pkg of fs.readdirSync(modulesDir)) {
      // electron is provided by the runtime; .bin only contains dev shims.
      if (pkg === "electron" || pkg === ".bin") continue;
      copy(path.join(modulesDir, pkg), path.join(appDir, "node_modules", pkg));
    }
    continue;
  }
  copy(path.join(root, entry), path.join(appDir, entry));
}

const tunnelBinary = path.join(appDir, "bin", "cloudflared");
if (fs.existsSync(tunnelBinary)) {
  try { fs.chmodSync(tunnelBinary, 0o755); } catch { /* best effort */ }
  console.log(`Bundled cloudflared: ${tunnelBinary}`);
} else {
  console.warn("cloudflared is not bundled; the app will use a system copy if available.");
}

fs.writeFileSync(
  path.join(outputDir, "README.txt"),
  [
    "GOLIATH v1.2 - Linux portable build",
    "",
    `Run ./GOLIATH from this folder (or: ./GOLIATH --no-sandbox if your distro blocks the sandbox).`,
    "The full source project is preserved in resources/app.",
    `Settings and data are stored in ~/.config/goliath-dashboard (arch: ${arch}).`,
    "To rebuild: edit resources/app, run npm run build there, then re-run npm run package:linux.",
    "",
    "Runtime libraries may be required: libgtk-3-0, libnss3, libasound2, libgbm1,",
    "libatk-bridge2.0-0, libxkbcommon0, libxcomposite1, libxdamage1, libxfixes3,",
    "libxrandr2, libpango-1.0-0, libcairo2, libdbus-1-3.",
    "",
  ].join("\n"),
  "utf8",
);

console.log("PACKAGE_LINUX_DONE");
console.log(launcher);

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const arch = process.env.GOLIATH_ARCH || "x64";
const debArch = arch === "arm64" ? "arm64" : "amd64";
const sourceDir = process.env.GOLIATH_LINUX_DIR || path.join(root, "GOLIATH-linux");
const outputFile = process.env.GOLIATH_DEB_OUT || path.join(root, `goliath_1.2.0_${debArch}.deb`);
const stageDir = path.join(os.tmpdir(), "goliath-deb-stage");

if (!fs.existsSync(path.join(sourceDir, "GOLIATH"))) {
  throw new Error(`Linux portable build not found at ${sourceDir}. Run npm run package:linux first.`);
}

const control = [
  "Package: goliath",
  "Version: 1.2.0",
  "Section: utils",
  "Priority: optional",
  `Architecture: ${debArch}`,
  "Maintainer: GOLIATH <goliath@localhost>",
  "Description: GOLIATH Command Deck",
  " Local AI command dashboard with OpenCode chat, live telemetry, hand-gesture",
  " control, voice commands, terminal, and authenticated HTTPS remote access.",
  "",
].join("\n");

const desktop = [
  "[Desktop Entry]",
  "Type=Application",
  "Name=GOLIATH v1.2",
  "GenericName=Command Deck",
  "Comment=Local AI command dashboard",
  "Exec=/usr/bin/goliath",
  "Icon=goliath",
  "Terminal=false",
  "Categories=Utility;Development;",
  "StartupNotify=true",
  "",
].join("\n");

const icon = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">',
  '  <rect width="64" height="64" rx="12" fill="#07131f"/>',
  '  <circle cx="32" cy="32" r="24" fill="none" stroke="#38e8ff" stroke-width="3"/>',
  '  <path d="M40 22a14 14 0 1 0 0 20" fill="none" stroke="#38e8ff" stroke-width="5"/>',
  '  <circle cx="32" cy="32" r="4" fill="#38e8ff"/>',
  "</svg>",
  "",
].join("\n");

fs.rmSync(stageDir, { recursive: true, force: true });
fs.mkdirSync(path.join(stageDir, "DEBIAN"), { recursive: true });
fs.mkdirSync(path.join(stageDir, "opt", "GOLIATH"), { recursive: true });
fs.mkdirSync(path.join(stageDir, "usr", "bin"), { recursive: true });
fs.mkdirSync(path.join(stageDir, "usr", "share", "applications"), { recursive: true });
fs.mkdirSync(path.join(stageDir, "usr", "share", "icons", "hicolor", "scalable", "apps"), { recursive: true });

fs.writeFileSync(path.join(stageDir, "DEBIAN", "control"), control, "utf8");
fs.cpSync(sourceDir, path.join(stageDir, "opt", "GOLIATH"), { recursive: true, force: true });
fs.symlinkSync("/opt/GOLIATH/GOLIATH", path.join(stageDir, "usr", "bin", "goliath"));
fs.writeFileSync(path.join(stageDir, "usr", "share", "applications", "goliath.desktop"), desktop, "utf8");
fs.writeFileSync(
  path.join(stageDir, "usr", "share", "icons", "hicolor", "scalable", "apps", "goliath.svg"),
  icon,
  "utf8",
);
fs.chmodSync(path.join(stageDir, "opt", "GOLIATH", "GOLIATH"), 0o755);
const chromeSandbox = path.join(stageDir, "opt", "GOLIATH", "chrome-sandbox");
if (fs.existsSync(chromeSandbox)) fs.chmodSync(chromeSandbox, 0o4755);
const bundledTunnel = path.join(stageDir, "opt", "GOLIATH", "resources", "app", "bin", "cloudflared");
if (fs.existsSync(bundledTunnel)) fs.chmodSync(bundledTunnel, 0o755);

fs.mkdirSync(path.dirname(outputFile), { recursive: true });
const result = spawnSync("dpkg-deb", ["--build", "--root-owner-group", stageDir, outputFile], {
  stdio: "inherit",
});
if (result.status !== 0) throw new Error(`dpkg-deb failed with status ${result.status}`);
console.log("PACKAGE_DEB_DONE");
console.log(outputFile);

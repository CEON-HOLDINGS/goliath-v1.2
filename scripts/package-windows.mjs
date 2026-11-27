import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outputDir = process.env.GOLIATH_OUT_DIR || "C:\\GOLIATHv1";
const electronDist = path.join(root, "node_modules", "electron", "dist");
const resourcesDir = path.join(outputDir, "resources");
const appDir = path.join(resourcesDir, "app");

function copy(source, destination) {
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.cpSync(source, destination, { recursive: true, force: true });
}

function clean(pathToRemove) {
  fs.rmSync(pathToRemove, { recursive: true, force: true });
}

if (!fs.existsSync(path.join(root, "dist", "index.html"))) {
  throw new Error("Run npm run build before packaging.");
}
if (!fs.existsSync(path.join(electronDist, "electron.exe"))) {
  throw new Error("Electron runtime is missing. Run npm install first.");
}

console.log(`Packaging GOLIATH v1.2 into ${outputDir}`);

// Replace any previous build, but keep the app's profile data in %APPDATA%.
clean(outputDir);
fs.mkdirSync(resourcesDir, { recursive: true });

// Electron runtime. Its own resources folder only contains the default app,
// which is replaced by the packaged application below.
for (const entry of fs.readdirSync(electronDist)) {
  if (entry === "resources") continue;
  copy(path.join(electronDist, entry), path.join(outputDir, entry));
}
fs.renameSync(path.join(outputDir, "electron.exe"), path.join(outputDir, "GOLIATH.exe"));

// Full project source, built UI, and runtime dependencies.
for (const entry of fs.readdirSync(root)) {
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

const tunnelBinary = path.join(appDir, "bin", "cloudflared.exe");
if (fs.existsSync(tunnelBinary)) {
  console.log(`Bundled cloudflared: ${tunnelBinary}`);
} else {
  console.warn("cloudflared.exe is not bundled; the app will use a system copy if available.");
}

fs.writeFileSync(
  path.join(outputDir, "README.txt"),
  [
    "GOLIATH v1.2 - Windows portable build",
    "",
    "Double-click GOLIATH.exe to start the dashboard.",
    "The full source project is preserved in resources\\app.",
    "Settings and data are stored in %APPDATA%\\goliath-dashboard.",
    "To rebuild: edit resources\\app, run npm run build there, then re-run npm run package:win.",
    "",
  ].join("\r\n"),
  "utf8",
);

console.log("PACKAGE_WIN_DONE");
console.log(path.join(outputDir, "GOLIATH.exe"));
